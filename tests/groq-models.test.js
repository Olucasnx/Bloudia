import assert from "node:assert/strict";
import test from "node:test";
import {
  DEFAULT_GEMINI_MODEL_ID,
  DEFAULT_GROQ_MODEL_ID,
  DEFAULT_MODEL_ID,
  GEMMA_MODEL_ID,
  GEMINI_MODELS,
  GROQ_MODELS,
  OPENROUTER_MODELS,
  MODEL_CATALOG,
  getGroqModel,
  getModel,
  getProvider,
  getSelectableModels,
  groupModelsByProvider,
  isGeminiModelId,
  isGroqModelId,
  isOpenRouterModelId,
  isSupportedModelId,
  normalizeGroqModelId,
  normalizeModelId,
} from "../services/groqModels.js";

const GROQ_MODEL_ID = "openai/gpt-oss-20b";
const GEMINI_MODEL_ID = "gemini-3.5-flash-lite";
const RETIRED_DEEPSEEK_MODEL_ID = "deepseek-flash";

test("Gemma, Gemini, and GPT-OSS are the only selectable cloud models", () => {
  assert.deepEqual(GROQ_MODELS.map(({ id }) => id), [GROQ_MODEL_ID]);
  assert.deepEqual(GEMINI_MODELS.map(({ id }) => id), [GEMMA_MODEL_ID, GEMINI_MODEL_ID]);
  assert.deepEqual(OPENROUTER_MODELS, []);
  assert.deepEqual(MODEL_CATALOG.map(({ id }) => id), [
    GEMMA_MODEL_ID,
    GEMINI_MODEL_ID,
    GROQ_MODEL_ID,
  ]);
  assert.ok(MODEL_CATALOG.every((model) => !Object.hasOwn(model, "quotaCostMinutes")));
  assert.equal(getProvider("gemini").logo, "./assets/provider-logos/gemini.svg");
  assert.equal(getProvider("groq").logo, "./assets/provider-logos/groq.svg");
  assert.deepEqual(groupModelsByProvider(MODEL_CATALOG).map(({ id, models }) => [id, models.map(({ id: modelId }) => modelId)]), [
    ["gemini", [GEMMA_MODEL_ID, GEMINI_MODEL_ID]],
    ["groq", [GROQ_MODEL_ID]],
  ]);
  assert.equal(isGeminiModelId(GEMMA_MODEL_ID), true);
  assert.equal(isGeminiModelId(GEMINI_MODEL_ID), true);
  assert.equal(isGroqModelId(GROQ_MODEL_ID), true);
  assert.equal(isSupportedModelId(GEMMA_MODEL_ID), true);
  assert.equal(isSupportedModelId(GEMINI_MODEL_ID), true);
  assert.equal(isSupportedModelId(GROQ_MODEL_ID), true);
  assert.equal(isSupportedModelId(RETIRED_DEEPSEEK_MODEL_ID), false);
  assert.equal(isSupportedModelId("meta/muse-ember-1.1:free"), false);
  assert.equal(isOpenRouterModelId("meta/muse-ember-1.1:free"), false);
  assert.equal(isGroqModelId("openai/gpt-oss-120b"), false);
});

test("the cloud-model allowlist and server preflight expose no retired DeepSeek model", () => {
  assert.deepEqual(getSelectableModels(null).map(({ id }) => id), [GEMMA_MODEL_ID, GEMINI_MODEL_ID, GROQ_MODEL_ID]);
  assert.deepEqual(groupModelsByProvider(getSelectableModels(null)).map(({ id }) => id), ["gemini", "groq"]);

  const activeModels = getSelectableModels([
    GROQ_MODEL_ID,
    GEMINI_MODEL_ID,
    GEMMA_MODEL_ID,
    RETIRED_DEEPSEEK_MODEL_ID,
    "meta/muse-ember-1.1:free",
    "openai/gpt-oss-120b",
    "qwen/qwen3.8-27b",
    "untrusted-model",
  ]);
  assert.deepEqual(activeModels.map(({ id }) => id), [GEMMA_MODEL_ID, GEMINI_MODEL_ID, GROQ_MODEL_ID]);
  assert.deepEqual(getSelectableModels([]), []);
});

test("retired or unknown saved model IDs safely fall back to the Gemini default", () => {
  assert.equal(DEFAULT_GROQ_MODEL_ID, GROQ_MODEL_ID);
  assert.equal(DEFAULT_GEMINI_MODEL_ID, GEMINI_MODEL_ID);
  assert.equal(DEFAULT_MODEL_ID, GEMINI_MODEL_ID);
  assert.equal(normalizeGroqModelId(GROQ_MODEL_ID), GROQ_MODEL_ID);
  assert.equal(normalizeModelId(GROQ_MODEL_ID), GROQ_MODEL_ID);
  assert.equal(normalizeModelId(GEMMA_MODEL_ID), GEMMA_MODEL_ID);
  assert.equal(normalizeModelId(GEMINI_MODEL_ID), GEMINI_MODEL_ID);
  assert.equal(normalizeModelId(RETIRED_DEEPSEEK_MODEL_ID), GEMINI_MODEL_ID);
  assert.equal(normalizeModelId("gemini-2.5-flash"), GEMINI_MODEL_ID);
  assert.equal(normalizeModelId("openai/gpt-oss-120b"), GEMINI_MODEL_ID);
  assert.equal(normalizeModelId("qwen/qwen3.8-27b"), GEMINI_MODEL_ID);
  assert.equal(normalizeModelId("meta/muse-ember-1.1:free"), GEMINI_MODEL_ID);
  assert.equal(normalizeGroqModelId("client-controlled-model"), GROQ_MODEL_ID);
  assert.equal(getGroqModel("unknown").id, GROQ_MODEL_ID);
  assert.equal(getModel("meta/muse-ember-1.1:free").id, GEMINI_MODEL_ID);
});
