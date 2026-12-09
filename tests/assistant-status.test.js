import assert from "node:assert/strict";
import test from "node:test";
import {
  canAttemptChat,
  isAssistantConfigured,
  normalizeAssistantStatus,
  formatQuotaHours,
  normalizeDailyModelUsage,
  normalizeDailyQuota,
  shouldDisableModelPicker,
} from "../services/assistantStatus.js";
import { clearLegacyRegistry } from "../services/storage.js";

test("assistant availability uses the single configured status flag", () => {
  assert.equal(isAssistantConfigured(true), true);
  assert.equal(isAssistantConfigured({ configured: true }), true);
  assert.equal(isAssistantConfigured({ configured: false }), false);
  assert.equal(isAssistantConfigured({ key_groq_1: true }), false);
  assert.equal(isAssistantConfigured(null), false);
});

test("failed model preflight falls back to the allowlist without blocking authenticated use", () => {
  assert.deepEqual(normalizeAssistantStatus(false, null), {
    configured: false,
    checked: true,
    modelIds: null,
    dailyQuota: null,
  });
  assert.deepEqual(normalizeAssistantStatus(true, { configured: false, modelIds: [] }), {
    configured: false,
    checked: true,
    modelIds: null,
    dailyQuota: null,
  });
  assert.deepEqual(normalizeAssistantStatus(true, {
    configured: true,
    modelIds: ["openai/gpt-oss-20b", "meta/muse-ember-1.1:free", "not-allowlisted", "gemini-3.5-flash-lite", "openai/gpt-oss-20b"],
  }), {
    configured: true,
    checked: true,
    modelIds: ["openai/gpt-oss-20b", "gemini-3.5-flash-lite"],
    dailyQuota: null,
  });
  assert.deepEqual(normalizeAssistantStatus(true, {
    configured: true,
    modelIds: ["gemini-3.5-flash-lite"],
  }), {
    configured: true,
    checked: true,
    modelIds: ["gemini-3.5-flash-lite"],
    dailyQuota: null,
  });

  const session = { user: { id: "signed-in" } };
  assert.equal(canAttemptChat(session), true);
  assert.equal(shouldDisableModelPicker({
    canAttemptChat: canAttemptChat(session),
    assistantConfigured: false,
    statusReady: true,
    availableModelCount: 3,
  }), false);
  assert.equal(shouldDisableModelPicker({
    canAttemptChat: canAttemptChat(session),
    assistantConfigured: false,
    statusReady: false,
    availableModelCount: 3,
  }), false);
  assert.equal(shouldDisableModelPicker({ canAttemptChat: false, availableModelCount: 3 }), true);
  assert.equal(shouldDisableModelPicker({ canAttemptChat: true, isGenerating: true, availableModelCount: 3 }), true);
  assert.equal(shouldDisableModelPicker({ canAttemptChat: true, availableModelCount: 1 }), true);
  assert.equal(shouldDisableModelPicker({ canAttemptChat: true, availableModelCount: 3 }), false);
});

test("assistant status accepts only a valid five-hour millisecond quota and keeps legacy snapshots readable", () => {
  const validQuota = {
    dailyLimitMs: 18_000_000,
    usedMs: 5_400_000,
    reservedMs: 1_800_000,
    remainingMs: 10_800_000,
    requestReservationMs: 60_000,
    resetAt: "2026-12-07T00:00:00.000Z",
    usageDay: "2026-12-06",
  };
  const status = normalizeAssistantStatus(true, {
    configured: true,
    modelIds: ["openai/gpt-oss-20b", "meta/muse-ember-1.1:free"],
    dailyQuota: validQuota,
  });
  assert.deepEqual(status.modelIds, ["openai/gpt-oss-20b"]);
  assert.deepEqual(status.dailyQuota, validQuota);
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

test("daily response-time usage accepts only supported model IDs and safe nonnegative totals", () => {
  assert.deepEqual(normalizeDailyModelUsage([
    { modelId: "deepseek-flash", responseCount: 2, totalDurationMs: 3600123 },
    { model_id: "gemini-3.5-flash-lite", response_count: "1", total_duration_ms: "4500" },
  ]), [
    { modelId: "gemini-3.5-flash-lite", responseCount: 1, totalDurationMs: 4500 },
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
