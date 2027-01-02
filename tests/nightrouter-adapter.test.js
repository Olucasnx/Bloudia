import test from "node:test";
import assert from "node:assert/strict";
import {
  NIGHTROUTER_CHAT_COMPLETIONS_URL,
  NIGHTROUTER_MODELS_URL,
  NightRouterApiError,
  fetchNightRouterChatCompletion,
  fetchNightRouterModels,
} from "../supabase/functions/_shared/nightrouter-adapter.js";

const API_KEY = "nr-mock-secret-do-not-leak";

test("NightRouter discovery authenticates server-side and preserves usable model IDs and names", async () => {
  let request;
  const models = await fetchNightRouterModels(API_KEY, {
    cache: false,
    fetchImpl: async (url, init) => {
      request = { url, init };
      return Response.json({ data: [
        { id: "anthropic/claude-fable-5", name: "Claude Fable 5", owned_by: "Anthropic" },
        { id: "gpt-next-mini", owned_by: "OpenAI" },
        { id: "bad model id", name: "Ignore malformed ID" },
        { id: "image-model", endpoints: ["/v1/images/generations"] },
        { id: "gpt-next-mini", name: "Duplicate" },
      ] });
    },
  });
  assert.equal(request.url, NIGHTROUTER_MODELS_URL);
  assert.equal(request.init.headers.Authorization, `Bearer ${API_KEY}`);
  assert.deepEqual(models.map(({ id }) => id), ["anthropic/claude-fable-5", "gpt-next-mini"]);
  assert.equal(models[0].displayName, "Claude Fable 5");
  assert.equal(models[0].providerId, "nightrouter");
  assert.equal(models[1].displayName, "gpt-next-mini");
});

test("NightRouter chat forwards only validated chat input and streams the provider response", async () => {
  let request;
  const response = new Response("data: [DONE]\n\n", { headers: { "Content-Type": "text/event-stream" } });
  const result = await fetchNightRouterChatCompletion({
    apiKey: API_KEY,
    model: "anthropic/claude-fable-5",
    messages: [{ role: "user", content: "Hello" }],
    temperature: 0.6,
    maxOutputTokens: 256,
    fetchImpl: async (url, init) => { request = { url, init }; return response; },
  });
  assert.equal(request.url, NIGHTROUTER_CHAT_COMPLETIONS_URL);
  assert.equal(request.init.headers.Authorization, `Bearer ${API_KEY}`);
  assert.deepEqual(JSON.parse(request.init.body), {
    model: "anthropic/claude-fable-5",
    messages: [{ role: "user", content: "Hello" }],
    stream: true,
    temperature: 0.6,
    max_tokens: 256,
  });
  assert.equal(result.response, response);
});

test("NightRouter errors sanitize upstream bodies and retain only bounded status and retry metadata", async () => {
  await assert.rejects(fetchNightRouterModels(API_KEY, {
    cache: false,
    fetchImpl: async () => new Response(API_KEY, { status: 429, headers: { "Retry-After": "12" } }),
  }), (error) => {
    assert.ok(error instanceof NightRouterApiError);
    assert.equal(error.status, 429);
    assert.equal(error.code, "nightrouter_rate_limited");
    assert.equal(error.retryAfter, "12");
    assert.equal(error.message.includes(API_KEY), false);
    return true;
  });
});

test("NightRouter rejects invalid IDs and malformed catalogs before exposing models", async () => {
  let called = false;
  await assert.rejects(fetchNightRouterModels("", { fetchImpl: async () => { called = true; return Response.json({ data: [] }); } }),
    (error) => error instanceof NightRouterApiError && error.code === "nightrouter_configuration_missing");
  assert.equal(called, false);
  await assert.rejects(fetchNightRouterModels(API_KEY, {
    cache: false,
    fetchImpl: async () => Response.json({ invalid: [] }),
  }), (error) => error.code === "nightrouter_invalid_response");
  await assert.rejects(fetchNightRouterChatCompletion({
    apiKey: API_KEY,
    model: "bad model",
    messages: [{ role: "user", content: "Hello" }],
    fetchImpl: async () => { called = true; return new Response("ok"); },
  }), (error) => error.code === "nightrouter_model_id_invalid");
  assert.equal(called, false);
});
