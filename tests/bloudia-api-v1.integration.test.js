import test from "node:test";
import assert from "node:assert/strict";

let handler;
const secrets = new Map([
  ["SUPABASE_URL", "https://supabase.test"],
  ["SUPABASE_SERVICE_ROLE_KEY", "service-role-test-secret"],
]);
const originalFetch = globalThis.fetch;
const ownerId = "6f9619ff-8b86-4d11-b42d-00c04fc964ff";
const apiKeyId = "8b1a9953-c461-4d11-b42d-00c04fc964ff";
const apiKey = "bld_live_" + "a".repeat(64);

globalThis.Deno = {
  env: { get: (name) => secrets.get(name) },
  serve: (callback) => { handler = callback; },
};
await import("../supabase/functions/bloudia-api-v1/index.ts");
assert.equal(typeof handler, "function");

function sseResponse() {
  return new Response([
    `data: ${JSON.stringify({ choices: [{ delta: { content: "Resposta do Bloudia." } }] })}\n\n`,
    `event: bloudia-usage\ndata: ${JSON.stringify({ usage: { prompt_tokens: 11, completion_tokens: 7, total_tokens: 22 } })}\n\n`,
    `event: bloudia-finish\ndata: ${JSON.stringify({ finish_reason: "length" })}\n\n`,
    "data: [DONE]\n\n",
  ].join(""), { headers: { "Content-Type": "text/event-stream; charset=utf-8" } });
}

function mockFetch({ allowed = true, provider = sseResponse(), calls = [], registryState = { models: [], verifiedModelIds: new Set() } } = {}) {
  return async (input, init = {}) => {
    const url = new URL(String(input));
    calls.push({ url, init });
    if (url.pathname.endsWith("/rpc/bloudia_validate_api_key")) {
      return Response.json([{ user_id: ownerId, api_key_id: apiKeyId, rate_limit_per_minute: 30 }]);
    }
    if (url.pathname.endsWith("/rpc/bloudia_consume_api_rate_limit")) {
      return Response.json([{ allowed, remaining: allowed ? 29 : 0, reset_at: new Date(Date.now() + 60000).toISOString() }]);
    }
    if (url.pathname.endsWith("/functions/v1/bloudia-provider-chat")) return provider;
    if (url.pathname.endsWith("/bloudia_models")) return Response.json(registryState.models);
    if (url.pathname.endsWith("/bloudia_model_verifications")) {
      const modelId = url.searchParams.get("model_id")?.slice(3) ?? "";
      return Response.json(registryState.verifiedModelIds.has(modelId) ? [{ id: "verification-test" }] : []);
    }
    if (url.pathname.endsWith("/bloudia_api_usage")) return new Response(null, { status: 201 });
    throw new Error("Unexpected mocked fetch: " + url.pathname);
  };
}

