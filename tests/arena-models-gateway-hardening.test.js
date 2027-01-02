import test from "node:test";
import assert from "node:assert/strict";

let handler;
const secrets = new Map([
  ["SUPABASE_URL", "https://supabase.test"],
  ["SUPABASE_SERVICE_ROLE_KEY", "service-role-gateway-test"],
]);
const originalFetch = globalThis.fetch;
const ownerId = "6f9619ff-8b86-4d11-b42d-00c04fc964ff";
const keyId = "8b1a9953-c461-4d11-b42d-00c04fc964ff";
const apiKey = "bld_live_" + "b".repeat(64);
globalThis.Deno = { env: { get: (name) => secrets.get(name) }, serve: (callback) => { handler = callback; } };
await import("../supabase/functions/bloudia-api-v1/index.ts");

function makeFetch({ allowed = true, owner = { user_id: ownerId, api_key_id: keyId, rate_limit_per_minute: 30 }, arenaResponse, calls = [], registry = { models: [], verifiedModelIds: new Set() } } = {}) {
  return async (input, init = {}) => {
    const url = new URL(String(input));
    calls.push({ url, init });
    if (url.hostname === "api.arena.ai") return arenaResponse ?? Response.json({ data: [{ id: "test/model" }] });
    if (url.pathname.endsWith("/rpc/bloudia_validate_api_key")) return Response.json([owner]);
    if (url.pathname.endsWith("/rpc/bloudia_consume_api_rate_limit")) return Response.json([{ allowed }]);
    if (url.pathname.endsWith("/bloudia_models")) return Response.json(registry.models);
    if (url.pathname.endsWith("/bloudia_model_verifications")) {
      const modelId = url.searchParams.get("model_id")?.slice(3) ?? "";
      return Response.json(registry.verifiedModelIds.has(modelId) ? [{ id: "verified" }] : []);
    }
    if (url.pathname.endsWith("/bloudia_api_usage")) return new Response(null, { status: 201 });
    throw new Error(`unexpected mock request ${url.pathname}`);
  };
}

function modelsRequest() {
  return new Request("https://api.bloudia.test/v1/models", { headers: { Authorization: `Bearer ${apiKey}` } });
}

async function withFetch(fetchImpl, fn) {
  globalThis.fetch = fetchImpl;
  try { return await fn(); }
  finally { globalThis.fetch = originalFetch; }
}

test("GET /v1/models rate-limits before discovery and denies excess requests", async () => {
  const calls = [];
  secrets.set("ARENA_API_KEY", "gateway-rate-limit-key");
  try {
    const response = await withFetch(makeFetch({ allowed: false, calls }), () => handler(modelsRequest()));
    assert.equal(response.status, 429);
    assert.equal(calls.some(({ url }) => url.hostname === "api.arena.ai"), false);
    assert.equal(calls.some(({ url }) => url.pathname.endsWith("/rpc/bloudia_consume_api_rate_limit")), true);
    const usage = calls.find(({ url }) => url.pathname.endsWith("/bloudia_api_usage"));
    assert.ok(usage);
    const usagePayload = JSON.parse(usage.init.body);
    assert.equal(usagePayload.endpoint, "/v1/models");
    assert.equal(usagePayload.status_code, 429);
    assert.equal(usagePayload.input_tokens, null);
    assert.equal(usagePayload.output_tokens, null);
  } finally { secrets.delete("ARENA_API_KEY"); }
});

test("GET /v1/models consumes rate limit on every cache hit", async () => {
  const calls = [];
  const arenaKey = "gateway-cache-independence-key";
  secrets.set("ARENA_API_KEY", arenaKey);
  try {
    const fetchImpl = makeFetch({ calls });
    const first = await withFetch(fetchImpl, () => handler(modelsRequest()));
    const second = await withFetch(fetchImpl, () => handler(modelsRequest()));
    assert.equal(first.status, 200);
    assert.equal(second.status, 200);
    assert.equal(calls.filter(({ url }) => url.pathname.endsWith("/rpc/bloudia_consume_api_rate_limit")).length, 2);
    assert.equal(calls.filter(({ url }) => url.hostname === "api.arena.ai").length, 1);
    const usageRows = calls.filter(({ url }) => url.pathname.endsWith("/bloudia_api_usage"))
      .map(({ init }) => JSON.parse(init.body));
    assert.equal(usageRows.length, 2);
    assert.ok(usageRows.every(({ endpoint, status_code }) => endpoint === "/v1/models" && status_code === 200));
  } finally { secrets.delete("ARENA_API_KEY"); }
});

