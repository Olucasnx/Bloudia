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

test("Kimi reads KIMI_API_KEY and uses the NVIDIA-hosted OpenAI-compatible endpoint", async () => {
  const kimiKey = "nvidia-test-key-server-only";
  setSecrets({ KIMI_API_KEY: kimiKey });
  const response = await invoke(async (url, init) => {
    assert.equal(String(url), "https://integrate.api.nvidia.com/v1/chat/completions");
    assert.equal(new Headers(init.headers).get("authorization"), `Bearer ${kimiKey}`);
    const payload = JSON.parse(init.body);
    assert.equal(payload.model, "moonshotai/kimi-k3.1-pro");
    assert.equal(payload.stream, true);
    assert.equal(payload.temperature, 0.4);
    assert.deepEqual(payload.messages.slice(1), [{ role: "user", content: "Teste Kimi." }]);
    return stream("Resposta Kimi.");
  }, { action: "provider-chat", prompt: "Teste Kimi.", temperature: 0.4 });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("x-bloudia-provider"), "kimi");
  const body = await response.text();
  assert.match(body, /Resposta Kimi/);
  assert.equal(body.includes(kimiKey), false);
});

test("Claude uses the native Anthropic Messages API and normalizes text streaming", async () => {
  const claudeKey = "anthropic-test-key-server-only";
  setSecrets({ CLAUDE_API_KEY: claudeKey });
  const response = await invoke(async (url, init) => {
    assert.equal(String(url), "https://api.anthropic.com/v1/messages");
    const headers = new Headers(init.headers);
    assert.equal(headers.get("x-api-key"), claudeKey);
    assert.equal(headers.get("anthropic-version"), "2026-10-21");
    const payload = JSON.parse(init.body);
    assert.equal(payload.model, "claude-sonnet-5-5");
    assert.equal(payload.max_tokens, 4096);
    assert.equal(payload.stream, true);
    assert.match(payload.system, /português brasileiro/i);
    assert.deepEqual(payload.messages, [{ role: "user", content: "Teste Claude." }]);
    return new Response([
      'event: message_start\ndata: {"type":"message_start","message":{"usage":{"input_tokens":7,"output_tokens":0}}}\n\n',
      'event: content_block_start\ndata: {"type":"content_block_start","index":0,"content_block":{"type":"text","text":""}}\n\n',
      'event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"Resposta Claude."}}\n\n',
      'event: message_stop\ndata: {"type":"message_stop"}\n\n',
    ].join(""), { headers: { "Content-Type": "text/event-stream; charset=utf-8" } });
  }, { action: "provider-chat", prompt: "Teste Claude." });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("x-bloudia-provider"), "claude");
  const body = await response.text();
  assert.match(body, /Resposta Claude/);
  assert.doesNotMatch(body, /anthropic-test-key-server-only/);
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

test("all upstream failures return safe diagnostics without leaking credentials or provider details", async () => {
  const keys = {
    GROQ_API_KEY: "groq-secret-for-test",
    GEMINI_API_KEY: "gemini-secret-for-test",
  };
  setSecrets(keys);
  const attempted = [];
  const response = await invoke(async (url) => {
    attempted.push(String(url));
    return Response.json({ error: { message: "private upstream detail" } }, { status: 429 });
  }, { action: "provider-chat", prompt: "Responda." });
  const payload = await response.json();

  assert.equal(response.status, 502);
  assert.deepEqual(attempted, [
    "https://api.groq.com/openai/v1/chat/completions",
    "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions",
  ]);
  assert.deepEqual(payload.error.attemptedProviders, ["groq", "gemini"]);
  assert.match(payload.error.message, /atingiram seus limites/i);
  for (const key of Object.values(keys)) assert.equal(JSON.stringify(payload).includes(key), false);
  assert.equal(JSON.stringify(payload).includes("private upstream detail"), false);
});

test("the status action reports only provider names and chat reports missing Supabase secrets", async () => {
  setSecrets({});
  let calls = 0;
  const noNetwork = async () => { calls += 1; return Response.json({}); };

  const status = await invoke(noNetwork, { action: "provider-status" });
  assert.equal(status.status, 200);
  assert.deepEqual(await status.json(), { configured: false, providers: [], invalidProviders: [] });

  const missing = await invoke(noNetwork, { action: "provider-chat", prompt: "Oi" });
  assert.equal(missing.status, 503);
  assert.match((await missing.json()).error.message, /secrets das Edge Functions do Supabase/i);
  assert.equal(calls, 0);
});

test("the provider route validates the user and messages before making external requests", async () => {
  setSecrets({ GROQ_API_KEY: "groq-test-key" });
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
  assert.deepEqual(await valid.json(), { configured: false, providers: [], invalidProviders: [] });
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


test("Kimi receives the requested output token limit using max_tokens", async () => {
  setSecrets({ KIMI_API_KEY: "nvidia-output-limit-test-key" });
  let requestPayload;
  const response = await invoke(async (url, init) => {
    assert.equal(String(url), "https://integrate.api.nvidia.com/v1/chat/completions");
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


test("NightRouter catalog and explicit model routing use BLOUDIA_API_KEY without fallback", async () => {
  const nightRouterKey = "night-router-test-key-server-only";
  const calls = [];
  setSecrets({ BLOUDIA_API_KEY: nightRouterKey });

  const catalogResponse = await invoke(async (url, init) => {
    calls.push({ url: String(url), method: init.method ?? "GET" });
    assert.equal(String(url), "https://api.nightrouter.ai/v1/models");
    assert.equal(new Headers(init.headers).get("authorization"), "Bearer " + nightRouterKey);
    return Response.json({
      object: "list",
      data: [
        { id: "claude-sonnet-5", name: "Claude Sonnet 5", owned_by: "Anthropic", api: "OpenAI Chat" },
        { id: "gpt-5-mini", name: "GPT-5 mini", owned_by: "OpenAI", api: "OpenAI Chat" },
        { id: "happyhorse-video", name: "Video model", type: "video", owned_by: "Other" },
      ],
    });
  }, { action: "provider-models" });

  assert.equal(catalogResponse.status, 200);
  const catalog = await catalogResponse.json();
  assert.deepEqual(catalog.models.map((model) => model.id), ["claude-sonnet-5", "gpt-5-mini"]);

  const chatResponse = await invoke(async (url, init) => {
    calls.push({ url: String(url), method: init.method ?? "GET" });
    assert.equal(String(url), "https://api.nightrouter.ai/v1/chat/completions");
    assert.equal(new Headers(init.headers).get("authorization"), "Bearer " + nightRouterKey);
    const payload = JSON.parse(init.body);
    assert.equal(payload.model, "claude-sonnet-5");
    assert.equal(payload.stream, true);
    assert.deepEqual(payload.messages.slice(1), [{ role: "user", content: "Responda pelo modelo escolhido." }]);
    return stream("Resposta NightRouter.");
  }, {
    action: "provider-chat",
    model: "claude-sonnet-5",
    prompt: "Responda pelo modelo escolhido.",
  });

  assert.equal(chatResponse.status, 200);
  assert.equal(chatResponse.headers.get("x-bloudia-provider"), "nightrouter");
  assert.match(await chatResponse.text(), /Resposta NightRouter/);
  assert.deepEqual(calls, [
    { url: "https://api.nightrouter.ai/v1/models", method: "GET" },
    { url: "https://api.nightrouter.ai/v1/chat/completions", method: "POST" },
  ]);
  assert.equal(JSON.stringify(catalog).includes(nightRouterKey), false);
});

test("NightRouter rejects unlisted model IDs and does not silently fall back", async () => {
  setSecrets({ BLOUDIA_API_KEY: "night-router-test-key-server-only" });
  let chatCalls = 0;
  const response = await invoke(async () => {
    chatCalls += 1;
    return Response.json({ data: [{ id: "gpt-5-mini", name: "GPT-5 mini", api: "OpenAI Chat" }] });
  }, {
    action: "provider-chat",
    model: "not-in-catalog",
    prompt: "Não deve ser enviado.",
  });
  assert.equal(response.status, 400);
  assert.equal((await response.json()).error.code, "MODEL_NOT_AVAILABLE");
  assert.equal(chatCalls, 0);
});
