import test from "node:test";
import assert from "node:assert/strict";

let handler;
const key = "arena-integration-mock-secret";
const secrets = new Map([["ARENA_API_KEY", key]]);
const userId = "6f9619ff-8b86-4d11-b42d-00c04fc964ff";
globalThis.Deno = {
  env: { get: (name) => secrets.get(name) },
  serve: (callback) => { handler = callback; },
};
await import("../supabase/functions/bloudia-provider-chat/index.ts");

function request(body) {
  const payload = Buffer.from(JSON.stringify({ sub: userId, exp: Math.floor(Date.now() / 1000) + 3600 })).toString("base64url");
  return new Request("https://supabase.test/functions/v1/bloudia-provider-chat", {
    method: "POST",
    headers: { Authorization: `Bearer header.${payload}.signature`, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

const modelResponse = () => Response.json({ data: [{ id: "test-arena/model-a", owned_by: "arena-mock" }] });
const completionResponse = (extraHeaders = {}) => new Response([
  `data: ${JSON.stringify({ choices: [{ delta: { content: "mock Arena reply" } }] })}\n\n`,
  "data: [DONE]\n\n",
].join(""), { headers: { "Content-Type": "text/event-stream", ...extraHeaders } });

test("provider status reports configured Arena without exposing its credential", async () => {
  const response = await handler(request({ action: "provider-status" }));
  const text = await response.text();
  assert.equal(response.status, 200);
  assert.match(text, /"arena"/);
  assert.doesNotMatch(text, new RegExp(key));
});

test("explicit Arena chat selection validates the discovered id and returns sanitized SSE with router metadata", async () => {
  const originalFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, init) => {
    calls.push({ url: String(url), init });
    if (String(url).endsWith("/models")) return modelResponse();
    return completionResponse({ "X-Arena-Routing-Mode": "router" });
  };
  try {
    const response = await handler(request({
      action: "provider-chat",
      arenaModel: "test-arena/model-a",
      messages: [{ role: "user", content: "mock prompt" }],
      captureUsage: true,
    }));
    const body = await response.text();
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("X-Bloudia-Provider"), "arena");
    assert.equal(response.headers.get("X-Arena-Routing-Mode"), "router");
    assert.match(body, /mock Arena reply/);
    assert.equal(calls[0].url.endsWith("/models"), true);
    assert.equal(JSON.parse(calls[1].init.body).model, "test-arena/model-a");
    assert.doesNotMatch(body, new RegExp(key));
  } finally { globalThis.fetch = originalFetch; }
});

test("Arena router request keeps arena-auto separate from arena-router response label", async () => {
  const originalFetch = globalThis.fetch;
  let upstreamBody;
  globalThis.fetch = async (url, init) => {
    if (String(url).endsWith("/models")) throw new Error("router path must not discover/select a specific model");
    upstreamBody = JSON.parse(init.body);
    return new Response(`data: ${JSON.stringify({ model: "arena-router", choices: [{ delta: { content: "routed response" } }] })}\n\ndata: [DONE]\n\n`, { headers: { "Content-Type": "text/event-stream" } });
  };
  try {
    const response = await handler(request({
      action: "provider-chat",
      arenaModel: "arena-auto",
      messages: [{ role: "user", content: "mock prompt" }],
    }));
    assert.equal(response.headers.get("X-Arena-Routing-Mode"), "router");
    assert.match(await response.text(), /bloudia-routing.*arena-router/s);
    assert.equal(upstreamBody.model, "arena-auto");
    assert.notEqual(upstreamBody.model, "arena-router");
  } finally { globalThis.fetch = originalFetch; }
});

test("JSON completion labels arena-router as a router instead of a specific model", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url) => String(url).endsWith("/models")
    ? modelResponse()
    : Response.json({
      model: "arena-router",
      choices: [{ message: { content: "json routed response" } }],
    });
  try {
    const response = await handler(request({
      action: "provider-chat",
      arenaModel: "test-arena/model-a",
      messages: [{ role: "user", content: "mock prompt" }],
    }));
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("X-Arena-Routing-Mode"), "router");
    assert.equal((await response.json()).reply, "json routed response");
  } finally { globalThis.fetch = originalFetch; }
});

