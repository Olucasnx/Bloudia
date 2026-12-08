import assert from "node:assert/strict";
import test from "node:test";
import {
  DEFAULT_OPENROUTER_MODEL,
  OPENROUTER_KEYS_URL,
  readOpenRouterConfig,
  redactSecret,
  requestOpenRouterChat,
} from "../services/openrouter.js";

function makeStream(chunks) {
  return {
    async *[Symbol.asyncIterator]() {
      for (const chunk of chunks) yield chunk;
    },
  };
}

test("OpenRouter config reads its key only from the environment and supports a model slug override", () => {
  assert.throws(() => readOpenRouterConfig({}), (error) => {
    assert.match(error.message, /OPENROUTER_API_KEY is not set/);
    assert.equal(error.message.includes(OPENROUTER_KEYS_URL), true);
    return true;
  });
  assert.deepEqual(readOpenRouterConfig({
    OPENROUTER_API_KEY: "  local-test-key  ",
    OPENROUTER_MODEL: "anthropic/claude-opus-5.5",
  }), {
    apiKey: "local-test-key",
    model: "anthropic/claude-opus-5.5",
  });
  assert.deepEqual(readOpenRouterConfig({ OPENROUTER_API_KEY: "local-test-key" }), {
    apiKey: "local-test-key",
    model: DEFAULT_OPENROUTER_MODEL,
  });
});

test("OpenRouter chat sends the exact slug and streams a non-empty answer", async () => {
  let request;
  let streamed = "";
  const answer = await requestOpenRouterChat({
    client: {
      chat: {
        async send(options) {
          request = options;
          return makeStream([
            { choices: [{ delta: { content: "OpenRouter " } }] },
            { choices: [{ delta: { content: "conectado." } }] },
          ]);
        },
      },
    },
    model: "meta/muse-ember-1.1:free",
    prompt: "  Diga olá  ",
    onText: (delta) => { streamed += delta; },
  });

  assert.equal(answer, "OpenRouter conectado.");
  assert.equal(streamed, answer);
  assert.deepEqual(request, {
    chatRequest: {
      model: "meta/muse-ember-1.1:free",
      messages: [{ role: "user", content: "Diga olá" }],
      maxCompletionTokens: 512,
      stream: true,
    },
  });
});

test("OpenRouter surfaces provider and empty-response errors", async (context) => {
  await context.test("provider stream error", async () => {
    await assert.rejects(
      requestOpenRouterChat({
        client: { chat: { async send() { return makeStream([{ error: { message: "provider rejected the request" } }]); } } },
        model: "meta/muse-ember-1.1:free",
        prompt: "test",
      }),
      /provider rejected the request/,
    );
  });

  await context.test("empty response", async () => {
    await assert.rejects(
      requestOpenRouterChat({
        client: { chat: { async send() { return makeStream([{ choices: [{ delta: {} }] }]); } } },
        model: "meta/muse-ember-1.1:free",
        prompt: "test",
      }),
      /empty response/i,
    );
  });

  await context.test("missing prompt", async () => {
    await assert.rejects(
      requestOpenRouterChat({ client: { chat: { async send() { throw new Error("must not run"); } } }, prompt: "   " }),
      /non-empty prompt/i,
    );
  });
});

test("API keys are redacted from error text", () => {
  assert.equal(redactSecret("Request failed with local-test-key", "local-test-key"), "Request failed with [redacted]");
});
