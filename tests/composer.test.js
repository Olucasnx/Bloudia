import assert from "node:assert/strict";
import test from "node:test";
import { Composer } from "../components/Composer.js";
import { DEFAULT_MODEL_ID, getSelectableModels } from "../services/modelCatalog.js";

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

test("Chat and Agente mode controls stay in sync with the submitted mode", () => {
  const composer = makeComposer();
  const pressed = { chat: "true", agent: "false", site: "false" };
  const active = { chat: true, agent: false, site: false };
  let submission;
  const makeModeButton = (mode) => ({
    disabled: false,
    classList: { toggle: (_name, value) => { active[mode] = value; } },
    setAttribute: (_name, value) => { pressed[mode] = value; },
  });
  composer.agentMode = false;
  composer.demoMode = false;
  composer.canAttemptChat = true;
  composer.isGenerating = false;
  composer.voiceConversationActive = false;
  composer.chatModeButton = makeModeButton("chat");
  composer.agentModeButton = makeModeButton("agent");
  composer.siteModeButton = makeModeButton("site");
  composer.textarea = { value: "Consulte meu Gmail", placeholder: "", focus() {}, setSelectionRange() {} };
  composer.handlers = { onSubmit: (...args) => { submission = args; } };
  composer.updateAssistantStatus = () => {};
  composer.updateModelLabel = () => {};
  composer.resizeTextarea = () => {};
  composer.updateSubmitButton = () => {};
  composer.renderAttachments = () => {};
  composer.attachments = [];

  assert.equal(composer.setAgentMode(true), true);
  assert.deepEqual(pressed, { chat: "false", agent: "true", site: "false" });
  assert.deepEqual(active, { chat: false, agent: true, site: false });
  assert.match(composer.textarea.placeholder, /web ou consultar apps conectados/);
  composer.submit();
  assert.equal(submission[0], "Consulte meu Gmail");
  assert.equal(submission[3], "agent");

  composer.textarea.value = "Crie um portfólio responsivo";
  assert.equal(composer.setConversationMode("site"), "site");
  assert.deepEqual(pressed, { chat: "false", agent: "false", site: "true" });
  assert.deepEqual(active, { chat: false, agent: false, site: true });
  assert.match(composer.textarea.placeholder, /site, o público e o estilo visual/);
  composer.submit();
  assert.equal(submission[3], "site");

  composer.textarea.value = "Converse comigo";
  assert.equal(composer.setAgentMode(false), false);
  assert.deepEqual(pressed, { chat: "true", agent: "false", site: "false" });
  assert.deepEqual(active, { chat: true, agent: false, site: false });
  composer.submit();
  assert.equal(submission[3], "chat");

  composer.demoMode = true;
  assert.equal(composer.setAgentMode(true), false);
});

test("normal chat presents automatic provider fallback instead of a retired model name", () => {
  const composer = makeComposer();
  const attributes = new Map();
  composer.demoMode = false;
  composer.agentMode = false;
  composer.siteMode = false;
  composer.modelProviderIcon = { hidden: false, dataset: {}, setAttribute() {} };
  composer.modelLabel = { textContent: "" };
  composer.modelSelector = { setAttribute(name, value) { attributes.set(name, value); } };

  composer.updateModelLabel();
  composer.updateModelSelectorState();
  assert.equal(composer.modelLabel.textContent, "Auto");
  assert.equal(composer.modelProviderIcon.hidden, true);
  assert.match(attributes.get("aria-label"), /NVIDIA NIM, Groq e Gemini/);
  assert.match(composer.modelSelector.title, /alterna automaticamente/i);

  composer.agentMode = true;
  composer.updateModelLabel();
  assert.equal(composer.modelLabel.textContent, "Agente");
});

test("model picker renders all models without exposing a per-response quota cost", () => {
  const composer = makeComposer();

  assert.doesNotThrow(() => composer.renderModelOptions());
  assert.match(composer.modelOptions.innerHTML, /Ollama/);
  assert.match(composer.modelOptions.innerHTML, /GLM 5\.3 Flash/);
  assert.doesNotMatch(composer.modelOptions.innerHTML, /Gemini|Groq|OpenRouter|GPT-OSS|Gemma|DeepSeek/);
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
  assert.match(composer.modelOptions.innerHTML, /Ollama/);
  assert.match(composer.modelOptions.innerHTML, /GLM 5\.3 Flash/);
  assert.doesNotMatch(composer.modelOptions.innerHTML, /Gemini|Groq|OpenRouter|GPT-OSS|Gemma|DeepSeek/);
  assert.doesNotMatch(composer.modelOptions.innerHTML, /\d+ min por resposta/);
});

test("the shared Supabase balance is shown in Agent and Site modes, not normal chat", () => {
  const composer = makeComposer(dailyQuota);
  composer.canAttemptChat = true;
  composer.demoMode = false;
  composer.statusReady = true;
  attachQuotaStatus(composer);

  composer.renderDailyQuotaStatus();
  assert.equal(composer.quotaStatusRoot.hidden, true);
  composer.agentMode = true;
  composer.renderDailyQuotaStatus();
  assert.equal(composer.quotaStatusRoot.hidden, false);
  assert.equal(composer.quotaStatusMessage.textContent, "Uso hoje: 0,75 h usados · 0,25 h reservados · 4,00 h restantes de 5,00 h.");
  assert.equal(composer.quotaRetryButton.hidden, true);

  composer.demoMode = true;
  composer.renderDailyQuotaStatus();
  assert.equal(composer.quotaStatusRoot.hidden, true);
});

test("an exhausted Supabase quota blocks Agent/Site requests but not normal API chat", () => {
  const composer = makeComposer({ ...dailyQuota, usedMs: 18_000_000, reservedMs: 0, remainingMs: 0, requestReservationMs: 0 });
  composer.canChat = true;
  composer.attachments = [];
  composer.textarea = { value: "Olá" };
  composer.submitButton = {
    disabled: false,
    classList: { add() {}, remove() {} },
    setAttribute() {},
    innerHTML: "",
  };

  composer.agentMode = false;
  composer.updateSubmitButton();
  assert.equal(composer.submitButton.disabled, false);

  composer.siteMode = true;
  composer.updateSubmitButton();
  assert.equal(composer.submitButton.disabled, true);
});

test("a missing daily balance is reported with a retry action instead of disappearing", async () => {
  let finishRefresh;
  const refreshRequest = new Promise((resolve) => { finishRefresh = resolve; });
  const composer = makeComposer();
  composer.canAttemptChat = true;
  composer.demoMode = false;
  composer.agentMode = true;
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
