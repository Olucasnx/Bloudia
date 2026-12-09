import assert from "node:assert/strict";
import test from "node:test";
import {
  DEFAULT_GROQ_MODEL_ID,
  GEMINI_MODELS,
  GROQ_MODELS,
  OPENROUTER_MODELS,
  LOCAL_MODELS,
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

const ONLY_ENABLED_MODEL = "openai/gpt-oss-20b";

test("the app exposes only GPT-OSS 20B while Muse and other providers are hidden", () => {
  assert.deepEqual(GROQ_MODELS.map(({ id }) => id), [ONLY_ENABLED_MODEL]);
  assert.deepEqual(OPENROUTER_MODELS, []);
  assert.deepEqual(GEMINI_MODELS, []);
  assert.deepEqual(LOCAL_MODELS.map(({ id, quotaCostMinutes }) => [id, quotaCostMinutes]), [[ONLY_ENABLED_MODEL, 15]]);
  assert.equal(getProvider("groq").logo, "./assets/provider-logos/groq.svg");
  assert.deepEqual(groupModelsByProvider(LOCAL_MODELS).map(({ id, models }) => [id, models.map(({ id: modelId }) => modelId)]), [
    ["groq", [ONLY_ENABLED_MODEL]],
  ]);
  assert.equal(isGroqModelId(ONLY_ENABLED_MODEL), true);
  assert.equal(isSupportedModelId("meta/muse-ember-1.1:free"), false);
  assert.equal(isOpenRouterModelId("meta/muse-ember-1.1:free"), false);
  assert.equal(isGroqModelId("openai/gpt-oss-120b"), false);
  assert.equal(isGroqModelId("qwen/qwen3.8-27b"), false);
});

test("the local fallback and successful preflight both expose only the selected Groq model", () => {
  assert.deepEqual(getSelectableModels(null).map(({ id }) => id), [ONLY_ENABLED_MODEL]);
  assert.deepEqual(groupModelsByProvider(getSelectableModels(null)).map(({ id }) => id), ["groq"]);

  const activeModels = getSelectableModels([
    ONLY_ENABLED_MODEL,
    "meta/muse-ember-1.1:free",
    "openai/gpt-oss-120b",
    "qwen/qwen3.8-27b",
    "gemini-2.5-flash",
    "untrusted-model",
  ]);
  assert.deepEqual(activeModels.map(({ id }) => id), [ONLY_ENABLED_MODEL]);
  assert.deepEqual(getSelectableModels([]), []);
});

test("retired or unknown saved model IDs safely fall back to GPT-OSS 20B", () => {
  assert.equal(DEFAULT_GROQ_MODEL_ID, ONLY_ENABLED_MODEL);
  assert.equal(normalizeGroqModelId(ONLY_ENABLED_MODEL), ONLY_ENABLED_MODEL);
  assert.equal(normalizeModelId(ONLY_ENABLED_MODEL), ONLY_ENABLED_MODEL);
  assert.equal(normalizeModelId("openai/gpt-oss-120b"), ONLY_ENABLED_MODEL);
  assert.equal(normalizeModelId("qwen/qwen3.8-27b"), ONLY_ENABLED_MODEL);
  assert.equal(normalizeModelId("meta/muse-ember-1.1:free"), ONLY_ENABLED_MODEL);
  assert.equal(normalizeGroqModelId("client-controlled-model"), ONLY_ENABLED_MODEL);
  assert.equal(getGroqModel("unknown").id, ONLY_ENABLED_MODEL);
  assert.equal(getModel("meta/muse-ember-1.1:free").id, ONLY_ENABLED_MODEL);
});
