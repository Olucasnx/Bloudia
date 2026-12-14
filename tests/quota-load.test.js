import assert from "node:assert/strict";
import test from "node:test";

const priorWindow = globalThis.window;
globalThis.window = { addEventListener() {} };
const { BloudiaApp } = await import("../app.js");
if (priorWindow === undefined) delete globalThis.window;
else globalThis.window = priorWindow;

async function withFetch(mock, callback) {
  const previous = globalThis.fetch;
  globalThis.fetch = mock;
  try {
    await callback();
  } finally {
    globalThis.fetch = previous;
  }
}

test("the daily balance is loaded through the signed-in RPC and retained for Agent/Site", async () => {
  const app = Object.create(BloudiaApp.prototype);
  const session = { user: { id: "signed-in-user" } };
  app.authSession = session;
  app.assistantStatus = { configured: true, checked: true, modelIds: ["gemini-3.5-flash-lite"] };
  let composerQuota = null;
  let sidebarQuota = null;
  const pendingStates = [];
  app.composer = { setDailyQuota(value) { composerQuota = value; } };
  app.sidebar = {
    setDailyQuota(value) { sidebarQuota = value; },
    setQuotaPending(value) { pendingStates.push(value); },
  };
  app.supabaseClient = {
    async getDailyQuota() {
      return Response.json([{
        daily_limit_milliseconds: 18_000_000,
        used_milliseconds: 2_700_000,
        reserved_milliseconds: 900_000,
        remaining_milliseconds: 14_400_000,
        request_reservation_milliseconds: 0,
        reset_at: "2026-12-07T00:00:00.000Z",
        usage_day: "2026-12-06",
      }]);
    },
  };

  const loaded = await app.refreshDailyQuota();

  assert.deepEqual(loaded, {
    dailyLimitMs: 18_000_000,
    usedMs: 2_700_000,
    reservedMs: 900_000,
    remainingMs: 14_400_000,
    requestReservationMs: 0,
    resetAt: "2026-12-07T00:00:00.000Z",
    usageDay: "2026-12-06",
  });
  assert.deepEqual(composerQuota, loaded);
  assert.deepEqual(sidebarQuota, loaded);
  assert.deepEqual(app.assistantStatus.dailyQuota, loaded);
  assert.deepEqual(pendingStates, [true, false]);
});

test("assistant readiness is read from the Vercel API health response", async () => {
  const app = Object.create(BloudiaApp.prototype);
  const session = { user: { id: "signed-in-user" } };
  app.authSession = session;
  app.assistantStatus = null;
  app.settings = { modelId: "glm-5.3-flash" };
  const modelSelections = [];
  app.composer = {
    dailyQuota: null,
    setAvailableModels(value) {
      modelSelections.push(value);
      return "glm-5.3-flash";
    },
  };
  app.supabaseClient = {
    async getAccessToken() { return "signed-in-access-token"; },
    invokeFunction() { assert.fail("chat readiness must not depend on the retired Ollama status route"); },
  };
  let renders = 0;
  app.renderAll = () => { renders += 1; };

  await withFetch(async (url, init) => {
    assert.equal(url, "/api/agent");
    assert.equal(init.method, "GET");
    assert.equal(init.headers.Authorization, "Bearer signed-in-access-token");
    return Response.json({ configured: true, providers: ["groq"] });
  }, async () => {
    await app.refreshAssistantStatus();
  });

  assert.deepEqual(app.assistantStatus, { configured: true, checked: true, modelIds: null, dailyQuota: null });
  assert.deepEqual(modelSelections, [null]);
  assert.equal(renders, 1);
});

test("the direct quota refresh is ignored after the authenticated session changes", async () => {
  const app = Object.create(BloudiaApp.prototype);
  const authenticatedSession = { user: { id: "signed-in-user" } };
  app.authSession = authenticatedSession;
  app.assistantStatus = { configured: true, checked: true };
  app.sidebar = { setQuotaPending() {} };
  app.composer = { setDailyQuota() { assert.fail("stale session must not update the UI"); } };
  app.supabaseClient = {
    async getDailyQuota() {
      app.authSession = { user: { id: "different-user" } };
      return Response.json([{
        daily_limit_milliseconds: 18_000_000,
        used_milliseconds: 2_700_000,
        reserved_milliseconds: 900_000,
        remaining_milliseconds: 14_400_000,
        request_reservation_milliseconds: 0,
        reset_at: "2026-12-07T00:00:00.000Z",
        usage_day: "2026-12-06",
      }]);
    },
  };

  assert.equal(await app.refreshDailyQuota(), null);
});
