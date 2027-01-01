import assert from "node:assert/strict";
import test from "node:test";
import { Composer } from "../components/Composer.js";
import { AUTO_MODEL_ID, getAvailableModelOptions } from "../services/modelCatalog.js";
import { icon } from "../utils/dom.js";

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
  composer.dailyQuota = quota;
  composer.modelLabel = { textContent: "" };
  composer.modelStatus = { attributes: new Map(), setAttribute(name, value) { this.attributes.set(name, value); } };
  composer.modelTrigger = { attributes: new Map(), setAttribute(name, value) { this.attributes.set(name, value); } };
  composer.modelMenu = { innerHTML: "", hidden: true };
  composer.modelOptions = getAvailableModelOptions(["nvidia", "groq", "gemini"]);
  composer.mediaModelOptions = [];
  composer.handlers = {};
  composer.selectedModelId = AUTO_MODEL_ID;
  composer.canAttemptChat = true;
  composer.statusReady = true;
  composer.isGenerating = false;
  composer.agentMode = false;
  composer.siteMode = false;
  composer.demoMode = false;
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

test("voice input stays actionable on unsupported browsers and tells users why", () => {
  const attributes = new Map();
  const classes = new Set();
  const composer = makeComposer();
  composer.demoMode = false;
  composer.voiceCapabilities = { recognition: false, speech: true };
  composer.voiceConversationActive = false;
  composer.voiceListening = false;
  composer.voiceInputButton = {
    disabled: false,
    classList: { toggle: (name, enabled) => enabled ? classes.add(name) : classes.delete(name) },
    setAttribute: (name, value) => attributes.set(name, value),
  };

  composer.updateVoiceControls();

  assert.equal(composer.voiceInputButton.disabled, false);
  assert.equal(attributes.get("aria-label"), "Iniciar conversa por voz");
  assert.match(attributes.get("title"), /não é compatível com este navegador/i);
});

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
  assert.equal(submission[2], "agent");

  composer.textarea.value = "Crie um portfólio responsivo";
  assert.equal(composer.setConversationMode("site"), "site");
  assert.deepEqual(pressed, { chat: "false", agent: "false", site: "true" });
  assert.deepEqual(active, { chat: false, agent: false, site: true });
  assert.match(composer.textarea.placeholder, /site, o público e o estilo visual/);
  composer.submit();
  assert.equal(submission[2], "site");

  composer.textarea.value = "Converse comigo";
  assert.equal(composer.setAgentMode(false), false);
  assert.deepEqual(pressed, { chat: "true", agent: "false", site: "false" });
  assert.deepEqual(active, { chat: true, agent: false, site: false });
  composer.submit();
  assert.equal(submission[2], "chat");

  composer.demoMode = true;
  composer.canAttemptChat = false;
  assert.equal(composer.setAgentMode(true), true);
  assert.equal(composer.setAgentMode(false), false);
});

test("Bloud composer uses matching copy in preview and authenticated states", () => {
  const composer = makeComposer();
  composer.textarea = { placeholder: "" };
  composer.updateAssistantStatus = () => {};
  composer.updateModelLabel = () => {};
  composer.updateSubmitButton = () => {};
  composer.updateVoiceControls = () => {};
  composer.renderDailyQuotaStatus = () => {};

  composer.setAssistantStatus({ blouMode: true, demoMode: true });
  assert.equal(composer.textarea.placeholder, "Entre para enviar uma mensagem ao Bloud…");
  composer.setAssistantStatus({ blouMode: true, demoMode: false });
  assert.equal(composer.textarea.placeholder, "Escreva para o Bloud…");
  composer.setAssistantStatus({ blouMode: false, demoMode: true });
  assert.equal(composer.textarea.placeholder, "Entre para enviar uma mensagem ao Bloudia…");
});

