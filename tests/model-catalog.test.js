import assert from "node:assert/strict";
import test from "node:test";
import {
  DEFAULT_MODEL_ID,
  DEFAULT_GROQ_MODEL_ID,
  DEFAULT_GEMINI_MODEL_ID,
  GEMMA_MODEL_ID,
  MODEL_CATALOG,
  OLLAMA_MODEL_ID,
  getModel,
  getProvider,
  getSelectableModels,
  groupModelsByProvider,
  isKnownModelId,
  isOllamaModelId,
  isSupportedModelId,
  normalizeModelId,
} from "../services/modelCatalog.js";

test("Ollama is the sole selectable provider and glm-5.3-flash is the fixed default", () => {
  assert.equal(OLLAMA_MODEL_ID, "glm-5.3-flash");
  assert.equal(DEFAULT_MODEL_ID, OLLAMA_MODEL_ID);
  assert.deepEqual(MODEL_CATALOG.map(({ id }) => id), [OLLAMA_MODEL_ID]);
  assert.deepEqual(groupModelsByProvider(MODEL_CATALOG).map(({ id, models }) => [id, models.map(({ id: modelId }) => modelId)]), [
    ["ollama", [OLLAMA_MODEL_ID]],
  ]);
  assert.equal(getProvider("ollama").label, "Ollama");
  assert.equal(getProvider("ollama").logo, "./assets/provider-logos/ollama.svg");
  assert.equal(getModel(OLLAMA_MODEL_ID).label, "GLM 5.3 Flash");
  assert.equal(isOllamaModelId(OLLAMA_MODEL_ID), true);
  assert.equal(isSupportedModelId(OLLAMA_MODEL_ID), true);
  assert.equal(isSupportedModelId(DEFAULT_GROQ_MODEL_ID), false);
  assert.equal(isSupportedModelId(DEFAULT_GEMINI_MODEL_ID), false);
  assert.equal(isSupportedModelId(GEMMA_MODEL_ID), false);
});

test("preflight model lists can only enable the server allowlist", () => {
  assert.deepEqual(getSelectableModels(null).map(({ id }) => id), [OLLAMA_MODEL_ID]);
  assert.deepEqual(getSelectableModels([OLLAMA_MODEL_ID, DEFAULT_GROQ_MODEL_ID, "unknown-model"]).map(({ id }) => id), [OLLAMA_MODEL_ID]);
  assert.deepEqual(getSelectableModels([DEFAULT_GROQ_MODEL_ID, DEFAULT_GEMINI_MODEL_ID]), []);
});

test("saved legacy model IDs fall back to Ollama while old usage summaries keep readable labels", () => {
  for (const oldId of [DEFAULT_GROQ_MODEL_ID, DEFAULT_GEMINI_MODEL_ID, GEMMA_MODEL_ID, "unknown-model"]) {
    assert.equal(normalizeModelId(oldId), OLLAMA_MODEL_ID);
  }
  assert.equal(normalizeModelId(OLLAMA_MODEL_ID), OLLAMA_MODEL_ID);
  assert.equal(isKnownModelId(DEFAULT_GROQ_MODEL_ID), true);
  assert.equal(isKnownModelId(DEFAULT_GEMINI_MODEL_ID), true);
  assert.equal(getModel(DEFAULT_GROQ_MODEL_ID).label, "GPT-OSS 20B");
  assert.equal(getModel(DEFAULT_GEMINI_MODEL_ID).label, "Gemini 3.5 Flash-Lite");
});