async function invoke(body, options = {}) {
  const calls = options.calls ?? [];
  globalThis.fetch = mockFetch({ ...options, calls });
  try {
    const request = new Request("https://api.bloudia.test/v1/chat/completions", {
      method: "POST",
      headers: { Authorization: "Bearer " + apiKey, "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: options.signal,
    });
    return { response: await handler(request), calls };
  } finally {
    if (options.keepFetch !== true) globalThis.fetch = originalFetch;
  }
}

test("streaming Chat Completions keeps the public model alias and returns authoritative usage", async () => {
  const { response, calls } = await invoke({
    model: "bloudia",
    messages: [{ role: "user", content: "Olá" }],
    stream: true,
    stream_options: { include_usage: true },
  });
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type"), /text\/event-stream/i);
  const body = await response.text();
  assert.match(body, /"model":"bloudia"/);
  assert.match(body, /Resposta do Bloudia\./);
  assert.match(body, /"finish_reason":"length"/);
  assert.match(body, /"prompt_tokens":11/);
  assert.match(body, /"completion_tokens":7/);
  assert.match(body, /"total_tokens":22/);
  assert.doesNotMatch(body, /gemini|groq|nvidia/i);
  const providerCall = calls.find((call) => call.url.pathname.endsWith("/functions/v1/bloudia-provider-chat"));
  assert.ok(providerCall);
  assert.equal(JSON.parse(providerCall.init.body).captureUsage, true);
  const usageCall = calls.find((call) => call.url.pathname.endsWith("/bloudia_api_usage"));
  assert.ok(usageCall);
  const usage = JSON.parse(usageCall.init.body);
  assert.equal(usage.input_tokens, 11);
  assert.equal(usage.output_tokens, 7);
  assert.equal(usage.total_tokens, 22);
});

test("gateway rejects conflicting output-token aliases before consuming rate limit", async () => {
  const { response, calls } = await invoke({
    model: "bloudia",
    messages: [{ role: "user", content: "Olá" }],
    max_tokens: 100,
    max_completion_tokens: 100,
  });
  assert.equal(response.status, 400);
  assert.equal((await response.json()).error.code, "conflicting_parameters");
  assert.equal(calls.some((call) => call.url.pathname.endsWith("/rpc/bloudia_consume_api_rate_limit")), false);
  assert.equal(calls.some((call) => call.url.pathname.endsWith("/functions/v1/bloudia-provider-chat")), false);
});

test("gateway rejects null output-token limits instead of silently ignoring them", async () => {
  for (const body of [
    { max_tokens: null },
    { max_completion_tokens: null },
  ]) {
    const { response, calls } = await invoke({
      model: "bloudia",
      messages: [{ role: "user", content: "Olá" }],
      ...body,
    });
    assert.equal(response.status, 400);
    assert.equal((await response.json()).error.code, "invalid_max_tokens");
    assert.equal(calls.some((call) => call.url.pathname.endsWith("/rpc/bloudia_consume_api_rate_limit")), false);
  }
});

test("gateway enforces a denied per-key rate-limit decision", async () => {
  const { response, calls } = await invoke({
    model: "bloudia",
    messages: [{ role: "user", content: "Olá" }],
  }, { allowed: false });
  assert.equal(response.status, 429);
  assert.equal((await response.json()).error.code, "rate_limit_exceeded");
  assert.equal(calls.some((call) => call.url.pathname.endsWith("/functions/v1/bloudia-provider-chat")), false);
});

test("gateway rejects unsupported OpenAI parameters instead of silently ignoring them", async () => {
  const { response, calls } = await invoke({
    model: "bloudia",
    messages: [{ role: "user", content: "Olá" }],
    tools: [{ type: "function", function: { name: "demo", parameters: { type: "object" } } }],
  });
  assert.equal(response.status, 400);
  assert.equal((await response.json()).error.code, "unsupported_parameter");
  assert.equal(calls.some((call) => call.url.pathname.endsWith("/rpc/bloudia_consume_api_rate_limit")), false);
});

test("gateway rejects non-boolean stream values", async () => {
  const { response, calls } = await invoke({
    model: "bloudia",
    messages: [{ role: "user", content: "Olá" }],
    stream: "true",
  });
  assert.equal(response.status, 400);
  assert.equal((await response.json()).error.code, "invalid_stream");
  assert.equal(calls.some((call) => call.url.pathname.endsWith("/rpc/bloudia_consume_api_rate_limit")), false);
});

test("gateway rejects unsupported stream options instead of silently ignoring them", async () => {
  const { response, calls } = await invoke({
    model: "bloudia",
    messages: [{ role: "user", content: "Olá" }],
    stream: true,
    stream_options: { include_obfuscation: true },
  });
  assert.equal(response.status, 400);
  assert.equal((await response.json()).error.code, "invalid_stream_options");
  assert.equal(calls.some((call) => call.url.pathname.endsWith("/rpc/bloudia_consume_api_rate_limit")), false);
});

test("gateway requires stream_options to accompany stream mode", async () => {
  const { response, calls } = await invoke({
    model: "bloudia",
    messages: [{ role: "user", content: "Olá" }],
    stream_options: { include_usage: true },
  });
  assert.equal(response.status, 400);
  assert.equal((await response.json()).error.code, "invalid_stream_options");
  assert.equal(calls.some((call) => call.url.pathname.endsWith("/rpc/bloudia_consume_api_rate_limit")), false);
});

test("models catalogue exposes the router only when a configured integration has a recent passing verification", async () => {
  const calls = [];
  const registryState = { models: [], verifiedModelIds: new Set() };
  globalThis.fetch = mockFetch({ calls, registryState });
  const request = new Request("https://api.bloudia.test/v1/models", {
    headers: { Authorization: "Bearer " + apiKey },
  });
  try {
    secrets.set("GEMINI_API_KEY", "configured-test-provider-secret");
    const registeredOnly = await handler(request.clone());
    assert.equal(registeredOnly.status, 200);
    assert.deepEqual((await registeredOnly.json()).data, []);
    registryState.models.push({ id: "gemini/test-model", provider_id: "gemini" });
    const unverified = await handler(request.clone());
    assert.equal(unverified.status, 200);
    assert.deepEqual((await unverified.json()).data, []);
    registryState.verifiedModelIds.add("gemini/test-model");
    const verified = await handler(request);
    assert.equal(verified.status, 200);
    assert.deepEqual((await verified.json()).data.map((model) => model.id), ["bloudia"]);
    const verificationQuery = calls.find((call) => call.url.pathname.endsWith("/bloudia_model_verifications"));
    assert.equal(verificationQuery.url.searchParams.get("method"), "in.(provider_smoke_test,deployment_health)");
  } finally {
    secrets.delete("GEMINI_API_KEY");
    globalThis.fetch = originalFetch;
  }
});


test("non-streaming Chat Completions preserves usage and normalized finish reason", async () => {
  const { response, calls } = await invoke({
    model: "bloudia",
    messages: [{ role: "user", content: "Resuma." }],
  });
  assert.equal(response.status, 200);
  const payload = await response.json();
  assert.equal(payload.model, "bloudia");
  assert.equal(payload.choices[0].finish_reason, "length");
  assert.deepEqual(payload.usage, {
    prompt_tokens: 11,
    completion_tokens: 7,
    total_tokens: 22,
  });
  const usageCall = calls.find((call) => call.url.pathname.endsWith("/bloudia_api_usage"));
  assert.ok(usageCall);
  assert.equal(JSON.parse(usageCall.init.body).total_tokens, 22);
});



test("an in-flight streaming request aborts its upstream reader and records cancellation", async () => {
  const controller = new AbortController();
  const stalledProvider = new Response(new ReadableStream({
    start() { /* mantém a leitura pendente até o cancelamento */ },
  }), { headers: { "Content-Type": "text/event-stream; charset=utf-8" } });
  const { response, calls } = await invoke({
    model: "bloudia",
    messages: [{ role: "user", content: "Pode cancelar." }],
    stream: true,
  }, { signal: controller.signal, provider: stalledProvider, keepFetch: true });

  try {
    assert.equal(response.status, 200);
    controller.abort();
    const body = await response.text();
    assert.match(body, /"role":"assistant"/);
    const usageCall = calls.find((call) => call.url.pathname.endsWith("/bloudia_api_usage"));
    assert.ok(usageCall);
    assert.equal(JSON.parse(usageCall.init.body).status_code, 499);
    assert.equal(JSON.parse(usageCall.init.body).input_tokens, null);
    assert.equal(JSON.parse(usageCall.init.body).output_tokens, null);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("max_completion_tokens is normalized and forwarded to the internal Core adapter", async () => {
  const { response, calls } = await invoke({
    model: "bloudia",
    messages: [{ role: "user", content: "Responda em uma frase." }],
    max_completion_tokens: 256,
  });
  assert.equal(response.status, 200);
  const providerCall = calls.find((call) => call.url.pathname.endsWith("/functions/v1/bloudia-provider-chat"));
  assert.ok(providerCall);
  assert.equal(JSON.parse(providerCall.init.body).maxOutputTokens, 256);
});
