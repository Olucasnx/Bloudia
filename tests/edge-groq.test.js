import assert from "node:assert/strict";
import test from "node:test";

let handler;
const serverKey = "test-groq-key-server-only";
const secrets = new Map([["GROQ_API_KEY_1", serverKey]]);
const originalFetch = globalThis.fetch;

globalThis.Deno = {
  env: { get: (name) => secrets.get(name) },
  serve: (callback) => { handler = callback; },
};
await import("../supabase/functions/bloudia-ai/index.ts");
assert.equal(typeof handler, "function", "the chat handler should be registered");

function makeAuthorizedRequest(body = { action: "chat", messages: [{ role: "user", content: "hello" }] }) {
  const payload = Buffer.from(JSON.stringify({
    email: "anyone@example.test",
    exp: Math.floor(Date.now() / 1000) + 3600,
  })).toString("base64url");
  const token = `header.${payload}.signature`;
  return new Request("https://supabase.test/functions/v1/bloudia-ai", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      Origin: "https://app.test",
    },
    body: JSON.stringify(body),
  });
}

function makeRequest(extra = {}) {
  return makeAuthorizedRequest({
    action: "chat",
    messages: [{ role: "user", content: "hello" }],
    ...extra,
  });
}

async function invokeWithFetch(mockFetch, request = makeRequest()) {
  globalThis.fetch = mockFetch;
  try {
    return await handler(request);
  } finally {
    globalThis.fetch = originalFetch;
  }
}

function getAuthorization(init) {
  return new Headers(init.headers).get("authorization");
}

test("status reports availability only and never returns the secret", async () => {
  const response = await handler(makeAuthorizedRequest({ action: "status" }));
  const status = await response.json();
  assert.equal(response.status, 200);
  assert.deepEqual(status, { configured: true });
  assert.equal(JSON.stringify(status).includes(serverKey), false);
});

test("status and chat both require an authenticated request", async () => {
  let upstreamCalls = 0;
  const request = new Request("https://supabase.test/functions/v1/bloudia-ai", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action: "chat", messages: [{ role: "user", content: "hello" }] }),
  });
  const response = await invokeWithFetch(async () => {
    upstreamCalls += 1;
    return Response.json({ choices: [{ message: { content: "unexpected" } }] });
  }, request);
  assert.equal(response.status, 401);
  assert.equal(upstreamCalls, 0);
});

test("every chat uses the fixed Groq endpoint and model, ignoring client route fields", async () => {
  const endpoint = "https://api.groq.com/openai/v1/chat/completions";
  let endpointSeen = "";
  let upstreamBody;
  const response = await invokeWithFetch(async (url, init) => {
    endpointSeen = String(url);
    upstreamBody = JSON.parse(init.body);
    assert.equal(getAuthorization(init), `Bearer ${serverKey}`);
    return new Response(
      'data: {"choices":[{"delta":{"content":"fixed route"}}]}\n\n' + "data: [DONE]\n\n",
      { status: 200, headers: { "content-type": "text/event-stream" } },
    );
  }, makeRequest({
    routeId: "untrusted-route",
    provider: "untrusted-provider",
    model: "untrusted-model",
    modelId: "client-controlled-model",
    endpoint: "https://attacker.example/chat",
    apiKey: "client-controlled-key",
    temperature: 0.4,
    systemPrompt: "Seja claro.",
  }));

  assert.equal(response.status, 200);
  assert.equal(endpointSeen, endpoint);
  assert.deepEqual(upstreamBody, {
    model: "openai/gpt-oss-120b",
    messages: [
      { role: "system", content: "Seja claro." },
      { role: "user", content: "hello" },
    ],
    temperature: 0.4,
    max_completion_tokens: 4096,
    stream: true,
  });
  assert.equal(JSON.stringify(upstreamBody).includes(serverKey), false);
  assert.equal(JSON.stringify(upstreamBody).includes("client-controlled-key"), false);
  assert.equal(response.headers.get("content-type"), "text/event-stream");
  assert.match(await response.text(), /fixed route/);
});

test("a rate limit returns one friendly error without retrying another configured key", async () => {
  secrets.set("GROQ_API_KEY_2", "alternate-server-key");
  let attempts = 0;
  try {
    const response = await invokeWithFetch(async (_url, init) => {
      attempts += 1;
      assert.equal(getAuthorization(init), `Bearer ${serverKey}`);
      return Response.json({ error: { message: `private quota detail ${serverKey}` } }, { status: 429 });
    });
    const payload = await response.json();
    assert.equal(response.status, 429);
    assert.equal(attempts, 1);
    assert.match(payload.error.message, /ocupado/i);
    assert.equal(payload.error.message.includes(serverKey), false);
    assert.equal(payload.error.message.includes("private quota detail"), false);
  } finally {
    secrets.delete("GROQ_API_KEY_2");
  }
});

test("network and upstream errors do not trigger route or key failover", async (context) => {
  await context.test("network error", async () => {
    let attempts = 0;
    const response = await invokeWithFetch(async () => {
      attempts += 1;
      throw new TypeError("simulated network failure");
    });
    const payload = await response.json();
    assert.equal(response.status, 502);
    assert.equal(attempts, 1);
    assert.match(payload.error.message, /não foi possível gerar/i);
    assert.equal(payload.error.message.includes(serverKey), false);
  });

  await context.test("upstream server error", async () => {
    let attempts = 0;
    const response = await invokeWithFetch(async () => {
      attempts += 1;
      return Response.json({ error: { message: "private upstream detail" } }, { status: 500 });
    });
    const payload = await response.json();
    assert.equal(response.status, 502);
    assert.equal(attempts, 1);
    assert.match(payload.error.message, /não foi possível gerar/i);
    assert.equal(payload.error.message.includes("private upstream detail"), false);
  });
});

test("missing credentials and invalid messages fail closed", async () => {
  const savedSecrets = new Map(secrets);
  try {
    for (const name of [...secrets.keys()]) {
      if (name.startsWith("GROQ_API_KEY")) secrets.delete(name);
    }
    const status = await handler(makeAuthorizedRequest({ action: "status" }));
    assert.deepEqual(await status.json(), { configured: false });
    const unavailable = await invokeWithFetch(async () => {
      throw new Error("The configured key must not be used");
    });
    assert.equal(unavailable.status, 503);

    secrets.set("GROQ_API_KEY", serverKey);
    const invalid = await handler(makeAuthorizedRequest({ action: "chat", messages: [] }));
    assert.equal(invalid.status, 400);
    const invalidNull = await handler(makeAuthorizedRequest(null));
    assert.equal(invalidNull.status, 400);
    const invalidArray = await handler(makeAuthorizedRequest([]));
    assert.equal(invalidArray.status, 400);
  } finally {
    secrets.clear();
    for (const [name, value] of savedSecrets) secrets.set(name, value);
  }
});
