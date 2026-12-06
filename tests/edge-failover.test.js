import assert from "node:assert/strict";
import test from "node:test";

let handler;
const secrets = new Map([
  ["GROQ_API_KEY_1", "test-groq-key-1"],
  ["GROQ_API_KEY_3", "test-groq-key-3"],
  ["GROQ_API_KEY_7", "test-groq-key-7"],
]);
const originalFetch = globalThis.fetch;

globalThis.Deno = {
  env: { get: (name) => secrets.get(name) },
  serve: (callback) => { handler = callback; },
};
await import("../supabase/functions/bloudia-ai/index.ts");
assert.equal(typeof handler, "function", "Edge Function should register a request handler");

function makeAuthorizedRequest(body) {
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

function makeRequest(apiKeyRef = "key_groq_3") {
  return makeAuthorizedRequest({
    action: "chat",
    model: {
      provider: "groq",
      modelId: "llama-3.3-70b-versatile",
      apiKeyRef,
      supportsStream: false,
    },
    messages: [{ role: "user", content: "hello" }],
  });
}

async function invokeWithFetch(mockFetch, apiKeyRef) {
  globalThis.fetch = mockFetch;
  try {
    return await handler(makeRequest(apiKeyRef));
  } finally {
    globalThis.fetch = originalFetch;
  }
}

function keyFromRequest(_endpoint, init) {
  return init.headers.Authorization.slice("Bearer ".length);
}

test("public Auth users are not restricted by an email allowlist; the JWT is still required", async () => {
  const statusResponse = await handler(makeAuthorizedRequest({ action: "status" }));
  assert.equal(statusResponse.status, 200);
  assert.equal((await statusResponse.json()).configured.groq.key_groq_1, true);

  const unauthenticatedResponse = await handler(new Request("https://supabase.test/functions/v1/bloudia-ai", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action: "status" }),
  }));
  assert.equal(unauthenticatedResponse.status, 401);
});

test("Groq retries the next configured slot after HTTP 429, starting at the model slot", async () => {
  const attemptedKeys = [];
  const response = await invokeWithFetch(async (endpoint, init) => {
    const key = keyFromRequest(endpoint, init);
    attemptedKeys.push(key);
    if (key === "test-groq-key-3") return Response.json({ error: { message: "rate limit" } }, { status: 429 });
    return Response.json({ choices: [{ message: { content: "fallback OK" } }] });
  }, "key_groq_3");

  assert.equal(response.status, 200);
  assert.deepEqual(attemptedKeys, ["test-groq-key-3", "test-groq-key-7"]);
  assert.equal((await response.json()).choices[0].message.content, "fallback OK");
});

test("Groq walks configured slots circularly at most once and never exposes key values", async () => {
  const attemptedKeys = [];
  const response = await invokeWithFetch(async (endpoint, init) => {
    const key = keyFromRequest(endpoint, init);
    attemptedKeys.push(key);
    return Response.json({ error: { message: `quota exhausted for ${key}` } }, { status: 429 });
  }, "key_groq_7");
  const error = await response.json();

  assert.equal(response.status, 429);
  assert.deepEqual(attemptedKeys, ["test-groq-key-7", "test-groq-key-1", "test-groq-key-3"]);
  assert.equal(new Set(attemptedKeys).size, attemptedKeys.length);
  assert.match(error.error.message, /limite ou a cota/i);
  for (const key of attemptedKeys) assert.equal(error.error.message.includes(key), false);
});

test("Groq does not rotate on authentication, model, or server errors", async (context) => {
  for (const status of [401, 403, 400, 500]) {
    await context.test(`HTTP ${status}`, async () => {
      const attemptedKeys = [];
      const response = await invokeWithFetch(async (endpoint, init) => {
        attemptedKeys.push(keyFromRequest(endpoint, init));
        return Response.json({ error: { message: "provider error" } }, { status });
      }, "key_groq_3");

      assert.equal(response.status, status);
      assert.deepEqual(attemptedKeys, ["test-groq-key-3"]);
    });
  }
});

test("Groq does not rotate on network errors", async () => {
  let attempts = 0;
  const response = await invokeWithFetch(async () => {
    attempts += 1;
    throw new TypeError("offline");
  }, "key_groq_3");

  assert.equal(response.status, 502);
  assert.equal(attempts, 1);
});

test("an unconfigured model slot starts at the next configured Groq key", async () => {
  const attemptedKeys = [];
  const response = await invokeWithFetch(async (endpoint, init) => {
    attemptedKeys.push(keyFromRequest(endpoint, init));
    return Response.json({ choices: [{ message: { content: "next configured key" } }] });
  }, "key_groq_2");

  assert.equal(response.status, 200);
  assert.deepEqual(attemptedKeys, ["test-groq-key-3"]);
});

test("legacy GROQ_API_KEY remains available as slot 1 and appears configured", async () => {
  const legacyKey = "test-groq-key-legacy";
  secrets.delete("GROQ_API_KEY_1");
  secrets.set("GROQ_API_KEY", legacyKey);

  try {
    const status = await handler(makeAuthorizedRequest({ action: "status" }));
    assert.equal(status.status, 200);
    assert.equal((await status.json()).configured.groq.key_groq_1, true);

    const attemptedKeys = [];
    const response = await invokeWithFetch(async (endpoint, init) => {
      attemptedKeys.push(keyFromRequest(endpoint, init));
      return Response.json({ choices: [{ message: { content: "legacy slot works" } }] });
    }, "key_groq_1");
    assert.equal(response.status, 200);
    assert.deepEqual(attemptedKeys, [legacyKey]);
  } finally {
    secrets.delete("GROQ_API_KEY");
    secrets.set("GROQ_API_KEY_1", "test-groq-key-1");
  }
});
