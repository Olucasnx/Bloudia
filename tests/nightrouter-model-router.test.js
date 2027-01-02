import assert from "node:assert/strict";
import test from "node:test";
import { selectNightRouterModelForTask } from "../supabase/functions/_shared/nightrouter-model-router.js";

const models = [
  { id: "google/gemini-2.5-flash-lite", displayName: "Gemini 2.5 Flash-Lite" },
  { id: "anthropic/claude-sonnet-4", displayName: "Claude Sonnet 4" },
  { id: "openai/gpt-5-mini", displayName: "GPT-5 Mini" },
  { id: "openai/gpt-5", displayName: "GPT-5" },
  { id: "qwen/qwen-coder", displayName: "Qwen Coder" },
];

const userMessage = (content) => [{ role: "user", content }];

test("NightRouter auto routing prefers a lightweight model for a short straightforward question", () => {
  assert.equal(selectNightRouterModelForTask(models, userMessage("Oi, bom dia!"))?.id, "google/gemini-2.5-flash-lite");
});

test("NightRouter auto routing picks a stronger model for analysis and multi-step tasks", () => {
  assert.equal(selectNightRouterModelForTask(models, userMessage("Analise estas opções, compare os riscos e monte um plano detalhado."))?.id, "anthropic/claude-sonnet-4");
});

test("NightRouter auto routing considers coding specialty when a coding task has a specialist available", () => {
  assert.equal(selectNightRouterModelForTask(models, userMessage("Corrija o bug neste código e explique a causa."))?.id, "qwen/qwen-coder");
});

test("NightRouter auto routing safely falls back to an available model and rejects malformed entries", () => {
  assert.equal(selectNightRouterModelForTask([{ id: "only/model" }, { id: "https://unsafe.example/model" }], userMessage("Oi"))?.id, "only/model");
  assert.equal(selectNightRouterModelForTask([], userMessage("Oi")), null);
});
