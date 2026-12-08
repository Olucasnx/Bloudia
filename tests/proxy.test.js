import assert from "node:assert/strict";
import test from "node:test";
import { streamChat } from "../services/aiProvider.js";
import { SupabaseClient } from "../services/supabaseClient.js";

test("chat sends only the selected model ID and conversation preferences through the authenticated client", async () => {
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
    modelId: "openai/gpt-oss-20b",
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
    modelId: "openai/gpt-oss-20b",
    messages: [{ role: "user", content: "teste" }],
    systemPrompt: "Responda com clareza.",
    temperature: 0.4,
  });
  assert.equal(JSON.stringify(requestPayload).includes("client-secret"), false);
  assert.equal(JSON.stringify(requestPayload).includes("client-controlled-model"), false);
  assert.equal(JSON.stringify(requestPayload).includes("attacker.example"), false);
});

test("OpenRouter model slug streams through the same authenticated client without Groq quota headers", async () => {
  let requestPayload;
  let streamedText = "";
  let quotaUpdates = 0;
  const modelId = "meta/muse-ember-1.1:free";
  const response = await streamChat({
    modelId,
    supabaseClient: {
      async invokeFunction(payload) {
        requestPayload = payload;
        return new Response(
          'data: {"choices":[{"delta":{"content":"OpenRouter "}}]}\n\n' +
            'data: {"choices":[{"delta":{"content":"respondeu"}}]}\n\n' +
            "data: [DONE]\n\n",
          { status: 200, headers: { "content-type": "text/event-stream" } },
        );
      },
    },
    messages: [{ role: "user", content: "teste" }],
    onDelta: (delta) => { streamedText += delta; },
    onQuota: () => { quotaUpdates += 1; },
  });

  assert.equal(response, "OpenRouter respondeu");
  assert.equal(streamedText, response);
  assert.equal(requestPayload.modelId, modelId);
  assert.equal(quotaUpdates, 0);
});

test("client request falls back to the fixed default for an unrecognized model ID", async () => {
  let requestPayload;
  await streamChat({
    modelId: "attacker-controlled-id",
    supabaseClient: {
      async invokeFunction(payload) {
        requestPayload = payload;
        return Response.json({ choices: [{ message: { content: "ok" } }] });
      },
    },
    messages: [{ role: "user", content: "teste" }],
  });
  assert.equal(requestPayload.modelId, "openai/gpt-oss-120b");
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

test("successful chat responses expose the selected model's updated quota to the client", async () => {
  let quotaSnapshot;
  const response = await streamChat({
    supabaseClient: {
      async invokeFunction() {
        return new Response("data: [DONE]\\n\\n", {
          status: 200,
          headers: {
            "content-type": "text/event-stream",
            "x-chat-quota-model": "openai/gpt-oss-20b",
            "x-chat-quota-limit": "20",
            "x-chat-quota-used": "1",
            "x-chat-quota-remaining": "19",
            "x-chat-quota-reset": "2026-12-07T00:00:00.000Z",
            "x-chat-quota-day": "2026-12-06",
          },
        });
      },
    },
    modelId: "openai/gpt-oss-20b",
    messages: [{ role: "user", content: "teste" }],
    onQuota: (quota) => { quotaSnapshot = quota; },
  });
  assert.equal(response, "");
  assert.deepEqual(quotaSnapshot, {
    modelId: "openai/gpt-oss-20b",
    dailyLimit: 20,
    used: 1,
    remaining: 19,
    resetAt: "2026-12-07T00:00:00.000Z",
    usageDay: "2026-12-06",
  });
});

test("model quota exhaustion is distinct from provider rate limiting and updates the quota view", async () => {
  let quotaSnapshot;
  await assert.rejects(
    streamChat({
      supabaseClient: {
        async invokeFunction() {
          return Response.json({
            error: {
              code: "MODEL_QUOTA_EXCEEDED",
              message: "private quota detail",
              modelId: "openai/gpt-oss-120b",
              dailyLimit: 5,
              used: 5,
              remaining: 0,
              resetAt: "2026-12-07T00:00:00.000Z",
              usageDay: "2026-12-06",
            },
          }, { status: 429 });
        },
      },
      modelId: "openai/gpt-oss-120b",
      messages: [{ role: "user", content: "teste" }],
      onQuota: (quota) => { quotaSnapshot = quota; },
    }),
    (error) => {
      assert.match(error.message, /limite diário/i);
      assert.match(error.message, /5 mensagens por dia/i);
      assert.match(error.message, /outro modelo/i);
      assert.equal(error.message.includes("private quota detail"), false);
      return true;
    },
  );
  assert.deepEqual(quotaSnapshot, {
    modelId: "openai/gpt-oss-120b",
    dailyLimit: 5,
    used: 5,
    remaining: 0,
    resetAt: "2026-12-07T00:00:00.000Z",
    usageDay: "2026-12-06",
  });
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
    [401, /sessão expirou/i],
    [429, /ocupado/i],
    [502, /HTTP 502/i],
    [503, /indisponível/i],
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
          return true;
        },
      );
    });
  }
});