test("Arena 429 handling sanitizes the error and provides a normalized Retry-After", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(key, { status: 429, headers: { "Retry-After": "12" } });
  try {
    const response = await handler(request({
      action: "provider-chat",
      arenaModel: "arena-auto",
      messages: [{ role: "user", content: "mock prompt" }],
    }));
    const text = await response.text();
    assert.equal(response.status, 429);
    assert.equal(response.headers.get("Retry-After"), "12");
    assert.doesNotMatch(text, new RegExp(key));
    assert.match(text, /arena_rate_limited/);
  } finally { globalThis.fetch = originalFetch; }
});

test("generic chat selects arena-auto when Arena is the only configured provider and discovery is unavailable", async () => {
  const originalFetch = globalThis.fetch;
  const originalArenaKey = secrets.get("ARENA_API_KEY");
  secrets.set("ARENA_API_KEY", "arena-router-only-test-key");
  let completionModel;
  globalThis.fetch = async (_url, init) => {
    completionModel = JSON.parse(init.body).model;
    return completionResponse();
  };
  try {
    const status = await (await handler(request({ action: "provider-status" }))).json();
    assert.deepEqual(status.genericChatSelection, { mode: "arena-router", model: "arena-auto" });
    const response = await handler(request({ action: "provider-chat", messages: [{ role: "user", content: "mock" }] }));
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("X-Bloudia-Provider"), "arena");
    assert.equal(completionModel, "arena-auto");
  } finally {
    if (originalArenaKey === undefined) secrets.delete("ARENA_API_KEY");
    else secrets.set("ARENA_API_KEY", originalArenaKey);
    globalThis.fetch = originalFetch;
  }
});

test("generic chat preserves Groq routing when Arena discovery is unavailable", async () => {
  const originalFetch = globalThis.fetch;
  const originalArenaKey = secrets.get("ARENA_API_KEY");
  secrets.set("ARENA_API_KEY", "arena-discovery-unavailable-test-key");
  secrets.set("GROQ_API_KEY", "configured-groq-test-key");
  let requestedUrl = "";
  globalThis.fetch = async (url) => {
    requestedUrl = String(url);
    return completionResponse();
  };
  try {
    const status = await (await handler(request({ action: "provider-status" }))).json();
    assert.deepEqual(status.genericChatSelection, { mode: "bloudia-unified-router", providers: ["groq"], models: 1 });
    const response = await handler(request({ action: "provider-chat", messages: [{ role: "user", content: "mock" }] }));
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("X-Bloudia-Provider"), "groq");
    assert.match(requestedUrl, /api\.groq\.com/);
  } finally {
    if (originalArenaKey === undefined) secrets.delete("ARENA_API_KEY");
    else secrets.set("ARENA_API_KEY", originalArenaKey);
    secrets.delete("GROQ_API_KEY");
    globalThis.fetch = originalFetch;
  }
});

