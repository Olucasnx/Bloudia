import test from "node:test";
import assert from "node:assert/strict";
import {
  ARENA_CHAT_COMPLETIONS_URL,
  ARENA_MODELS_URL,
  ARENA_ROUTER_MODEL_ID,
  ArenaApiError,
  classifyArenaErrorStatus,
  fetchArenaChatCompletion,
  fetchArenaModels,
  isArenaChatCompletionModel,
  normalizeRetryAfter,
} from "../supabase/functions/_shared/arena-adapter.js";

const SECRET = "arena-mock-secret-do-not-leak";
const MODEL = "mock-provider/model-original-id";

function sse(headers = {}) {
  return new Response("data: [DONE]\n\n", { headers: { "Content-Type": "text/event-stream", ...headers } });
}

test("Arena model discovery uses bearer authentication and preserves upstream model ids and metadata", async () => {
  let call;
  const payload = { object: "list", data: [{ id: MODEL, owned_by: "mock-owner", context_length: 4096 }] };
  const result = await fetchArenaModels(SECRET, { fetchImpl: async (url, init) => {
    call = { url, init };
    return Response.json(payload);
  } });
  assert.equal(call.url, ARENA_MODELS_URL);
  assert.equal(call.init.headers.Authorization, `Bearer ${SECRET}`);
  assert.equal(result.data[0].id, MODEL);
  assert.equal(result.data[0].owned_by, "mock-owner");
});

test("Arena chat catalog includes accessible text chat models and filters non-chat endpoints", () => {
  assert.equal(isArenaChatCompletionModel({ id: MODEL, supported_endpoints: ["/v1/chat/completions"], output_modalities: ["text"] }), true);
  assert.equal(isArenaChatCompletionModel({ id: "arena-auto" }), false);
  assert.equal(isArenaChatCompletionModel({ id: "image-only", output_modalities: ["image"] }), false);
  assert.equal(isArenaChatCompletionModel({ id: "embed-only", type: "embedding" }), false);
  assert.equal(isArenaChatCompletionModel({ id: "no-chat", endpoints: ["/v1/images/generations"] }), false);
});

test("Arena chat selection forwards OpenAI-compatible controls and returns router metadata separately", async () => {
  let call;
  const result = await fetchArenaChatCompletion({
    apiKey: SECRET,
    model: ARENA_ROUTER_MODEL_ID,
    messages: [{ role: "user", content: "mock question" }],
    temperature: 0.4,
    topP: 0.85,
    maxOutputTokens: 321,
    stop: ["STOP"],
    fetchImpl: async (url, init) => {
      call = { url, init };
      return sse({ "X-Arena-Routing-Mode": "router" });
    },
  });
  assert.equal(call.url, ARENA_CHAT_COMPLETIONS_URL);
  assert.equal(call.init.headers.Authorization, `Bearer ${SECRET}`);
  assert.deepEqual(JSON.parse(call.init.body), {
    model: "arena-auto",
    messages: [{ role: "user", content: "mock question" }],
    stream: true,
    max_tokens: 321,
    temperature: 0.4,
    top_p: 0.85,
    stop: ["STOP"],
  });
  assert.equal(result.requestedModel, "arena-auto");
  assert.equal(result.routingMode, "router");
  assert.equal(result.response.headers.get("x-arena-routing-mode"), "router");
});

test("Arena JSON fallback has bounded parsing and detects router labels from the payload", async () => {
  const result = await fetchArenaChatCompletion({
    apiKey: SECRET,
    model: MODEL,
    messages: [{ role: "user", content: "hello" }],
    fetchImpl: async () => Response.json({ model: "arena-router", choices: [{ message: { content: "mock JSON answer" } }] }),
  });
  assert.equal(result.routingMode, "router");
  assert.equal(result.jsonPayload.choices[0].message.content, "mock JSON answer");
});

test("Arena direct model selection is distinguished from router selection", async () => {
  const result = await fetchArenaChatCompletion({
    apiKey: SECRET,
    model: MODEL,
    messages: [{ role: "user", content: "hello" }],
    fetchImpl: async () => sse(),
  });
  assert.equal(result.requestedModel, MODEL);
  assert.equal(result.routingMode, "direct");
});

test("Arena rejects absent/malformed credentials before making a request", async () => {
  let called = false;
  await assert.rejects(fetchArenaModels("", { fetchImpl: async () => { called = true; return Response.json({ data: [] }); } }),
    (error) => error instanceof ArenaApiError && error.code === "arena_configuration_missing");
  assert.equal(called, false);
});

test("Arena discovery rejects malformed and duplicate model identifiers", async () => {
  for (const data of [[{ id: "valid" }, { id: "valid" }], [{ id: "bad id" }], [null]]) {
    await assert.rejects(fetchArenaModels(SECRET, { cache: false, fetchImpl: async () => Response.json({ data }) }),
      (error) => error.code === "arena_invalid_response");
  }
});

test("Arena errors sanitize bodies, classify statuses, and normalize Retry-After", async () => {
  await assert.rejects(fetchArenaModels(SECRET, { cache: false, fetchImpl: async () => new Response(SECRET, {
    status: 429,
    headers: { "Retry-After": "7", "X-Arena-Trace-ID": "trace_mock_9" },
  }) }), (error) => {
    assert.equal(error.status, 429);
    assert.equal(error.code, "arena_rate_limited");
    assert.equal(error.retryAfter, "7");
    assert.equal(error.traceId, "trace_mock_9");
    assert.equal(error.message.includes(SECRET), false);
    return true;
  });
  assert.equal(classifyArenaErrorStatus(402), "arena_payment_required");
  assert.equal(normalizeRetryAfter("Wed, 21 Oct 2015 07:28:00 GMT", Date.parse("Wed, 21 Oct 2015 07:27:50 GMT")), "10");
  assert.equal(normalizeRetryAfter("not-a-date"), null);
});

test("Arena timeout maps to a sanitized 504 without leaking credential", async () => {
  await assert.rejects(fetchArenaModels(SECRET, {
    cache: false,
    timeoutMs: 5,
    fetchImpl: (_url, { signal }) => new Promise((_resolve, reject) => {
      signal.addEventListener("abort", () => reject(new Error(SECRET)), { once: true });
    }),
  }), (error) => error instanceof ArenaApiError && error.status === 504 && !error.message.includes(SECRET));
});

test("Arena completion validates inputs and rejects malformed response content types", async () => {
  await assert.rejects(fetchArenaChatCompletion({ apiKey: SECRET, model: "bad model", messages: [{ role: "user", content: "x" }] }),
    (error) => error.status === 400);
  await assert.rejects(fetchArenaChatCompletion({ apiKey: SECRET, model: "arena-router", messages: [{ role: "user", content: "x" }] }),
    (error) => error.code === "arena_model_id_invalid");
  await assert.rejects(fetchArenaChatCompletion({ apiKey: SECRET, model: MODEL, messages: [] }),
    (error) => error.status === 400);
  await assert.rejects(fetchArenaChatCompletion({ apiKey: SECRET, model: MODEL, messages: [{ role: "user", content: "x" }], fetchImpl: async () => new Response("nonsense", { headers: { "Content-Type": "text/plain" } }) }),
    (error) => error.code === "arena_invalid_response");
});
