import assert from "node:assert/strict";
import test from "node:test";

let handler;
const secrets = new Map([
  ["BLOUDIA_GROQ_START_SLOT", "3"],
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

function keyFromRequest(endpoint, init) {
  if (String(endpoint).includes("generativelanguage.googleapis.com")) return init.headers["x-goog-api-key"];
  return init.headers.Authorization.slice("Bearer ".length);
}

function groqKey(number) {
  return `test-groq-key-${number}`;
}

test("public Auth users are not restricted by an email allowlist; status and chat still require a JWT", async () => {
  const statusResponse = await handler(makeAuthorizedRequest({ action: "status" }));
  assert.equal(statusResponse.status, 200);
  const status = await statusResponse.json();
  assert.equal(status.configured.gemini, false);
  assert.equal(status.configured.groq.key_groq_1, true);
  assert.equal(status.configured.openai, undefined);
  assert.equal(JSON.stringify(status).includes("test-groq-key"), false);

  const unauthenticatedResponse = await handler(new Request("https://supabase.test/functions/v1/bloudia-ai", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action: "status" }),
  }));
  assert.equal(unauthenticatedResponse.status, 401);

  let providerCalls = 0;
  const unauthorizedChat = await invokeWithFetch(async () => {
    providerCalls += 1;
    return Response.json({ choices: [{ message: { content: "unexpected" } }] });
  }, new Request("https://supabase.test/functions/v1/bloudia-ai", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action: "chat", messages: [{ role: "user", content: "hello" }] }),
  }));
  assert.equal(unauthorizedChat.status, 401);
  assert.equal(providerCalls, 0);
});

test("server selects Groq and its model even when the client submits a forged provider and model", async () => {
  let endpointSeen = "";
  let upstreamBody;
  const response = await invokeWithFetch(async (endpoint, init) => {
    endpointSeen = String(endpoint);
    upstreamBody = JSON.parse(init.body);
    assert.equal(keyFromRequest(endpoint, init), groqKey(3));
    return Response.json({ choices: [{ message: { content: "server route" } }] });
  }, makeRequest({
    routeId: "client-selected-route",
    endpoint: "https://client-forged.example/chat/completions",
    model: { provider: "openai", modelId: "client-selected-model", apiKeyRef: "key_openai" },
  }));

  assert.equal(response.status, 200);
  assert.equal(endpointSeen, "https://api.groq.com/openai/v1/chat/completions");
  assert.equal(upstreamBody.model, "openai/gpt-oss-120b");
  assert.equal(upstreamBody.max_completion_tokens, 4096);
  assert.equal(upstreamBody.max_tokens, undefined);
  assert.equal(JSON.stringify(upstreamBody).includes("client-selected-model"), false);
  assert.equal(JSON.stringify(upstreamBody).includes("test-groq-key"), false);
});

test("a valid profile route selects its registered server model, never a client model or endpoint", async () => {
  const previousGeminiKey = secrets.get("GEMINI_API_KEY");
  const previousGeminiModel = secrets.get("BLOUDIA_GEMINI_MODEL");
  secrets.set("GEMINI_API_KEY", "test-gemini-key");
  secrets.set("BLOUDIA_GEMINI_MODEL", "server-gemini-profile-model");
  const attemptedEndpoints = [];

  try {
    const response = await invokeWithFetch(async (endpoint, init) => {
      attemptedEndpoints.push(String(endpoint));
      assert.equal(init.headers["x-goog-api-key"], "test-gemini-key");
      assert.equal(JSON.stringify(JSON.parse(init.body)).includes("client-forged"), false);
      return Response.json({ candidates: [{ content: { parts: [{ text: "registered route" }] } }] });
    }, makeRequest({
      routeId: "gemini",
      model: { provider: "openai", modelId: "client-forged-model" },
      endpoint: "https://client-forged.example/chat/completions",
    }));

    assert.equal(response.status, 200);
    assert.deepEqual(attemptedEndpoints, ["https://generativelanguage.googleapis.com/v1beta/models/server-gemini-profile-model:streamGenerateContent?alt=sse"]);
    assert.equal((await response.json()).candidates[0].content.parts[0].text, "registered route");
  } finally {
    if (previousGeminiKey === undefined) secrets.delete("GEMINI_API_KEY");
    else secrets.set("GEMINI_API_KEY", previousGeminiKey);
    if (previousGeminiModel === undefined) secrets.delete("BLOUDIA_GEMINI_MODEL");
    else secrets.set("BLOUDIA_GEMINI_MODEL", previousGeminiModel);
  }
});

