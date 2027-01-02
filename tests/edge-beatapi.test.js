import assert from "node:assert/strict";
import test from "node:test";

let handler;
const secrets = new Map();
const originalFetch = globalThis.fetch;
globalThis.Deno = {
  env: { get: (name) => secrets.get(name) },
  serve: (callback) => { handler = callback; },
};
await import("../supabase/functions/bloudia-provider-chat/index.ts");

const userId = "6f9619ff-8b86-4d11-b42d-00c04fc964ff";
const testKey = "beatapi-edge-mock-secret-value";

function setSecrets(values = {}) {
  secrets.clear();
  for (const [name, value] of Object.entries(values)) secrets.set(name, value);
}

function request(body) {
  const payload = Buffer.from(JSON.stringify({ sub: userId, exp: Math.floor(Date.now() / 1000) + 3600 })).toString("base64url");
  return new Request("https://supabase.test/functions/v1/bloudia-provider-chat", {
    method: "POST",
    headers: {
      Authorization: `Bearer header.${payload}.signature`,
      "Content-Type": "application/json",
      "X-Client-Info": "bloudia-web; request-id=beatapi-test-1",
    },
    body: JSON.stringify(body),
  });
}

async function invoke(mockFetch, body) {
  globalThis.fetch = mockFetch;
  try { return await handler(request(body)); }
  finally { globalThis.fetch = originalFetch; }
}

function textModelCatalog() {
  return Response.json({ data: [{ id: "claude-4.5-sonnet", name: "Claude 4.5 Sonnet", provider: "Anthropic" }] });
}

function mediaModelCatalog() {
  return Response.json({ data: { object: "list", data: [{
    id: "nano-banana-2",
    name: "Nano Banana 2",
    media_type: "image",
    input_modes: ["text", "image"],
    input_schema: {
      type: "object",
      required: ["model", "prompt"],
      properties: { model: { type: "string" }, prompt: { type: "string" }, resolution: { type: "string", enum: ["1K", "2K"] } },
    },
  }] } });
}

test("provider status accepts the configured BEATAPI_API_KEY alias without exposing it", async () => {
  setSecrets({ BEATAPI_API_KEY: testKey });
  const response = await invoke(async (url, init) => {
    assert.equal(String(url), "https://direct.beatapi.io/v1/models");
    assert.equal(init.headers.Authorization, `Bearer ${testKey}`);
    return textModelCatalog();
  }, { action: "provider-status" });
  assert.equal(response.status, 200);
  const payload = await response.json();
  assert.deepEqual(payload.providers, ["beatapi"]);
  assert.deepEqual(payload.availableModels, [{ id: "claude-4.5-sonnet", displayName: "Claude 4.5 Sonnet", providerId: "beatapi", providerName: "Anthropic" }]);
  assert.deepEqual(payload.genericChatSelection, { mode: "bloudia-unified-router", providers: ["beatapi"], models: 1 });
  assert.equal(JSON.stringify(payload).includes(testKey), false);
});

test("explicit BeatAPI text selection is revalidated and chat stays server-side", async () => {
  setSecrets({ BEAT_API_KEY: testKey });
  const calls = [];
  const response = await invoke(async (url, init) => {
    calls.push(String(url));
    assert.equal(init.headers.Authorization, `Bearer ${testKey}`);
    if (String(url) === "https://direct.beatapi.io/v1/models") return textModelCatalog();
    assert.equal(String(url), "https://direct.beatapi.io/v1/chat/completions");
    const body = JSON.parse(init.body);
    assert.equal(body.model, "claude-4.5-sonnet");
    assert.deepEqual(body.messages.at(-1), { role: "user", content: "Oi" });
    return Response.json({ choices: [{ message: { role: "assistant", content: "Olá da BeatAPI" } }], usage: { prompt_tokens: 2, completion_tokens: 3 } });
  }, { action: "provider-chat", prompt: "Oi", modelId: "claude-4.5-sonnet", captureUsage: true });
  assert.equal(response.status, 200, await response.clone().text());
  assert.equal(response.headers.get("x-bloudia-provider"), "beatapi");
  assert.deepEqual(calls, ["https://direct.beatapi.io/v1/models", "https://direct.beatapi.io/v1/chat/completions"]);
  assert.deepEqual(await response.json(), { reply: "Olá da BeatAPI", providerUsed: "beatapi", usage: { prompt_tokens: 2, completion_tokens: 3, total_tokens: 5 } });
});

