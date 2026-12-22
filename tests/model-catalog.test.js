import assert from "node:assert/strict";
import test from "node:test";
import {
  AUTO_MODEL_ID,
  getAvailableModelOptions,
  getModelOption,
  isSelectableModelId,
  modelIdForProvider,
  normalizeModelId,
} from "../services/modelCatalog.js";

test("only models advertised by the configured providers are selectable", () => {
  const options = getAvailableModelOptions(["gemini", "groq", "unknown", "gemini"]);
  assert.deepEqual(options.map(({ id }) => id), [
    AUTO_MODEL_ID,
    "groq/llama-3.3-70b-versatile",
    "gemini/gemini-3.5-flash-lite",
  ]);
  assert.equal(options.some(({ id }) => id.startsWith("nvidia/")), false);
  assert.deepEqual(getAvailableModelOptions([
    { id: "groq/llama-3.3-70b-versatile", providerId: "unknown" },
    { id: "unknown/model", providerId: "gemini" },
    { id: "gemini/gemini-3.5-flash-lite", providerId: "gemini" },
  ]).map(({ id }) => id), [AUTO_MODEL_ID, "gemini/gemini-3.5-flash-lite"]);
});

test("registered ids are safe to persist and unknown or retired ids fall back to automatic", () => {
  assert.equal(isSelectableModelId("claude/sonnet"), false);
  assert.equal(isSelectableModelId("gemini/gemini-3.5-flash-lite"), true);
  assert.equal(normalizeModelId("glm-5.3-flash"), AUTO_MODEL_ID);
  assert.equal(normalizeModelId("openai/gpt-oss-20b"), AUTO_MODEL_ID);
  assert.equal(getModelOption("auto").label, "Automático");
  assert.equal(modelIdForProvider("groq"), "groq/llama-3.3-70b-versatile");
});
