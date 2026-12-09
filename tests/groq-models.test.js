import assert from "node:assert/strict";
import test from "node:test";
import {
  DEFAULT_GEMINI_MODEL_ID,
  DEFAULT_GROQ_MODEL_ID,
  DEFAULT_MODEL_ID,
  DEEPSEEK_MODELS,
  GEMINI_MODELS,
  GROQ_MODELS,
  OPENROUTER_MODELS,
  LOCAL_MODELS,
  getGroqModel,
  getModel,
  getProvider,
  getSelectableModels,
  groupModelsByProvider,
  isDeepSeekModelId,
  isGeminiModelId,
  isGroqModelId,
  isOpenRouterModelId,
  isSupportedModelId,
  normalizeGroqModelId,
  normalizeModelId,
} from "../services/groqModels.js";

const GROQ_MODEL_ID = "openai/gpt-oss-20b";
const GEMINI_MODEL_ID = "gemini-3.5-flash-lite";

test("Gemini remains the default and DeepSeek Flash is available alongside Groq", () => {
  const DEEPSEEK_MODEL_ID = "deepseek-flash";
  assert.deepEqual(GROQ_MODELS.map(({ id }) => id), [GROQ_MODEL_ID]);
  assert.deepEqual(GEMINI_MODELS.map(({ id }) => id), [GEMINI_MODEL_ID]);
  assert.deepEqual(DEEPSEEK_MODELS.map(({ id }) => id), [DEEPSEEK_MODEL_ID]);
  assert.deepEqual(OPENROUTER_MODELS, []);
  assert.deepEqual(LOCAL_MODELS.map(({ id, quotaCostMinutes }) => [id, quotaCostMinutes]), [
    [GEMINI_MODEL_ID, 15],
    [GROQ_MODEL_ID, 15],
    [DEEPSEEK_MODEL_ID, 15],
  ]);
  assert.equal(getProvider("gemini").logo, "./assets/provider-logos/gemini.svg");
  assert.equal(getProvider("groq").logo, "./assets/provider-logos/groq.svg");
  assert.equal(getProvider("deepseek").logo, "./assets/provider-logos/deepseek.svg");
  assert.deepEqual(groupModelsByProvider(LOCAL_MODELS).map(({ id, models }) => [id, models.map(({ id: modelId }) => modelId)]), [
    ["gemini", [GEMINI_MODEL_ID]],
    ["groq", [GROQ_MODEL_ID]],
    ["deepseek", [DEEPSEEK_MODEL_ID]],
  ]);
  assert.equal(isGeminiModelId(GEMINI_MODEL_ID), true);
  assert.equal(isGroqModelId(GROQ_MODEL_ID), true);
  assert.equal(isDeepSeekModelId(DEEPSEEK_MODEL_ID), true);
  assert.equal(isSupportedModelId(GEMINI_MODEL_ID), true);
  assert.equal(isSupportedModelId(DEEPSEEK_MODEL_ID), true);
  assert.equal(isSupportedModelId("meta/muse-ember-1.1:free"), false);
  assert.equal(isOpenRouterModelId("meta/muse-ember-1.1:free"), false);
  assert.equal(isGroqModelId("openai/gpt-oss-120b"), false);
});

test("the local fallback and successful preflight expose only approved, active models", () => {
  const DEEPSEEK_MODEL_ID = "deepseek-flash";
  assert.deepEqual(getSelectableModels(null).map(({ id }) => id), [GEMINI_MODEL_ID, GROQ_MODEL_ID, DEEPSEEK_MODEL_ID]);
  assert.deepEqual(groupModelsByProvider(getSelectableModels(null)).map(({ id }) => id), ["gemini", "groq", "deepseek"]);

  const activeModels = getSelectableModels([
    GROQ_MODEL_ID,
    GEMINI_MODEL_ID,
    "deepseek-flash",
    "meta/muse-ember-1.1:free",
    "openai/gpt-oss-120b",
    "qwen/qwen3.8-27b",
    "untrusted-model",
  ]);
  assert.deepEqual(activeModels.map(({ id }) => id), [GEMINI_MODEL_ID, GROQ_MODEL_ID, "deepseek-flash"]);
  assert.deepEqual(getSelectableModels([]), []);
});

test("unknown saved model IDs safely fall back to the Gemini default", () => {
  assert.equal(DEFAULT_GROQ_MODEL_ID, GROQ_MODEL_ID);
  assert.equal(DEFAULT_GEMINI_MODEL_ID, GEMINI_MODEL_ID);
  assert.equal(DEFAULT_MODEL_ID, GEMINI_MODEL_ID);
  assert.equal(normalizeGroqModelId(GROQ_MODEL_ID), GROQ_MODEL_ID);
  assert.equal(normalizeModelId(GROQ_MODEL_ID), GROQ_MODEL_ID);
  assert.equal(normalizeModelId(GEMINI_MODEL_ID), GEMINI_MODEL_ID);
  assert.equal(normalizeModelId("deepseek-flash"), "deepseek-flash");
  assert.equal(normalizeModelId("gemini-2.5-flash"), GEMINI_MODEL_ID);
  assert.equal(normalizeModelId("openai/gpt-oss-120b"), GEMINI_MODEL_ID);
  assert.equal(normalizeModelId("qwen/qwen3.8-27b"), GEMINI_MODEL_ID);
  assert.equal(normalizeModelId("meta/muse-ember-1.1:free"), GEMINI_MODEL_ID);
  assert.equal(normalizeGroqModelId("client-controlled-model"), GROQ_MODEL_ID);
  assert.equal(getGroqModel("unknown").id, GROQ_MODEL_ID);
  assert.equal(getModel("meta/muse-ember-1.1:free").id, GEMINI_MODEL_ID);
});
