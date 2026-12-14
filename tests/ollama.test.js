import assert from "node:assert/strict";
import test from "node:test";
import {
  createOllamaClient,
  formatOllamaError,
  OLLAMA_CLOUD_HOST,
  OLLAMA_MODEL_ID,
  ollamaErrorStatus,
  readOllamaConfig,
  redactSecret,
  requestOllamaChat,
} from "../services/ollama.js";

function makeStream(chunks) {
  return {
    async *[Symbol.asyncIterator]() {
      for (const chunk of chunks) yield chunk;
    },
  };
}

test("Ollama config requires OLLAMA_API_KEY and pins the requested cloud model", () => {
  assert.throws(() => readOllamaConfig({}), /OLLAMA_API_KEY is not set/);
  assert.deepEqual(readOllamaConfig({ OLLAMA_API_KEY: "  local-test-key  " }), {
    apiKey: "local-test-key",
    model: OLLAMA_MODEL_ID,
  });
  assert.throws(() => readOllamaConfig({ OLLAMA_API_KEY: "bad\nkey" }), /unsupported characters/);
});

test("client sends the bearer key to Ollama Cloud and never changes the model", async () => {
  let request;
  const client = createOllamaClient("local-test-key", {
    fetchImpl: async (url, init) => {
      request = { url: String(url), headers: new Headers(init.headers), body: JSON.parse(init.body) };
      return new Response([
        `${JSON.stringify({ model: OLLAMA_MODEL_ID, message: { role: "assistant", content: "Olá" }, done: false })}\n`,
        `${JSON.stringify({ model: OLLAMA_MODEL_ID, message: { role: "assistant", content: "!" }, done: true })}\n`,
      ].join(""), { status: 200, headers: { "content-type": "application/x-ndjson" } });
    },
  });
  let output = "";
  const answer = await requestOllamaChat({
    client,
    prompt: "  Diga olá  ",
    onText: (delta) => { output += delta; },
  });

  assert.equal(OLLAMA_CLOUD_HOST, "https://ollama.com");
  assert.equal(answer, "Olá!");
  assert.equal(output, answer);
  assert.equal(request.url, "https://ollama.com:443/api/chat");
  assert.equal(request.headers.get("authorization"), "Bearer local-test-key");
  assert.deepEqual(request.body.messages, [{ role: "user", content: "Diga olá" }]);
  assert.equal(request.body.model, OLLAMA_MODEL_ID);
  assert.equal(request.body.stream, true);
  assert.equal(JSON.stringify(request).includes("local-test-key"), false);
});

test("chat helper streams deltas, rejects empty prompts, and reports empty replies", async (context) => {
  await context.test("streamed response", async () => {
    let output = "";
    const answer = await requestOllamaChat({
      client: { async chat(options) {
        assert.equal(options.model, OLLAMA_MODEL_ID);
        assert.equal(options.stream, true);
        return makeStream([
          { message: { content: "Ollama " }, done: false },
          { message: { content: "respondeu." }, done: true },
        ]);
      } },
      prompt: "teste",
      onText: (delta) => { output += delta; },
    });
    assert.equal(answer, "Ollama respondeu.");
    assert.equal(output, answer);
  });

  await context.test("empty prompt", async () => {
    await assert.rejects(
      requestOllamaChat({ client: { chat() { assert.fail("must not call Ollama"); } }, prompt: "  " }),
      /non-empty prompt/i,
    );
  });

  await context.test("empty response", async () => {
    await assert.rejects(
      requestOllamaChat({ client: { async chat() { return makeStream([{ message: { content: "" }, done: true }]); } }, prompt: "test" }),
      /empty response/i,
    );
  });
});

test("Ollama error status is mapped without leaking the key", async () => {
  const apiKey = "local-secret-key";
  assert.equal(ollamaErrorStatus({ status_code: 402 }), 402);
  assert.match(formatOllamaError({ status_code: 401 }, apiKey), /authentication failed.*OLLAMA_API_KEY/i);
  assert.match(formatOllamaError({ status_code: 402 }, apiKey), /credits.*HTTP 402/i);
  assert.match(formatOllamaError({ status_code: 404 }, apiKey), /glm-5\.3-flash.*HTTP 404/i);
  assert.match(formatOllamaError({ status_code: 429 }, apiKey), /usage limit.*HTTP 429/i);
  assert.equal(redactSecret(`Authorization: Bearer ${apiKey}; key=${apiKey}`, apiKey), "Authorization: Bearer [redacted] key=[redacted]");
  assert.equal(formatOllamaError(new Error(`failed ${apiKey}`), apiKey).includes(apiKey), false);
});
