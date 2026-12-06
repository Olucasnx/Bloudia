import assert from "node:assert/strict";
import test from "node:test";
import { streamChat } from "../services/aiProvider.js";
import { SupabaseClient } from "../services/supabaseClient.js";

test("chat uses the authenticated proxy without sending a provider, model, or API key", async () => {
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
    model: { provider: "openai", modelId: "client-controlled-model", apiKey: "client-secret" },
    routeId: "groq",
    supabaseClient,
    messages: [{ role: "user", content: "teste" }],
    onDelta: (delta) => { streamedText += delta; },
  });

  assert.equal(response, "seguro e fluido");
  assert.equal(streamedText, response);
  assert.equal(requestPayload.action, "chat");
  assert.deepEqual(requestPayload.messages, [{ role: "user", content: "teste" }]);
  assert.equal(requestPayload.routeId, "groq");
  assert.equal("provider" in requestPayload, false);
  assert.equal("model" in requestPayload, false);
  assert.equal("modelId" in requestPayload, false);
  assert.equal("endpoint" in requestPayload, false);
  assert.equal("apiKey" in requestPayload, false);
});

test("proxy normalizes an unsafe route value to automatic routing and never includes an endpoint", async () => {
  let requestPayload;
  await streamChat({
    routeId: "https://attacker.example/api?key=secret",
    supabaseClient: {
      async invokeFunction(payload) {
        requestPayload = payload;
        return Response.json({ choices: [{ message: { content: "ok" } }] });
      },
    },
    messages: [{ role: "user", content: "teste" }],
  });

  assert.equal(requestPayload.routeId, "auto");
  assert.equal("endpoint" in requestPayload, false);
  assert.equal(JSON.stringify(requestPayload).includes("attacker.example"), false);
});

test("non-stream JSON response supports Gemini's response shape", async () => {
  let streamedText = "";
  const result = await streamChat({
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

test("Gemini SSE responses are parsed without a client-supplied provider", async () => {
  let streamedText = "";
  const result = await streamChat({
    supabaseClient: {
      async invokeFunction() {
        return new Response(
          'data: {"candidates":[{"content":{"parts":[{"text":"Gemini "}]}}]}\n\n' +
            'data: {"candidates":[{"content":{"parts":[{"text":"automático"}]}}]}\n\n',
          { status: 200, headers: { "content-type": "text/event-stream" } },
        );
      },
    },
    messages: [{ role: "user", content: "teste" }],
    onDelta: (delta) => { streamedText += delta; },
  });

  assert.equal(result, "Gemini automático");
  assert.equal(streamedText, result);
});

test("local demo never calls Supabase and remains cancellable", async () => {
  let proxyCalls = 0;
  let demoText = "";
  const response = await streamChat({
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
    streamChat({ messages: [{ role: "user", content: "sem sessão" }] }),
    /proxy seguro/i,
  );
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
