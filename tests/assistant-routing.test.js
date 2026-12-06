import assert from "node:assert/strict";
import test from "node:test";
import { isAssistantConfigured } from "../services/assistantStatus.js";
import { clearLegacyRegistry } from "../services/storage.js";

test("the automatic assistant is ready when Gemini is configured", () => {
  assert.equal(isAssistantConfigured({ gemini: true, groq: {} }), true);
});

test("the automatic assistant is ready when any Groq slot is configured", () => {
  assert.equal(isAssistantConfigured({ gemini: false, groq: { key_groq_4: true } }), true);
});

test("a configured server-owned custom endpoint enables the Bloudia assistant", () => {
  assert.equal(isAssistantConfigured({ gemini: false, groq: {}, custom: { custom_qwen: true } }), true);
});

test("other provider secrets do not enable the Bloudia assistant", () => {
  assert.equal(isAssistantConfigured({ gemini: false, groq: {}, openai: true, anthropic: true }), false);
  assert.equal(isAssistantConfigured(null), false);
});

test("legacy browser provider configuration is removed during app startup", () => {
  const entries = new Map([["bloudia:registry:v1", JSON.stringify({
    providerKeys: { key_gemini: "old-secret-placeholder", key_groq_1: "old-groq-placeholder" },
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
