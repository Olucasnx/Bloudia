import assert from "node:assert/strict";
import test from "node:test";
import { installRuntimeSupabaseConfig, TEST_SUPABASE_PUBLISHABLE_KEY, TEST_SUPABASE_URL } from "./helpers/test-supabase-config.js";

installRuntimeSupabaseConfig();
const { SupabaseClient } = await import("../services/supabaseClient.js");

test("missing Supabase access token is identified as an expired session", async () => {
  const client = new SupabaseClient();
  await assert.rejects(
    client.getAccessToken(),
    (error) => error?.code === "SESSION_EXPIRED" && /sessão expirou/i.test(error.message),
  );
});

test("authenticated proxy transport adds a safe client request ID and preserves it on network failure", async () => {
  const priorFetch = globalThis.fetch;
  const client = new SupabaseClient();
  client.session = { access_token: "test-access-token", expires_at: Date.now() + 3_600_000 };
  let requestId = "";

  try {
    globalThis.fetch = async (url, init) => {
      assert.equal(String(url), `${TEST_SUPABASE_URL}/functions/v1/bloudia-ai-proxy`);
      const clientInfo = new Headers(init.headers).get("X-Client-Info") ?? "";
      requestId = clientInfo.match(/request-id=([A-Za-z0-9_-]{1,80})/)?.[1] ?? "";
      assert.match(clientInfo, /^bloudia-web; request-id=[A-Za-z0-9_-]{1,80}$/);
      return Response.json({ ok: true });
    };
    const response = await client.invokeFunction({ action: "usage" });
    assert.equal(response.status, 200);
    assert.match(requestId, /^[A-Za-z0-9_-]{1,80}$/);

    globalThis.fetch = async (url, init) => {
      assert.equal(String(url), `${TEST_SUPABASE_URL}/functions/v1/bloudia-ai-proxy`);
      const clientInfo = new Headers(init.headers).get("X-Client-Info") ?? "";
      requestId = clientInfo.match(/request-id=([A-Za-z0-9_-]{1,80})/)?.[1] ?? "";
      throw new TypeError("Failed to fetch");
    };
    await assert.rejects(
      client.invokeFunction({ action: "usage" }),
      (error) => error?.code === "EDGE_FUNCTION_REQUEST_FAILED" && error.requestId === requestId,
    );
  } finally {
    globalThis.fetch = priorFetch;
  }
});

test("Gemini speech uses the authenticated proxy and returns the WAV response", async () => {
  const priorFetch = globalThis.fetch;
  const client = new SupabaseClient();
  client.session = { access_token: "test-access-token", expires_at: Date.now() + 3_600_000 };
  const pcmWav = new Uint8Array(48).fill(1);
  let requestBody;
  let requestHeaders;

  try {
    globalThis.fetch = async (url, init) => {
      assert.equal(String(url), `${TEST_SUPABASE_URL}/functions/v1/bloudia-ai-proxy`);
      requestBody = JSON.parse(init.body);
      requestHeaders = new Headers(init.headers);
      return new Response(pcmWav, { status: 200, headers: { "content-type": "audio/wav" } });
    };
    const audio = await client.synthesizeSpeech("Resposta limpa.");

    assert.deepEqual(requestBody, { action: "speech", text: "Resposta limpa." });
    assert.equal(requestHeaders.get("authorization"), "Bearer test-access-token");
    assert.equal(requestHeaders.get("apikey"), TEST_SUPABASE_PUBLISHABLE_KEY);
    assert.equal(audio.type, "audio/wav");
    assert.deepEqual(new Uint8Array(await audio.arrayBuffer()), pcmWav);
  } finally {
    globalThis.fetch = priorFetch;
  }
});