test("unified automatic routing ranks discovered Arena models and falls back to Groq once", async () => {
  const originalFetch = globalThis.fetch;
  const originalArenaKey = secrets.get("ARENA_API_KEY");
  const originalGroqKey = secrets.get("GROQ_API_KEY");
  const arenaKey = "arena-unified-routing-test-key";
  secrets.set("ARENA_API_KEY", arenaKey);
  secrets.set("GROQ_API_KEY", "groq-unified-fallback-test-key");
  const calls = [];
  globalThis.fetch = async (url, init) => {
    const address = String(url);
    calls.push({ url: address, body: init?.body ? JSON.parse(init.body) : null });
    if (address.endsWith("/models")) return Response.json({ data: [
      { id: "test-arena/gemini-flash-lite", name: "Gemini Flash Lite" },
      { id: "test-arena/claude-sonnet", name: "Claude Sonnet 4" },
    ] });
    if (address === "https://api.arena.ai/v1/chat/completions" && calls.at(-1).body.model === "test-arena/claude-sonnet") {
      return new Response("unavailable", { status: 503 });
    }
    return completionResponse();
  };
  try {
    const simple = await handler(request({ action: "provider-chat", messages: [{ role: "user", content: "Oi, bom dia!" }] }));
    assert.equal(simple.status, 200);
    assert.equal(simple.headers.get("X-Bloudia-Provider"), "arena");
    assert.equal(simple.headers.get("X-Bloudia-Model"), "test-arena/gemini-flash-lite");

    calls.length = 0;
    const complex = await handler(request({ action: "provider-chat", messages: [{ role: "user", content: "Analise detalhadamente esta arquitetura." }] }));
    assert.equal(complex.status, 200);
    assert.equal(complex.headers.get("X-Bloudia-Provider"), "groq");
    assert.deepEqual(calls.filter(({ url }) => url.includes("/chat/completions")).map(({ url, body }) => [new URL(url).host, body.model]), [
      ["api.arena.ai", "test-arena/claude-sonnet"],
      ["api.groq.com", "llama-3.3-70b-versatile"],
    ]);
  } finally {
    if (originalArenaKey === undefined) secrets.delete("ARENA_API_KEY");
    else secrets.set("ARENA_API_KEY", originalArenaKey);
    if (originalGroqKey === undefined) secrets.delete("GROQ_API_KEY");
    else secrets.set("GROQ_API_KEY", originalGroqKey);
    globalThis.fetch = originalFetch;
  }
});

test("automatic Arena fallback tries distinct ranked models at most once", async () => {
  const originalFetch = globalThis.fetch;
  const originalArenaKey = secrets.get("ARENA_API_KEY");
  secrets.set("ARENA_API_KEY", "arena-model-fallback-test-key");
  const attemptedModels = [];
  globalThis.fetch = async (url, init) => {
    if (String(url).endsWith("/models")) return Response.json({ data: [
      { id: "test-arena/claude-sonnet", name: "Claude Sonnet 4" },
      { id: "test-arena/claude-opus", name: "Claude Opus 4" },
    ] });
    const model = JSON.parse(init.body).model;
    attemptedModels.push(model);
    if (model === "test-arena/claude-opus") return new Response("unavailable", { status: 404 });
    return completionResponse();
  };
  try {
    const response = await handler(request({
      action: "provider-chat",
      messages: [{ role: "user", content: "Analise detalhadamente esta arquitetura." }],
    }));
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("X-Bloudia-Provider"), "arena");
    assert.equal(response.headers.get("X-Bloudia-Model"), "test-arena/claude-sonnet");
    assert.deepEqual(attemptedModels, ["test-arena/claude-opus", "test-arena/claude-sonnet"]);
  } finally {
    if (originalArenaKey === undefined) secrets.delete("ARENA_API_KEY");
    else secrets.set("ARENA_API_KEY", originalArenaKey);
    globalThis.fetch = originalFetch;
  }
});

test("Arena chat rejects invalid routing controls before contacting the provider", async () => {
  const originalFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => { calls += 1; return completionResponse(); };
  try {
    const invalidTopP = await handler(request({
      action: "provider-chat",
      arenaModel: "arena-auto",
      topP: 2,
      messages: [{ role: "user", content: "mock" }],
    }));
    assert.equal(invalidTopP.status, 400);
    assert.match((await invalidTopP.json()).error.code, /INVALID_TOP_P/);
    const invalidStop = await handler(request({
      action: "provider-chat",
      arenaModel: "arena-auto",
      stop: ["ok", 7],
      messages: [{ role: "user", content: "mock" }],
    }));
    assert.equal(invalidStop.status, 400);
    assert.match((await invalidStop.json()).error.code, /INVALID_STOP/);
    assert.equal(calls, 0);
  } finally { globalThis.fetch = originalFetch; }
});