test("GET /v1/models rate limits independently by validated API key owner", async () => {
  const calls = [];
  const owners = [
    { user_id: ownerId, api_key_id: keyId, rate_limit_per_minute: 30 },
    { user_id: "7f9619ff-8b86-4d11-b42d-00c04fc964ff", api_key_id: "9b1a9953-c461-4d11-b42d-00c04fc964ff", rate_limit_per_minute: 10 },
  ];
  const fetchImpl = async (input, init = {}) => {
    const url = new URL(String(input));
    calls.push({ url, init });
    if (url.pathname.endsWith("/rpc/bloudia_validate_api_key")) return Response.json([owners.shift()]);
    if (url.pathname.endsWith("/rpc/bloudia_consume_api_rate_limit")) return Response.json([{ allowed: true }]);
    if (url.pathname.endsWith("/bloudia_models")) return Response.json([]);
    if (url.pathname.endsWith("/bloudia_api_usage")) return new Response(null, { status: 201 });
    throw new Error(`unexpected request ${url.pathname}`);
  };
  await withFetch(fetchImpl, async () => {
    assert.equal((await handler(modelsRequest())).status, 200);
    assert.equal((await handler(modelsRequest())).status, 200);
  });
  const limitOwners = calls.filter(({ url }) => url.pathname.endsWith("/rpc/bloudia_consume_api_rate_limit"))
    .map(({ init }) => JSON.parse(init.body));
  assert.deepEqual(limitOwners.map(({ p_api_key_id }) => p_api_key_id), [keyId, "9b1a9953-c461-4d11-b42d-00c04fc964ff"]);
});

test("simultaneous model-list requests each reach the atomic rate-limit RPC before discovery", async () => {
  const calls = [];
  secrets.set("ARENA_API_KEY", "gateway-simultaneous-key");
  try {
    const fetchImpl = makeFetch({ calls });
    await withFetch(fetchImpl, async () => {
      const responses = await Promise.all([handler(modelsRequest()), handler(modelsRequest())]);
      assert.deepEqual(responses.map(({ status }) => status), [200, 200]);
    });
    assert.equal(calls.filter(({ url }) => url.pathname.endsWith("/rpc/bloudia_consume_api_rate_limit")).length, 2);
    assert.equal(calls.filter(({ url }) => url.hostname === "api.arena.ai").length, 1);
  } finally { secrets.delete("ARENA_API_KEY"); }
});

test("Arena discovery auth, access, rate-limit and server errors are explicit and sanitized", async () => {
  const cases = [
    { upstream: 401, expected: 503, code: "arena_authentication_failed" },
    { upstream: 403, expected: 503, code: "arena_access_denied" },
    { upstream: 429, expected: 429, code: "arena_rate_limited", retryAfter: "23" },
    { upstream: 500, expected: 502, code: "arena_upstream_unavailable" },
  ];
  for (const [index, item] of cases.entries()) {
    const key = `gateway-discovery-error-key-${index}`;
    secrets.set("ARENA_API_KEY", key);
    const upstreamBody = `sensitive upstream body ${key}`;
    const response = await withFetch(makeFetch({
      arenaResponse: new Response(upstreamBody, { status: item.upstream, headers: item.retryAfter ? { "Retry-After": item.retryAfter } : {} }),
    }), () => handler(modelsRequest()));
    const body = await response.text();
    assert.equal(response.status, item.expected);
    assert.match(body, new RegExp(item.code));
    assert.doesNotMatch(body, new RegExp(key));
    assert.doesNotMatch(body, /sensitive upstream body/);
    assert.equal(response.headers.get("retry-after"), item.retryAfter ?? null);
  }
  secrets.delete("ARENA_API_KEY");
});

test("invalid Retry-After is discarded and other verified models remain visible on Arena failure", async () => {
  const key = "gateway-partial-failure-key";
  secrets.set("ARENA_API_KEY", key);
  secrets.set("NVIDIA_API_KEY", "configured-nvidia-mock-key");
  const response = await withFetch(makeFetch({
    arenaResponse: new Response("secret", { status: 429, headers: { "Retry-After": "not-a-valid-delay" } }),
    registry: { models: [{ id: "nvidia/test", provider_id: "nvidia" }], verifiedModelIds: new Set(["nvidia/test"]) },
  }), () => handler(modelsRequest()));
  const payload = await response.json();
  assert.equal(response.status, 200);
  assert.deepEqual(payload.data.map(({ id }) => id), ["bloudia"]);
  assert.equal(payload.warnings[0].code, "arena_rate_limited");
  assert.equal(response.headers.get("retry-after"), null);
  secrets.delete("ARENA_API_KEY");
  secrets.delete("NVIDIA_API_KEY");
});

test("discovery timeout is returned as a normalized gateway error", async () => {
  const key = "gateway-timeout-test-key";
  secrets.set("ARENA_API_KEY", key);
  const originalSetTimeout = globalThis.setTimeout;
  globalThis.setTimeout = (callback) => originalSetTimeout(callback, 2);
  try {
    const response = await withFetch(makeFetch({
      arenaResponse: new Response(new ReadableStream({}), { headers: { "Content-Type": "application/json" } }),
    }), () => handler(modelsRequest()));
    const payload = await response.json();
    assert.equal(response.status, 504);
    assert.equal(payload.error.code, "arena_timeout");
    assert.doesNotMatch(JSON.stringify(payload), new RegExp(key));
  } finally {
    globalThis.setTimeout = originalSetTimeout;
    secrets.delete("ARENA_API_KEY");
  }
});