test("registered OpenAI-compatible endpoints are server-only and selected by route ID", async () => {
  const routeConfigName = "BLOUDIA_CUSTOM_ROUTES";
  const keyName = "QWEN_API_KEY";
  const previousRouteConfig = secrets.get(routeConfigName);
  const previousKey = secrets.get(keyName);
  const secret = "test-qwen-secret-value";
  secrets.set(routeConfigName, JSON.stringify([
    {
      id: "custom-qwen",
      name: "Qwen 3",
      modelId: "qwen/qwen3-32b",
      endpoint: "https://api.example.test/v1/chat/completions",
      endpointLabel: "Qwen gateway",
      apiKeyEnv: keyName,
    },
    {
      id: "custom-completion",
      name: "Completion endpoint",
      modelId: "openai/gpt-oss-120b",
      endpoint: "https://chat.example.test/v1/chat/completions",
      endpointLabel: "Completion gateway",
      apiKeyEnv: keyName,
      maxTokensField: "max_completion_tokens",
    },
    {
      id: "unsafe-local",
      name: "Local server",
      modelId: "qwen-local",
      endpoint: "http://127.0.0.1:8080/v1/chat/completions",
      apiKeyEnv: keyName,
    },
  ]));
  secrets.set(keyName, secret);

  try {
    const statusResponse = await handler(makeAuthorizedRequest({ action: "status" }));
    const status = await statusResponse.json();
    const customModel = status.models.find((model) => model.id === "custom-qwen");
    assert.equal(status.configured.custom["custom-qwen"], true);
    assert.equal(customModel.name, "Qwen 3");
    assert.equal(customModel.endpointLabel, "Qwen gateway");
    assert.equal(status.models.some((model) => model.id === "unsafe-local"), false);
    assert.equal(JSON.stringify(status).includes(secret), false);
    assert.equal(JSON.stringify(status).includes("api.example.test"), false);
    assert.equal(JSON.stringify(status).includes(keyName), false);

    let selectedEndpoint = "";
    let upstreamBody;
    const response = await invokeWithFetch(async (endpoint, init) => {
      selectedEndpoint = String(endpoint);
      assert.equal(init.headers.Authorization, `Bearer ${secret}`);
      upstreamBody = JSON.parse(init.body);
      return Response.json({ choices: [{ message: { content: "custom gateway route" } }] });
    }, makeRequest({
      routeId: "custom-qwen",
      model: { provider: "openai", modelId: "client-model" },
      modelId: "client-model",
      endpoint: "https://client-forged.example/v1/chat/completions",
      maxTokens: 2048,
    }));

    assert.equal(response.status, 200);
    assert.equal(selectedEndpoint, "https://api.example.test/v1/chat/completions");
    assert.equal(upstreamBody.model, "qwen/qwen3-32b");
    assert.equal(upstreamBody.max_tokens, 2048);
    assert.equal(upstreamBody.max_completion_tokens, undefined);
    assert.equal(JSON.stringify(upstreamBody).includes(secret), false);
    assert.equal((await response.json()).choices[0].message.content, "custom gateway route");

    let completionBody;
    const completionResponse = await invokeWithFetch(async (endpoint, init) => {
      assert.equal(String(endpoint), "https://chat.example.test/v1/chat/completions");
      completionBody = JSON.parse(init.body);
      return Response.json({ choices: [{ message: { content: "completion limit field" } }] });
    }, makeRequest({ routeId: "custom-completion", maxTokens: 1024 }));
    assert.equal(completionResponse.status, 200);
    assert.equal(completionBody.max_completion_tokens, 1024);
    assert.equal(completionBody.max_tokens, undefined);
  } finally {
    if (previousRouteConfig === undefined) secrets.delete(routeConfigName);
    else secrets.set(routeConfigName, previousRouteConfig);
    if (previousKey === undefined) secrets.delete(keyName);
    else secrets.set(keyName, previousKey);
  }
});