test("Arena-only generic chat reports a sanitized normalized error when Arena is unavailable", async () => {
  const originalFetch = globalThis.fetch;
  const originalArenaKey = secrets.get("ARENA_API_KEY");
  secrets.set("ARENA_API_KEY", "arena-upstream-failure-test-key");
  globalThis.fetch = async () => new Response(`private ${key}`, { status: 500 });
  try {
    const response = await handler(request({ action: "provider-chat", messages: [{ role: "user", content: "mock" }] }));
    const body = await response.text();
    assert.equal(response.status, 502);
    assert.match(body, /arena_upstream_unavailable/);
    assert.doesNotMatch(body, new RegExp(key));
    assert.doesNotMatch(body, /private/);
  } finally {
    if (originalArenaKey === undefined) secrets.delete("ARENA_API_KEY");
    else secrets.set("ARENA_API_KEY", originalArenaKey);
    globalThis.fetch = originalFetch;
  }
});

test("NightRouter provider status returns its live catalogue without exposing the shared key", async () => {
  const originalFetch = globalThis.fetch;
  const apiKey = "nightrouter-status-key-secret";
  secrets.set("BLOUDIA_API_KEY", apiKey);
  globalThis.fetch = async (url, init) => {
    assert.equal(String(url), "https://api.nightrouter.ai/v1/models");
    assert.equal(init.headers.Authorization, `Bearer ${apiKey}`);
    return Response.json({ data: [
      { id: "anthropic/claude-fable-5", name: "Claude Fable 5", owned_by: "Anthropic" },
      { id: "gpt-next-mini", name: "GPT Next Mini", owned_by: "OpenAI" },
    ] });
  };
  try {
    const response = await handler(request({ action: "provider-status" }));
    const text = await response.text();
    const payload = JSON.parse(text);
    assert.equal(response.status, 200);
    assert.ok(payload.providers.includes("nightrouter"));
    assert.deepEqual(payload.availableModels.filter((model) => model.providerId === "nightrouter").map((model) => model.id), [
      "anthropic/claude-fable-5",
      "gpt-next-mini",
    ]);
    assert.doesNotMatch(text, new RegExp(apiKey));
  } finally {
    secrets.delete("BLOUDIA_API_KEY");
    globalThis.fetch = originalFetch;
  }
});

test("NightRouter-selected model routes through the shared backend key and returns a safe stream", async () => {
  const originalFetch = globalThis.fetch;
  const apiKey = "nightrouter-chat-key-secret";
  const calls = [];
  secrets.set("BLOUDIA_API_KEY", apiKey);
  globalThis.fetch = async (url, init) => {
    calls.push({ url: String(url), init });
    if (String(url).endsWith("/models")) {
      return Response.json({ data: [{ id: "anthropic/claude-fable-5", name: "Claude Fable 5" }] });
    }
    return completionResponse();
  };
  try {
    const response = await handler(request({
      action: "provider-chat",
      modelId: "anthropic/claude-fable-5",
      messages: [{ role: "user", content: "mock" }],
    }));
    const body = await response.text();
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("X-Bloudia-Provider"), "nightrouter");
    assert.match(body, /mock Arena reply/);
    assert.equal(calls[1].url, "https://api.nightrouter.ai/v1/chat/completions");
    assert.equal(calls[1].init.headers.Authorization, `Bearer ${apiKey}`);
    assert.equal(JSON.parse(calls[1].init.body).model, "anthropic/claude-fable-5");
    assert.doesNotMatch(body, new RegExp(apiKey));
  } finally {
    secrets.delete("BLOUDIA_API_KEY");
    globalThis.fetch = originalFetch;
  }
});

test("NightRouter automatically chooses a model suited to the task while keeping other providers as fallbacks", async () => {
  const originalFetch = globalThis.fetch;
  const apiKey = "nightrouter-auto-key-secret";
  const calls = [];
  secrets.set("BLOUDIA_API_KEY", apiKey);
  secrets.delete("ARENA_API_KEY");
  globalThis.fetch = async (url, init) => {
    calls.push({ url: String(url), init });
    if (String(url).endsWith("/models")) return Response.json({ data: [{ id: "gpt-next-mini" }] });
    return completionResponse();
  };
  try {
    const status = await (await handler(request({ action: "provider-status" }))).json();
    assert.deepEqual(status.genericChatSelection, { mode: "bloudia-unified-router", providers: ["nightrouter"], models: 1 });
    const response = await handler(request({ action: "provider-chat", messages: [{ role: "user", content: "mock" }] }));
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("X-Bloudia-Provider"), "nightrouter");
    assert.equal(response.headers.get("X-Bloudia-Model"), "gpt-next-mini");
    assert.equal(JSON.parse(calls.find((call) => call.url.endsWith("/chat/completions")).init.body).model, "gpt-next-mini");
  } finally {
    secrets.set("ARENA_API_KEY", key);
    secrets.delete("BLOUDIA_API_KEY");
    globalThis.fetch = originalFetch;
  }
});

