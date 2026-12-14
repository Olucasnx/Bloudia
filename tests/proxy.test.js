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

test("streaming transports verified source links and the Google search suggestions widget", async () => {
  let answer = "";
  const sourceUpdates = [];
  await streamChat({
    supabaseClient: {
      async invokeFunction() {
        const text = JSON.stringify({ choices: [{ delta: { content: "Pesquisado." } }] });
        const grounding = JSON.stringify({
          sources: [
            { title: "Fonte oficial", url: "https://example.com/fonte" },
            { title: "Link inseguro", url: "javascript:alert(1)" },
          ],
          searchSuggestionsHtml: '<a href="https://google.com/search?q=teste">Google</a>',
        });
        return new Response([
          `data: ${text}\n\n`,
          `event: sources\ndata: ${grounding}\n\n`,
          "data: [DONE]\n\n",
        ].join(""), { status: 200, headers: { "content-type": "text/event-stream" } });
      },
    },
    messages: [{ role: "user", content: "teste" }],
    onDelta: (delta) => { answer += delta; },
    onSources: (sources, metadata) => sourceUpdates.push({ sources, metadata }),
  });

  assert.equal(answer, "Pesquisado.");
  assert.deepEqual(sourceUpdates, [{
    sources: [{ title: "Fonte oficial", url: "https://example.com/fonte" }],
    metadata: { searchSuggestionsHtml: '<a href="https://google.com/search?q=teste">Google</a>' },
  }]);
});

