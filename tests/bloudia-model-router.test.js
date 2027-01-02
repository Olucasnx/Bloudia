import assert from "node:assert/strict";
import test from "node:test";
import { rankModelsForTask, selectModelForTask } from "../supabase/functions/_shared/bloudia-model-router.js";

const models = [
  { id: "google/gemini-2.5-flash-lite", providerId: "nightrouter", displayName: "Gemini 2.5 Flash-Lite" },
  { id: "anthropic/claude-sonnet-4", providerId: "nightrouter", displayName: "Claude Sonnet 4" },
  { id: "openai/gpt-5-mini", providerId: "nightrouter", displayName: "GPT-5 Mini" },
  { id: "openai/gpt-5", providerId: "nightrouter", displayName: "GPT-5" },
  { id: "qwen/qwen-coder", providerId: "nightrouter", displayName: "Qwen Coder" },
];

const userMessage = (content) => [{ role: "user", content }];

test("Unified task routing prefers a lightweight discovered model for a straightforward question", () => {
  assert.equal(selectModelForTask(models, userMessage("Oi, bom dia!"))?.id, "google/gemini-2.5-flash-lite");
});

test("Unified task routing picks a stronger discovered model for analysis and multi-step tasks", () => {
  assert.equal(selectModelForTask(models, userMessage("Analise estas opções, compare os riscos e monte um plano detalhado."))?.id, "anthropic/claude-sonnet-4");
});

test("Unified task routing considers coding specialty when a coding model is available", () => {
  assert.equal(selectModelForTask(models, userMessage("Corrija o bug neste código e explique a causa."))?.id, "qwen/qwen-coder");
});

test("Unified task routing safely falls back to an available model and rejects malformed entries", () => {
  assert.equal(selectModelForTask([{ id: "only/model", providerId: "nightrouter" }, { id: "https://unsafe.example/model", providerId: "nightrouter" }], userMessage("Oi"))?.id, "only/model");
  assert.equal(selectModelForTask([], userMessage("Oi")), null);
});

test("unified ranking can select Arena catalog models alongside NightRouter and native providers", () => {
  const candidates = [
    { id: "groq/llama-3.3-70b-versatile", providerId: "groq", displayName: "Llama 3.3 70B" },
    { id: "google/gemini-2.5-flash-lite", providerId: "nightrouter", displayName: "Gemini 2.5 Flash-Lite" },
    { id: "arena/claude-opus-4", providerId: "arena", displayName: "Claude Opus 4" },
    { id: "arena/qwen-coder", providerId: "arena", displayName: "Qwen Coder" },
  ];
  assert.equal(selectModelForTask(candidates, userMessage("Oi, bom dia!"))?.id, "google/gemini-2.5-flash-lite");
  assert.equal(selectModelForTask(candidates, userMessage("Analise a arquitetura e compare as alternativas."))?.id, "arena/claude-opus-4");
  assert.equal(selectModelForTask(candidates, userMessage("Corrija o bug neste código."))?.id, "arena/qwen-coder");
  assert.deepEqual(rankModelsForTask(candidates, userMessage("Oi")).map(({ providerId }) => providerId).sort(), ["arena", "arena", "groq", "nightrouter"]);
});