test("Gemini speech errors are translated to safe voice-specific messages", async () => {
  const priorFetch = globalThis.fetch;
  const client = new SupabaseClient();
  client.session = { access_token: "test-access-token", expires_at: Date.now() + 3_600_000 };

  try {
    globalThis.fetch = async () => Response.json({
      error: {
        code: "SPEECH_PROVIDER_UNAVAILABLE",
        message: "private provider detail",
        requestId: "req-speech-safe-123",
      },
    }, { status: 429 });
    await assert.rejects(client.synthesizeSpeech("Resposta limpa."), (error) => {
      assert.equal(error.code, "SPEECH_PROVIDER_UNAVAILABLE");
      assert.match(error.message, /voz está ocupado/i);
      assert.equal(error.message.includes("private provider detail"), false);
      assert.equal(error.requestId, "req-speech-safe-123");
      return true;
    });
  } finally {
    globalThis.fetch = priorFetch;
  }
});

test("public signup uses the current origin for the confirmation redirect without a previous session", async () => {
  const priorWindow = globalThis.window;
  const priorFetch = globalThis.fetch;
  const origin = "https://bloudia.example.test";
  let requestedUrl = "";
  let requestedBody;
  let requestedAuthorization = null;

  globalThis.window = { location: { origin } };
  globalThis.fetch = async (url, init) => {
    requestedUrl = String(url);
    requestedBody = JSON.parse(init.body);
    requestedAuthorization = new Headers(init.headers).get("authorization");
    return Response.json({ user: { id: "public-signup-user" } });
  };

  try {
    const client = new SupabaseClient();
    const result = await client.signUp("public@example.test", "secure-password");
    const url = new URL(requestedUrl);

    assert.equal(result.session, null);
    assert.equal(url.pathname, "/auth/v1/signup");
    assert.equal(url.searchParams.get("redirect_to"), origin);
    assert.equal(requestedBody.email, "public@example.test");
    assert.equal(requestedAuthorization, null);
  } finally {
    globalThis.fetch = priorFetch;
    if (priorWindow === undefined) delete globalThis.window;
    else globalThis.window = priorWindow;
  }
});

test("Google OAuth uses PKCE and exchanges the callback code for a Supabase session", async () => {
  const priorWindow = globalThis.window;
  const priorFetch = globalThis.fetch;
  const origin = "https://bloudia.example.test";
  const values = new Map();
  let authorizationUrl = "";
  let exchangeBody = null;
  let cleanedUrl = "";
  const location = {
    origin,
    pathname: "/",
    href: `${origin}/`,
    assign(url) { authorizationUrl = String(url); },
  };
  globalThis.window = {
    location,
    sessionStorage: {
      getItem(key) { return values.get(key) ?? null; },
      setItem(key, value) { values.set(key, value); },
      removeItem(key) { values.delete(key); },
    },
    history: {
      state: null,
      replaceState(_state, _title, url) {
        cleanedUrl = String(url);
        location.href = new URL(cleanedUrl, origin).href;
      },
    },
  };
  globalThis.fetch = async (url, init = {}) => {
    const parsedUrl = new URL(String(url));
    if (parsedUrl.pathname === "/auth/v1/settings") return Response.json({ external: { google: true } });
    if (parsedUrl.pathname === "/auth/v1/token" && parsedUrl.searchParams.get("grant_type") === "pkce") {
      exchangeBody = JSON.parse(init.body);
      return Response.json({
        access_token: "google-access-token",
        refresh_token: "google-refresh-token",
        expires_in: 3600,
        user: { email: "google@example.test" },
      });
    }
    throw new Error(`Unexpected request to ${parsedUrl.pathname}`);
  };

  try {
    const client = new SupabaseClient();
    await client.signInWithGoogle();
    const authorize = new URL(authorizationUrl);
    const verifier = values.get("bloudia:supabase-session:v1:pkce-verifier");
    const digest = await globalThis.crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
    const expectedChallenge = Buffer.from(digest).toString("base64url");
    assert.equal(authorize.pathname, "/auth/v1/authorize");
    assert.equal(authorize.searchParams.get("provider"), "google");
    assert.equal(authorize.searchParams.get("redirect_to"), origin);
    assert.equal(authorize.searchParams.get("code_challenge_method"), "s256");
    assert.equal(authorize.searchParams.get("code_challenge"), expectedChallenge);

    location.href = `${origin}/?code=google-auth-code&state=oauth-state`;
    const session = await client.restoreSession();
    assert.equal(session.access_token, "google-access-token");
    assert.deepEqual(exchangeBody, { auth_code: "google-auth-code", code_verifier: verifier });
    assert.equal(cleanedUrl, "/");
    assert.equal(values.has("bloudia:supabase-session:v1:pkce-verifier"), false);
    assert.equal(JSON.parse(values.get("bloudia:supabase-session:v1")).user.email, "google@example.test");
  } finally {
    globalThis.fetch = priorFetch;
    if (priorWindow === undefined) delete globalThis.window;
    else globalThis.window = priorWindow;
  }
});

