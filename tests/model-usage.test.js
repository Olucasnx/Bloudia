import assert from "node:assert/strict";
import test from "node:test";
import {
  DEFAULT_GEMINI_MODEL_ID,
  DEFAULT_GROQ_MODEL_ID,
  GEMMA_MODEL_ID,
  LEGACY_CHAT_MODEL_ID,
  getModel,
  isKnownModelId,
} from "../services/modelUsage.js";

test("provider IDs exist only for reporting and historical usage summaries", () => {
  assert.equal(isKnownModelId(DEFAULT_GROQ_MODEL_ID), true);
  assert.equal(isKnownModelId(DEFAULT_GEMINI_MODEL_ID), true);
  assert.equal(isKnownModelId(GEMMA_MODEL_ID), true);
  assert.equal(isKnownModelId(LEGACY_CHAT_MODEL_ID), true);
  assert.equal(isKnownModelId("unknown-model"), false);
  assert.equal(getModel(LEGACY_CHAT_MODEL_ID).label, "Modelo anterior");
  assert.equal(getModel(DEFAULT_GROQ_MODEL_ID).label, "GPT-OSS 20B");
  assert.equal(getModel(DEFAULT_GEMINI_MODEL_ID).label, "Gemini 3.5 Flash-Lite");
});