test("server-side model diagnostics become safe, useful client messages", async (context) => {
  await context.test("unavailable model", async () => {
    await assert.rejects(
      streamChat({
        supabaseClient: {
          async invokeFunction() {
            return Response.json({
              error: {
                code: "MODEL_UNAVAILABLE",
                message: "private upstream model detail",
                upstreamStatus: 404,
                providerCode: "model_not_found",
                requestId: "req-model-not-found-123",
                providerRequestId: "groq-model-err-456",
              },
            }, { status: 422 });
          },
        },
        messages: [{ role: "user", content: "teste" }],
      }),
      (error) => {
        assert.match(error.message, /este modelo não está disponível/i);
        assert.match(error.message, /HTTP 404; código Groq model_not_found/);
        assert.match(error.message, /req-model-not-found-123/);
        assert.match(error.message, /groq-model-err-456/);
        assert.equal(error.message.includes("private upstream model detail"), false);
        return true;
      },
    );
  });

  await context.test("request rejected by selected model", async () => {
    await assert.rejects(
      streamChat({
        supabaseClient: {
          async invokeFunction() {
            return Response.json({
              error: {
                code: "MODEL_REQUEST_REJECTED",
                message: "private upstream detail",
                upstreamStatus: 400,
                providerCode: "invalid_parameter",
              },
            }, { status: 422 });
          },
        },
        messages: [{ role: "user", content: "teste" }],
      }),
      (error) => {
        assert.match(error.message, /não conseguiu processar/i);
        assert.match(error.message, /HTTP 400; código Groq invalid_parameter/);
        assert.equal(error.message.includes("private upstream detail"), false);
        return true;
      },
    );
  });

  await context.test("daily quota service unavailable", async () => {
    await assert.rejects(
      streamChat({
        supabaseClient: {
          async invokeFunction() {
            return Response.json({ error: { code: "QUOTA_SERVICE_UNAVAILABLE", message: "private database detail" } }, { status: 503 });
          },
        },
        messages: [{ role: "user", content: "teste" }],
      }),
      (error) => {
        assert.match(error.message, /verificar seu limite diário/i);
        assert.equal(error.message.includes("private database detail"), false);
        return true;
      },
    );
  });

  await context.test("missing server-side configuration", async () => {
    await assert.rejects(
      streamChat({
        supabaseClient: {
          async invokeFunction() {
            return Response.json({ error: { code: "ASSISTANT_UNAVAILABLE", message: "private config detail" } }, { status: 503 });
          },
        },
        messages: [{ role: "user", content: "teste" }],
      }),
      (error) => {
        assert.match(error.message, /não está configurado no servidor/i);
        assert.equal(error.message.includes("private config detail"), false);
        return true;
      },
    );
  });

  await context.test("missing OpenRouter key gives the correct key setup link", async () => {
    await assert.rejects(
      streamChat({
        modelId: "meta/muse-ember-1.1:free",
        supabaseClient: {
          async invokeFunction() {
            return Response.json({
              error: {
                code: "ASSISTANT_UNAVAILABLE",
                provider: "openrouter",
                message: "private config detail",
              },
            }, { status: 503 });
          },
        },
        messages: [{ role: "user", content: "teste" }],
      }),
      (error) => {
        assert.match(error.message, /https:\/\/openrouter\.ai\/keys/);
        assert.match(error.message, /OPENROUTER_API_KEY/);
        assert.equal(error.message.includes("private config detail"), false);
        return true;
      },
    );
  });

  await context.test("malformed server-side credential", async () => {
    await assert.rejects(
      streamChat({
        supabaseClient: {
          async invokeFunction() {
            return Response.json({
              error: {
                code: "ASSISTANT_CONFIGURATION_ERROR",
                message: "private header detail",
                requestId: "req-invalid-credential-123",
              },
            }, { status: 503 });
          },
        },
        messages: [{ role: "user", content: "teste" }],
      }),
      (error) => {
        assert.match(error.message, /credencial do assistente está malformada no servidor/i);
        assert.match(error.message, /req-invalid-credential-123/);
        assert.equal(error.message.includes("private header detail"), false);
        return true;
      },
    );
  });

  await context.test("invalid server-side credential", async () => {
    await assert.rejects(
      streamChat({
        supabaseClient: {
          async invokeFunction() {
            return Response.json({ error: { code: "PROVIDER_AUTH_ERROR", message: "private auth detail" } }, { status: 503 });
          },
        },
        messages: [{ role: "user", content: "teste" }],
      }),
      (error) => {
        assert.match(error.message, /autenticação do assistente falhou/i);
        assert.equal(error.message.includes("private auth detail"), false);
        return true;
      },
    );
  });
});

