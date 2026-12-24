import test from "node:test";
import assert from "node:assert/strict";
import { BlouNeuralCore } from "../services/blouNeuralCore.js";

test("aprendizagem permanece desativada até consentimento explícito", () => {
  const core = new BlouNeuralCore();
  const result = core.recordEvent("pet_open", 1000);
  assert.equal(result.learned, false);
  assert.equal(core.getStats().eventCount, 0);
});

test("STDP cria traços temporais e mantém pesos limitados após feedback", () => {
  const core = new BlouNeuralCore();
  core.setEnabled(true);
  core.recordEvent("pet_open", 1000);
  core.recordEvent("chat_open", 1080);
  assert.equal(core.recordFeedback("positive"), true);
  const state = core.exportState();
  assert.ok(state.eligibility.flat().some((value) => Math.abs(value) > 0));
  assert.ok(state.weights.flat().every((value) => value >= -1 && value <= 1));
  assert.equal(core.getStats().feedbackCount, 1);
});

test("estado neural pode ser serializado e restaurado", () => {
  const first = new BlouNeuralCore();
  first.setEnabled(true);
  first.recordEvent("message_sent", 5000);
  first.recordFeedback("positive");
  const second = new BlouNeuralCore(first.exportState());
  assert.deepEqual(second.exportState(), first.exportState());
});

test("feedback inválido não altera a rede", () => {
  const core = new BlouNeuralCore();
  core.setEnabled(true);
  core.recordEvent("pet_click", 1000);
  const before = core.exportState();
  assert.equal(core.recordFeedback("unknown"), false);
  assert.deepEqual(core.exportState(), before);
});
