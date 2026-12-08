import assert from "node:assert/strict";
import test from "node:test";
import {
  DEFAULT_GROQ_MODEL_ID,
  GEMINI_MODELS,
  GROQ_MODELS,
  OPENROUTER_MODELS,
  LOCAL_MODELS,
  MODEL_PROVIDERS,
  getGroqModel,
  getModel,
  getProvider,
  getSelectableModels,
  groupModelsByProvider,
  isGroqModelId,
  isOpenRouterModelId,
  isSupportedModelId,
  normalizeGroqModelId,
  normalizeModelId,
} from "../services/groqModels.js";

const SERVER_ALLOWED_MODEL_IDS = [
  "openai/gpt-oss-120b",
  "openai/gpt-oss-20b",
  "qwen/qwen3.8-27b",
];

test("the local catalog mirrors both Edge Function allowlists and hides unsupported Gemini models", () => {
  const openRouterModelIds = ["meta/muse-ember-1.1:free"];
  assert.deepEqual(MODEL_PROVIDERS.map(({ id }) => id), ["groq", "openrouter", "gemini"]);
  assert.equal(getProvider("groq").logo, "./assets/provider-logos/groq.svg");
  assert.equal(getProvider("openrouter").logo, "./assets/provider-logos/openrouter.svg");
  assert.equal(getProvider("gemini").logo, "./assets/provider-logos/gemini.svg");
  assert.deepEqual(GROQ_MODELS.map(({ id }) => id), SERVER_ALLOWED_MODEL_IDS);
  assert.deepEqual(OPENROUTER_MODELS.map(({ id }) => id), openRouterModelIds);
  assert.deepEqual(LOCAL_MODELS.map(({ id }) => id), [...SERVER_ALLOWED_MODEL_IDS, ...openRouterModelIds]);
  assert.deepEqual(LOCAL_MODELS.map(({ id, quotaCostMinutes }) => [id, quotaCostMinutes]), [
    ["openai/gpt-oss-120b", 60],
    ["openai/gpt-oss-20b", 15],
    ["qwen/qwen3.8-27b", 30],
    ["meta/muse-ember-1.1:free", 15],
  ]);
  assert.deepEqual(GEMINI_MODELS, []);
  assert.deepEqual(groupModelsByProvider(LOCAL_MODELS).map(({ id }) => id), ["groq", "openrouter"]);
  assert.equal(isSupportedModelId("gemini-2.5-flash"), false);
  assert.equal(isOpenRouterModelId(openRouterModelIds[0]), true);
  assert.equal(isGroqModelId(openRouterModelIds[0]), false);
  assert.equal(isGroqModelId("llama-3.3-70b-versatile"), false);
  assert.equal(isGroqModelId("meta-llama/llama-4-scout-17b-16e-instruct"), false);
  assert.equal(GROQ_MODELS.find(({ id }) => id === "qwen/qwen3.8-27b").preview, true);
});

test("failed preflight falls back to the grouped local allowlist while a successful lookup can narrow it", () => {
  const fallbackModels = getSelectableModels(null);
  assert.deepEqual(fallbackModels.map(({ id }) => id), [...SERVER_ALLOWED_MODEL_IDS, "meta/muse-ember-1.1:free"]);
  assert.deepEqual(groupModelsByProvider(fallbackModels).map(({ id, models }) => [id, models.map(({ id: modelId }) => modelId)]), [
    ["groq", SERVER_ALLOWED_MODEL_IDS],
    ["openrouter", ["meta/muse-ember-1.1:free"]],
  ]);

  const activeModels = getSelectableModels([
    "openai/gpt-oss-20b",
    "meta/muse-ember-1.1:free",
    "gemini-2.5-flash",
    "not-allowlisted",
    "openai/gpt-oss-20b",
  ]);
  assert.deepEqual(activeModels.map(({ id }) => id), ["openai/gpt-oss-20b", "meta/muse-ember-1.1:free"]);
  assert.deepEqual(groupModelsByProvider(activeModels).map(({ id }) => id), ["groq", "openrouter"]);
  assert.deepEqual(getSelectableModels([]), []);
});

test("model selection preserves allowed IDs exactly and safely defaults unknown IDs", () => {
  assert.equal(DEFAULT_GROQ_MODEL_ID, "openai/gpt-oss-120b");
  assert.equal(normalizeGroqModelId("openai/gpt-oss-20b"), "openai/gpt-oss-20b");
  assert.equal(normalizeModelId("qwen/qwen3.8-27b"), "qwen/qwen3.8-27b");
  assert.equal(normalizeModelId("meta/muse-ember-1.1:free"), "meta/muse-ember-1.1:free");
  assert.equal(normalizeGroqModelId("client-controlled-model"), DEFAULT_GROQ_MODEL_ID);
  assert.equal(normalizeModelId("gemini-2.5-flash"), DEFAULT_GROQ_MODEL_ID);
  assert.equal(getGroqModel("openai/gpt-oss-20b").label, "GPT-OSS 20B");
  assert.equal(getGroqModel("unknown").id, DEFAULT_GROQ_MODEL_ID);
  assert.equal(getModel("qwen/qwen3.8-27b").id, "qwen/qwen3.8-27b");
  assert.equal(getModel("unknown").id, DEFAULT_GROQ_MODEL_ID);
});