test("provider failures include safe HTTP details and request references", async (context) => {
  await context.test("upstream network failure", async () => {
    await assert.rejects(
      streamChat({
        supabaseClient: {
          async invokeFunction() {
            return Response.json({
              error: {
                code: "PROVIDER_UNAVAILABLE",
                message: "private provider detail",
                requestId: "req-20261206-abc123",
                failureStage: "upstream_network",
                networkCode: "timeout",
              },
            }, { status: 502 });
          },
        },
        messages: [{ role: "user", content: "teste" }],
      }),
      (error) => {
        assert.match(error.message, /conexão com o Groq expirou/i);
        assert.match(error.message, /HTTP 502/);
        assert.match(error.message, /req-20261206-abc123/);
        assert.equal(error.message.includes("private provider detail"), false);
        return true;
      },
    );
  });

  await context.test("upstream HTTP failure", async () => {
    await assert.rejects(
      streamChat({
        supabaseClient: {
          async invokeFunction() {
            return Response.json({
              error: {
                code: "PROVIDER_UNAVAILABLE",
                message: "private provider detail",
                requestId: "req-20261206-def456",
                upstreamStatus: 500,
                providerCode: "server_error",
                providerRequestId: "groq-request-789",
              },
            }, { status: 502 });
          },
        },
        messages: [{ role: "user", content: "teste" }],
      }),
      (error) => {
        assert.match(error.message, /Groq não conseguiu concluir/i);
        assert.match(error.message, /HTTP 500; código Groq server_error/);
        assert.match(error.message, /req-20261206-def456/);
        assert.match(error.message, /groq-request-789/);
        assert.equal(error.message.includes("private provider detail"), false);
        return true;
      },
    );
  });
});

test("session refresh failures keep an actionable login error instead of becoming a network error", async () => {
  const sessionError = new Error("Sua sessão expirou. Entre novamente no Bloudia.");
  sessionError.code = "SESSION_EXPIRED";
  await assert.rejects(
    streamChat({
      supabaseClient: {
        async invokeFunction() { throw sessionError; },
      },
      messages: [{ role: "user", content: "teste" }],
    }),
    (error) => {
      assert.equal(error.code, "SESSION_EXPIRED");
      assert.match(error.message, /sessão expirou/i);
      assert.equal(/conectar|internet/i.test(error.message), false);
      return true;
    },
  );
});

test("missing Supabase access token is identified as an expired session", async () => {
  const client = new SupabaseClient();
  await assert.rejects(
    client.getAccessToken(),
    (error) => error?.code === "SESSION_EXPIRED" && /sessão expirou/i.test(error.message),
  );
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