test("automatic chat uses the first authorized BeatAPI model only when no current chat provider is available", async () => {
  setSecrets({ BEAT_API_KEY: testKey });
  const calls = [];
  const response = await invoke(async (url, init) => {
    calls.push(String(url));
    if (String(url) === "https://direct.beatapi.io/v1/models") return textModelCatalog();
    assert.equal(JSON.parse(init.body).model, "claude-4.5-sonnet");
    return Response.json({ choices: [{ message: { content: "Resposta automática" } }] });
  }, { action: "provider-chat", prompt: "Oi" });
  assert.equal(response.status, 200, await response.clone().text());
  assert.deepEqual(await response.json(), { reply: "Resposta automática", providerUsed: "beatapi" });
  assert.deepEqual(calls, ["https://direct.beatapi.io/v1/models", "https://direct.beatapi.io/v1/chat/completions"]);
});

test("BeatAPI media model discovery and task polling remain authenticated and sanitize results", async () => {
  setSecrets({ BEAT_API_KEY: testKey });
  const modelResponse = await invoke(async (url, init) => {
    assert.equal(new URL(String(url)).pathname, "/v1/media/models");
    assert.equal(init.headers.Authorization, `Bearer ${testKey}`);
    return mediaModelCatalog();
  }, { action: "beat-media-models", mediaType: "image" });
  assert.equal(modelResponse.status, 200);
  const modelPayload = await modelResponse.json();
  assert.equal(modelPayload.models[0].id, "nano-banana-2");
  assert.equal(JSON.stringify(modelPayload).includes(testKey), false);

  const created = await invoke(async (url, init) => {
    const parsed = new URL(String(url));
    assert.equal(init.headers.Authorization, `Bearer ${testKey}`);
    if (parsed.pathname.endsWith("/media/models")) return mediaModelCatalog();
    assert.equal(parsed.pathname, "/v1/images/tasks");
    assert.deepEqual(JSON.parse(init.body), { model: "nano-banana-2", prompt: "Praia ao pôr do sol", resolution: "2K" });
    assert.ok(init.headers["Idempotency-Key"]);
    return Response.json({ data: { id: "task_7Qm2Xc9LpR4vT8sKa1Nf6YbH3eWdJ0uZ", model: "nano-banana-2", media_type: "image", status: "queued", poll_after_seconds: 5 } }, { status: 201 });
  }, { action: "beat-media-create", mediaType: "image", taskInput: { model: "nano-banana-2", prompt: "Praia ao pôr do sol", resolution: "2K" } });
  assert.equal(created.status, 201);
  assert.equal((await created.json()).task.status, "queued");

  const taskId = "task_7Qm2Xc9LpR4vT8sKa1Nf6YbH3eWdJ0uZ";
  const polled = await invoke(async (url, init) => {
    assert.equal(String(url), `https://api.beatapi.io/v1/tasks/${taskId}`);
    assert.equal(init.headers.Authorization, `Bearer ${testKey}`);
    return Response.json({ data: {
      id: taskId, model: "nano-banana-2", media_type: "image", status: "succeeded",
      output: { media: [{ type: "image", url: "https://media.beatapi.io/outputs/result.png", mime_type: "image/png" }] },
      usage: { credits_charged: 0.035 },
    } });
  }, { action: "beat-media-task", taskId });
  const task = (await polled.json()).task;
  assert.equal(task.status, "succeeded");
  assert.equal(task.media[0].url, "https://media.beatapi.io/outputs/result.png");
  assert.equal(JSON.stringify(task).includes(testKey), false);
});

test("media creation also fails closed when its server-only key is absent", async () => {
  setSecrets({});
  let calls = 0;
  const response = await invoke(async () => { calls += 1; return Response.json({}); }, { action: "beat-media-models", mediaType: "video" });
  assert.equal(response.status, 503);
  assert.equal((await response.json()).error.code, "BEATAPI_CONFIGURATION_MISSING");
  assert.equal(calls, 0);
});
