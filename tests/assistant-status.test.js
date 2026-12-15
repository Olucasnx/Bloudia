import assert from "node:assert/strict";
import test from "node:test";
import {
  canAttemptChat,
  isAssistantConfigured,
  normalizeAssistantStatus,
  formatQuotaHours,
  normalizeDailyModelUsage,
  normalizeDailyQuota,
} from "../services/assistantStatus.js";
import { clearLegacyRegistry } from "../services/storage.js";

test("assistant readiness uses the configured status and authenticated-session flags", () => {
  assert.equal(isAssistantConfigured(true), true);
  assert.equal(isAssistantConfigured({ configured: true }), true);
  assert.equal(isAssistantConfigured({ configured: false }), false);
  assert.equal(isAssistantConfigured({ key_groq_1: true }), false);
  assert.equal(isAssistantConfigured(null), false);
  assert.deepEqual(normalizeAssistantStatus(false, null), {
    configured: false,
    checked: true,
    dailyQuota: null,
  });
  assert.deepEqual(normalizeAssistantStatus(true, { configured: true }), {
    configured: true,
    checked: true,
    dailyQuota: null,
  });

  assert.equal(canAttemptChat({ user: { id: "signed-in" } }), true);
  assert.equal(canAttemptChat(null), false);
});

test("assistant readiness carries only a valid five-hour millisecond quota", () => {
  const validQuota = {
    dailyLimitMs: 18_000_000,
    usedMs: 5_400_000,
    reservedMs: 1_800_000,
    remainingMs: 10_800_000,
    requestReservationMs: 60_000,
    resetAt: "2026-12-07T00:00:00.000Z",
    usageDay: "2026-12-06",
  };
  const status = normalizeAssistantStatus(true, { configured: true, dailyQuota: validQuota });
  assert.deepEqual(status, { configured: true, checked: true, dailyQuota: validQuota });
  assert.deepEqual(normalizeAssistantStatus(false, null).dailyQuota, null);
  assert.equal(normalizeDailyQuota({ ...validQuota, dailyLimitMs: 5 }), null);
  assert.equal(normalizeDailyQuota({ ...validQuota, remainingMs: 10_800_001 }), null);
  assert.equal(normalizeDailyQuota({ ...validQuota, reservedMs: -1 }), null);
  assert.equal(normalizeDailyQuota({ ...validQuota, resetAt: "invalid" }), null);
  assert.deepEqual(normalizeDailyQuota({
    daily_limit_milliseconds: 18_000_000,
    used_milliseconds: 5_400_000,
    reserved_milliseconds: 1_800_000,
    remaining_milliseconds: 10_800_000,
    request_reservation_milliseconds: 60_000,
    reset_at: "2026-12-07T00:00:00.000Z",
    usage_day: "2026-12-06",
  }), validQuota);
  assert.deepEqual(normalizeDailyQuota({
    daily_limit_minutes: 300,
    used_minutes: 90,
    reserved_minutes: 30,
    remaining_minutes: 180,
    request_cost_minutes: 30,
    reset_at: "2026-12-07T00:00:00.000Z",
    usage_day: "2026-12-06",
  }), {
    dailyLimitMs: 18_000_000,
    usedMs: 5_400_000,
    reservedMs: 1_800_000,
    remainingMs: 10_800_000,
    requestReservationMs: 1_800_000,
    resetAt: "2026-12-07T00:00:00.000Z",
    usageDay: "2026-12-06",
  });
  assert.equal(formatQuotaHours(18_000_000), "5,00 h");
  assert.equal(formatQuotaHours(5_400_000), "1,50 h");
});

test("daily response-time usage retains known history labels and validates safe totals", () => {
  assert.deepEqual(normalizeDailyModelUsage([
    { modelId: "deepseek-flash", responseCount: 2, totalDurationMs: 3600123 },
    { model_id: "gemini-3.5-flash-lite", response_count: "1", total_duration_ms: "4500" },
    { modelId: "glm-5.3-flash", responseCount: 1, totalDurationMs: 1200 },
  ]), [
    { modelId: "gemini-3.5-flash-lite", responseCount: 1, totalDurationMs: 4500 },
    { modelId: "glm-5.3-flash", responseCount: 1, totalDurationMs: 1200 },
  ]);
  assert.deepEqual(normalizeDailyModelUsage([]), []);
  assert.equal(normalizeDailyModelUsage(null), null);
  assert.equal(normalizeDailyModelUsage([{ modelId: "not-allowlisted", responseCount: 1, totalDurationMs: 100 }]), null);
  assert.deepEqual(normalizeDailyModelUsage([{ modelId: "deepseek-flash", responseCount: 0, totalDurationMs: 100 }]), []);
  assert.equal(normalizeDailyModelUsage([{ modelId: "gemini-3.5-flash-lite", responseCount: 1, totalDurationMs: -1 }]), null);
  assert.equal(normalizeDailyModelUsage([
    { modelId: "gemini-3.5-flash-lite", responseCount: 1, totalDurationMs: 100 },
    { modelId: "gemini-3.5-flash-lite", responseCount: 2, totalDurationMs: 200 },
  ]), null);
});

test("legacy browser-side configuration is removed during app startup", () => {
  const entries = new Map([["bloudia:registry:v1", JSON.stringify({
    providerKeys: { key_old_1: "old-secret-placeholder" },
  })]]);
  const priorWindow = globalThis.window;
  globalThis.window = {
    localStorage: {
      getItem: (key) => entries.get(key) ?? null,
      setItem: (key, value) => entries.set(key, String(value)),
      removeItem: (key) => entries.delete(key),
    },
  };

  try {
    assert.equal(clearLegacyRegistry(), true);
    assert.equal(entries.has("bloudia:registry:v1"), false);
  } finally {
    if (priorWindow === undefined) delete globalThis.window;
    else globalThis.window = priorWindow;
  }
});