test("retired Muse model IDs safely fall back to the Gemini default", async () => {
  let requestPayload;
  let streamedText = "";
  const response = await streamChat({
    modelId: "meta/muse-ember-1.1:free",
    supabaseClient: {
      async invokeFunction(payload) {
        requestPayload = payload;
        return new Response(
          'data: {"choices":[{"delta":{"content":"Groq respondeu"}}]}\n\n' + "data: [DONE]\n\n",
          { status: 200, headers: { "content-type": "text/event-stream" } },
        );
      },
    },
    messages: [{ role: "user", content: "teste" }],
    onDelta: (delta) => { streamedText += delta; },
  });

  assert.equal(response, "Groq respondeu");
  assert.equal(streamedText, response);
  assert.equal(requestPayload.modelId, "gemini-3.5-flash-lite");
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
  assert.equal(requestPayload.modelId, "gemini-3.5-flash-lite");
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

test("chat streaming also accepts plain text deltas from compatible OpenAI-style providers", async () => {
  const response = await streamChat({
    supabaseClient: {
      async invokeFunction() {
        return new Response(
          'data: {"choices":[{"delta":{"text":"Compatível"}}]}\n\n' + "data: [DONE]\n\n",
          { status: 200, headers: { "content-type": "text/event-stream" } },
        );
      },
    },
    messages: [{ role: "user", content: "teste" }],
  });
  assert.equal(response, "Compatível");
});

test("successful chat responses expose the shared five-hour quota and update it after completion", async () => {
  let quotaSnapshot;
  const initialQuota = {
    dailyLimitMs: 18_000_000,
    usedMs: 0,
    reservedMs: 900_000,
    remainingMs: 17_100_000,
    requestReservationMs: 900_000,
    resetAt: "2026-12-07T00:00:00.000Z",
    usageDay: "2026-12-06",
  };
  const finalQuota = {
    ...initialQuota,
    usedMs: 2_500,
    reservedMs: 0,
    remainingMs: 17_997_500,
    requestReservationMs: 0,
  };
  const response = await streamChat({
    supabaseClient: {
      async invokeFunction() {
        return new Response(
          'data: {"choices":[{"delta":{"content":"Concluída"}}]}\n\n' +
            `event: quota\ndata: ${JSON.stringify({ dailyQuota: finalQuota })}\n\n` +
            "data: [DONE]\n\n",
          {
            status: 200,
            headers: {
              "content-type": "text/event-stream",
              "x-chat-quota-limit-milliseconds": "18000000",
              "x-chat-quota-used-milliseconds": "0",
              "x-chat-quota-reserved-milliseconds": "900000",
              "x-chat-quota-remaining-milliseconds": "17100000",
              "x-chat-quota-request-reservation-milliseconds": "900000",
              "x-chat-quota-reset": "2026-12-07T00:00:00.000Z",
              "x-chat-quota-day": "2026-12-06",
            },
          },
        );
      },
    },
    modelId: "openai/gpt-oss-20b",
    messages: [{ role: "user", content: "teste" }],
    onQuota: (quota) => { quotaSnapshot = quota; },
  });
  assert.equal(response, "Concluída");
  assert.deepEqual(quotaSnapshot, finalQuota);
});

test("shared quota exhaustion is distinct from provider rate limiting and updates the balance", async () => {
  let quotaSnapshot;
  const rejectedQuota = {
    dailyLimitMs: 18_000_000,
    usedMs: 18_000_000,
    reservedMs: 0,
    remainingMs: 0,
    requestReservationMs: 0,
    resetAt: "2026-12-07T00:00:00.000Z",
    usageDay: "2026-12-06",
  };
  await assert.rejects(
    streamChat({
      supabaseClient: {
        async invokeFunction() {
          return Response.json({
            error: {
              code: "DAILY_QUOTA_EXCEEDED",
              message: "private quota detail",
              dailyQuota: rejectedQuota,
            },
          }, { status: 429 });
        },
      },
      modelId: "openai/gpt-oss-20b",
      messages: [{ role: "user", content: "teste" }],
      onQuota: (quota) => { quotaSnapshot = quota; },
    }),
    (error) => {
      assert.match(error.message, /cota diária de 5 horas está insuficiente/i);
      assert.match(error.message, /saldo atual é de 0,00 h/i);
      assert.match(error.message, /tente novamente após a renovação/i);
      assert.doesNotMatch(error.message, /\d+ minutos por resposta/i);
      assert.equal(error.message.includes("private quota detail"), false);
      return true;
    },
  );
  assert.deepEqual(quotaSnapshot, rejectedQuota);
});

test("stream failure accepts a server refund update and exposes a safe request reference", async () => {
  let quotaSnapshot;
  await assert.rejects(
    streamChat({
      supabaseClient: {
        async invokeFunction() {
          return new Response(
            'event: quota\ndata: {"dailyQuota":{"dailyLimitMs":18000000,"usedMs":1800000,"reservedMs":0,"remainingMs":16200000,"requestReservationMs":0,"resetAt":"2026-12-07T00:00:00.000Z","usageDay":"2026-12-06"}}\n\n' +
              'event: error\ndata: {"error":true,"requestId":"req-safe-123"}\n\n',
            { status: 200, headers: { "content-type": "text/event-stream" } },
          );
        },
      },
      messages: [{ role: "user", content: "teste" }],
      onQuota: (quota) => { quotaSnapshot = quota; },
    }),
    (error) => {
      assert.match(error.message, /não concluiu a resposta/i);
      assert.match(error.message, /req-safe-123/);
      return true;
    },
  );
  assert.deepEqual(quotaSnapshot, {
    dailyLimitMs: 18_000_000,
    usedMs: 1_800_000,
    reservedMs: 0,
    remainingMs: 16_200_000,
    requestReservationMs: 0,
    resetAt: "2026-12-07T00:00:00.000Z",
    usageDay: "2026-12-06",
  });
});

test("an empty successful HTTP stream is surfaced as an error with the server request ID", async () => {
  await assert.rejects(streamChat({
    supabaseClient: {
      async invokeFunction() {
        return new Response("data: [DONE]\n\n", {
          status: 200,
          headers: { "content-type": "text/event-stream", "X-Request-Id": "req-empty-123" },
        });
      },
    },
    messages: [{ role: "user", content: "teste" }],
  }), (error) => /sem enviar texto/i.test(error.message) && /req-empty-123/.test(error.message));
});

test("an interrupted stream without a completion marker preserves its server request ID", async () => {
  await assert.rejects(streamChat({
    supabaseClient: {
      async invokeFunction() {
        return new Response('data: {"choices":[{"delta":{"content":"resposta parcial"}}]}\n\n', {
          status: 200,
          headers: { "content-type": "text/event-stream", "X-Request-Id": "req-stream-123" },
        });
      },
    },
    messages: [{ role: "user", content: "teste" }],
  }), (error) => /encerrada antes da conclusão/i.test(error.message) && /req-stream-123/.test(error.message));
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

test("unstructured 503s identify the confirmed edge path and preserve platform request IDs", async () => {
  await assert.rejects(
    streamChat({
      supabaseClient: {
        async invokeFunction() {
          return new Response(JSON.stringify({
            error: { code: "GATEWAY_UNAVAILABLE", message: "private platform detail" },
          }), {
            status: 503,
            headers: {
              "content-type": "application/json",
              "X-Request-Id": "req-client-123",
              "sb-request-id": "sb-platform-456",
              "X-Bloudia-Proxy": "bloudia-ai-proxy",
            },
          });
        },
      },
      messages: [{ role: "user", content: "teste" }],
    }),
    (error) => {
      assert.match(error.message, /assistente está indisponível/i);
      assert.match(error.message, /código GATEWAY_UNAVAILABLE/i);
      assert.match(error.message, /proxy respondeu; a função principal não confirmou uma resposta/i);
      assert.match(error.message, /req-client-123/);
      assert.match(error.message, /sb-platform-456/);
      assert.equal(error.message.includes("private platform detail"), false);
      return true;
    },
  );
});

test("a tagged application 503 confirms both proxy and main handler", async () => {
  await assert.rejects(
    streamChat({
      supabaseClient: {
        async invokeFunction() {
          return Response.json({ error: { code: "INTERNAL_FAILURE", message: "private detail" } }, {
            status: 503,
            headers: {
              "X-Request-Id": "req-client-789",
              "X-Bloudia-Proxy": "bloudia-ai-proxy",
              "X-Bloudia-Handler": "bloudia-ai",
            },
          });
        },
      },
      messages: [{ role: "user", content: "teste" }],
    }),
    (error) => /proxy e função principal responderam/i.test(error.message) && /código INTERNAL_FAILURE/i.test(error.message),
  );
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
        assert.match(error.message, /verificar seu orçamento diário compartilhado/i);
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

  await context.test("Gemini rate limit", async () => {
    await assert.rejects(
      streamChat({
        supabaseClient: {
          async invokeFunction() {
            return Response.json({
              error: { code: "RATE_LIMITED", provider: "gemini", message: "private rate detail" },
            }, { status: 429 });
          },
        },
        messages: [{ role: "user", content: "teste" }],
      }),
      (error) => {
        assert.match(error.message, /Gemini atingiu um limite de uso/i);
        assert.equal(error.message.includes("private rate detail"), false);
        return true;
      },
    );
  });

  await context.test("Groq rate limit uses the generic safe message", async () => {
    await assert.rejects(
      streamChat({
        modelId: "openai/gpt-oss-20b",
        supabaseClient: {
          async invokeFunction() {
            return Response.json({
              error: { code: "RATE_LIMITED", provider: "groq", message: "private rate detail" },
            }, { status: 429 });
          },
        },
        messages: [{ role: "user", content: "teste" }],
      }),
      (error) => {
        assert.match(error.message, /O assistente está ocupado/i);
        assert.equal(error.message.includes("private rate detail"), false);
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

  await context.test("Supabase gateway errors recover their request ID from response headers", async () => {
    await assert.rejects(
      streamChat({
        supabaseClient: {
          async invokeFunction() {
            return new Response("upstream gateway unavailable", {
              status: 502,
              headers: { "sb-request-id": "sb-request-safe-123" },
            });
          },
        },
        messages: [{ role: "user", content: "teste" }],
      }),
      (error) => /HTTP 502/.test(error.message) && /sb-request-safe-123/.test(error.message),
    );
  });
});

test("failed chat transport preserves a safe request identifier from the Supabase client", async () => {
  await assert.rejects(
    streamChat({
      supabaseClient: {
        async invokeFunction() {
          const error = new Error("edge_function_request_failed");
          error.code = "EDGE_FUNCTION_REQUEST_FAILED";
          error.requestId = "req-20261206-transport123";
          throw error;
        },
      },
      messages: [{ role: "user", content: "teste" }],
    }),
    (error) => {
      assert.equal(error.code, "EDGE_CONNECTION_FAILED");
      assert.match(error.message, /não foi possível conectar/i);
      assert.match(error.message, /req-20261206-transport123/);
      return true;
    },
  );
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

test("authenticated chat transport adds a safe client request ID and preserves it on network failure", async () => {
  const priorFetch = globalThis.fetch;
  const client = new SupabaseClient();
  client.session = { access_token: "test-access-token", expires_at: Date.now() + 3_600_000 };
  let requestId = "";

  try {
    globalThis.fetch = async (url, init) => {
      assert.equal(String(url), "https://xzvuihlchawfpskumukw.supabase.co/functions/v1/bloudia-ai-proxy");
      const clientInfo = new Headers(init.headers).get("X-Client-Info") ?? "";
      requestId = clientInfo.match(/request-id=([A-Za-z0-9_-]{1,80})/)?.[1] ?? "";
      assert.match(clientInfo, /^bloudia-web; request-id=[A-Za-z0-9_-]{1,80}$/);
      return Response.json({ ok: true });
    };
    const response = await client.invokeFunction({ action: "chat" });
    assert.equal(response.status, 200);
    assert.match(requestId, /^[A-Za-z0-9_-]{1,80}$/);

    globalThis.fetch = async (url, init) => {
      assert.equal(String(url), "https://xzvuihlchawfpskumukw.supabase.co/functions/v1/bloudia-ai-proxy");
      const clientInfo = new Headers(init.headers).get("X-Client-Info") ?? "";
      requestId = clientInfo.match(/request-id=([A-Za-z0-9_-]{1,80})/)?.[1] ?? "";
      throw new TypeError("Failed to fetch");
    };
    await assert.rejects(
      client.invokeFunction({ action: "chat" }),
      (error) => error?.code === "EDGE_FUNCTION_REQUEST_FAILED" && error.requestId === requestId,
    );
  } finally {
    globalThis.fetch = priorFetch;
  }
});

test("Gemini speech uses the authenticated proxy and returns the WAV response", async () => {
  const priorFetch = globalThis.fetch;
  const client = new SupabaseClient();
  client.session = { access_token: "test-access-token", expires_at: Date.now() + 3_600_000 };
  const pcmWav = new Uint8Array(48).fill(1);
  let requestBody;
  let requestHeaders;

  try {
    globalThis.fetch = async (url, init) => {
      assert.equal(String(url), "https://xzvuihlchawfpskumukw.supabase.co/functions/v1/bloudia-ai-proxy");
      requestBody = JSON.parse(init.body);
      requestHeaders = new Headers(init.headers);
      return new Response(pcmWav, { status: 200, headers: { "content-type": "audio/wav" } });
    };
    const audio = await client.synthesizeSpeech("Resposta limpa.");

    assert.deepEqual(requestBody, { action: "speech", text: "Resposta limpa." });
    assert.equal(requestHeaders.get("authorization"), "Bearer test-access-token");
    assert.equal(requestHeaders.get("apikey"), "sb_publishable_FLq1NnCUGebQpKCH4kylOQ_fwQGXF2v");
    assert.equal(audio.type, "audio/wav");
    assert.deepEqual(new Uint8Array(await audio.arrayBuffer()), pcmWav);
  } finally {
    globalThis.fetch = priorFetch;
  }
});

test("Gemini speech errors are translated to safe voice-specific messages", async () => {
  const priorFetch = globalThis.fetch;
  const client = new SupabaseClient();
  client.session = { access_token: "test-access-token", expires_at: Date.now() + 3_600_000 };

  try {
    globalThis.fetch = async () => Response.json({
      error: {
        code: "SPEECH_PROVIDER_UNAVAILABLE",
        message: "private provider detail",
        requestId: "req-speech-safe-123",
      },
    }, { status: 429 });
    await assert.rejects(client.synthesizeSpeech("Resposta limpa."), (error) => {
      assert.equal(error.code, "SPEECH_PROVIDER_UNAVAILABLE");
      assert.match(error.message, /voz está ocupado/i);
      assert.equal(error.message.includes("private provider detail"), false);
      assert.equal(error.requestId, "req-speech-safe-123");
      return true;
    });
  } finally {
    globalThis.fetch = priorFetch;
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

test("Google OAuth uses PKCE and exchanges the callback code for a Supabase session", async () => {
  const priorWindow = globalThis.window;
  const priorFetch = globalThis.fetch;
  const origin = "https://bloudia.example.test";
  const values = new Map();
  let authorizationUrl = "";
  let exchangeBody = null;
  let cleanedUrl = "";
  const location = {
    origin,
    pathname: "/",
    href: `${origin}/`,
    assign(url) { authorizationUrl = String(url); },
  };
  globalThis.window = {
    location,
    sessionStorage: {
      getItem(key) { return values.get(key) ?? null; },
      setItem(key, value) { values.set(key, value); },
      removeItem(key) { values.delete(key); },
    },
    history: {
      state: null,
      replaceState(_state, _title, url) {
        cleanedUrl = String(url);
        location.href = new URL(cleanedUrl, origin).href;
      },
    },
  };
  globalThis.fetch = async (url, init = {}) => {
    const parsedUrl = new URL(String(url));
    if (parsedUrl.pathname === "/auth/v1/settings") return Response.json({ external: { google: true } });
    if (parsedUrl.pathname === "/auth/v1/token" && parsedUrl.searchParams.get("grant_type") === "pkce") {
      exchangeBody = JSON.parse(init.body);
      return Response.json({
        access_token: "google-access-token",
        refresh_token: "google-refresh-token",
        expires_in: 3600,
        user: { email: "google@example.test" },
      });
    }
    throw new Error(`Unexpected request to ${parsedUrl.pathname}`);
  };

  try {
    const client = new SupabaseClient();
    await client.signInWithGoogle();
    const authorize = new URL(authorizationUrl);
    const verifier = values.get("bloudia:supabase-session:v1:pkce-verifier");
    const digest = await globalThis.crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
    const expectedChallenge = Buffer.from(digest).toString("base64url");
    assert.equal(authorize.pathname, "/auth/v1/authorize");
    assert.equal(authorize.searchParams.get("provider"), "google");
    assert.equal(authorize.searchParams.get("redirect_to"), origin);
    assert.equal(authorize.searchParams.get("code_challenge_method"), "s256");
    assert.equal(authorize.searchParams.get("code_challenge"), expectedChallenge);

    location.href = `${origin}/?code=google-auth-code&state=oauth-state`;
    const session = await client.restoreSession();
    assert.equal(session.access_token, "google-access-token");
    assert.deepEqual(exchangeBody, { auth_code: "google-auth-code", code_verifier: verifier });
    assert.equal(cleanedUrl, "/");
    assert.equal(values.has("bloudia:supabase-session:v1:pkce-verifier"), false);
    assert.equal(JSON.parse(values.get("bloudia:supabase-session:v1")).user.email, "google@example.test");
  } finally {
    globalThis.fetch = priorFetch;
    if (priorWindow === undefined) delete globalThis.window;
    else globalThis.window = priorWindow;
  }
});

test("Google login explains when its Supabase provider is still disabled", async () => {
  const priorWindow = globalThis.window;
  const priorFetch = globalThis.fetch;
  const origin = "https://bloudia.example.test";
  let authorizationUrl = "";
  globalThis.window = {
    location: { origin, assign(url) { authorizationUrl = String(url); } },
    sessionStorage: { setItem() { assert.fail("must not store a PKCE verifier when Google is disabled"); } },
  };
  globalThis.fetch = async () => Response.json({ external: { google: false } });

  try {
    await assert.rejects(
      new SupabaseClient().signInWithGoogle(),
      /Google ainda não foi ativado nas configurações do Supabase/i,
    );
    assert.equal(authorizationUrl, "");
  } finally {
    globalThis.fetch = priorFetch;
    if (priorWindow === undefined) delete globalThis.window;
    else globalThis.window = priorWindow;
  }
});

test("provider error diagnostics do not render credential-shaped fields", async () => {
  const fakeKey = "gsk_" + "x".repeat(52);
  const supabaseClient = {
    invokeFunction: async () => Response.json({
      error: { code: "PROVIDER_UNAVAILABLE", providerCode: fakeKey, requestId: fakeKey, providerRequestId: fakeKey },
    }, { status: 502, headers: { "sb-request-id": fakeKey } }),
  };
  await assert.rejects(
    streamChat({ supabaseClient, messages: [{ role: "user", content: "Olá" }] }),
    (error) => error.code === "PROVIDER_UNAVAILABLE" && !error.message.includes(fakeKey),
  );
});