test("Google login explains when its Supabase provider is still disabled", async () => {
  const priorWindow = globalThis.window;
  const priorFetch = globalThis.fetch;
  const origin = "https://bloudia.example.test";
  let authorizationUrl = "";
  globalThis.window = {
    location: { origin, assign(url) { authorizationUrl = String(url); } },
    sessionStorage: { setItem() { assert.fail("must not store a PKCE verifier when Google is disabled"); } },
  };
  globalThis.fetch = async () => Response.json({ external: { google: false } });

  try {
    await assert.rejects(
      new SupabaseClient().signInWithGoogle(),
      /Google ainda não foi ativado nas configurações do Supabase/i,
    );
    assert.equal(authorizationUrl, "");
  } finally {
    globalThis.fetch = priorFetch;
    if (priorWindow === undefined) delete globalThis.window;
    else globalThis.window = priorWindow;
  }
});



test("developer API key management uses the authenticated session and scoped query parameters", async () => {
  const priorFetch = globalThis.fetch;
  const client = new SupabaseClient();
  client.session = { access_token: "api-dashboard-token", expires_at: Date.now() + 3_600_000 };
  const calls = [];
  try {
    globalThis.fetch = async (url, init) => {
      calls.push({ url: String(url), init });
      return Response.json({ data: [{ id: "key-1" }] });
    };
    const usage = await client.manageApiKeys({ method: "GET", view: "usage" });
    assert.equal(usage.data[0].id, "key-1");
    const parsed = new URL(calls[0].url);
    assert.equal(parsed.pathname, "/functions/v1/bloudia-api-keys");
    assert.equal(parsed.searchParams.get("view"), "usage");
    assert.equal(new Headers(calls[0].init.headers).get("authorization"), "Bearer api-dashboard-token");
    assert.equal(new Headers(calls[0].init.headers).get("apikey"), TEST_SUPABASE_PUBLISHABLE_KEY);

    await client.manageApiKeys({ method: "POST", label: "Meu projeto" });
    assert.equal(calls[1].init.method, "POST");
    assert.deepEqual(JSON.parse(calls[1].init.body), { label: "Meu projeto" });

    await client.manageApiKeys({ method: "DELETE", id: "key-1" });
    assert.equal(new URL(calls[2].url).searchParams.get("id"), "key-1");
    assert.equal(calls[2].init.method, "DELETE");

    await client.manageApiKeys({ method: "DELETE", id: "key-1", permanent: true });
    assert.equal(new URL(calls[3].url).searchParams.get("id"), "key-1");
    assert.equal(new URL(calls[3].url).searchParams.get("permanent"), "true");
    assert.equal(calls[3].init.method, "DELETE");

    await client.manageApiKeys({ method: "GET", view: "features" });
    assert.equal(new URL(calls[4].url).searchParams.get("view"), "features");
  } finally {
    globalThis.fetch = priorFetch;
  }
});