test("Gemini uses the stable free-tier model by default when no server override is set", async () => {
  secrets.set("GEMINI_API_KEY", "test-gemini-key");
  secrets.delete("BLOUDIA_GEMINI_MODEL");
  const attemptedEndpoints = [];

  try {
    const response = await invokeWithFetch(async (endpoint, init) => {
      const url = String(endpoint);
      attemptedEndpoints.push(url);
      assert.match(url, /models\/gemini-3\.5-flash-lite:streamGenerateContent/);
      assert.equal(init.headers["x-goog-api-key"], "test-gemini-key");
      return Response.json({ candidates: [{ content: { parts: [{ text: "default model works" }] } }] });
    });

    assert.equal(response.status, 200);
    assert.equal(attemptedEndpoints.length, 1);
  } finally {
    secrets.delete("GEMINI_API_KEY");
  }
});

test("Groq retries configured key slots after HTTP 429, starting at the server-configured slot", async () => {
  const attemptedKeys = [];
  const response = await invokeWithFetch(async (endpoint, init) => {
    const key = keyFromRequest(endpoint, init);
    attemptedKeys.push(key);
    if (key === groqKey(3)) return Response.json({ error: { message: "rate limit" } }, { status: 429 });
    return Response.json({ choices: [{ message: { content: "fallback OK" } }] });
  });

  assert.equal(response.status, 200);
  assert.deepEqual(attemptedKeys, [groqKey(3), groqKey(7)]);
  assert.equal((await response.json()).choices[0].message.content, "fallback OK");
});

test("Groq walks configured slots circularly at most once and never exposes key values", async () => {
  const attemptedKeys = [];
  const response = await invokeWithFetch(async (endpoint, init) => {
    const key = keyFromRequest(endpoint, init);
    attemptedKeys.push(key);
    return Response.json({ error: { message: `quota exhausted for ${key}` } }, { status: 429 });
  }, makeRequest());
  const error = await response.json();

  assert.equal(response.status, 429);
  assert.deepEqual(attemptedKeys, [groqKey(3), groqKey(7), groqKey(1)]);
  assert.equal(new Set(attemptedKeys).size, attemptedKeys.length);
  assert.match(error.error.message, /limite ou a cota/i);
  for (const key of attemptedKeys) assert.equal(error.error.message.includes(key), false);
});

test("Groq does not rotate keys on provider auth, model, or server errors", async (context) => {
  for (const upstreamStatus of [401, 403, 400, 500]) {
    await context.test(`upstream HTTP ${upstreamStatus}`, async () => {
      const attemptedKeys = [];
      const response = await invokeWithFetch(async (endpoint, init) => {
        attemptedKeys.push(keyFromRequest(endpoint, init));
        return Response.json({ error: { message: "provider error" } }, { status: upstreamStatus });
      });

      assert.equal(response.status, 502);
      assert.deepEqual(attemptedKeys, [groqKey(3)]);
    });
  }
});

test("Groq does not rotate to another key on network errors", async () => {
  let attempts = 0;
  const response = await invokeWithFetch(async () => {
    attempts += 1;
    throw new TypeError("offline");
  });

  assert.equal(response.status, 502);
  assert.equal(attempts, 1);
});

test("the server start slot advances to the next configured Groq key when its slot is empty", async () => {
  const previousStartSlot = secrets.get("BLOUDIA_GROQ_START_SLOT");
  secrets.set("BLOUDIA_GROQ_START_SLOT", "2");
  const attemptedKeys = [];

  try {
    const response = await invokeWithFetch(async (endpoint, init) => {
      attemptedKeys.push(keyFromRequest(endpoint, init));
      return Response.json({ choices: [{ message: { content: "next configured key" } }] });
    });

    assert.equal(response.status, 200);
    assert.deepEqual(attemptedKeys, [groqKey(3)]);
  } finally {
    secrets.set("BLOUDIA_GROQ_START_SLOT", previousStartSlot);
  }
});