test("the composer offers only configured models and clearly marks the active choice", () => {
  const composer = makeComposer();
  composer.updateModelLabel();
  assert.equal(composer.modelLabel.textContent, "Automático");
  assert.match(composer.modelStatus.attributes.get("aria-label"), /Escolhe um modelo disponível/i);
  assert.equal(composer.modelTrigger.disabled, false);
  composer.renderModelMenu();
  assert.match(composer.modelMenu.innerHTML, /Llama 3\.3 70B/);
  assert.match(composer.modelMenu.innerHTML, /Gemini 3\.5 Flash-Lite/);

  composer.setModelSelection({
    options: getAvailableModelOptions(["groq"]),
    selectedModelId: "groq/llama-3.3-70b-versatile",
  });
  assert.equal(composer.modelLabel.textContent, "Llama 3.3 70B");
  assert.match(composer.modelMenu.innerHTML, /aria-checked="true"/);
  assert.doesNotMatch(composer.modelMenu.innerHTML, /Gemini 3\.5 Flash-Lite/);

  composer.agentMode = true;
  composer.updateModelLabel();
  assert.equal(composer.modelLabel.textContent, "Agente");
  assert.equal(composer.modelTrigger.disabled, true);
  composer.agentMode = false;
  composer.siteMode = true;
  composer.updateModelLabel();
  assert.equal(composer.modelLabel.textContent, "Site");
  composer.siteMode = false;
  composer.demoMode = true;
  composer.setModelSelection({
    options: getAvailableModelOptions(["nvidia", "groq", "gemini", "claude"]),
    selectedModelId: AUTO_MODEL_ID,
  });
  composer.canAttemptChat = false;
  composer.updateModelLabel();
  assert.equal(composer.modelLabel.textContent, "Modelos");
  assert.equal(composer.modelTrigger.disabled, false);
  assert.match(composer.modelStatus.title, /seleção é local/);
  composer.renderModelMenu();
  assert.match(composer.modelMenu.innerHTML, /Prévia local/);
  assert.match(composer.modelMenu.innerHTML, /Nemotron 3 Ultra/);
  assert.match(composer.modelMenu.innerHTML, /Claude Sonnet 4\.5/);
  assert.doesNotMatch(composer.modelMenu.innerHTML, /aria-disabled="true"|disabled/);
  const previewModel = composer.modelOptions.find((option) => option.id !== AUTO_MODEL_ID);
  let providerSelectionCalls = 0;
  composer.handlers = { onSelectModel: () => { providerSelectionCalls += 1; } };
  composer.handleClick({ target: { closest: () => ({
    disabled: false,
    dataset: { action: "select-chat-model", modelId: previewModel.id },
  }) } });
  assert.equal(composer.selectedModelId, previewModel.id);
  assert.equal(composer.modelLabel.textContent, "Modelos");
  assert.equal(providerSelectionCalls, 0);
});

