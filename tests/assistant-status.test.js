import assert from "node:assert/strict";
import test from "node:test";
import { isAssistantConfigured } from "../services/assistantStatus.js";
import { clearLegacyRegistry } from "../services/storage.js";

test("assistant availability uses the single configured status flag", () => {
  assert.equal(isAssistantConfigured(true), true);
  assert.equal(isAssistantConfigured({ configured: true }), true);
  assert.equal(isAssistantConfigured({ configured: false }), false);
  assert.equal(isAssistantConfigured({ key_groq_1: true }), false);
  assert.equal(isAssistantConfigured(null), false);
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
