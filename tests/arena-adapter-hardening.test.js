import assert from "node:assert/strict";
import test from "node:test";
import { ArenaApiError, fetchArenaChatCompletion, fetchArenaModels } from "../supabase/functions/_shared/arena-adapter.js";

const MOCK_KEY = "arena-hardening-test-key";

function okModels(body = { data: [{ id: "mock-provider/model" }] }) {
  return Response.json(body);
}

test("Arena HTTP authentication, access, missing model, and server errors are sanitized", async () => {
  for (const status of [401, 403, 404, 500]) {
    await assert.rejects(fetchArenaModels(MOCK_KEY, {
      cache: false,
      fetchImpl: async () => new Response(MOCK_KEY, { status }),
    }), (error) => {
      assert.ok(error instanceof ArenaApiError);
      assert.equal(error.status, status);
      assert.equal(error.message.includes(MOCK_KEY), false);
      return true;
    });
  }
});

test("malformed and oversized Arena discovery JSON is rejected", async () => {
  await assert.rejects(fetchArenaModels(MOCK_KEY, {
    cache: false,
    fetchImpl: async () => new Response("{ definitely not json", { headers: { "Content-Type": "application/json" } }),
  }), (error) => error.code === "arena_invalid_response");
  await assert.rejects(fetchArenaModels(MOCK_KEY, {
    cache: false,
    fetchImpl: async () => new Response(JSON.stringify({ data: [], padding: "x".repeat(2_000_100) })),
  }), (error) => error.code === "arena_invalid_response");
});

test("malformed Arena Chat Completions JSON is rejected", async () => {
  await assert.rejects(fetchArenaChatCompletion({
    apiKey: MOCK_KEY,
    model: "mock-provider/model",
    messages: [{ role: "user", content: "mock" }],
    fetchImpl: async () => new Response("not-json", { headers: { "Content-Type": "application/json" } }),
  }), (error) => error.code === "arena_invalid_response");
});

test("connection failures become generic errors without upstream details", async () => {
  await assert.rejects(fetchArenaModels(MOCK_KEY, {
    cache: false,
    fetchImpl: async () => { throw new Error(`network failed ${MOCK_KEY}`); },
  }), (error) => {
    assert.ok(error instanceof ArenaApiError);
    assert.equal(error.code, "arena_upstream_unavailable");
    assert.equal(error.message.includes(MOCK_KEY), false);
    return true;
  });
});

test("discovery cache hits within TTL and refreshes after expiry", async () => {
  let calls = 0;
  const key = `${MOCK_KEY}-cache`;
  const fetchImpl = async () => { calls += 1; return okModels({ data: [{ id: `mock-${calls}` }] }); };
  const first = await fetchArenaModels(key, { fetchImpl, cacheTtlMs: 35 });
  const cached = await fetchArenaModels(key, { fetchImpl: async () => { throw new Error("cache miss"); }, cacheTtlMs: 35 });
  assert.deepEqual(cached, first);
  first.data[0].id = "caller-mutated-cache-object";
  const cacheAfterMutation = await fetchArenaModels(key, { fetchImpl: async () => { throw new Error("cache miss"); }, cacheTtlMs: 35 });
  assert.equal(cacheAfterMutation.data[0].id, "mock-1");
  assert.equal(calls, 1);
  await new Promise((resolve) => setTimeout(resolve, 45));
  const refreshed = await fetchArenaModels(key, { fetchImpl, cacheTtlMs: 35 });
  assert.equal(calls, 2);
  assert.equal(refreshed.data[0].id, "mock-2");
});

test("failed discovery is not cached", async () => {
  let calls = 0;
  const key = `${MOCK_KEY}-failed-cache`;
  await assert.rejects(fetchArenaModels(key, { fetchImpl: async () => {
    calls += 1;
    return new Response("unavailable", { status: 500 });
  } }), (error) => error.status === 500);
  const recovered = await fetchArenaModels(key, { fetchImpl: async () => {
    calls += 1;
    return okModels();
  } });
  assert.equal(calls, 2);
  assert.equal(recovered.data[0].id, "mock-provider/model");
});

test("discovery read timeout cancels the response body", async () => {
  let cancelled = false;
  await assert.rejects(fetchArenaModels(MOCK_KEY, {
    cache: false,
    timeoutMs: 20,
    fetchImpl: async () => new Response(new ReadableStream({ cancel() { cancelled = true; } }), {
      headers: { "Content-Type": "application/json" },
    }),
  }), (error) => error.status === 504);
  assert.equal(cancelled, true);
});

test("caller abort cancels discovery body reading and remains an AbortError", async () => {
  let cancelled = false;
  const controller = new AbortController();
  const pending = fetchArenaModels(MOCK_KEY, {
    cache: false,
    signal: controller.signal,
    fetchImpl: async () => new Response(new ReadableStream({ cancel() { cancelled = true; } }), {
      headers: { "Content-Type": "application/json" },
    }),
  });
  setTimeout(() => controller.abort(), 10);
  await assert.rejects(pending, (error) => error.name === "AbortError");
  assert.equal(cancelled, true);
});

test("Chat JSON body timeout cancels the response instead of awaiting indefinitely", async () => {
  let cancelled = false;
  await assert.rejects(fetchArenaChatCompletion({
    apiKey: MOCK_KEY,
    model: "mock-provider/model",
    messages: [{ role: "user", content: "mock" }],
    timeoutMs: 20,
    fetchImpl: async () => new Response(new ReadableStream({ cancel() { cancelled = true; } }), {
      headers: { "Content-Type": "application/json" },
    }),
  }), (error) => error.status === 504);
  assert.equal(cancelled, true);
});
