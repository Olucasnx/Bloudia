import assert from "node:assert/strict";
import test from "node:test";
import { Composer } from "../components/Composer.js";
import { DEFAULT_MODEL_ID, getSelectableModels } from "../services/groqModels.js";

const dailyQuota = {
  dailyLimitMinutes: 300,
  usedMinutes: 45,
  reservedMinutes: 15,
  remainingMinutes: 240,
  requestCostMinutes: 15,
  resetAt: "2026-12-07T00:00:00.000Z",
  usageDay: "2026-12-06",
};

function makeComposer(quota = null) {
  const composer = Object.create(Composer.prototype);
  composer.availableModels = getSelectableModels(null);
  composer.selectedModelId = DEFAULT_MODEL_ID;
  composer.dailyQuota = quota;
  composer.modelOptions = { innerHTML: "" };
  return composer;
}

test("model picker renders all models without exposing a per-response quota cost", () => {
  const composer = makeComposer();

  assert.doesNotThrow(() => composer.renderModelOptions());
  assert.match(composer.modelOptions.innerHTML, /Gemini 3\.5 Flash-Lite/);
  assert.match(composer.modelOptions.innerHTML, /GPT-OSS 20B/);
  assert.doesNotMatch(composer.modelOptions.innerHTML, /DeepSeek/);
  assert.doesNotMatch(composer.modelOptions.innerHTML, /\d+ min por resposta/);
});

test("loading a daily quota updates the model picker without interrupting status", () => {
  const composer = makeComposer();
  composer.attachments = [];
  composer.isGenerating = false;
  composer.textarea = { value: "" };
  composer.canChat = true;
  composer.submitButton = {
    classList: { remove() {} },
    setAttribute() {},
  };

  assert.doesNotThrow(() => composer.setDailyQuota(dailyQuota));
  assert.equal(composer.dailyQuota.remainingMinutes, 240);
  assert.match(composer.modelOptions.innerHTML, /Gemini 3\.5 Flash-Lite/);
  assert.match(composer.modelOptions.innerHTML, /GPT-OSS 20B/);
  assert.doesNotMatch(composer.modelOptions.innerHTML, /DeepSeek/);
  assert.doesNotMatch(composer.modelOptions.innerHTML, /\d+ min por resposta/);
});
