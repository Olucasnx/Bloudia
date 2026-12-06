import assert from "node:assert/strict";
import test from "node:test";
import { DEFAULT_GROQ_MODEL_ID, GROQ_MODELS, getGroqModel, isGroqModelId, normalizeGroqModelId } from "../services/groqModels.js";

test("the client only exposes the current Groq model IDs approved by the server", () => {
  assert.deepEqual(GROQ_MODELS.map(({ id }) => id), [
    "openai/gpt-oss-120b",
    "openai/gpt-oss-20b",
    "qwen/qwen3.8-27b",
  ]);
  assert.equal(isGroqModelId("llama-3.3-70b-versatile"), false);
  assert.equal(isGroqModelId("meta-llama/llama-4-scout-17b-16e-instruct"), false);
  assert.equal(GROQ_MODELS.find(({ id }) => id === "qwen/qwen3.8-27b").preview, true);
});

test("model selection normalizes unknown IDs to the default and resolves labels safely", () => {
  assert.equal(DEFAULT_GROQ_MODEL_ID, "openai/gpt-oss-120b");
  assert.equal(normalizeGroqModelId("openai/gpt-oss-20b"), "openai/gpt-oss-20b");
  assert.equal(normalizeGroqModelId("client-controlled-model"), DEFAULT_GROQ_MODEL_ID);
  assert.equal(getGroqModel("openai/gpt-oss-20b").label, "GPT-OSS 20B");
  assert.equal(getGroqModel("unknown").id, DEFAULT_GROQ_MODEL_ID);
});
