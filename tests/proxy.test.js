import assert from "node:assert/strict";
import test from "node:test";
import { streamChat, testConnection } from "../services/aiProvider.js";
import { loadRegistry } from "../services/storage.js";
import { SupabaseClient } from "../services/supabaseClient.js";

const baseModel = {
  provider: "openai",
  modelId: "gpt-test",
  apiKeyRef: "key_openai",
  supportsStream: true,
  temperature: 0.7,
  maxTokens: 64,
};

test("chat streams through the authenticated proxy without sending provider keys", async () => {
  let requestPayload;
  let streamedText = "";
  const supabaseClient = {
    async invokeFunction(payload) {
      requestPayload = payload;
      return new Response(
        'data: {"choices":[{"delta":{"content":"seguro "}}]}\n\n' +
          'data: {"choices":[{"delta":{"content":"e fluido"}}]}\n\n' +
          "data: [DONE]\n\n",
        { status: 200, headers: { "content-type": "text/event-stream" } },
      );
    },
  };

  const response = await streamChat({
    model: baseModel,
    supabaseClient,
    messages: [{ role: "user", content: "teste" }],
    onDelta: (delta) => { streamedText += delta; },
  });

  assert.equal(response, "seguro e fluido");
  assert.equal(streamedText, response);
  assert.equal(requestPayload.action, "chat");
  assert.equal(requestPayload.model.apiKeyRef, "key_openai");
  assert.equal("apiKey" in requestPayload, false);
  assert.equal("apiKey" in requestPayload.model, false);
});

test("non-stream JSON response supports Gemini's response shape", async () => {
  let streamedText = "";
  const result = await streamChat({
    model: { ...baseModel, provider: "gemini", modelId: "gemini-test", apiKeyRef: "key_gemini", supportsStream: false },
    supabaseClient: {
      async invokeFunction() {
        return Response.json({ candidates: [{ content: { parts: [{ text: "Gemini OK" }] } }] });
      },
    },
    messages: [{ role: "user", content: "teste" }],
    onDelta: (delta) => { streamedText += delta; },
  });

  assert.equal(result, "Gemini OK");
  assert.equal(streamedText, result);
});

test("connection test checks a server-side secret reference only", async () => {
  let payload;
  await testConnection({
    model: { ...baseModel, supportsStream: false },
    supabaseClient: {
      async invokeFunction(request) {
        payload = request;
        return Response.json({ ok: true });
      },
    },
  });
  assert.equal(payload.action, "test");
  assert.equal(payload.model.apiKeyRef, "key_openai");
  assert.equal("apiKey" in payload, false);
});

test("local demo never calls Supabase and remains cancellable", async () => {
  let proxyCalls = 0;
  let demoText = "";
  const response = await streamChat({
    model: baseModel,
    demoMode: true,
    supabaseClient: { async invokeFunction() { proxyCalls += 1; } },
    messages: [{ role: "user", content: "demo" }],
    onDelta: (delta) => { demoText += delta; },
  });

  assert.equal(proxyCalls, 0);
  assert.equal(demoText, response);
  assert.match(response, /Modo de demonstração local/);

  const controller = new AbortController();
  const streamClient = {
    async invokeFunction() {
      return new Response(new ReadableStream({
        start(stream) {
          stream.enqueue(new TextEncoder().encode('data: {"choices":[{"delta":{"content":"parte"}}]}\n\n'));
        },
      }), { status: 200, headers: { "content-type": "text/event-stream" } });
    },
  };
  await assert.rejects(
    streamChat({
      model: baseModel,
      supabaseClient: streamClient,
      signal: controller.signal,
      messages: [{ role: "user", content: "cancele" }],
      onDelta: () => controller.abort(),
    }),
    (error) => error?.name === "AbortError",
  );
});

test("a generic upstream network error is not duplicated in the chat message", async () => {
  const genericMessage = "Não foi possível alcançar o provedor de IA. Verifique a conexão e tente novamente.";
  await assert.rejects(
    streamChat({
      model: baseModel,
      supabaseClient: {
        async invokeFunction() {
          return Response.json({ error: { message: genericMessage } }, { status: 502 });
        },
      },
      messages: [{ role: "user", content: "teste" }],
    }),
    (error) => {
      assert.equal(error.message, genericMessage);
      return true;
    },
  );
});

test("provider requests fail closed without a proxy session", async () => {
  await assert.rejects(
    streamChat({ model: baseModel, messages: [{ role: "user", content: "sem sessão" }] }),
    /proxy seguro/i,
  );
});

test("legacy provider key values are removed from browser storage on load", () => {
  const entries = new Map();
  const priorWindow = globalThis.window;
  globalThis.window = {
    localStorage: {
      getItem: (key) => entries.get(key) ?? null,
      setItem: (key, value) => entries.set(key, String(value)),
      removeItem: (key) => entries.delete(key),
    },
  };

  try {
    entries.set("bloudia:registry:v1", JSON.stringify({
      providerKeys: { key_openai: "test-only-placeholder", key_groq_1: "another-test-placeholder" },
      defaultModelId: "groq-llama-3-3",
      models: [{
        id: "groq-llama-3-3",
        name: "Llama 3.3 70B (Groq)",
        provider: "groq",
        modelId: "llama-3.3-70b-versatile",
        endpoint: "https://api.groq.com/openai/v1/chat/completions",
        apiKeyRef: "key_groq_1",
        enabled: true,
      }],
    }));

    const registry = loadRegistry();
    assert.equal(registry.providerKeys.key_openai, "");
    assert.equal(registry.providerKeys.key_groq_1, "");
    assert.equal(entries.get("bloudia:registry:v1").includes("test-only-placeholder"), false);
    assert.equal(entries.get("bloudia:registry:v1").includes("another-test-placeholder"), false);
  } finally {
    if (priorWindow === undefined) delete globalThis.window;
    else globalThis.window = priorWindow;
  }
});

test("public signup uses the current origin for the confirmation redirect without a previous session", async () => {
  const priorWindow = globalThis.window;
  const priorFetch = globalThis.fetch;
  const origin = "https://bloudia.example.test";
  let requestedUrl = "";
  let requestedBody;
  let requestedAuthorization = null;

  globalThis.window = { location: { origin } };
  globalThis.fetch = async (url, init) => {
    requestedUrl = String(url);
    requestedBody = JSON.parse(init.body);
    requestedAuthorization = new Headers(init.headers).get("authorization");
    return Response.json({ user: { id: "public-signup-user" } });
  };

  try {
    const client = new SupabaseClient();
    const result = await client.signUp("public@example.test", "secure-password");
    const url = new URL(requestedUrl);

    assert.equal(result.session, null);
    assert.equal(url.pathname, "/auth/v1/signup");
    assert.equal(url.searchParams.get("redirect_to"), origin);
    assert.equal(requestedBody.email, "public@example.test");
    assert.equal(requestedAuthorization, null);
  } finally {
    globalThis.fetch = priorFetch;
    if (priorWindow === undefined) delete globalThis.window;
    else globalThis.window = priorWindow;
  }
});
