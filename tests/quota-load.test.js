import assert from "node:assert/strict";
import test from "node:test";

const priorWindow = globalThis.window;
globalThis.window = { addEventListener() {} };
const { BloudiaApp } = await import("../app.js");
if (priorWindow === undefined) delete globalThis.window;
else globalThis.window = priorWindow;

test("the daily balance is loaded through the signed-in RPC and shown in both interfaces", async () => {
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
        daily_limit_minutes: 300,
        used_minutes: 45,
        reserved_minutes: 15,
        remaining_minutes: 240,
        request_cost_minutes: 0,
        reset_at: "2026-12-07T00:00:00.000Z",
        usage_day: "2026-12-06",
      }]);
    },
  };

  const loaded = await app.refreshDailyQuota();

  assert.deepEqual(loaded, {
    dailyLimitMinutes: 300,
    usedMinutes: 45,
    reservedMinutes: 15,
    remainingMinutes: 240,
    requestCostMinutes: 0,
    resetAt: "2026-12-07T00:00:00.000Z",
    usageDay: "2026-12-06",
  });
  assert.deepEqual(composerQuota, loaded);
  assert.deepEqual(sidebarQuota, loaded);
  assert.deepEqual(app.assistantStatus.dailyQuota, loaded);
  assert.deepEqual(pendingStates, [true, false]);
});

test("a valid status snapshot remains a fallback if the direct quota read has not populated the UI", async () => {
  const app = Object.create(BloudiaApp.prototype);
  const session = { user: { id: "signed-in-user" } };
  const quota = {
    dailyLimitMinutes: 300,
    usedMinutes: 90,
    reservedMinutes: 30,
    remainingMinutes: 180,
    requestCostMinutes: 30,
    resetAt: "2026-12-07T00:00:00.000Z",
    usageDay: "2026-12-06",
  };
  app.authSession = session;
  app.assistantStatus = null;
  app.settings = { modelId: "gemini-3.5-flash-lite" };
  let composerQuota = null;
  let sidebarQuota = null;
  app.composer = {
    dailyQuota: null,
    setDailyQuota(value) { this.dailyQuota = value; composerQuota = value; },
    setAvailableModels() { return this.selectedModelId ?? "gemini-3.5-flash-lite"; },
  };
  app.sidebar = { setDailyQuota(value) { sidebarQuota = value; } };
  app.supabaseClient = {
    async invokeFunction() {
      return Response.json({
        configured: true,
        modelIds: ["gemini-3.5-flash-lite"],
        dailyQuota: quota,
      });
    },
  };
  app.renderAll = () => {};

  await app.refreshAssistantStatus();

  assert.deepEqual(composerQuota, quota);
  assert.deepEqual(sidebarQuota, quota);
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
        daily_limit_minutes: 300,
        used_minutes: 45,
        reserved_minutes: 15,
        remaining_minutes: 240,
        request_cost_minutes: 0,
        reset_at: "2026-12-07T00:00:00.000Z",
        usage_day: "2026-12-06",
      }]);
    },
  };

  assert.equal(await app.refreshDailyQuota(), null);
});
