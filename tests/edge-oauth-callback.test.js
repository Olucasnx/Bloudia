import assert from "node:assert/strict";
import test from "node:test";

let handler;
const originalFetch = globalThis.fetch;
const userId = "a0918201-1bc2-4def-8a34-14f1dc2b58a6";
const environment = new Map([
  ["SUPABASE_URL", "https://supabase.test"],
  ["SUPABASE_SERVICE_ROLE_KEY", "service-role-test-key"],
  ["GOOGLE_OAUTH_CLIENT_ID", "google-client-test"],
  ["GOOGLE_OAUTH_CLIENT_SECRET", "google-secret-test"],
  ["BLOUDIA_INTEGRATION_ENCRYPTION_KEY", Buffer.alloc(32, 52).toString("base64")],
]);
globalThis.Deno = {
  env: { get: (name) => environment.get(name) },
  serve: (callback) => { handler = callback; },
};
await import("../supabase/functions/bloudia-oauth-callback/index.ts");
const { sha256Hex } = await import("../supabase/functions/_shared/integrations.ts");
assert.equal(typeof handler, "function");

test("Gmail OAuth callback rejects a grant missing the send permission and never stores it", async () => {
  const rawState = "oauth-state-for-callback-test-0123456789";
  const stateHash = await sha256Hex(rawState);
  const requests = [];
  let storedIntegration = false;
  let storedCodeVerifier = "a-valid-pkce-verifier-value";
  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(typeof input === "string" ? input : input.url);
    requests.push({ url, init });
    if (url.hostname === "supabase.test" && url.pathname.endsWith("/bloudia_integration_oauth_states")) {
      if (init.method === "PATCH" && requests.filter(({ url: requestUrl }) => requestUrl.pathname.endsWith("/bloudia_integration_oauth_states")).length > 1) {
        const body = JSON.parse(init.body);
        storedCodeVerifier = body.code_verifier;
        return new Response(null, { status: 204 });
      }
      assert.equal(init.method, "PATCH");
      assert.equal(url.searchParams.get("state_hash"), `eq.${stateHash}`);
      return Response.json([{
        user_id: userId,
        provider: "gmail",
        return_origin: "https://bloudia.vercel.app",
        code_verifier: storedCodeVerifier,
      }]);
    }
    if (url.hostname === "oauth2.googleapis.com" && url.pathname === "/token") {
      return Response.json({
        access_token: "temporary-access-token",
        refresh_token: "temporary-refresh-token",
        expires_in: 3600,
        scope: "openid email profile https://www.googleapis.com/auth/gmail.readonly",
      });
    }
    if (url.hostname === "openidconnect.googleapis.com") {
      return Response.json({ email: "person@example.com", email_verified: true });
    }
    if (url.hostname === "supabase.test" && url.pathname.endsWith("/bloudia_user_integrations")) {
      storedIntegration = true;
      return new Response(null, { status: 201 });
    }
    assert.fail(`Unexpected callback request: ${url}`);
  };

  try {
    const response = await handler(new Request(`https://supabase.test/functions/v1/bloudia-oauth-callback?state=${encodeURIComponent(rawState)}&code=oauth-code`));
    assert.equal(response.status, 303);
    const redirect = new URL(response.headers.get("location"));
    assert.equal(redirect.origin, "https://bloudia.vercel.app");
    assert.equal(redirect.searchParams.get("connections"), "error");
    assert.equal(redirect.searchParams.get("provider"), "gmail");
    assert.equal(redirect.searchParams.get("reason"), "permissions_insufficient");
    assert.equal(storedIntegration, false);
    assert.equal(storedCodeVerifier, null);
    assert.equal(requests.some(({ url }) => url.hostname === "supabase.test" && url.pathname.endsWith("/bloudia_user_integrations")), false);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
