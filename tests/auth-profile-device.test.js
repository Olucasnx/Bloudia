import assert from "node:assert/strict";
import test from "node:test";
import { resolveDeviceLayout } from "../services/deviceMode.js";
import { installRuntimeSupabaseConfig, TEST_SUPABASE_PROJECT_REF } from "./helpers/test-supabase-config.js";

installRuntimeSupabaseConfig();
const { SupabaseClient } = await import("../services/supabaseClient.js");

const SESSION_KEY = "bloudia:supabase-session:v1";

function createStorage(initial = {}) {
  const values = new Map(Object.entries(initial).map(([key, value]) => [key, String(value)]));
  return {
    values,
    getItem(key) { return values.get(key) ?? null; },
    setItem(key, value) { values.set(key, String(value)); },
    removeItem(key) { values.delete(key); },
  };
}

function installBrowser({ localEntries = {}, sessionEntries = {} } = {}) {
  const previousWindow = globalThis.window;
  const previousFetch = globalThis.fetch;
  const localStorage = createStorage(localEntries);
  const sessionStorage = createStorage(sessionEntries);
  globalThis.window = { localStorage, sessionStorage };
  return {
    localStorage,
    sessionStorage,
    restore() {
      if (previousWindow === undefined) delete globalThis.window;
      else globalThis.window = previousWindow;
      if (previousFetch === undefined) delete globalThis.fetch;
      else globalThis.fetch = previousFetch;
    },
  };
}

function makeSession(overrides = {}) {
  return {
    access_token: "access-token",
    refresh_token: "refresh-token",
    token_type: "bearer",
    expires_at: Date.now() + 60 * 60 * 1000,
    user: {
      id: "user-123",
      email: "old@example.test",
      user_metadata: { display_name: "Old name" },
    },
    ...overrides,
  };
}

test("authenticated sessions persist in local storage and restore after a new client is created", async () => {
  const browser = installBrowser();
  try {
    const firstClient = new SupabaseClient();
    const session = makeSession();
    firstClient.storeSession(session);

    assert.deepEqual(JSON.parse(browser.localStorage.getItem(SESSION_KEY)), session);
    assert.equal(browser.sessionStorage.getItem(SESSION_KEY), null);

    const restored = await new SupabaseClient().restoreSession();
    assert.deepEqual(restored, session);
  } finally {
    browser.restore();
  }
});

test("expired persistent sessions refresh with their saved token after restart", async () => {
  const expiredSession = makeSession({ expires_at: Date.now() - 1000 });
  const browser = installBrowser({ localEntries: { [SESSION_KEY]: JSON.stringify(expiredSession) } });
  let refreshBody;
  globalThis.fetch = async (url, init) => {
    assert.equal(new URL(String(url)).searchParams.get("grant_type"), "refresh_token");
    refreshBody = JSON.parse(init.body);
    return Response.json({
      access_token: "refreshed-access-token",
      refresh_token: "rotated-refresh-token",
      expires_in: 3600,
      user: expiredSession.user,
    });
  };
  try {
    const restored = await new SupabaseClient().restoreSession();
    assert.deepEqual(refreshBody, { refresh_token: "refresh-token" });
    assert.equal(restored.access_token, "refreshed-access-token");
    assert.equal(JSON.parse(browser.localStorage.getItem(SESSION_KEY)).refresh_token, "rotated-refresh-token");
  } finally {
    browser.restore();
  }
});

test("daily quota is requested from the JWT-scoped Supabase RPC with the current session", async () => {
  const browser = installBrowser();
  const client = new SupabaseClient();
  client.storeSession(makeSession());
  let requestUrl = "";
  let requestInit = null;
  globalThis.fetch = async (url, init) => {
    requestUrl = String(url);
    requestInit = init;
    return Response.json([{
      daily_limit_milliseconds: 18_000_000,
      used_milliseconds: 2_700_000,
      reserved_milliseconds: 900_000,
      remaining_milliseconds: 14_400_000,
      request_reservation_milliseconds: 0,
      reset_at: "2026-12-07T00:00:00.000Z",
      usage_day: "2026-12-06",
    }]);
  };

  try {
    const response = await client.getDailyQuota();
    assert.equal(response.ok, true);
    assert.equal(new URL(requestUrl).pathname, "/rest/v1/rpc/bloudia_get_own_daily_chat_quota_status");
    assert.equal(requestInit.method, "POST");
    assert.deepEqual(JSON.parse(requestInit.body), {});
    assert.equal(requestInit.headers.Authorization, "Bearer access-token");
    assert.match(requestInit.headers.apikey, /^sb_publishable_/);
    assert.deepEqual(await response.json(), [{
      daily_limit_milliseconds: 18_000_000,
      used_milliseconds: 2_700_000,
      reserved_milliseconds: 900_000,
      remaining_milliseconds: 14_400_000,
      request_reservation_milliseconds: 0,
      reset_at: "2026-12-07T00:00:00.000Z",
      usage_day: "2026-12-06",
    }]);
  } finally {
    browser.restore();
  }
});

