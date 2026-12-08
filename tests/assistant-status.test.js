import assert from "node:assert/strict";
import test from "node:test";
import {
  canAttemptChat,
  isAssistantConfigured,
  normalizeAssistantStatus,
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
    quotas: [],
  });
  assert.deepEqual(normalizeAssistantStatus(true, { configured: false, modelIds: [] }), {
    configured: false,
    checked: true,
    modelIds: null,
    quotas: [],
  });
  assert.deepEqual(normalizeAssistantStatus(true, {
    configured: true,
    modelIds: ["openai/gpt-oss-20b", "meta/muse-ember-1.1:free", "not-allowlisted", "gemini-2.5-flash", "openai/gpt-oss-20b"],
  }), {
    configured: true,
    checked: true,
    modelIds: ["openai/gpt-oss-20b", "meta/muse-ember-1.1:free"],
    quotas: [],
  });
  assert.deepEqual(normalizeAssistantStatus(true, {
    configured: true,
    modelIds: ["gemini-2.5-flash"],
  }), {
    configured: false,
    checked: true,
    modelIds: null,
    quotas: [],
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
});

test("assistant status exposes only validated per-model quota snapshots", () => {
  const validQuota = {
    modelId: "openai/gpt-oss-120b",
    dailyLimit: 5,
    used: 2,
    remaining: 3,
    resetAt: "2026-12-07T00:00:00.000Z",
    usageDay: "2026-12-06",
  };
  const status = normalizeAssistantStatus(true, {
    configured: true,
    modelIds: ["openai/gpt-oss-120b"],
    quotas: [
      validQuota,
      { ...validQuota, modelId: "unapproved/model" },
      { ...validQuota, modelId: "meta/muse-ember-1.1:free" },
      { ...validQuota, used: 6, remaining: 0 },
      { ...validQuota, resetAt: "invalid" },
      validQuota,
    ],
  });
  assert.deepEqual(status.quotas, [validQuota]);
  assert.equal(normalizeAssistantStatus(false, null).quotas.length, 0);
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
