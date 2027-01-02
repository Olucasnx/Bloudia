import assert from "node:assert/strict";
import test from "node:test";
import { requestApiChat } from "../services/aiProvider.js";

function makeSupabaseClient(accessToken = "test-user-token") {
  return { getAccessToken: async () => accessToken };
}

async function withFetch(mock, callback) {
  const previous = globalThis.fetch;
  globalThis.fetch = mock;
  try {
    return await callback();
  } finally {
    globalThis.fetch = previous;
  }
}

function streamResponse(events, provider = "nvidia") {
  return new Response(events, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "X-Bloudia-Provider": provider,
      "Cache-Control": "no-store",
    },
  });
}

test("the browser client sends the signed-in chat to /api/agent and streams only final answer text", async () => {
  const controller = new AbortController();
  const deltas = [];
  const answer = "## Exemplo\n\n```js\nconsole.log('olá');\n```";
  const events = [
    `data: ${JSON.stringify({ choices: [{ delta: { reasoning_content: "private chain of thought", content: "## Exemplo\n\n" } }] })}\n\n`,
    `data: ${JSON.stringify({ choices: [{ delta: { content: "```js\nconsole.log('olá');\n```" } }] })}\n\n`,
    "data: [DONE]\n\n",
  ].join("");

  await withFetch(async (url, init) => {
    assert.equal(url, "/api/agent");
    assert.equal(init.method, "POST");
    assert.equal(init.headers["Content-Type"], "application/json");
    assert.match(init.headers.Accept, /text\/event-stream/);
    assert.equal(init.headers.Authorization, "Bearer test-user-token");
    assert.equal(init.signal, controller.signal);
    const payload = JSON.parse(init.body);
    assert.deepEqual(payload.messages, [
      { role: "user", content: "Crie um botão." },
      { role: "assistant", content: "Qual estilo?" },
      { role: "user", content: "Com um exemplo de código." },
    ]);
    assert.match(payload.systemPrompt, /Engenheiro de software/);
    assert.equal(payload.temperature, 0.3);
    assert.equal(Object.hasOwn(payload, "modelId"), false);
    return streamResponse(events);
  }, async () => {
    const result = await requestApiChat({
      supabaseClient: makeSupabaseClient(),
      messages: [
        { role: "user", content: "Crie um botão." },
        { role: "assistant", content: "Qual estilo?" },
        { role: "user", content: "Com um exemplo de código." },
        { role: "system", content: "Este papel não deve sair do navegador." },
      ],
      systemPrompt: "Engenheiro de software",
      temperature: 0.3,
      signal: controller.signal,
      onDelta: (text) => deltas.push(text),
    });

    assert.deepEqual(result, { reply: answer, providerUsed: "nvidia", modelId: "nvidia/nemotron-3-ultra-550b-a55b" });
    assert.deepEqual(deltas, ["## Exemplo\n\n", "```js\nconsole.log('olá');\n```"]);
    assert.equal(deltas.join("").includes("private chain of thought"), false);
  });
});

test("the browser sends the selected model and records it for the completed response", async () => {
  await withFetch(async (_url, init) => {
    const payload = JSON.parse(init.body);
    assert.equal(payload.modelId, "gemini/gemini-3.5-flash-lite");
    return Response.json({ reply: "Resposta direta.", providerUsed: "gemini" });
  }, async () => {
    const result = await requestApiChat({
      supabaseClient: makeSupabaseClient(),
      prompt: "Resuma em uma frase.",
      modelId: "gemini/gemini-3.5-flash-lite",
    });
    assert.deepEqual(result, {
      reply: "Resposta direta.",
      providerUsed: "gemini",
      modelId: "gemini/gemini-3.5-flash-lite",
    });
  });
});

test("the client accepts a single prompt and safely displays structured provider errors", async () => {
  await withFetch(async (_url, init) => {
    assert.equal(JSON.parse(init.body).prompt, "Olá");
    return Response.json({
      error: {
        code: "PROVIDERS_UNAVAILABLE",
        message: "Os provedores de IA estão indisponíveis ou atingiram seus limites. Tente novamente em alguns instantes.",
      },
    }, { status: 502 });
  }, async () => {
    await assert.rejects(
      requestApiChat({ supabaseClient: makeSupabaseClient(), prompt: "Olá" }),
      /provedores de IA estão indisponíveis/i,
    );
  });

  await withFetch(async () => Response.json({
    error: { message: "Falha privada NVIDIA_API_KEY=nvapi-n-123456789012345678901234567890" },
  }, { status: 500 }), async () => {
    await assert.rejects(
      requestApiChat({ supabaseClient: makeSupabaseClient(), prompt: "Olá" }),
      /Não foi possível gerar uma resposta/,
    );
  });
});

test("the client respects cancellation, requires an access token, and reports an unavailable deployment", async () => {
  const aborted = new AbortController();
  aborted.abort();
  await assert.rejects(requestApiChat({ messages: [{ role: "user", content: "Oi" }], signal: aborted.signal }), { name: "AbortError" });

  await assert.rejects(
    requestApiChat({ supabaseClient: makeSupabaseClient(""), prompt: "Olá" }),
    /Entre na sua conta/i,
  );

  await withFetch(async () => { throw new TypeError("network failed"); }, async () => {
    await assert.rejects(
      requestApiChat({ supabaseClient: makeSupabaseClient(), messages: [{ role: "user", content: "Oi" }] }),
      /publicação da Vercel e da Edge Function do Supabase/i,
    );
  });
});

test("NightRouter selection is sent as a dynamic model ID and provider metadata is retained", async () => {
  await withFetch(async (_url, init) => {
    assert.equal(JSON.parse(init.body).modelId, "anthropic/claude-fable-5");
    return Response.json({ reply: "Resposta NightRouter.", providerUsed: "nightrouter" }, {
      headers: { "X-Bloudia-Model": "anthropic/claude-fable-5" },
    });
  }, async () => {
    const result = await requestApiChat({
      supabaseClient: makeSupabaseClient(),
      prompt: "Resuma em uma frase.",
      modelId: "anthropic/claude-fable-5",
    });
    assert.deepEqual(result, {
      reply: "Resposta NightRouter.",
      providerUsed: "nightrouter",
      modelId: "anthropic/claude-fable-5",
    });
  });
});