test("agent requests route through the authenticated AI proxy with an explicit agent route tag", async () => {
  const browser = installBrowser();
  const client = new SupabaseClient();
  client.storeSession(makeSession());
  let requestUrl = "";
  let requestInit = null;
  globalThis.fetch = async (url, init) => {
    requestUrl = String(url);
    requestInit = init;
    return Response.json({ text: "resposta", pendingActions: [] });
  };
  try {
    const response = await client.invokeAgentFunction({ action: "run", messages: [{ role: "user", content: "Liste meus repositórios." }] });
    assert.equal(response.ok, true);
    assert.equal(new URL(requestUrl).pathname, "/functions/v1/bloudia-ai-proxy");
    assert.equal(requestInit.method, "POST");
    assert.equal(requestInit.headers.Authorization, "Bearer access-token");
    assert.match(requestInit.headers.apikey, /^sb_publishable_/);
    assert.deepEqual(JSON.parse(requestInit.body), {
      action: "run",
      messages: [{ role: "user", content: "Liste meus repositórios." }],
      _route: "agent",
    });
  } finally {
    browser.restore();
  }
});

test("existing tab-only sessions migrate to persistent storage", () => {
  const session = makeSession();
  const browser = installBrowser({ sessionEntries: { [SESSION_KEY]: JSON.stringify(session) } });
  try {
    assert.deepEqual(new SupabaseClient().readStoredSession(), session);
    assert.deepEqual(JSON.parse(browser.localStorage.getItem(SESSION_KEY)), session);
    assert.equal(browser.sessionStorage.getItem(SESSION_KEY), null);
  } finally {
    browser.restore();
  }
});

test("signing out clears persistent and legacy session values", async () => {
  const browser = installBrowser();
  const client = new SupabaseClient();
  client.storeSession(makeSession());
  browser.sessionStorage.setItem(SESSION_KEY, "stale-session");
  globalThis.fetch = async () => new Response(null, { status: 204 });
  try {
    await client.signOut();
    assert.equal(browser.localStorage.getItem(SESSION_KEY), null);
    assert.equal(browser.sessionStorage.getItem(SESSION_KEY), null);
    assert.equal(client.session, null);
  } finally {
    browser.restore();
  }
});

test("profile name and email changes update Supabase metadata and flag email confirmation", async () => {
  const browser = installBrowser();
  const client = new SupabaseClient();
  client.storeSession(makeSession());
  let requestBody;
  let requestMethod;
  globalThis.fetch = async (url, init) => {
    assert.equal(new URL(String(url)).pathname, "/auth/v1/user");
    requestMethod = init.method;
    requestBody = JSON.parse(init.body);
    return Response.json({
      id: "user-123",
      email: "old@example.test",
      new_email: "new@example.test",
      user_metadata: requestBody.data,
    });
  };

  try {
    const result = await client.updateProfile({ displayName: "New name", email: "NEW@example.test" });
    assert.equal(requestMethod, "PUT");
    assert.equal(requestBody.email, "new@example.test");
    assert.equal(requestBody.data.display_name, "New name");
    assert.equal(result.emailChangePending, true);
    assert.equal(result.session.user.email, "old@example.test");
    assert.equal(result.session.user.user_metadata.display_name, "New name");
    assert.equal(JSON.parse(browser.localStorage.getItem(SESSION_KEY)).user.user_metadata.display_name, "New name");
  } finally {
    browser.restore();
  }
});

