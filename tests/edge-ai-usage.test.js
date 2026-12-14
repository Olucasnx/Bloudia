import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";

const supabaseConfig = await readFile(new URL("../supabase/config.toml", import.meta.url), "utf8");
let handler;
const serviceRoleKey = "test-service-role-server-only";
const testUserId = "6f9619ff-8b86-4d11-b42d-00c04fc964ff";
const secrets = new Map([
  ["SUPABASE_URL", "https://supabase.test"],
  ["SUPABASE_SERVICE_ROLE_KEY", serviceRoleKey],
]);
const originalFetch = globalThis.fetch;
globalThis.Deno = {
  env: { get: (name) => secrets.get(name) },
  serve: (callback) => { handler = callback; },
};
await import("../supabase/functions/bloudia-ai/index.ts");
assert.equal(typeof handler, "function", "the historical usage handler should be registered");

function makeAuthorizedRequest(body = { action: "usage" }, userId = testUserId) {
  const payload = Buffer.from(JSON.stringify({
    sub: userId,
    exp: Math.floor(Date.now() / 1000) + 3600,
  })).toString("base64url");
  return new Request("https://supabase.test/functions/v1/bloudia-ai", {
    method: "POST",
    headers: {
      Authorization: `Bearer header.${payload}.signature`,
      "Content-Type": "application/json",
      "X-Client-Info": "bloudia-web; request-id=req_usage_2026_123",
    },
    body: JSON.stringify(body),
  });
}

async function invoke(mockFetch, request = makeAuthorizedRequest()) {
  globalThis.fetch = mockFetch;
  try {
    return await handler(request);
  } finally {
    globalThis.fetch = originalFetch;
  }
}

test("historical usage keeps gateway JWT verification without a stale provider import map", () => {
  const functionConfig = supabaseConfig.match(/\[functions\.bloudia-ai\]([\s\S]*?)(?=\n\[|$)/)?.[1] ?? "";
  assert.match(functionConfig, /verify_jwt\s*=\s*true/);
  assert.doesNotMatch(functionConfig, /import_map/);
});

test("historical latency usage stays scoped to the signed-in user and preserves stored model totals", async () => {
  let rpcPayload;
  const response = await invoke(async (url, init) => {
    assert.equal(String(url), "https://supabase.test/rest/v1/rpc/bloudia_get_daily_model_response_usage");
    const headers = new Headers(init.headers);
    assert.equal(headers.get("authorization"), `Bearer ${serviceRoleKey}`);
    assert.equal(headers.get("apikey"), serviceRoleKey);
    rpcPayload = JSON.parse(init.body);
    return Response.json([
      { model_id: "glm-5.3-flash", response_count: 1, total_duration_ms: 1200 },
      { model_id: "gemini-3.5-flash-lite", response_count: 2, total_duration_ms: 4500 },
      { model_id: "deepseek-flash", response_count: 3, total_duration_ms: 9000 },
    ]);
  }, makeAuthorizedRequest({ action: "usage", userId: "attacker-controlled-user" }));

  assert.equal(response.status, 200);
  assert.equal(response.headers.get("x-request-id"), "req_usage_2026_123");
  assert.deepEqual(rpcPayload, { p_user_id: testUserId });
  assert.deepEqual(await response.json(), {
    modelUsage: [
      { modelId: "glm-5.3-flash", responseCount: 1, totalDurationMs: 1200 },
      { modelId: "gemini-3.5-flash-lite", responseCount: 2, totalDurationMs: 4500 },
    ],
  });
});

test("legacy status and chat actions are disabled without provider or quota calls", async () => {
  let upstreamCalls = 0;
  for (const action of ["status", "chat"]) {
    const response = await invoke(async () => {
      upstreamCalls += 1;
      assert.fail("the disabled route must not call an AI provider or quota RPC");
    }, makeAuthorizedRequest({ action, messages: [{ role: "user", content: "hello" }] }));
    assert.equal(response.status, 410);
    assert.equal((await response.json()).error.code, "LEGACY_CHAT_DISABLED");
  }
  assert.equal(upstreamCalls, 0);
  assert.deepEqual([...secrets.keys()].sort(), ["SUPABASE_SERVICE_ROLE_KEY", "SUPABASE_URL"]);
});

test("usage access requires the gateway-authenticated user subject and handles preflight", async () => {
  let upstreamCalls = 0;
  const invalidUser = await invoke(async () => {
    upstreamCalls += 1;
    return Response.json([]);
  }, makeAuthorizedRequest({ action: "usage" }, "not-a-uuid"));
  assert.equal(invalidUser.status, 401);
  assert.equal((await invalidUser.json()).error.code, "AUTH_REQUIRED");

  const preflight = await handler(new Request("https://supabase.test/functions/v1/bloudia-ai", {
    method: "OPTIONS",
    headers: { Origin: "https://app.test" },
  }));
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get("access-control-allow-origin"), "*");
  assert.equal(upstreamCalls, 0);
});
