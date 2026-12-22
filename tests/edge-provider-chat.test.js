import assert from "node:assert/strict";
import test from "node:test";

let handler;
let filterProviderStream;
let fetchProviderHeaders;
const testUserId = "6f9619ff-8b86-4d11-b42d-00c04fc964ff";
const secrets = new Map();
const originalFetch = globalThis.fetch;
globalThis.Deno = {
  env: { get: (name) => secrets.get(name) },
  serve: (callback) => { handler = callback; },
};
const providerModule = await import("../supabase/functions/bloudia-provider-chat/index.ts");
const claudeUsageModule = await import("../supabase/functions/_shared/claude-usage.ts");
filterProviderStream = providerModule.filterProviderStream;
fetchProviderHeaders = providerModule.fetchProviderHeaders;
assert.equal(typeof fetchProviderHeaders, "function", "provider header fetch should be testable without live credentials");
assert.equal(typeof handler, "function", "the provider chat Edge Function should register its handler");
assert.equal(typeof filterProviderStream, "function", "the provider stream filter should be exported for contract tests");

function setSecrets(values = {}) {
  secrets.clear();
  for (const [name, value] of Object.entries(values)) secrets.set(name, value);
}

function makeAuthorizedRequest(body, userId = testUserId) {
  const payload = Buffer.from(JSON.stringify({
    sub: userId,
    exp: Math.floor(Date.now() / 1000) + 3600,
  })).toString("base64url");
  return new Request("https://supabase.test/functions/v1/bloudia-provider-chat", {
    method: "POST",
    headers: {
      Authorization: `Bearer header.${payload}.signature`,
      "Content-Type": "application/json",
      "X-Client-Info": "bloudia-web; request-id=req-provider-chat-1",
    },
    body: JSON.stringify(body),
  });
}

async function invoke(mockFetch, body, userId = testUserId) {
  globalThis.fetch = mockFetch;
  try {
    return await handler(makeAuthorizedRequest(body, userId));
  } finally {
    globalThis.fetch = originalFetch;
  }
}

const claudePolicy = Object.freeze({
  window_seconds: 3600,
  max_requests_per_window: 4,
  max_tokens_per_window: 100_000,
  max_concurrent_requests: 2,
  max_output_tokens_per_request: 4096,
  reservation_lease_seconds: 300,
});
function claudeFetch(upstreamFetch, { policy = claudePolicy, reserveResult, settled = [] } = {}) {
  const reserved = reserveResult ?? ((body) => ({
    allowed: true,
    reason: "reserved",
    reservation_id: "11111111-2222-4333-8444-555555555555",
    input_tokens_reserved: body.p_input_tokens,
    output_tokens_reserved: body.p_requested_output_tokens,
  }));
  return async (url, init = {}) => {
    const parsed = new URL(String(url));
    if (parsed.pathname.endsWith("/bloudia_claude_usage_policies")) {
      return Response.json(policy ? [policy] : []);
    }
    if (parsed.pathname.endsWith("/bloudia_reserve_claude_usage")) {
      const body = JSON.parse(init.body);
      return Response.json(typeof reserved === "function" ? reserved(body) : reserved);
    }
    if (parsed.pathname.endsWith("/bloudia_settle_claude_usage")) {
      settled.push(JSON.parse(init.body));
      return Response.json({ settled: true, status: "completed" });
    }
    if (parsed.pathname.includes("/bloudia_user_memory_settings") || parsed.pathname.includes("/bloudia_user_memories")) {
      return Response.json([]);
    }
    return await upstreamFetch(url, init);
  };
}

const stream = (content, reasoning = "hidden reasoning") => new Response([
  `data: ${JSON.stringify({ choices: [{ delta: { reasoning_content: reasoning, content } }] })}\n\n`,
  "data: [DONE]\n\n",
].join(""), { headers: { "Content-Type": "text/event-stream; charset=utf-8" } });