test("avatar uploads are scoped to the user, saved to profile metadata, and old files are removed", async () => {
  const browser = installBrowser();
  const client = new SupabaseClient();
  client.storeSession(makeSession({
    user: {
      id: "user-123",
      email: "old@example.test",
      user_metadata: { display_name: "Old name", avatar_path: "user-123/old.jpg", avatar_url: "https://cdn.example.test/old.jpg" },
    },
  }));
  const requests = [];
  globalThis.fetch = async (url, init) => {
    const parsed = new URL(String(url));
    requests.push({ url: parsed, init });
    if (parsed.pathname.startsWith("/storage/v1/object/avatars/") && init.method === "POST") {
      return Response.json({ Key: parsed.pathname });
    }
    if (parsed.pathname === "/auth/v1/user" && init.method === "PUT") {
      const body = JSON.parse(init.body);
      return Response.json({ id: "user-123", email: "old@example.test", user_metadata: body.data });
    }
    if (parsed.pathname === "/storage/v1/object/avatars" && init.method === "DELETE") {
      return Response.json({ message: "deleted" });
    }
    throw new Error(`Unexpected request ${init.method} ${parsed.pathname}`);
  };

  try {
    const photo = new Blob(["small-test-image"], { type: "image/png" });
    const result = await client.updateProfile({
      displayName: "New name",
      email: "old@example.test",
      avatarFile: photo,
    });
    const upload = requests.find(({ init }) => init.method === "POST");
    const profileUpdate = requests.find(({ url, init }) => url.pathname === "/auth/v1/user" && init.method === "PUT");
    const deletion = requests.find(({ init }) => init.method === "DELETE");
    const profileBody = JSON.parse(profileUpdate.init.body);

    assert.match(upload.url.pathname, /^\/storage\/v1\/object\/avatars\/user-123\//);
    assert.equal(upload.init.headers["Content-Type"], "image/png");
    assert.equal(profileBody.data.display_name, "New name");
    assert.match(profileBody.data.avatar_url, new RegExp(`^https://${TEST_SUPABASE_PROJECT_REF}\\.supabase\\.co/storage/v1/object/public/avatars/user-123/`));
    assert.match(profileBody.data.avatar_url, /\?v=/);
    assert.notEqual(profileBody.data.avatar_path, "user-123/old.jpg");
    assert.deepEqual(JSON.parse(deletion.init.body), { prefixes: ["user-123/old.jpg"] });
    assert.equal(result.session.user.user_metadata.avatar_path, profileBody.data.avatar_path);
  } finally {
    browser.restore();
  }
});

test("a later local failure cannot delete an avatar after profile metadata was updated", async () => {
  const browser = installBrowser();
  const client = new SupabaseClient();
  client.storeSession(makeSession());
  const originalStoreSession = client.storeSession.bind(client);
  let uploadedPath = "";
  let savedMetadata = null;
  const deletedPrefixes = [];
  globalThis.fetch = async (url, init) => {
    const parsed = new URL(String(url));
    if (parsed.pathname.startsWith("/storage/v1/object/avatars/") && init.method === "POST") {
      uploadedPath = decodeURIComponent(parsed.pathname.split("/avatars/")[1]);
      return Response.json({ Key: parsed.pathname });
    }
    if (parsed.pathname === "/auth/v1/user" && init.method === "PUT") {
      savedMetadata = JSON.parse(init.body).data;
      return Response.json({ id: "user-123", email: "old@example.test", user_metadata: savedMetadata });
    }
    if (parsed.pathname === "/storage/v1/object/avatars" && init.method === "DELETE") {
      deletedPrefixes.push(...JSON.parse(init.body).prefixes);
      return Response.json({ message: "deleted" });
    }
    throw new Error(`Unexpected request ${init.method} ${parsed.pathname}`);
  };
  client.storeSession = (session) => {
    if (session?.user?.user_metadata?.avatar_path) {
      throw new Error("local session persistence failed after profile update");
    }
    originalStoreSession(session);
  };

  try {
    const photo = new Blob(["small-test-image"], { type: "image/png" });
    await assert.rejects(
      client.updateProfile({ displayName: "New name", email: "old@example.test", avatarFile: photo }),
      /local session persistence failed/,
    );
    assert.equal(savedMetadata.avatar_path, uploadedPath);
    assert.ok(uploadedPath.startsWith("user-123/"));
    assert.deepEqual(deletedPrefixes, []);
  } finally {
    browser.restore();
  }
});

test("avatar uploads reject unsupported image formats before making a storage request", async () => {
  const browser = installBrowser();
  const client = new SupabaseClient();
  client.storeSession(makeSession());
  let requestCount = 0;
  globalThis.fetch = async () => {
    requestCount += 1;
    throw new Error("Unexpected network request");
  };
  try {
    const textFile = new Blob(["not an image"], { type: "text/plain" });
    await assert.rejects(
      client.updateProfile({ displayName: "New name", email: "old@example.test", avatarFile: textFile }),
      /JPG, PNG ou WebP/,
    );
    assert.equal(requestCount, 0);
  } finally {
    browser.restore();
  }
});

test("automatic device presentation follows viewport and touch capability, with a mobile override", () => {
  assert.equal(resolveDeviceLayout({ mode: "auto", viewportWidth: 390 }), "mobile");
  assert.equal(resolveDeviceLayout({ mode: "auto", viewportWidth: 1024, coarsePointer: true, noHover: true }), "mobile");
  assert.equal(resolveDeviceLayout({ mode: "auto", viewportWidth: 1024, coarsePointer: false, noHover: false }), "desktop");
  assert.equal(resolveDeviceLayout({ mode: "mobile", viewportWidth: 1440 }), "mobile");
});
