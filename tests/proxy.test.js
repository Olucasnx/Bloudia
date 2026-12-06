import assert from "node:assert/strict";
import test from "node:test";
import { streamChat } from "../services/aiProvider.js";
import { SupabaseClient } from "../services/supabaseClient.js";

test("chat sends only conversation preferences through the authenticated client", async () => {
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
    model: { provider: "untrusted", modelId: "client-controlled-model", apiKey: "client-secret" },
    routeId: "untrusted-route",
    endpoint: "https://attacker.example/chat",
    supabaseClient,
    messages: [{ role: "user", content: "teste" }],
    systemPrompt: "Responda com clareza.",
    temperature: 0.4,
    onDelta: (delta) => { streamedText += delta; },
  });

  assert.equal(response, "seguro e fluido");
  assert.equal(streamedText, response);
  assert.deepEqual(requestPayload, {
    action: "chat",
    messages: [{ role: "user", content: "teste" }],
    systemPrompt: "Responda com clareza.",
    temperature: 0.4,
  });
  assert.equal(JSON.stringify(requestPayload).includes("client-secret"), false);
  assert.equal(JSON.stringify(requestPayload).includes("client-controlled-model"), false);
  assert.equal(JSON.stringify(requestPayload).includes("attacker.example"), false);
});

test("standard chat completion JSON responses are streamed to the interface", async () => {
  let streamedText = "";
  const result = await streamChat({
    supabaseClient: {
      async invokeFunction() {
        return Response.json({ choices: [{ message: { content: "Resposta pronta" } }] });
      },
    },
    messages: [{ role: "user", content: "teste" }],
    onDelta: (delta) => { streamedText += delta; },
  });

  assert.equal(result, "Resposta pronta");
  assert.equal(streamedText, result);
});

test("streaming updates parse completion events and ignore upstream error details", async () => {
  let streamedText = "";
  const result = await streamChat({
    supabaseClient: {
      async invokeFunction() {
        return new Response(
          'data: {"choices":[{"delta":{"content":"Groq "}}]}\n\n' +
            'data: {"choices":[{"delta":{"content":"respondeu"}}]}\n\n' +
            "data: [DONE]\n\n",
          { status: 200, headers: { "content-type": "text/event-stream" } },
        );
      },
    },
    messages: [{ role: "user", content: "teste" }],
    onDelta: (delta) => { streamedText += delta; },
  });

  assert.equal(result, "Groq respondeu");
  assert.equal(streamedText, result);
});

test("local demo never calls Supabase and remains cancellable", async () => {
  let requestCount = 0;
  let demoText = "";
  const response = await streamChat({
    demoMode: true,
    supabaseClient: { async invokeFunction() { requestCount += 1; } },
    messages: [{ role: "user", content: "demo" }],
    onDelta: (delta) => { demoText += delta; },
  });

  assert.equal(requestCount, 0);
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

test("upstream failures are translated into short, non-technical messages", async (context) => {
  for (const [status, expected] of [
    [429, /ocupado/i],
    [502, /não foi possível gerar/i],
    [503, /não foi possível gerar/i],
  ]) {
    await context.test(`HTTP ${status}`, async () => {
      await assert.rejects(
        streamChat({
          supabaseClient: {
            async invokeFunction() {
              return Response.json({ error: { message: "provider-internal-secret-detail" } }, { status });
            },
          },
          messages: [{ role: "user", content: "teste" }],
        }),
        (error) => {
          assert.match(error.message, expected);
          assert.equal(error.message.includes("provider-internal-secret-detail"), false);
          assert.equal(/proxy|servidor|provedor/i.test(error.message), false);
          return true;
        },
      );
    });
  }
});

test("chat stays unavailable without an authenticated client", async () => {
  await assert.rejects(
    streamChat({ messages: [{ role: "user", content: "sem sessão" }] }),
    /Entre no Bloudia/i,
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