test("model picker lists public media catalog entries separately and opens the selected media model", () => {
  const composer = makeComposer();
  const imageModel = {
    id: "beatapi-media:image:image-model-id",
    label: "Image Model",
    description: "Imagem · text · image",
    provider: "Alibaba Cloud",
    mediaType: "image",
    mediaModelId: "image-model-id",
  };
  const liveChatModels = getAvailableModelOptions([
    { id: "night/chat-model", displayName: "Night Chat Model", providerId: "nightrouter", providerName: "Anthropic" },
    { id: "beat/chat-model", displayName: "Beat Chat Model", providerId: "beatapi", providerName: "Google" },
    { id: "groq/chat-model", displayName: "Groq Chat Model", providerId: "beatapi", providerName: "Groq" },
    { id: "cohere/chat-model", displayName: "Cohere Chat Model", providerId: "beatapi", providerName: "Cohere" },
    { id: "xai/chat-model", displayName: "xAI Chat Model", providerId: "beatapi", providerName: "xAI" },
    { id: "tencent/chat-model", displayName: "Tencent Chat Model", providerId: "beatapi", providerName: "Tencent" },
    { id: "openai/chat-model", displayName: "OpenAI Chat Model", providerId: "beatapi", providerName: "OpenAI" },
    { id: "perplexity/chat-model", displayName: "Perplexity Chat Model", providerId: "beatapi", providerName: "Perplexity" },
    { id: "qwen/chat-model", displayName: "Qwen Chat Model", providerId: "beatapi", providerName: "Qwen" },
    { id: "baidu/chat-model", displayName: "Baidu Chat Model", providerId: "beatapi", providerName: "Baidu" },
    { id: "xiaomi/chat-model", displayName: "Xiaomi Chat Model", providerId: "beatapi", providerName: "Xiaomi" },
    { id: "minimax/chat-model", displayName: "MiniMax Chat Model", providerId: "beatapi", providerName: "MiniMax" },
    { id: "huawei/chat-model", displayName: "Huawei Chat Model", providerId: "beatapi", providerName: "Huawei" },
    { id: "huggingface/chat-model", displayName: "Hugging Face Chat Model", providerId: "beatapi", providerName: "Hugging Face" },
    { id: "databricks/chat-model", displayName: "Databricks Chat Model", providerId: "beatapi", providerName: "Databricks" },
    { id: "generic/chat-model", displayName: "Generic Chat Model", providerId: "nightrouter", providerName: "NightRouter" },
    { id: "unknown/vendor-model", displayName: "Unknown Vendor Model", providerId: "beatapi", providerName: "Unknown Vendor" },
    { id: "custom/claude-3.5-sonnet", displayName: "Claude 3.5 Sonnet", providerId: "beatapi", providerName: "Custom" },
    { id: "custom/nova-micro", displayName: "Nova Micro", providerId: "beatapi", providerName: "Custom" },
    { id: "custom/phi-4-mini", displayName: "Phi-4 Mini", providerId: "beatapi", providerName: "Custom" },
    { id: "custom/arctic-instruct", displayName: "Arctic Instruct", providerId: "beatapi", providerName: "Custom" },
    { id: "custom/hyperclova-x", displayName: "HyperCLOVA X", providerId: "beatapi", providerName: "Custom" },
    { id: "custom/exaone-4", displayName: "EXAONE 4", providerId: "beatapi", providerName: "Custom" },
    { id: "custom/hunyuan-turbo", displayName: "Hunyuan Turbo", providerId: "beatapi", providerName: "Custom" },
    { id: "stepfun/step-2", displayName: "Step 2", providerId: "beatapi", providerName: "StepFun" },
    { id: "upstage/solar-pro", displayName: "Solar Pro", providerId: "beatapi", providerName: "Upstage" },
    { id: "ibm/granite-3", displayName: "Granite 3", providerId: "beatapi", providerName: "IBM" },
    { id: "ai21/jamba-1.5", displayName: "Jamba 1.5", providerId: "beatapi", providerName: "AI21 Labs" },
    { id: "tii/falcon-3", displayName: "Falcon 3", providerId: "beatapi", providerName: "TII" },
    { id: "allenai/olmo-2", displayName: "OLMo 2", providerId: "beatapi", providerName: "Allen Institute for AI" },
    { id: "zhipu/glm-4", displayName: "GLM 4", providerId: "beatapi", providerName: "Zhipu AI" },
    { id: "01-ai/yi-large", displayName: "Yi Large", providerId: "beatapi", providerName: "01.AI" },
  ]).filter((option) => option.id !== AUTO_MODEL_ID);
  let opened = null;
  composer.handlers.onOpenMediaModel = (model) => { opened = model; };
  composer.setModelSelection({ options: [...composer.modelOptions, ...liveChatModels], mediaOptions: [imageModel] });
  assert.match(composer.modelMenu.innerHTML, /Night Chat Model/);
  assert.match(composer.modelMenu.innerHTML, /Beat Chat Model/);
  assert.match(composer.modelMenu.innerHTML, /is-bloudia/);
  assert.match(composer.modelMenu.innerHTML, /sprite\.svg#brand-bloudia/);
  assert.match(composer.modelMenu.innerHTML, /is-anthropic/);
  assert.match(composer.modelMenu.innerHTML, /is-google/);
  assert.match(composer.modelMenu.innerHTML, /sprite\.svg#brand-anthropic/);
  assert.match(composer.modelMenu.innerHTML, /sprite\.svg#brand-google/);
  assert.match(composer.modelMenu.innerHTML, /viewBox="0 0 512 512"[\s\S]*?sprite\.svg#brand-openai/);
  assert.match(composer.modelMenu.innerHTML, /sprite\.svg#brand-groq/);
  assert.match(composer.modelMenu.innerHTML, /sprite\.svg#brand-cohere/);
  assert.match(composer.modelMenu.innerHTML, /sprite\.svg#brand-x-ai/);
  assert.match(composer.modelMenu.innerHTML, /data-model-id="custom\/claude-3\.5-sonnet">[\s\S]*?sprite\.svg#brand-anthropic/);
  assert.doesNotMatch(composer.modelMenu.innerHTML, /<small class="composer-model-company">Custom<\/small>/);
  for (const company of ["perplexity", "baidu", "xiaomi", "minimax", "huawei", "huggingface", "databricks", "amazon", "microsoft", "snowflake", "naver", "lg", "tencenthy"]) {
    assert.match(composer.modelMenu.innerHTML, new RegExp(`sprite\\.svg#brand-${company}`));
  }
  assert.match(composer.modelMenu.innerHTML, /sprite\.svg#brand-zdotai/);
  for (const initials of ["ST", "UP", "IB", "AL", "TI", "AI", "01"]) {
    assert.match(composer.modelMenu.innerHTML, new RegExp(`model-company-mark-letters[^>]*>${initials}<\\/span>`));
  }
  assert.match(composer.modelMenu.innerHTML, /is-model-generic[^>]*>[\s\S]*?model-company-generic-icon/);
  assert.match(composer.modelMenu.innerHTML, /Conversa <span>mais capazes primeiro<\/span>/);
  const modelRows = composer.modelMenu.innerHTML.match(/<button[^>]*class="composer-model-option[\s\S]*?<\/button>/g) ?? [];
  const modelIdsInMenu = modelRows.map((row) => row.match(/data-model-id="([^"]+)"/)?.[1]).filter(Boolean);
  const rowPosition = (modelId) => modelIdsInMenu.indexOf(modelId);
  assert.equal(modelIdsInMenu[0], AUTO_MODEL_ID);
  assert.equal(modelIdsInMenu[1], "custom/claude-3.5-sonnet");
  assert.ok(rowPosition("custom/claude-3.5-sonnet") < rowPosition("openai/chat-model"));
  assert.ok(rowPosition("openai/chat-model") < rowPosition("beat/chat-model"));
  const visibleModelCount = modelRows.length;
  const renderedMarkCount = (composer.modelMenu.innerHTML.match(/class="model-company-mark(?: |")/g) ?? []).length;
  assert.equal(renderedMarkCount, visibleModelCount, "every model row receives a mark container");
  assert.ok(modelRows.every((row) => /<svg|model-company-mark-letters/.test(row)), "every model row displays a logo, generic icon, or manufacturer monogram");
  assert.doesNotMatch(composer.modelMenu.innerHTML, /NightRouter|BeatAPI/);
  assert.match(composer.modelMenu.innerHTML, /Imagem e vídeo/);
  assert.match(composer.modelMenu.innerHTML, /Image Model/);
  assert.match(composer.modelMenu.innerHTML, /sprite\.svg#brand-alibabacloud/);
  assert.match(composer.modelMenu.innerHTML, /data-action="open-media-model"/);
  composer.closeModelMenu = () => {};
  composer.handleClick({ target: { closest: () => ({
    disabled: false,
    dataset: { action: "open-media-model", modelId: imageModel.id },
  }) } });
  assert.equal(opened, imageModel);
  assert.equal(composer.selectedModelId, AUTO_MODEL_ID);
});

test("mode and model picker triggers reveal one menu at a time", () => {
  const composer = makeComposer();
  const trigger = () => ({
    disabled: false,
    attributes: new Map(),
    setAttribute(name, value) { this.attributes.set(name, value); },
  });
  composer.modeTrigger = trigger();
  composer.modelTrigger = trigger();
  composer.modeMenu = { hidden: true };
  composer.modelMenu = { hidden: true };
  const click = (action) => composer.handleClick({
    target: { closest: () => ({ disabled: false, dataset: { action } }) },
  });

  click("toggle-mode-menu");
  assert.equal(composer.modeMenu.hidden, false);
  assert.equal(composer.modeTrigger.attributes.get("aria-expanded"), "true");

  click("toggle-model-menu");
  assert.equal(composer.modeMenu.hidden, true);
  assert.equal(composer.modelMenu.hidden, false);
  assert.equal(composer.modeTrigger.attributes.get("aria-expanded"), "false");
  assert.equal(composer.modelTrigger.attributes.get("aria-expanded"), "true");
});

test("the local preview keeps Chat, Agent, and Site controls interactive without calling a model", () => {
  const composer = makeComposer();
  const active = { chat: true, agent: false, site: false };
  const makeButton = (mode) => ({
    disabled: false,
    classList: { toggle: (_name, value) => { active[mode] = value; } },
    setAttribute() {},
  });
  composer.demoMode = true;
  composer.canAttemptChat = false;
  composer.isGenerating = false;
  composer.voiceConversationActive = false;
  composer.modeTrigger = { disabled: true, setAttribute() {}, title: "" };
  composer.modeCurrent = { textContent: "" };
  composer.root = { querySelector: () => ({ disabled: false }) };
  composer.updateAssistantStatus = () => {};
  composer.updateModelLabel = () => {};
  composer.renderDailyQuotaStatus = () => {};
  composer.updateSubmitButton = () => {};
  composer.chatModeButton = makeButton("chat");
  composer.agentModeButton = makeButton("agent");
  composer.siteModeButton = makeButton("site");
  composer.textarea = { placeholder: "" };

  composer.updateAgentModeButton();

  assert.equal(composer.modeTrigger.disabled, false);
  assert.match(composer.modeTrigger.title, /Prévia interativa/);
  assert.equal(composer.modeCurrent.textContent, "Chat");
  assert.deepEqual([composer.chatModeButton.disabled, composer.agentModeButton.disabled, composer.siteModeButton.disabled], [false, false, false]);
  assert.equal(composer.setConversationMode("chat"), "chat");
  assert.equal(composer.setConversationMode("agent"), "agent");
  assert.equal(composer.setConversationMode("site"), "site");
  assert.equal(composer.textarea.disabled, false);
});

test("the local preview invokes the app's safe login gate instead of generating a fake answer", () => {
  const composer = makeComposer();
  let attemptedSubmission;
  composer.demoMode = true;
  composer.textarea = { value: "Quero testar o chat" };
  composer.attachments = [];
  composer.handlers = { onSubmit: (...args) => { attemptedSubmission = args; return false; } };
  composer.resizeTextarea = () => {};
  composer.updateSubmitButton = () => {};
  assert.equal(composer.submit(), undefined);
  assert.deepEqual(attemptedSubmission, ["Quero testar o chat", [], "chat"]);
  assert.equal(composer.textarea.value, "Quero testar o chat");
});

test("typing additional characters does not rewrite or flash the send button", () => {
  const composer = makeComposer();
  let innerHtml = icon("arrowUp", 20);
  let iconWrites = 0;
  composer.textarea = { value: "O" };
  composer.attachments = [];
  composer.canChat = true;
  composer.submitButton = {
    disabled: false,
    classList: { add() {}, remove() {} },
    getAttribute() { return "Enviar mensagem"; },
    setAttribute() {},
    get innerHTML() { return innerHtml; },
    set innerHTML(value) { iconWrites += 1; innerHtml = value; },
  };

  composer.updateSubmitButton();
  composer.textarea.value = "Olá";
  composer.updateSubmitButton();

  assert.equal(composer.submitButton.disabled, false);
  assert.equal(iconWrites, 0);
});

test("the preview submit button stays actionable when text is present and labels the sign-in gate", () => {
  const composer = makeComposer();
  composer.demoMode = true;
  composer.canChat = false;
  composer.textarea = { value: "Teste", style: { height: "" }, scrollHeight: 20, classList: { toggle() {} } };
  composer.attachments = [];
  composer.submitButton = {
    disabled: true,
    classList: { add() {}, remove() {} },
    setAttribute(name, value) { this[name] = value; },
    innerHTML: "",
  };

  composer.updateSubmitButton();

  assert.equal(composer.submitButton.disabled, false);
  assert.equal(composer.submitButton["aria-label"], "Entrar para enviar mensagem");
});

test("loading a daily quota preserves the composer without model-selection state", () => {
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
  assert.equal(Object.hasOwn(composer, "availableModels"), false);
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

test("switching from exhausted Site mode to Chat immediately re-enables Send", () => {
  const composer = makeComposer({
    ...dailyQuota,
    usedMs: 18_000_000,
    reservedMs: 0,
    remainingMs: 0,
    requestReservationMs: 0,
  });
  composer.demoMode = false;
  composer.canAttemptChat = true;
  composer.canChat = true;
  composer.voiceConversationActive = false;
  composer.isGenerating = false;
  composer.agentMode = false;
  composer.siteMode = true;
  composer.attachments = [];
  composer.textarea = { value: "Olá" };
  composer.submitButton = {
    disabled: true,
    classList: { add() {}, remove() {} },
    setAttribute() {},
    innerHTML: "",
  };
  composer.updateAgentModeButton = () => {};
  composer.updateModelLabel = () => {};
  composer.updateAssistantStatus = () => {};
  composer.renderDailyQuotaStatus = () => {};

  composer.setConversationMode("chat");
  assert.equal(composer.submitButton.disabled, false);

  composer.setConversationMode("site");
  assert.equal(composer.submitButton.disabled, true);
});