test("NightRouter task routing picks a premium model for complex analysis and a lightweight model for a greeting", async () => {
  const originalFetch = globalThis.fetch;
  const apiKey = "nightrouter-task-routing-test-key";
  const requestedModels = [];
  secrets.set("BLOUDIA_API_KEY", apiKey);
  secrets.delete("ARENA_API_KEY");
  globalThis.fetch = async (url, init) => {
    if (String(url).endsWith("/models")) return Response.json({ data: [
      { id: "google/gemini-2.5-flash-lite", name: "Gemini 2.5 Flash-Lite" },
      { id: "anthropic/claude-sonnet-4", name: "Claude Sonnet 4" },
      { id: "openai/gpt-5-mini", name: "GPT-5 Mini" },
    ] });
    requestedModels.push(JSON.parse(init.body).model);
    return completionResponse();
  };
  try {
    const complex = await handler(request({
      action: "provider-chat",
      messages: [{ role: "user", content: "Analise estas opções, compare os riscos e monte um plano detalhado." }],
    }));
    assert.equal(complex.status, 200);
    assert.equal(complex.headers.get("X-Bloudia-Model"), "anthropic/claude-sonnet-4");

    const simple = await handler(request({ action: "provider-chat", messages: [{ role: "user", content: "Oi, bom dia!" }] }));
    assert.equal(simple.status, 200);
    assert.equal(simple.headers.get("X-Bloudia-Model"), "google/gemini-2.5-flash-lite");
    assert.deepEqual(requestedModels, ["anthropic/claude-sonnet-4", "google/gemini-2.5-flash-lite"]);
  } finally {
    secrets.set("ARENA_API_KEY", key);
    secrets.delete("BLOUDIA_API_KEY");
    globalThis.fetch = originalFetch;
  }
});

test("automatic NightRouter errors fall back to another configured Bloudia provider", async () => {
  const originalFetch = globalThis.fetch;
  const originalGroqKey = secrets.get("GROQ_API_KEY");
  secrets.set("BLOUDIA_API_KEY", "nightrouter-auto-fallback-key");
  secrets.set("GROQ_API_KEY", "configured-groq-fallback-key");
  secrets.delete("ARENA_API_KEY");
  const calls = [];
  globalThis.fetch = async (url, init) => {
    calls.push({ url: String(url), init });
    if (String(url).endsWith("/models")) return Response.json({ data: [{ id: "anthropic/claude-sonnet-4", name: "Claude Sonnet 4" }] });
    if (String(url).includes("api.nightrouter.ai/v1/chat/completions")) {
      return new Response("{}", { status: 429, headers: { "Retry-After": "2" } });
    }
    return completionResponse();
  };
  try {
    const response = await handler(request({ action: "provider-chat", messages: [{ role: "user", content: "Analise este problema." }] }));
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("X-Bloudia-Provider"), "groq");
    assert.equal(calls.some((call) => call.url.includes("api.nightrouter.ai/v1/chat/completions")), true, JSON.stringify(calls.map((call) => call.url)));
    assert.equal(calls.some((call) => call.url.includes("api.groq.com/openai/v1/chat/completions")), true, JSON.stringify(calls.map((call) => call.url)));
  } finally {
    secrets.set("ARENA_API_KEY", key);
    secrets.delete("BLOUDIA_API_KEY");
    if (originalGroqKey === undefined) secrets.delete("GROQ_API_KEY");
    else secrets.set("GROQ_API_KEY", originalGroqKey);
    globalThis.fetch = originalFetch;
  }
});
