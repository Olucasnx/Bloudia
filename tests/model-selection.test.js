import assert from "node:assert/strict";
import test from "node:test";
import { getAvailableChatModels, getInitialRegistry } from "../services/modelRegistry.js";
import { loadRegistry } from "../services/storage.js";

test("the chat selector only offers enabled Gemini and Groq models with configured secrets", () => {
  const models = getInitialRegistry().models;
  const available = getAvailableChatModels(models, {
    gemini: true,
    groq: { key_groq_1: true },
  });

  assert.deepEqual(available.map((model) => model.provider), ["gemini", "groq"]);
});

test("the chat selector hides providers without configured API secrets", () => {
  const models = getInitialRegistry().models;
  const available = getAvailableChatModels(models, {
    gemini: false,
    groq: { key_groq_1: false, key_groq_2: false },
    openai: true,
    anthropic: true,
    openrouter: true,
  });

  assert.deepEqual(available, []);
});

test("the chat selector only exposes Groq when any configured Groq slot is present", () => {
  const models = getInitialRegistry().models;
  const available = getAvailableChatModels(models, {
    gemini: false,
    groq: { key_groq_1: false, key_groq_4: true },
  });

  assert.deepEqual(available.map((model) => model.provider), ["groq"]);
});

test("the default chat model is Gemini, with Groq as the other supported option", () => {
  const registry = getInitialRegistry();
  assert.equal(registry.defaultModelId, "gemini-4-carbon");
  assert.deepEqual(getAvailableChatModels(registry.models, null).map((model) => model.provider), ["gemini", "groq"]);
});

test("an existing OpenAI default migrates to the first supported chat provider", () => {
  const entries = new Map();
  const priorWindow = globalThis.window;
  const registry = getInitialRegistry();
  registry.defaultModelId = "openai-gpt62-sol";
  entries.set("bloudia:registry:v1", JSON.stringify(registry));
  globalThis.window = {
    localStorage: {
      getItem: (key) => entries.get(key) ?? null,
      setItem: (key, value) => entries.set(key, String(value)),
      removeItem: (key) => entries.delete(key),
    },
  };

  try {
    const migrated = loadRegistry();
    assert.equal(migrated.defaultModelId, "gemini-4-carbon");
    assert.equal(JSON.parse(entries.get("bloudia:registry:v1")).defaultModelId, "gemini-4-carbon");
  } finally {
    if (priorWindow === undefined) delete globalThis.window;
    else globalThis.window = priorWindow;
  }
});
