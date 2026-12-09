import assert from "node:assert/strict";
import test from "node:test";
import { Composer } from "../components/Composer.js";
import { DEFAULT_MODEL_ID, getSelectableModels } from "../services/groqModels.js";

const dailyQuota = {
  dailyLimitMs: 18_000_000,
  usedMs: 2_700_000,
  reservedMs: 900_000,
  remainingMs: 14_400_000,
  requestReservationMs: 900_000,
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

function attachQuotaStatus(composer) {
  const classes = new Set();
  composer.quotaStatusRoot = {
    hidden: true,
    classList: {
      add: (name) => classes.add(name),
      remove: (name) => classes.delete(name),
    },
  };
  composer.quotaStatusMessage = { textContent: "" };
  composer.quotaRetryButton = { hidden: true, disabled: false };
}

test("model picker renders all models without exposing a per-response quota cost", () => {
  const composer = makeComposer();

  assert.doesNotThrow(() => composer.renderModelOptions());
  assert.match(composer.modelOptions.innerHTML, /Gemma 4 31B IT/);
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
  assert.equal(composer.dailyQuota.remainingMs, 14_400_000);
  assert.match(composer.modelOptions.innerHTML, /Gemma 4 31B IT/);
  assert.match(composer.modelOptions.innerHTML, /Gemini 3\.5 Flash-Lite/);
  assert.match(composer.modelOptions.innerHTML, /GPT-OSS 20B/);
  assert.doesNotMatch(composer.modelOptions.innerHTML, /DeepSeek/);
  assert.doesNotMatch(composer.modelOptions.innerHTML, /\d+ min por resposta/);
});

test("the remaining daily balance stays visible in the composer for signed-in users", () => {
  const composer = makeComposer(dailyQuota);
  composer.canAttemptChat = true;
  composer.demoMode = false;
  composer.statusReady = true;
  attachQuotaStatus(composer);

  composer.renderDailyQuotaStatus();
  assert.equal(composer.quotaStatusRoot.hidden, false);
  assert.equal(composer.quotaStatusMessage.textContent, "Uso hoje: 0,75 h usados · 0,25 h reservados · 4,00 h restantes de 5,00 h.");
  assert.equal(composer.quotaRetryButton.hidden, true);

  composer.demoMode = true;
  composer.renderDailyQuotaStatus();
  assert.equal(composer.quotaStatusRoot.hidden, true);
});

test("a missing daily balance is reported with a retry action instead of disappearing", async () => {
  let finishRefresh;
  const refreshRequest = new Promise((resolve) => { finishRefresh = resolve; });
  const composer = makeComposer();
  composer.canAttemptChat = true;
  composer.demoMode = false;
  composer.statusReady = true;
  composer.handlers = { onRefreshQuota: () => refreshRequest };
  attachQuotaStatus(composer);

  composer.renderDailyQuotaStatus();
  assert.equal(composer.quotaStatusRoot.hidden, false);
  assert.equal(composer.quotaStatusMessage.textContent, "Não foi possível carregar o saldo de uso.");
  assert.equal(composer.quotaRetryButton.hidden, false);

  const refresh = composer.refreshQuotaStatus();
  assert.equal(composer.quotaLoading, true);
  assert.equal(composer.quotaStatusMessage.textContent, "Carregando saldo diário…");
  finishRefresh();
  await refresh;
  assert.equal(composer.quotaLoading, false);
  assert.equal(composer.quotaStatusMessage.textContent, "Não foi possível carregar o saldo de uso.");
});
