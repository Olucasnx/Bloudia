import assert from "node:assert/strict";
import test from "node:test";

let handler;
const originalFetch = globalThis.fetch;
const userId = "a0918201-1bc2-4def-8a34-14f1dc2b58a6";
const environment = new Map([
  ["SUPABASE_URL", "https://supabase.test"],
  ["SUPABASE_SERVICE_ROLE_KEY", "service-role-test-key"],
  ["GOOGLE_OAUTH_CLIENT_ID", "google-client-test"],
  ["GITHUB_APP_SLUG", "bloudia-test"],
  ["BLOUDIA_ALLOWED_ORIGINS", "https://bloudia.vercel.app,http://localhost:4173"],
]);
globalThis.Deno = {
  env: { get: (name) => environment.get(name) },
  serve: (callback) => { handler = callback; },
};
await import("../supabase/functions/bloudia-integrations/index.ts");
assert.equal(typeof handler, "function");
const integrationCrypto = await import("../supabase/functions/_shared/integrations.ts");

function makeToken(subject = userId) {
  const payload = btoa(JSON.stringify({ sub: subject }));
  return `header.${payload}.signature`;
}

function makeRequest(body, { method = "POST", headers = {} } = {}) {
  return new Request("https://supabase.test/functions/v1/bloudia-integrations", {
    method,
    headers: {
      Authorization: `Bearer ${makeToken()}`,
      apikey: "sb_publishable_test",
      "Content-Type": "application/json",
      ...headers,
    },
    ...(method === "POST" ? { body: JSON.stringify(body) } : {}),
  });
}

async function invoke(mockFetch, request) {
  globalThis.fetch = mockFetch;
  try {
    return await handler(request);
  } finally {
    globalThis.fetch = originalFetch;
  }
}

test("connection status returns only account metadata, never stored credentials", async () => {
  const response = await invoke(async (url) => {
    assert.match(String(url), /bloudia_user_integrations/);
    return Response.json([
      {
        provider: "gmail",
        account_id: "person@example.com",
        account_label: "person@example.com",
        connected_at: "2026-12-06T12:00:00Z",
        scopes: ["openid", "gmail.readonly"],
        access_token_ciphertext: "ciphertext-secret",
        refresh_token_ciphertext: "refresh-secret",
      },
    ]);
  }, makeRequest({ action: "status" }));

  assert.equal(response.status, 200);
  const responseText = await response.clone().text();
  assert.deepEqual(await response.json(), {
    connections: {
      gmail: {
        connected: true,
        accountLabel: "person@example.com",
        connectedAt: "2026-12-06T12:00:00Z",
        scopes: ["openid", "gmail.readonly"],
      },
      github: { connected: false, accountLabel: "", connectedAt: "", scopes: [] },
    },
  });
  assert.equal(responseText.includes("ciphertext-secret"), false);
});

test("Gmail connect creates short-lived server-side state and returns PKCE authorization", async () => {
  const requests = [];
  let insertedState;
  const response = await invoke(async (url, init) => {
    requests.push({ url: new URL(String(url)), init });
    if (init.method === "DELETE") return new Response(null, { status: 204 });
    assert.match(String(url), /bloudia_integration_oauth_states/);
    assert.equal(init.method, "POST");
    insertedState = JSON.parse(init.body);
    return new Response(null, { status: 201 });
  }, makeRequest({ action: "connect", provider: "gmail", returnOrigin: "https://bloudia.vercel.app" }));

  assert.equal(response.status, 200);
  assert.equal(requests.length, 2);
  assert.equal(requests[0].init.method, "DELETE");
  assert.equal(requests[0].url.searchParams.get("expires_at")?.startsWith("lt."), true);
  const { authorizationUrl } = await response.json();
  const url = new URL(authorizationUrl);
  assert.equal(url.origin, "https://accounts.google.com");
  assert.equal(url.searchParams.get("client_id"), "google-client-test");
  assert.equal(url.searchParams.get("code_challenge_method"), "S256");
  assert.equal(url.searchParams.get("access_type"), "offline");
  assert.match(url.searchParams.get("scope"), /gmail\.readonly/);
  assert.match(url.searchParams.get("scope"), /gmail\.send/);
  assert.equal(insertedState.user_id, userId);
  assert.equal(insertedState.provider, "gmail");
  assert.equal(insertedState.return_origin, "https://bloudia.vercel.app");
  assert.equal(insertedState.state_hash.length, 64);
  assert.notEqual(insertedState.state_hash, url.searchParams.get("state"));
  assert.equal(typeof insertedState.code_verifier, "string");
  assert.equal(insertedState.code_verifier.length > 40, true);
});

test("connection flow rejects untrusted return origins before persisting OAuth state", async () => {
  let databaseCalls = 0;
  const response = await invoke(async () => {
    databaseCalls += 1;
    assert.fail("untrusted redirect origins must not be written to OAuth state");
  }, makeRequest({ action: "connect", provider: "gmail", returnOrigin: "https://attacker.example" }));

  assert.equal(response.status, 400);
  assert.equal((await response.json()).error.code, "UNTRUSTED_RETURN_ORIGIN");
  assert.equal(databaseCalls, 0);
});

test("unauthenticated requests cannot query or alter integrations", async () => {
  let databaseCalls = 0;
  const response = await invoke(async () => {
    databaseCalls += 1;
    assert.fail("unauthenticated requests must not reach storage");
  }, makeRequest({ action: "status" }, { headers: { Authorization: "" } }));

  assert.equal(response.status, 401);
  assert.equal((await response.json()).error.code, "AUTH_REQUIRED");
  assert.equal(databaseCalls, 0);
});