test("provider stream idle timeout emits a sanitized SSE error and cancels the stalled upstream", async () => {
  let upstreamCancelled = false;
  const encoder = new TextEncoder();
  const source = new ReadableStream({
    start(controller) {
      controller.enqueue(encoder.encode(`data: ${JSON.stringify({ choices: [{ delta: { content: "partial" } }] })}\n\n`));
    },
    cancel() { upstreamCancelled = true; },
  });
  const filtered = filterProviderStream(source, new AbortController().signal, false, 20);
  const reader = filtered.getReader();
  const first = await reader.read();
  assert.match(new TextDecoder().decode(first.value), /partial/);
  const timedOut = await reader.read();
  assert.match(new TextDecoder().decode(timedOut.value), /event: error/);
  assert.doesNotMatch(new TextDecoder().decode(timedOut.value), /timeout|provider|secret/i);
  assert.equal((await reader.read()).done, true);
  assert.equal(upstreamCancelled, true);
});

test("provider header timeout aborts a stalled upstream request without exposing its credential", async () => {
  const originalFetch = globalThis.fetch;
  const key = "header-timeout-secret-test";
  let upstreamSignal;
  globalThis.fetch = (_url, init) => new Promise((_resolve, reject) => {
    upstreamSignal = init.signal;
    upstreamSignal.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")), { once: true });
  });
  try {
    await assert.rejects(fetchProviderHeaders(
      new Request("https://supabase.test/functions/v1/bloudia-provider-chat"),
      { providerId: "groq", upstreamModelId: "llama-3.3-70b-versatile", endpoint: "https://api.groq.com/openai/v1/chat/completions" },
      key,
      [{ role: "user", content: "test" }],
      0,
      false,
      null,
      15,
    ), (error) => error.name === "AbortError");
    assert.equal(upstreamSignal.aborted, true);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("provider chat uses Nemotron first, applies NVIDIA's requested settings, and filters reasoning from its stream", async () => {
  const nvidiaKey = "nvapi-test-key-server-only";
  setSecrets({ NVIDIA_API_KEY: nvidiaKey, GROQ_API_KEY: "groq-test-key", GEMINI_API_KEY: "gemini-test-key" });
  let callCount = 0;
  const response = await invoke(async (url, init) => {
    callCount += 1;
    assert.equal(String(url), "https://integrate.api.nvidia.com/v1/chat/completions");
    assert.equal(new Headers(init.headers).get("authorization"), `Bearer ${nvidiaKey}`);
    const payload = JSON.parse(init.body);
    assert.equal(payload.model, "nvidia/nemotron-3-ultra-550b-a55b");
    assert.equal(payload.temperature, 0.35);
    assert.equal(payload.top_p, 0.95);
    assert.equal(payload.max_tokens, 16_384);
    assert.deepEqual(payload.chat_template_kwargs, { enable_thinking: true });
    assert.equal(payload.stream, true);
    assert.equal(payload.messages[0].role, "system");
    assert.match(payload.messages[0].content, /português brasileiro/i);
    assert.match(payload.messages[0].content, /planeje primeiro em etapas/);
    assert.match(payload.messages[0].content, /cada arquivo completo e utilizável/);
    assert.match(payload.messages[0].content, /revise sintaxe, imports\/nomes/);
    assert.match(payload.messages[0].content, /Finalize com poucas linhas/);
    assert.match(payload.messages[0].content, /Instrução do app/);
    assert.deepEqual(payload.messages.slice(1), [{ role: "user", content: "Faça um exemplo." }]);
    return stream("Resposta final.", "não deve aparecer no chat");
  }, {
    action: "provider-chat",
    messages: [{ role: "user", content: "Faça um exemplo." }],
    systemPrompt: "Instrução do app",
    temperature: 0.35,
  });

  assert.equal(callCount, 1);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("content-type"), "text/event-stream; charset=utf-8");
  assert.equal(response.headers.get("x-bloudia-provider"), "nvidia");
  const body = await response.text();
  assert.match(body, /Resposta final/);
  assert.doesNotMatch(body, /reasoning_content|não deve aparecer no chat/);
  assert.equal(body.includes(nvidiaKey), false);
});

function anthropicEvent(type, payload, eventName = type) {
  return `event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`;
}

async function consumeAnthropicStream(events, onFinalize, { cancelAfterUsage = false } = {}) {
  const chunks = typeof events === "string" ? [events] : events;
  const source = new ReadableStream({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(new TextEncoder().encode(chunk));
      controller.close();
    },
  });
  const stream = filterProviderStream(
    source, new AbortController().signal, true,
    undefined, undefined, undefined, undefined, undefined,
    "anthropic", onFinalize,
  );
  const reader = stream.getReader();
  const output = [];
  while (true) {
    const result = await reader.read();
    if (result.done) break;
    const frame = new TextDecoder().decode(result.value);
    output.push(frame);
    if (cancelAfterUsage && frame.startsWith("event: bloudia-usage")) {
      await reader.cancel("simulated client cancellation");
      break;
    }
  }
  return output.join("");
}

test("Anthropic streaming accumulates cumulative usage updates without double-counting", async () => {
  const finalized = [];
  const events = [
    anthropicEvent("message_start", { type: "message_start", message: { usage: { input_tokens: 11, output_tokens: 0 } } }),
    anthropicEvent("message_delta", { type: "message_delta", delta: {}, usage: { output_tokens: 2 } }),
    anthropicEvent("message_delta", { type: "message_delta", delta: {}, usage: { output_tokens: 4 } }),
    anthropicEvent("message_delta", { type: "message_delta", delta: {}, usage: { output_tokens: 4 } }),
    anthropicEvent("message_stop", { type: "message_stop" }),
  ];
  const output = await consumeAnthropicStream(events, async (usage) => finalized.push(usage));
  const usageFrames = output.split(/\r?\n\r?\n/)
    .filter((frame) => frame.startsWith("event: bloudia-usage"))
    .map((frame) => JSON.parse(frame.split(/\r?\n/).find((line) => line.startsWith("data: ")).slice(6)).usage);
  assert.deepEqual(usageFrames, [
    { prompt_tokens: 11, completion_tokens: 2, total_tokens: 13 },
    { prompt_tokens: 11, completion_tokens: 4, total_tokens: 15 },
  ]);
  assert.deepEqual(finalized, [{ inputTokens: 11, outputTokens: 4, complete: true }]);
});

test("Claude stream interrupted before message_start finalizes once as incomplete with no usage", async () => {
  const finalized = [];
  await consumeAnthropicStream([": keepalive\n\n"], async (usage) => finalized.push(usage));
  assert.deepEqual(finalized, [{ inputTokens: 0, outputTokens: 0, complete: false }]);
});

test("Claude stream interrupted after message_start preserves input usage but is not complete", async () => {
  const finalized = [];
  await consumeAnthropicStream([
    anthropicEvent("message_start", { type: "message_start", message: { usage: { input_tokens: 11, output_tokens: 0 } } }),
  ], async (usage) => finalized.push(usage));
  assert.deepEqual(finalized, [{ inputTokens: 11, outputTokens: 0, complete: false }]);
});

test("Claude stream interrupted after output usage retains latest cumulative usage conservatively", async () => {
  const finalized = [];
  await consumeAnthropicStream([
    anthropicEvent("message_start", { type: "message_start", message: { usage: { input_tokens: 11, output_tokens: 0 } } }),
    anthropicEvent("message_delta", { type: "message_delta", delta: {}, usage: { output_tokens: 2 } }),
  ], async (usage) => finalized.push(usage));
  assert.deepEqual(finalized, [{ inputTokens: 11, outputTokens: 2, complete: false }]);
});

test("Claude stream interrupted before message_stop does not mark usage complete", async () => {
  const finalized = [];
  await consumeAnthropicStream([
    anthropicEvent("message_start", { type: "message_start", message: { usage: { input_tokens: 11, output_tokens: 0 } } }),
    anthropicEvent("message_delta", { type: "message_delta", delta: {}, usage: { output_tokens: 4 } }),
  ], async (usage) => finalized.push(usage));
  assert.deepEqual(finalized, [{ inputTokens: 11, outputTokens: 4, complete: false }]);
});

test("Claude message_stop without usage fails closed", async () => {
  const finalized = [];
  await consumeAnthropicStream([
    anthropicEvent("message_stop", { type: "message_stop" }),
  ], async (usage) => finalized.push(usage));
  assert.deepEqual(finalized, [{ inputTokens: 0, outputTokens: 0, complete: false }]);
});

test("Claude provider error during streaming finalizes incomplete usage once", async () => {
  const finalized = [];
  await consumeAnthropicStream([
    anthropicEvent("message_start", { type: "message_start", message: { usage: { input_tokens: 11, output_tokens: 0 } } }),
    anthropicEvent("error", { type: "error", error: { type: "overloaded_error" } }),
  ], async (usage) => finalized.push(usage));
  assert.deepEqual(finalized, [{ inputTokens: 11, outputTokens: 0, complete: false }]);
});

test("client cancellation after usage update finalizes once as incomplete", async () => {
  const finalized = [];
  await consumeAnthropicStream([
    anthropicEvent("message_start", { type: "message_start", message: { usage: { input_tokens: 11, output_tokens: 0 } } }),
    anthropicEvent("message_delta", { type: "message_delta", delta: {}, usage: { output_tokens: 2 } }),
    anthropicEvent("message_stop", { type: "message_stop" }),
  ], async (usage) => finalized.push(usage), { cancelAfterUsage: true });
  assert.deepEqual(finalized, [{ inputTokens: 11, outputTokens: 2, complete: false }]);
});

test("settlement failure is swallowed by the stream finalizer without retrying or claiming completion", async () => {
  let settleCalls = 0;
  const events = [
    anthropicEvent("message_start", { type: "message_start", message: { usage: { input_tokens: 11, output_tokens: 0 } } }),
    anthropicEvent("message_stop", { type: "message_stop" }),
  ];
  const output = await consumeAnthropicStream(events, async () => {
    settleCalls += 1;
    throw new Error("mock quota RPC unavailable");
  });
  assert.equal(settleCalls, 1);
  assert.match(output, /\[DONE\]/);
});

test("UTF-8 byte counts are not accepted as token estimates and policy loading fails closed", async () => {
  assert.equal(claudeUsageModule.estimateInputTokenUpperBound([{ role: "user", content: "Olá 👋 世界" }]), null);
  let countOrPolicyCalls = 0;
  const policy = await claudeUsageModule.loadClaudeUsagePolicy({
    get(name) {
      return name === "SUPABASE_URL" ? "https://abcdefghijklmnopqrst.supabase.co"
        : name === "SUPABASE_SERVICE_ROLE_KEY" ? "server-only-test" : undefined;
    },
  }, async () => { countOrPolicyCalls += 1; throw new Error("should not fetch when estimator is unavailable"); });
  assert.equal(policy, null);
  assert.equal(countOrPolicyCalls, 0);
});

test("Claude is disabled while no trusted model tokenizer or strict input bound is available", async () => {
  const claudeKey = "claude-server-only-mock-key";
  setSecrets({
    CLAUDE_API_KEY: claudeKey,
    CLAUDE_API_ENABLED: "true",
    SUPABASE_URL: "https://abcdefghijklmnopqrst.supabase.co",
    SUPABASE_SERVICE_ROLE_KEY: "service-role-test-only",
  });
  let calls = 0;
  const status = await invoke(async () => { calls += 1; throw new Error("must not query or call upstream"); }, { action: "provider-status" });
  assert.deepEqual((await status.json()).providers, []);
  const response = await invoke(async () => { calls += 1; throw new Error("must remain disabled"); }, {
    action: "provider-chat", prompt: "x".repeat(100), maxOutputTokens: 1, tokenEstimate: 0,
  });
  assert.equal(response.status, 503);
  assert.equal(calls, 0);
  assert.equal((await response.text()).includes(claudeKey), false);
});

test("Claude remains unavailable when no explicit active quota policy exists", async () => {
  const claudeKey = "claude-disabled-without-policy-mock";
  setSecrets({
    CLAUDE_API_KEY: claudeKey,
    CLAUDE_API_ENABLED: "true",
    SUPABASE_URL: "https://abcdefghijklmnopqrst.supabase.co",
    SUPABASE_SERVICE_ROLE_KEY: "service-role-test-only",
  });
  let upstreamCalls = 0;
  const response = await invoke(claudeFetch(async () => {
    upstreamCalls += 1;
    throw new Error("Anthropic must not be called without an active quota policy");
  }, { policy: null }), { action: "provider-chat", prompt: "quota gate" });
  assert.equal(response.status, 503);
  assert.equal(upstreamCalls, 0);
  assert.doesNotMatch(await response.text(), /CLAUDE_API_KEY|service-role-test-only/);
});

test("client-provided estimates, user IDs, budgets, and a database policy cannot activate disabled Claude", async () => {
  setSecrets({
    CLAUDE_API_KEY: "claude-test-only-never-used",
    CLAUDE_API_ENABLED: "true",
    SUPABASE_URL: "https://abcdefghijklmnopqrst.supabase.co",
    SUPABASE_SERVICE_ROLE_KEY: "service-role-test-only",
  });
  let networkCalls = 0;
  const response = await invoke(async () => {
    networkCalls += 1;
    throw new Error("Claude and quota service must remain unreachable");
  }, {
    action: "provider-chat", prompt: "quota check", maxOutputTokens: 16_384,
    tokenEstimate: 0, budget: 9_999_999, userId: "00000000-0000-4000-8000-000000000000",
  });
  assert.equal(response.status, 503);
  assert.equal(networkCalls, 0);
  assert.doesNotMatch(await response.text(), /claude-test-only|service-role-test-only/);
});

test("Claude header requests honor abort timeouts without exposing the key", async () => {
  const claudeKey = "claude-timeout-server-key-mock";
  const originalFetch = globalThis.fetch;
  let upstreamSignal;
  globalThis.fetch = (_url, init) => new Promise((_resolve, reject) => {
    upstreamSignal = init.signal;
    upstreamSignal.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")), { once: true });
  });
  try {
    await assert.rejects(fetchProviderHeaders(
      new Request("https://supabase.test/functions/v1/bloudia-provider-chat"),
      {
        id: "anthropic/claude-sonnet-4-5", providerId: "claude", providerName: "Anthropic Claude",
        credentialName: "CLAUDE_API_KEY", protocol: "anthropic-messages", family: "Claude",
        category: "connect", status: "registered", capabilities: ["chat_completions", "streaming"],
        upstreamModelId: "claude-sonnet-4-5", endpoint: "https://api.anthropic.com/v1/messages",
      },
      claudeKey,
      [{ role: "user", content: "timeout" }],
      0.2,
      false,
      null,
      15,
    ), (error) => error.name === "AbortError");
    assert.equal(upstreamSignal.aborted, true);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("CLAUDE_API_KEY alone does not activate Claude or imply the credential is valid", async () => {
  const claudeKey = "claude-not-implicitly-enabled-mock";
  setSecrets({ CLAUDE_API_KEY: claudeKey });
  let networkCalls = 0;
  const status = await invoke(async () => { networkCalls += 1; return Response.json({}); }, { action: "provider-status" });
  assert.deepEqual((await status.json()).providers, []);
  const response = await invoke(async () => { networkCalls += 1; return Response.json({}); }, { action: "provider-chat", prompt: "Sem ativação" });
  assert.equal(response.status, 503);
  assert.equal(networkCalls, 0);
  assert.equal((await response.text()).includes(claudeKey), false);
});

test("Claude remains absent from provider selection even if key and policy-shaped data are configured", async () => {
  const claudeKey = "claude-policy-not-enough-mock";
  setSecrets({
    CLAUDE_API_KEY: claudeKey,
    CLAUDE_API_ENABLED: "true",
    SUPABASE_URL: "https://abcdefghijklmnopqrst.supabase.co",
    SUPABASE_SERVICE_ROLE_KEY: "service-role-test-only",
  });
  let networkCalls = 0;
  const status = await invoke(async () => { networkCalls += 1; throw new Error("no policy read permitted"); }, { action: "provider-status" });
  assert.equal((await status.json()).providers.includes("claude"), false);
  const response = await invoke(async () => { networkCalls += 1; throw new Error("no Anthropic call permitted"); }, { action: "provider-chat", prompt: "still disabled" });
  assert.equal(response.status, 503);
  assert.equal(networkCalls, 0);
  assert.doesNotMatch(await response.text(), /claude-policy-not-enough-mock|service-role-test-only/);
});

test("missing providers are skipped and failures fall through from Groq to Gemini", async () => {
  setSecrets({ GROQ_API_KEY: "groq-only-test-key", GEMINI_API_KEY: "gemini-fallback-test-key" });
  const calls = [];
  const response = await invoke(async (url, init) => {
    calls.push(String(url));
    const payload = JSON.parse(init.body);
    if (url.includes("groq.com")) {
      assert.equal(payload.model, "llama-3.3-70b-versatile");
      assert.equal(payload.temperature, 0.35);
      assert.equal(Object.hasOwn(payload, "max_tokens"), false);
      assert.equal(Object.hasOwn(payload, "max_completion_tokens"), false);
      return Response.json({ error: { message: "rate limited" } }, { status: 429 });
    }
    assert.equal(url, "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions");
    assert.equal(payload.model, "gemini-3.5-flash-lite");
    assert.equal(Object.hasOwn(payload, "temperature"), false);
    assert.equal(Object.hasOwn(payload, "max_tokens"), false);
    assert.equal(Object.hasOwn(payload, "max_completion_tokens"), false);
    return Response.json({ choices: [{ message: { content: "Resposta do Gemini." } }] });
  }, { action: "provider-chat", prompt: "Olá", temperature: 0.35 });

  assert.deepEqual(calls, [
    "https://api.groq.com/openai/v1/chat/completions",
    "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions",
  ]);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("x-bloudia-provider"), "gemini");
  assert.deepEqual(await response.json(), { reply: "Resposta do Gemini.", providerUsed: "gemini" });
});

test("an explicitly selected model routes only to its registered provider", async () => {
  setSecrets({ GROQ_API_KEY: "groq-selection-test-key", GEMINI_API_KEY: "gemini-selection-test-key" });
  const calls = [];
  const response = await invoke(async (url, init) => {
    calls.push(String(url));
    assert.equal(String(url), "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions");
    const payload = JSON.parse(init.body);
    assert.equal(payload.model, "gemini-3.5-flash-lite");
    return Response.json({ choices: [{ message: { content: "Resposta pelo modelo escolhido." } }] });
  }, {
    action: "provider-chat",
    prompt: "Olá",
    modelId: "gemini/gemini-3.5-flash-lite",
  });

  assert.equal(response.status, 200);
  assert.equal(response.headers.get("x-bloudia-provider"), "gemini");
  assert.deepEqual(calls, ["https://generativelanguage.googleapis.com/v1beta/openai/chat/completions"]);
  assert.deepEqual(await response.json(), { reply: "Resposta pelo modelo escolhido.", providerUsed: "gemini" });
});

test("an unavailable or unknown model is rejected without falling back to another provider", async () => {
  setSecrets({ GROQ_API_KEY: "groq-selection-test-key" });
  let calls = 0;
  const unavailable = await invoke(async () => { calls += 1; return Response.json({}); }, {
    action: "provider-chat",
    prompt: "Olá",
    modelId: "gemini/gemini-3.5-flash-lite",
  });
  assert.equal(unavailable.status, 503);
  assert.equal((await unavailable.json()).error.code, "MODEL_UNAVAILABLE");

  const unknown = await invoke(async () => { calls += 1; return Response.json({}); }, {
    action: "provider-chat",
    prompt: "Olá",
    modelId: "custom/unknown-model",
  });
  assert.equal(unknown.status, 400);
  assert.equal((await unknown.json()).error.code, "INVALID_MODEL");
  assert.equal(calls, 0);
});

test("all upstream failures return safe diagnostics without leaking credentials or provider details", async () => {
  const keys = {
    NVIDIA_API_KEY: "nvidia-secret-for-test",
    GROQ_API_KEY: "groq-secret-for-test",
    GEMINI_API_KEY: "gemini-secret-for-test",
  };
  setSecrets(keys);
  const attempted = [];
  const response = await invoke(async (url) => {
    attempted.push(String(url));
    return Response.json({ error: { message: `private upstream detail ${keys.NVIDIA_API_KEY}` } }, { status: 429 });
  }, { action: "provider-chat", prompt: "Responda." });
  const payload = await response.json();

  assert.equal(response.status, 429);
  assert.equal(payload.error.code, "PROVIDERS_RATE_LIMITED");
  assert.deepEqual(attempted, [
    "https://integrate.api.nvidia.com/v1/chat/completions",
    "https://api.groq.com/openai/v1/chat/completions",
    "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions",
  ]);
  assert.deepEqual(payload.error.attemptedProviders, ["nvidia", "groq", "gemini"]);
  assert.match(payload.error.message, /atingiram.*limites/i);
  for (const key of Object.values(keys)) assert.equal(JSON.stringify(payload).includes(key), false);
  assert.equal(JSON.stringify(payload).includes("private upstream detail"), false);
});

test("the status action reports only provider names and chat reports missing Supabase secrets", async () => {
  setSecrets({});
  let calls = 0;
  const noNetwork = async () => { calls += 1; return Response.json({}); };

  const status = await invoke(noNetwork, { action: "provider-status" });
  assert.equal(status.status, 200);
  assert.deepEqual(await status.json(), { configured: false, providers: [], availableModels: [], invalidProviders: [], genericChatSelection: { mode: "unavailable", providers: [] } });

  const missing = await invoke(noNetwork, { action: "provider-chat", prompt: "Oi" });
  assert.equal(missing.status, 503);
  assert.match((await missing.json()).error.message, /secrets das Edge Functions do Supabase/i);
  assert.equal(calls, 0);
});

test("the provider route validates the user and messages before making external requests", async () => {
  setSecrets({ NVIDIA_API_KEY: "nvidia-test-key" });
  let calls = 0;
  const invalidUser = await invoke(async () => { calls += 1; return Response.json({}); }, {
    action: "provider-chat",
    prompt: "Oi",
  }, "not-a-user-id");
  assert.equal(invalidUser.status, 401);

  const invalidMessages = await invoke(async () => { calls += 1; return Response.json({}); }, {
    action: "provider-chat",
    messages: [],
  });
  assert.equal(invalidMessages.status, 400);
  assert.equal(calls, 0);
});

async function makeInternalRequest(body, options = {}) {
  const secret = options.secret ?? "service-role-hmac-test-secret";
  const userId = options.userId ?? testUserId;
  const timestamp = String(options.timestamp ?? Date.now());
  const requestId = options.requestId ?? "req-internal-hmac-1";
  const message = new TextEncoder().encode(userId + "." + timestamp + "." + requestId);
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signatureBytes = new Uint8Array(await crypto.subtle.sign("HMAC", key, message));
  const signature = [...signatureBytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");
  return new Request("https://supabase.test/functions/v1/bloudia-provider-chat", {
    method: "POST",
    headers: {
      Authorization: "Bearer internal-service-role-token",
      "Content-Type": "application/json",
      "x-bloudia-api-user": userId,
      "x-bloudia-api-timestamp": timestamp,
      "x-bloudia-api-request": requestId,
      "x-bloudia-api-signature": options.signature ?? signature,
    },
    body: JSON.stringify(body),
  });
}

test("internal API context requires a valid short-lived HMAC signature", async () => {
  const serviceSecret = "service-role-hmac-test-secret";
  setSecrets({ SUPABASE_SERVICE_ROLE_KEY: serviceSecret });
  const invalid = await handler(await makeInternalRequest({ action: "provider-status" }, {
    secret: serviceSecret,
    signature: "0".repeat(64),
  }));
  assert.equal(invalid.status, 401);

  const expired = await handler(await makeInternalRequest({ action: "provider-status" }, {
    secret: serviceSecret,
    timestamp: Date.now() - 60_000,
    requestId: "req-internal-hmac-expired",
  }));
  assert.equal(expired.status, 401);

  const valid = await handler(await makeInternalRequest({ action: "provider-status" }, {
    secret: serviceSecret,
    requestId: "req-internal-hmac-valid",
  }));
  assert.equal(valid.status, 200);
  assert.deepEqual(await valid.json(), { configured: false, providers: [], availableModels: [], invalidProviders: [], genericChatSelection: { mode: "unavailable", providers: [] } });
});

test("regular Chat receives only the authenticated user's opt-in persistent memory", async () => {
  setSecrets({
    GEMINI_API_KEY: "gemini-chat-test-key",
    SUPABASE_URL: "https://supabase.test",
    SUPABASE_SERVICE_ROLE_KEY: "service-role-test-key",
  });
  const response = await invoke(async (url, init) => {
    const parsed = new URL(String(url));
    if (parsed.hostname === "supabase.test") {
      assert.equal(new Headers(init.headers).get("accept-encoding"), "identity");
      if (parsed.pathname.endsWith("/bloudia_user_memory_settings")) {
        assert.equal(parsed.searchParams.get("user_id"), `eq.${testUserId}`);
        return Response.json([{ enabled: true }]);
      }
      if (parsed.pathname.endsWith("/bloudia_user_memories")) {
        assert.equal(parsed.searchParams.get("user_id"), `eq.${testUserId}`);
        return Response.json([
          {
            user_id: testUserId,
            category: "preference",
            content: "Prefere explicações com exemplos",
            consented_at: new Date().toISOString(),
            status: "active",
          },
          {
            user_id: "b0918201-1bc2-4def-8a34-14f1dc2b58a7",
            category: "project",
            content: "Memória de outra conta",
            consented_at: new Date().toISOString(),
            status: "active",
          },
        ]);
      }
      assert.fail(`Unexpected memory endpoint: ${parsed.pathname}`);
    }
    const payload = JSON.parse(init.body);
    assert.match(payload.messages[0].content, /Prefere explicações com exemplos/);
    assert.doesNotMatch(payload.messages[0].content, /Memória de outra conta/);
    return Response.json({ choices: [{ message: { content: "Resposta com contexto." } }] });
  }, {
    action: "provider-chat",
    messages: [{ role: "user", content: "Me explique este assunto." }],
  });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    reply: "Resposta com contexto.",
    providerUsed: "gemini",
  });
});


test("provider retries without optional usage metadata when the provider rejects stream_options", async () => {
  setSecrets({ GROQ_API_KEY: "groq-usage-fallback-test-key" });
  let calls = 0;
  const response = await invoke(async (_url, init) => {
    calls += 1;
    const payload = JSON.parse(init.body);
    if (calls === 1) {
      assert.deepEqual(payload.stream_options, { include_usage: true });
      return Response.json({ error: { message: "stream_options include_usage is unsupported" } }, { status: 400 });
    }
    assert.equal(Object.hasOwn(payload, "stream_options"), false);
    return stream("Resposta sem metadados de uso.");
  }, {
    action: "provider-chat",
    captureUsage: true,
    prompt: "Teste de compatibilidade.",
  });

  assert.equal(calls, 2);
  assert.equal(response.status, 200);
  assert.match(await response.text(), /Resposta sem metadados de uso/);
});


test("provider completion finish reasons are forwarded only as private normalized metadata", async () => {
  setSecrets({ GROQ_API_KEY: "groq-finish-reason-test-key" });
  const response = await invoke(async () => new Response([
    `data: ${JSON.stringify({ choices: [{ delta: { content: "Resposta." }, finish_reason: "length" }] })}\n\n`,
    "data: [DONE]\n\n",
  ].join(""), { headers: { "Content-Type": "text/event-stream; charset=utf-8" } }), {
    action: "provider-chat",
    prompt: "Teste finish_reason.",
  });
  assert.equal(response.status, 200);
  const body = await response.text();
  assert.match(body, /event: bloudia-finish/);
  assert.match(body, /"finish_reason":"length"/);
  assert.doesNotMatch(body, /groq|llama/i);
});


test("requested output token limits map to supported provider parameters", async () => {
  setSecrets({ NVIDIA_API_KEY: "nvidia-output-limit-test-key" });
  let requestPayload;
  const response = await invoke(async (_url, init) => {
    requestPayload = JSON.parse(init.body);
    return stream("Resposta limitada.");
  }, {
    action: "provider-chat",
    prompt: "Responda em uma frase.",
    maxOutputTokens: 512,
  });
  assert.equal(response.status, 200);
  assert.equal(requestPayload.max_tokens, 512);
});

test("Gemini is skipped when a strict output token limit is requested", async () => {
  setSecrets({ GEMINI_API_KEY: "gemini-output-limit-test-key" });
  let calls = 0;
  const response = await invoke(async () => { calls += 1; return Response.json({}); }, {
    action: "provider-chat",
    prompt: "Responda.",
    maxOutputTokens: 256,
  });
  assert.equal(response.status, 503);
  assert.equal(calls, 0);
  assert.equal((await response.json()).error.code, "OUTPUT_LIMIT_UNAVAILABLE");
});


test("Groq receives the requested output cap using its completion-token parameter", async () => {
  setSecrets({ GROQ_API_KEY: "groq-output-limit-test-key" });
  let requestPayload;
  const response = await invoke(async (_url, init) => {
    requestPayload = JSON.parse(init.body);
    return stream("Resposta limitada.");
  }, {
    action: "provider-chat",
    prompt: "Responda em uma frase.",
    maxOutputTokens: 384,
  });
  assert.equal(response.status, 200);
  assert.equal(requestPayload.max_completion_tokens, 384);
  assert.equal(Object.hasOwn(requestPayload, "max_tokens"), false);
});