test("the Edge Function tries Groq automatically after Gemini fails before streaming begins", async () => {
  secrets.set("GEMINI_API_KEY", "test-gemini-key");
  secrets.set("BLOUDIA_GEMINI_MODEL", "server-gemini-model");
  const attemptedProviders = [];
  const attemptedModels = [];

  try {
    const response = await invokeWithFetch(async (endpoint, init) => {
      const url = String(endpoint);
      if (url.includes("generativelanguage.googleapis.com")) {
        attemptedProviders.push("gemini");
        assert.equal(keyFromRequest(endpoint, init), "test-gemini-key");
        assert.match(url, /server-gemini-model/);
        return Response.json({ error: { message: "upstream unavailable" } }, { status: 502 });
      }
      attemptedProviders.push("groq");
      attemptedModels.push(JSON.parse(init.body).model);
      assert.equal(keyFromRequest(endpoint, init), groqKey(3));
      return Response.json({ choices: [{ message: { content: "automatic fallback" } }] });
    }, makeRequest({ model: { provider: "openai", modelId: "forged" } }));

    assert.equal(response.status, 200);
    assert.deepEqual(attemptedProviders, ["gemini", "groq"]);
    assert.deepEqual(attemptedModels, ["openai/gpt-oss-120b"]);
    assert.equal((await response.json()).choices[0].message.content, "automatic fallback");
  } finally {
    secrets.delete("GEMINI_API_KEY");
    secrets.delete("BLOUDIA_GEMINI_MODEL");
  }
});

test("a Gemini network exception falls back to Groq before any response is returned", async () => {
  secrets.set("GEMINI_API_KEY", "test-gemini-key");
  const attemptedProviders = [];

  try {
    const response = await invokeWithFetch(async (endpoint, init) => {
      const url = String(endpoint);
      if (url.includes("generativelanguage.googleapis.com")) {
        attemptedProviders.push("gemini");
        throw new TypeError("simulated provider network failure");
      }
      attemptedProviders.push("groq");
      assert.equal(keyFromRequest(endpoint, init), groqKey(3));
      return Response.json({ choices: [{ message: { content: "network fallback" } }] });
    });

    assert.equal(response.status, 200);
    assert.deepEqual(attemptedProviders, ["gemini", "groq"]);
    assert.equal((await response.json()).choices[0].message.content, "network fallback");
  } finally {
    secrets.delete("GEMINI_API_KEY");
  }
});

test("legacy GROQ_API_KEY remains available as server slot 1 and appears configured", async () => {
  const legacyKey = "test-groq-key-legacy";
  const slotOne = secrets.get("GROQ_API_KEY_1");
  secrets.delete("GROQ_API_KEY_1");
  secrets.set("GROQ_API_KEY", legacyKey);
  secrets.set("BLOUDIA_GROQ_START_SLOT", "1");

  try {
    const status = await handler(makeAuthorizedRequest({ action: "status" }));
    assert.equal(status.status, 200);
    assert.equal((await status.json()).configured.groq.key_groq_1, true);

    const attemptedKeys = [];
    const response = await invokeWithFetch(async (endpoint, init) => {
      attemptedKeys.push(keyFromRequest(endpoint, init));
      return Response.json({ choices: [{ message: { content: "legacy slot works" } }] });
    });
    assert.equal(response.status, 200);
    assert.deepEqual(attemptedKeys, [legacyKey]);
  } finally {
    secrets.delete("GROQ_API_KEY");
    secrets.set("GROQ_API_KEY_1", slotOne);
    secrets.set("BLOUDIA_GROQ_START_SLOT", "3");
  }
});

test("no configured Gemini or Groq secret returns an unavailable response", async () => {
  for (const [name, value] of [...secrets.entries()]) {
    if (name.startsWith("GROQ_API_KEY") || name === "GEMINI_API_KEY") secrets.delete(name);
  }
  try {
    const response = await handler(makeRequest());
    assert.equal(response.status, 503);
  } finally {
    secrets.set("GROQ_API_KEY_1", "test-groq-key-1");
    secrets.set("GROQ_API_KEY_3", "test-groq-key-3");
    secrets.set("GROQ_API_KEY_7", "test-groq-key-7");
    secrets.set("BLOUDIA_GROQ_START_SLOT", "3");
  }
});
