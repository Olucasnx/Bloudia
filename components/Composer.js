import { formatQuotaHours, normalizeDailyQuota } from "../services/assistantStatus.js";
import { escapeHtml, icon, makeId } from "../utils/dom.js";
import {
  isSupportedSiteImage,
  MAX_SITE_IMAGE_REFERENCES,
  MAX_SITE_IMAGE_REFERENCE_CHARS,
  prepareSiteImageReference,
} from "../utils/siteImageReference.js";
import { AUTO_MODEL_ID, AUTO_MODEL_OPTION, formatModelCompanyName, getModelOption, normalizeModelId, sortModelOptions } from "../services/modelCatalog.js";

const MAX_FILE_BYTES = 80 * 1024;
const TEXT_FILE_EXTENSIONS = new Set(["txt", "md", "markdown", "csv", "json", "log", "xml", "yaml", "yml", "ini", "js", "ts", "css", "html", "py", "java", "sql"]);

function isTextFile(file) {
  const extension = file.name.split(".").pop()?.toLowerCase() ?? "";
  return file.type.startsWith("text/") || file.type === "application/json" || file.type === "application/xml" || TEXT_FILE_EXTENSIONS.has(extension);
}

const COMPANY_MARKS = [
  { id: "bloudia", match: /bloudia/i, symbol: "bloudia", viewBox: "0 0 48 48" },
  { id: "anthropic", match: /anthropic/i, symbol: "anthropic" },
  { id: "openai", match: /openai/i, symbol: "openai", viewBox: "0 0 512 512" },
  { id: "google", match: /google|deepmind|gemini/i, symbol: "google" },
  { id: "meta", match: /meta/i, symbol: "meta" },
  { id: "nvidia", match: /nvidia/i, symbol: "nvidia" },
  { id: "groq", match: /groq/i, symbol: "groq", viewBox: "0 0 512 146" },
  { id: "mistral", match: /mistral/i, symbol: "mistralai" },
  { id: "deepseek", match: /deepseek/i, symbol: "deepseek" },
  { id: "xai", match: /xai/i, symbol: "x-ai", viewBox: "0 0 512 196" },
  { id: "cohere", match: /cohere/i, symbol: "cohere", viewBox: "0 0 512 263" },
  { id: "alibaba", match: /alibaba|qwen/i, symbol: "alibabacloud" },
  { id: "moonshot", match: /moonshot|kimi/i, symbol: "moonshotai" },
  { id: "bytedance", match: /bytedance/i, symbol: "bytedance" },
  { id: "baidu", match: /baidu/i, symbol: "baidu" },
  { id: "databricks", match: /databricks/i, symbol: "databricks" },
  { id: "huggingface", match: /hugging\s*face|huggingface/i, symbol: "huggingface" },
  { id: "huawei", match: /huawei/i, symbol: "huawei" },
  { id: "minimax", match: /minimax/i, symbol: "minimax" },
  { id: "perplexity", match: /perplexity/i, symbol: "perplexity" },
  { id: "xiaomi", match: /xiaomi/i, symbol: "xiaomi" },
  { id: "amazon", match: /amazon/i, symbol: "amazon", viewBox: "0 0 448 512" },
  { id: "microsoft", match: /microsoft/i, symbol: "microsoft", viewBox: "0 0 448 512" },
  { id: "snowflake", match: /snowflake/i, symbol: "snowflake" },
  { id: "naver", match: /naver|hyperclova/i, symbol: "naver" },
  { id: "lg", match: /(?:^|\b)lg(?:\b|\s|[-])/i, symbol: "lg" },
  { id: "tencent", match: /tencent/i, symbol: "tencenthy" },
  { id: "zhipu", match: /zhipu|z\.ai/i, symbol: "zdotai" },
];
const GENERIC_COMPANY_SUFFIXES = new Set(["ai", "inc", "llc", "ltd", "limited", "corporation", "corp", "company", "co"]);

function companyMonogram(company) {
  const words = company
    .replace(/&/g, " ")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
    .split(/\s+/)
    .filter((word) => word && !GENERIC_COMPANY_SUFFIXES.has(word.toLowerCase()));
  if (!words.length) return "AI";
  const initials = words.length > 1
    ? words.slice(0, 2).map((word) => Array.from(word)[0]).join("")
    : Array.from(words[0]).slice(0, 2).join("");
  return initials.toLocaleUpperCase("pt-BR");
}

function companyMarkMarkup(company, modelLabel = "") {
  const displayName = formatModelCompanyName(company);
  const brand = COMPANY_MARKS.find((candidate) => candidate.match.test(displayName));
  const isGeneric = ["Empresa do modelo", "Fabricante não identificado"].includes(displayName);
  const mark = brand
    ? `<svg viewBox="${brand.viewBox ?? "0 0 24 24"}" focusable="false" aria-hidden="true"><use href="./assets/icons/sprite.svg#brand-${brand.symbol}"></use></svg>`
    : isGeneric
      ? icon("spark", 20, "model-company-generic-icon")
      : `<span class="model-company-mark-letters" aria-hidden="true">${escapeHtml(companyMonogram(displayName))}</span>`;
  return `<span class="model-company-mark${brand ? ` is-${brand.id}` : isGeneric ? " is-model-generic is-model-monogram" : " is-monogram"}" aria-hidden="true">${mark}</span>`;
}

export class Composer {
  constructor(root, {
    onSubmit,
    onStop,
    onFileError,
    onRefreshQuota,
    onToggleVoiceMode,
    onVoiceInput,
    onSelectModel,
    onOpenMediaModel,
  }) {
    this.root = root;
    this.handlers = { onSubmit, onStop, onFileError, onRefreshQuota, onToggleVoiceMode, onVoiceInput, onSelectModel, onOpenMediaModel };
    this.modelOptions = [AUTO_MODEL_OPTION];
    this.mediaModelOptions = [];
    this.selectedModelId = AUTO_MODEL_ID;
    this.voiceMode = false;
    this.agentMode = false;
    this.siteMode = false;
    this.voiceListening = false;
    this.voiceConversationActive = false;
    this.voiceCapabilities = { recognition: false, speech: false };
    this.attachments = [];
    this.isGenerating = false;
    this.canChat = false;
    this.canAttemptChat = false;
    this.demoMode = false;
    this.statusReady = false;
    this.assistantConfigured = false;
    this.dailyQuota = null;
    this.quotaLoading = false;

    this.root.innerHTML = `
      <div class="composer-shell">
        <div class="composer-frame">
          <form class="composer-card" id="composer-form" autocomplete="off">
            <div class="composer-attachments" id="composer-attachments" hidden></div>
            <label class="visually-hidden" for="message-input">Sua mensagem</label>
            <textarea class="composer-textarea" id="message-input" rows="1" maxlength="30000" placeholder="Escreva uma pergunta ou descreva sua ideia..." enterkeyhint="enter" autocapitalize="sentences" spellcheck="true"></textarea>
            <div class="composer-toolbar">
              <input class="file-input-hidden" id="context-file-input" type="file" accept=".txt,.md,.markdown,.csv,.json,.log,.xml,.yaml,.yml,.ini,.js,.ts,.css,.html,.py,.java,.sql,.jpg,.jpeg,.png,.webp,text/*,application/json,image/jpeg,image/png,image/webp" aria-label="Anexar arquivos ou imagens de referência" multiple />
              <div class="composer-toolbar-primary">
                <button class="composer-tool-button" type="button" data-action="attach-file" aria-label="Anexar texto ou referência visual" title="Anexar arquivo ou imagem de referência">${icon("plus", 20)}<span class="attach-label">Anexar</span></button>
              </div>
              <div class="composer-toolbar-controls">
                <div class="composer-mode-picker">
                  <button class="composer-mode-trigger" type="button" id="composer-mode-trigger" data-action="toggle-mode-menu" aria-haspopup="true" aria-expanded="false" aria-controls="composer-mode-menu">
                    <span id="composer-mode-current">Chat</span>${icon("chevron", 14)}
                  </button>
                  <div class="composer-mode-menu" id="composer-mode-menu" role="menu" aria-label="Escolher modo" hidden>
                    <button type="button" role="menuitemradio" aria-checked="true" data-action="set-conversation-mode" data-mode="chat" id="composer-chat-mode"><span>Chat</span><small>Converse com o modelo escolhido</small></button>
                    <button type="button" role="menuitemradio" aria-checked="false" data-action="set-conversation-mode" data-mode="agent" id="composer-agent-mode"><span>Agente</span><small>Pesquisa e ferramentas</small></button>
                    <button type="button" role="menuitemradio" aria-checked="false" data-action="set-conversation-mode" data-mode="site" id="composer-site-mode"><span>Site</span><small>Criar e revisar sites</small></button>
                    <div class="composer-picker-preview-note" id="composer-mode-preview-note" role="presentation" hidden>Prévia local · selecionar um modo não inicia pesquisas nem cria um site.</div>
                  </div>
                </div>
                <div class="composer-model-picker" id="composer-model-picker">
                  <button class="composer-model-trigger" type="button" id="composer-model-trigger" data-action="toggle-model-menu" aria-haspopup="menu" aria-expanded="false" aria-controls="composer-model-menu" aria-label="Escolher modelo">
                    ${icon("grid", 15)}<span class="composer-model-label" id="composer-model-label">Automático</span>${icon("chevron", 13)}
                  </button>
                  <div class="composer-model-menu" id="composer-model-menu" role="menu" aria-label="Escolher modelo" hidden></div>
                </div>
              </div>
              <button class="composer-voice-mode" type="button" data-action="toggle-voice-mode" id="composer-voice-mode" aria-label="Ativar respostas faladas" aria-pressed="false" title="Ativar respostas faladas">
                ${icon("volumeOff", 17)}<span class="voice-mode-label">Voz</span>
              </button>
              <button class="composer-mic-button" type="button" data-action="voice-input" id="composer-voice-input" aria-label="Falar mensagem" aria-pressed="false" title="Falar mensagem" disabled>${icon("mic", 18)}</button>
              <span class="composer-assistant-status" id="composer-assistant-status" role="status" aria-live="polite">Preparando</span>
              <button class="composer-submit" type="submit" id="composer-submit" aria-label="Enviar mensagem" title="Enviar mensagem">${icon("arrowUp", 20)}</button>
            </div>
          </form>
          <div class="composer-hint" id="composer-hint">Enter para enviar · Shift + Enter para nova linha</div>
          <div class="composer-quota-status" id="composer-quota-status" role="status" aria-live="polite" hidden>
            <span class="composer-quota-message" id="composer-quota-message"></span>
            <button class="composer-quota-retry" id="composer-quota-retry" type="button" data-action="refresh-quota" hidden>Atualizar</button>
          </div>
        </div>
      </div>
    `;

    this.form = this.root.querySelector("#composer-form");
    this.textarea = this.root.querySelector("#message-input");
    this.submitButton = this.root.querySelector("#composer-submit");
    this.fileInput = this.root.querySelector("#context-file-input");
    this.attachmentsRoot = this.root.querySelector("#composer-attachments");
    this.assistantStatus = this.root.querySelector("#composer-assistant-status");
    this.modelStatus = this.root.querySelector("#composer-model-picker");
    this.modelTrigger = this.root.querySelector("#composer-model-trigger");
    this.modelMenu = this.root.querySelector("#composer-model-menu");
    this.voiceModeButton = this.root.querySelector("#composer-voice-mode");
    this.chatModeButton = this.root.querySelector("#composer-chat-mode");
    this.agentModeButton = this.root.querySelector("#composer-agent-mode");
    this.siteModeButton = this.root.querySelector("#composer-site-mode");
    this.modeTrigger = this.root.querySelector("#composer-mode-trigger");
    this.modeCurrent = this.root.querySelector("#composer-mode-current");
    this.modeMenu = this.root.querySelector("#composer-mode-menu");
    this.modePreviewNote = this.root.querySelector("#composer-mode-preview-note");
    this.voiceInputButton = this.root.querySelector("#composer-voice-input");
    this.modelLabel = this.root.querySelector("#composer-model-label");
    this.quotaStatusRoot = this.root.querySelector("#composer-quota-status");
    this.quotaStatusMessage = this.root.querySelector("#composer-quota-message");
    this.quotaRetryButton = this.root.querySelector("#composer-quota-retry");

    this.form.addEventListener("submit", (event) => {
      event.preventDefault();
      this.submit();
    });
    this.textarea.addEventListener("input", () => {
      this.resizeTextarea();
      this.updateSubmitButton();
    });
    this.textarea.addEventListener("keydown", (event) => {
      const isTouch = globalThis.matchMedia?.("(hover: none) and (pointer: coarse)").matches;
      if (event.key === "Enter" && !event.shiftKey && !event.isComposing && !isTouch) {
        event.preventDefault();
        this.submit();
      }
    });
    document.addEventListener("keydown", (event) => {
      if (event.key !== "/" || event.ctrlKey || event.metaKey || event.altKey || event.isComposing) return;
      if (event.target?.closest?.("input, textarea, select, [contenteditable], [role=dialog]")) return;
      if (document.querySelector("[aria-modal=true]:not([hidden])")) return;
      event.preventDefault();
      this.textarea.focus();
    });
    this.fileInput.addEventListener("change", () => this.handleFiles(this.fileInput.files));
    this.root.addEventListener("click", (event) => this.handleClick(event));
    document.addEventListener("click", (event) => {
      if (!this.root.contains(event.target)) {
        this.closeModeMenu();
        this.closeModelMenu();
      }
    });
    this.root.addEventListener("keydown", (event) => {
      if (event.key === "Escape") {
        if (this.modelMenu && !this.modelMenu.hidden) {
          this.closeModelMenu({ restoreFocus: true });
        } else if (this.modeMenu && !this.modeMenu.hidden) {
          this.closeModeMenu({ restoreFocus: true });
        }
        return;
      }
      if (!this.modelMenu || this.modelMenu.hidden || !["ArrowDown", "ArrowUp"].includes(event.key)) return;
      const options = [...this.modelMenu.querySelectorAll("[data-action=select-chat-model]")];
      if (!options.length) return;
      event.preventDefault();
      const focusedIndex = options.indexOf(document.activeElement);
      const nextIndex = event.key === "ArrowDown"
        ? focusedIndex < 0 ? 0 : (focusedIndex + 1) % options.length
        : focusedIndex < 0 ? options.length - 1 : (focusedIndex - 1 + options.length) % options.length;
      options[nextIndex].focus({ preventScroll: true });
    });
    this.updateModelLabel();
    this.updateSubmitButton();
    this.updateAgentModeButton();
  }

  updateAssistantStatus() {
    if (!this.assistantStatus) return;
    this.assistantStatus.textContent = this.demoMode
      ? "Prévia"
      : !this.canAttemptChat
        ? "Entre"
        : !this.statusReady
          ? "Verificando"
          : this.assistantConfigured
            ? "Pronto"
            : "Tentar";
    this.assistantStatus.classList.toggle("is-configured", this.statusReady && this.assistantConfigured && !this.demoMode);

    const hint = this.root.querySelector("#composer-hint");
    if (!hint) return;
    const defaultHint = this.demoMode
      ? `Prévia interativa de ${this.siteMode ? "Site" : this.agentMode ? "Agente" : "Chat"} · nada será enviado até você entrar.`
      : this.agentMode
        ? "Agente ativo · pesquisa na web e consulta apps conectados; pede aprovação antes de enviar ou alterar algo."
        : this.siteMode
          ? "Criação de sites · descreva o público e o estilo. Referências visuais são enviadas para análise e não ficam no histórico local; reenvie-as em revisões futuras."
          : !this.canAttemptChat
            ? "Entre para enviar mensagens."
            : !this.statusReady
              ? "Você já pode enviar enquanto verificamos a disponibilidade."
              : !this.assistantConfigured
                ? "Não foi possível confirmar agora. Você ainda pode tentar enviar."
                : "Chat normal · fallback automático NVIDIA NIM → Groq → Gemini · Enter envia";
    hint.textContent = this.voiceConversationActive
      ? "Conversa por voz ativa · fale naturalmente; as falas ficam no chat."
      : this.voiceListening
        ? this.voiceMode
          ? "Ouvindo… termine sua fala ou toque no microfone para concluir."
          : "Ouvindo… a transcrição aparecerá aqui para você revisar."
        : this.voiceMode
          ? this.demoMode
            ? "Prévia da voz ativa · entre para enviar a mensagem e ouvir uma resposta conectada."
            : this.voiceCapabilities.recognition
              ? "Modo voz ativo · fale no microfone; a resposta será narrada com voz IA do Gemini."
              : "Modo voz ativo · escreva para ouvir a resposta com voz IA."
          : defaultHint;
  }

  updateAgentModeButton() {
    const modeUnavailable = (!this.canAttemptChat && !this.demoMode) || this.isGenerating || this.voiceConversationActive;
    const currentMode = this.siteMode ? "site" : this.agentMode ? "agent" : "chat";
    const modeLabel = currentMode === "site" ? "Site" : currentMode === "agent" ? "Agente" : "Chat";
    if (this.modeTrigger) {
      this.modeTrigger.disabled = modeUnavailable;
      this.modeTrigger.title = this.demoMode
        ? "Prévia interativa dos modos; entrar para enviar ao assistente."
        : modeUnavailable
          ? "O seletor de modo não está disponível agora."
          : "Escolher modo de conversa";
      this.modeTrigger.setAttribute("aria-label", `Modo atual: ${modeLabel}. Escolher outro modo`);
    }
    if (this.modeCurrent) this.modeCurrent.textContent = modeLabel;
    for (const [button, mode] of [[this.chatModeButton, "chat"], [this.agentModeButton, "agent"], [this.siteModeButton, "site"]]) {
      if (!button) continue;
      const active = currentMode === mode;
      button.disabled = modeUnavailable;
      button.setAttribute("aria-disabled", String(button.disabled));
      button.setAttribute("aria-checked", String(active));
      button.classList.toggle("is-active", active);
    }
    this.textarea.placeholder = this.agentMode
      ? "Peça ao agente para pesquisar na web ou consultar apps conectados…"
      : this.siteMode
        ? "Descreva o site, o público e o estilo visual desejado…"
        : this.blouMode
          ? this.demoMode ? "Entre para enviar uma mensagem ao Bloud…" : "Escreva para o Bloud…"
          : this.demoMode
            ? "Entre para enviar uma mensagem ao Bloudia…"
            : "Escreva uma pergunta ou descreva sua ideia...";
    this.textarea.disabled = false;
    const attachButton = this.root?.querySelector?.("[data-action='attach-file']");
    if (attachButton) attachButton.disabled = false;
  }

  setModelSelection({ options = this.modelOptions, selectedModelId = this.selectedModelId, mediaOptions = this.mediaModelOptions } = {}) {
    const nextOptions = Array.isArray(options) ? options.filter((option) => option && typeof option.id === "string") : [];
    this.mediaModelOptions = Array.isArray(mediaOptions) ? mediaOptions.filter((option) => option && typeof option.id === "string") : [];
    this.modelOptions = [AUTO_MODEL_OPTION, ...sortModelOptions(nextOptions.filter((option) => option.id !== AUTO_MODEL_ID))];
    const normalized = normalizeModelId(selectedModelId);
    this.selectedModelId = this.modelOptions.some((option) => option.id === normalized) ? normalized : AUTO_MODEL_ID;
    this.renderModelMenu();
    this.updateModelLabel();
  }

  renderModelMenu() {
    if (!this.modelMenu) return;
    this.mediaModelOptions ??= [];
    const mediaOptionsMarkup = this.mediaModelOptions.length
      ? `<div class="composer-model-section-heading">Imagem e vídeo <span>${this.mediaModelOptions.length} modelos</span></div>${this.mediaModelOptions.map((option) => `
        <button type="button" class="composer-model-option composer-media-model-option" data-action="open-media-model" data-model-id="${escapeHtml(option.id)}">
          ${companyMarkMarkup(option.provider, option.label)}
          <span class="composer-model-option-copy"><strong>${escapeHtml(option.label)}</strong><small class="composer-model-company">${escapeHtml(formatModelCompanyName(option.provider))}</small><small class="composer-model-option-detail">${escapeHtml(option.description)}</small></span>
          <span class="composer-model-type-tag">${option.mediaType === "video" ? "VÍDEO" : "IMAGEM"}</span>
        </button>
      `).join("")}`
      : '<div class="composer-model-catalog-empty" role="status">Catálogo de mídia indisponível no momento.</div>';
    const renderChatOption = (option) => `
      <button type="button" role="menuitemradio" aria-checked="${option.id === this.selectedModelId}"
      class="composer-model-option${option.id === this.selectedModelId ? " is-active" : ""}"
      data-action="select-chat-model" data-model-id="${escapeHtml(option.id)}">
      ${companyMarkMarkup(option.provider, option.label)}
      <span class="composer-model-option-copy"><strong>${escapeHtml(option.label)}</strong><small class="composer-model-company">${escapeHtml(formatModelCompanyName(option.provider))}</small><small class="composer-model-option-detail">${escapeHtml(option.description)}</small></span>
    </button>`;
    const automaticOption = this.modelOptions.find((option) => option.id === AUTO_MODEL_ID);
    const chatOptions = this.modelOptions.filter((option) => option.id !== AUTO_MODEL_ID);
    this.modelMenu.innerHTML = `${this.demoMode ? '<div class="composer-picker-preview-note" role="presentation">Prévia local · escolher um modelo não inicia uma chamada. Para gerar, entre na sua conta.</div>' : ""}<div class="composer-model-section-heading">Automático</div>${automaticOption ? renderChatOption(automaticOption) : ""}<div class="composer-model-section-heading">Conversa <span>mais capazes primeiro</span></div>${chatOptions.map(renderChatOption).join("")}${mediaOptionsMarkup}`;
  }

  closeModeMenu({ restoreFocus = false } = {}) {
    if (!this.modeMenu || this.modeMenu.hidden) return;
    this.modeMenu.hidden = true;
    this.modeTrigger?.setAttribute("aria-expanded", "false");
    if (restoreFocus) this.modeTrigger?.focus({ preventScroll: true });
  }

  closeModelMenu({ restoreFocus = false } = {}) {
    if (!this.modelMenu || this.modelMenu.hidden) return;
    this.modelMenu.hidden = true;
    this.modelTrigger?.setAttribute("aria-expanded", "false");
    if (restoreFocus) this.modelTrigger?.focus({ preventScroll: true });
  }

  setAssistantStatus({ assistantConfigured = false, statusReady = false, canAttemptChat = false, demoMode = false, blouMode = false } = {}) {
    this.demoMode = Boolean(demoMode);
    this.blouMode = Boolean(blouMode);
    this.canAttemptChat = Boolean(canAttemptChat && !this.demoMode);
    this.canChat = this.canAttemptChat;
    if (this.modePreviewNote) this.modePreviewNote.hidden = !this.demoMode;
    this.renderModelMenu();
    if (!this.canAttemptChat || this.demoMode) {
      this.agentMode = false;
      this.siteMode = false;
    }
    this.statusReady = Boolean(statusReady);
    this.assistantConfigured = Boolean(assistantConfigured);
    this.updateAssistantStatus();
    this.updateModelLabel();
    this.updateSubmitButton();
    this.updateVoiceControls();
    this.updateAgentModeButton();
    this.renderDailyQuotaStatus();
  }

  setVoiceCapabilities({ recognition = false, speech = false } = {}) {
    this.voiceCapabilities = { recognition: Boolean(recognition), speech: Boolean(speech) };
    this.updateVoiceControls();
    this.updateAssistantStatus();
  }

  setVoiceMode(enabled) {
    this.voiceMode = Boolean(enabled);
    this.updateVoiceControls();
    this.updateAssistantStatus();
  }

  setVoiceListening(listening) {
    this.voiceListening = Boolean(listening);
    this.updateVoiceControls();
    this.updateAssistantStatus();
  }

  setVoiceConversationActive(active) {
    this.voiceConversationActive = Boolean(active);
    if (this.voiceConversationActive) {
      this.agentMode = false;
      this.siteMode = false;
    }
    this.updateVoiceControls();
    this.updateAgentModeButton();
    this.updateAssistantStatus();
  }

  updateVoiceControls() {
    if (this.voiceModeButton) {
      const label = this.voiceMode ? "Desativar voz IA" : "Ativar voz IA do Gemini";
      this.voiceModeButton.disabled = !this.voiceCapabilities.speech;
      this.voiceModeButton.setAttribute("aria-label", label);
      this.voiceModeButton.setAttribute("title", this.demoMode
        ? "Prévia da preferência de voz; respostas faladas exigem uma conta conectada."
        : this.voiceCapabilities.speech
          ? label
          : "A leitura em voz alta não é compatível com este navegador");
      this.voiceModeButton.setAttribute("aria-pressed", String(this.voiceMode));
      this.voiceModeButton.classList.toggle("is-active", this.voiceMode);
      this.voiceModeButton.innerHTML = `${icon(this.voiceMode ? "volume" : "volumeOff", 17)}<span class="voice-mode-label">Voz IA</span>`;
    }

    if (this.voiceInputButton) {
      const unsupported = !this.voiceCapabilities.recognition;
      const label = this.voiceConversationActive ? "Encerrar conversa por voz" : "Iniciar conversa por voz";
      // Keep unavailable actions clickable so they can explain the next step instead of silently doing nothing.
      this.voiceInputButton.disabled = this.isGenerating;
      this.voiceInputButton.classList.toggle("is-listening", this.voiceListening);
      this.voiceInputButton.classList.toggle("is-conversation-active", this.voiceConversationActive);
      this.voiceInputButton.setAttribute("aria-pressed", String(this.voiceConversationActive));
      this.voiceInputButton.setAttribute("aria-label", this.voiceConversationActive ? label : this.voiceListening ? "Microfone ativo" : label);
      this.voiceInputButton.setAttribute("title", unsupported
        ? "O reconhecimento de voz não é compatível com este navegador. Clique para ver alternativas."
        : this.demoMode || !this.canAttemptChat
          ? "Entre na sua conta para usar a conversa por voz."
          : this.isGenerating
            ? "Aguarde a resposta terminar para falar"
            : label);
      this.voiceInputButton.innerHTML = icon(this.voiceConversationActive ? "stop" : "mic", this.voiceConversationActive ? 16 : 18);
    }
  }

  setDailyQuota(value) {
    this.dailyQuota = normalizeDailyQuota(value);
    this.updateSubmitButton();
    this.renderDailyQuotaStatus();
  }

  renderDailyQuotaStatus() {
    if (!this.quotaStatusRoot || !this.quotaStatusMessage) return;
    const canShow = this.canAttemptChat && !this.demoMode && (this.agentMode || this.siteMode);
    this.quotaStatusRoot.hidden = !canShow;
    if (!canShow) return;

    if (this.dailyQuota) {
      this.quotaStatusMessage.textContent = `Uso hoje: ${formatQuotaHours(this.dailyQuota.usedMs)} usados · ${formatQuotaHours(this.dailyQuota.reservedMs)} reservados · ${formatQuotaHours(this.dailyQuota.remainingMs)} restantes de ${formatQuotaHours(this.dailyQuota.dailyLimitMs)}.`;
      this.quotaStatusRoot.classList?.remove?.("is-unavailable");
      if (this.quotaRetryButton) {
        this.quotaRetryButton.hidden = true;
        this.quotaRetryButton.disabled = false;
      }
      return;
    }

    if (this.quotaLoading || !this.statusReady) {
      this.quotaStatusMessage.textContent = "Carregando saldo diário…";
      this.quotaStatusRoot.classList?.remove?.("is-unavailable");
      if (this.quotaRetryButton) {
        this.quotaRetryButton.hidden = true;
        this.quotaRetryButton.disabled = this.quotaLoading;
      }
      return;
    }

    this.quotaStatusMessage.textContent = "Não foi possível carregar o saldo de uso.";
    this.quotaStatusRoot.classList?.add?.("is-unavailable");
    if (this.quotaRetryButton) {
      this.quotaRetryButton.hidden = typeof this.handlers?.onRefreshQuota !== "function";
      this.quotaRetryButton.disabled = false;
    }
  }

  async refreshQuotaStatus() {
    const refreshQuota = this.handlers?.onRefreshQuota;
    if (this.quotaLoading || typeof refreshQuota !== "function") return;

    this.quotaLoading = true;
    this.renderDailyQuotaStatus();
    try {
      await refreshQuota();
    } catch {
      // O saldo permanece indisponível e pode ser solicitado novamente.
    } finally {
      this.quotaLoading = false;
      this.renderDailyQuotaStatus();
    }
  }

  updateModelLabel() {
    if (!this.modelLabel || !this.modelStatus) return;
    const selected = this.modelOptions.find((option) => option.id === this.selectedModelId)
      ?? getModelOption(AUTO_MODEL_ID);
    const label = this.demoMode ? "Modelos" : this.siteMode ? "Site" : this.agentMode ? "Agente" : selected.label;
    const description = this.demoMode
      ? "Prévia interativa; a seleção é local e não chama modelos até você entrar."
      : this.siteMode
        ? "O modo Site usa o agente integrado; a escolha de modelo se aplica ao Chat."
        : this.agentMode
          ? "O modo Agente usa o modelo integrado; a escolha de modelo se aplica ao Chat."
          : selected.description;
    const disabled = (!this.demoMode && (!this.canAttemptChat || !this.statusReady))
      || this.isGenerating || this.agentMode || this.siteMode || this.modelOptions.length <= 1;
    this.modelLabel.textContent = label;
    this.modelStatus.setAttribute("aria-label", `Modelo: ${label}. ${description}`);
    this.modelStatus.title = disabled && !this.demoMode && !this.agentMode && !this.siteMode
      ? "Entre e aguarde a disponibilidade dos modelos para escolher."
      : description;
    this.modelTrigger.disabled = disabled;
    this.modelTrigger.setAttribute("aria-label", `Modelo: ${label}`);
    this.modelTrigger.setAttribute("title", this.modelStatus.title);
    if (disabled) this.closeModelMenu();
  }

  setGenerating(isGenerating) {
    this.isGenerating = Boolean(isGenerating);
    this.updateSubmitButton();
    this.updateVoiceControls();
    this.updateAgentModeButton();
  }

  setConversationMode(mode, { force = false } = {}) {
    const allowed = (this.demoMode || this.canAttemptChat) && !this.voiceConversationActive && (force || !this.isGenerating);
    this.agentMode = allowed && mode === "agent";
    this.siteMode = allowed && mode === "site";
    this.updateAgentModeButton();
    this.updateModelLabel();
    this.updateAssistantStatus();
    this.renderDailyQuotaStatus();
    this.updateSubmitButton();
    return this.siteMode ? "site" : this.agentMode ? "agent" : "chat";
  }

  setAgentMode(enabled) {
    const mode = this.setConversationMode(enabled ? "agent" : "chat");
    return mode === "agent";
  }

  setDraft(text, { focus = true } = {}) {
    this.textarea.value = String(text ?? "");
    this.resizeTextarea();
    this.updateSubmitButton();
    if (!focus) return;
    this.textarea.focus({ preventScroll: true });
    const end = this.textarea.value.length;
    this.textarea.setSelectionRange(end, end);
  }

  async handleFiles(fileList) {
    const files = Array.from(fileList ?? []);
    this.fileInput.value = "";
    if (!files.length) return;

    const accepted = [];
    let pendingImageChars = this.attachments
      .filter((attachment) => attachment.kind === "image")
      .reduce((total, attachment) => total + String(attachment.data ?? "").length, 0);
    let pendingImageCount = this.attachments.filter((attachment) => attachment.kind === "image").length;
    for (const file of files) {
      if (this.attachments.length + accepted.length >= 5) {
        this.handlers.onFileError?.("Você pode anexar até cinco arquivos por mensagem.");
        break;
      }
      if (isSupportedSiteImage(file)) {
        if (pendingImageCount >= MAX_SITE_IMAGE_REFERENCES) {
          this.handlers.onFileError?.(`Use no máximo ${MAX_SITE_IMAGE_REFERENCES} imagens de referência por mensagem.`);
          continue;
        }
        try {
          const reference = await prepareSiteImageReference(file);
          if (pendingImageChars + reference.data.length > MAX_SITE_IMAGE_REFERENCE_CHARS) {
            this.handlers.onFileError?.("As referências visuais ficaram grandes demais. Remova uma imagem ou escolha versões menores.");
            continue;
          }
          accepted.push({
            id: makeId("attachment"),
            name: file.name,
            type: reference.mimeType,
            size: file.size,
            kind: "image",
            data: reference.data,
          });
          pendingImageCount += 1;
          pendingImageChars += reference.data.length;
        } catch (error) {
          this.handlers.onFileError?.(`${file.name}: ${error instanceof Error ? error.message : "não foi possível preparar a imagem."}`);
        }
        continue;
      }
      if (!isTextFile(file)) {
        this.handlers.onFileError?.(`${file.name}: anexe texto/código ou uma imagem JPEG, PNG ou WebP.`);
        continue;
      }
      if (file.size > MAX_FILE_BYTES) {
        this.handlers.onFileError?.(`${file.name}: o limite por arquivo de texto é de 80 KB.`);
        continue;
      }
      try {
        const text = await file.text();
        accepted.push({ id: makeId("attachment"), name: file.name, type: file.type || "text/plain", size: file.size, kind: "text", text });
      } catch {
        this.handlers.onFileError?.(`Não foi possível ler ${file.name}.`);
      }
    }
    this.attachments = [...this.attachments, ...accepted].slice(0, 5);
    this.renderAttachments();
    this.updateSubmitButton();
  }

  renderAttachments() {
    this.attachmentsRoot.hidden = this.attachments.length === 0;
    this.attachmentsRoot.innerHTML = this.attachments.map((attachment) => `
      <span class="attachment-chip" title="${attachment.kind === "image" ? "Referência visual: " : "Arquivo: "}${escapeHtml(attachment.name)}">
        ${icon("file", 14)}<span class="attachment-chip-name">${attachment.kind === "image" ? "Imagem · " : ""}${escapeHtml(attachment.name)}</span>
        <button class="attachment-chip-remove" type="button" data-action="remove-attachment" data-id="${escapeHtml(attachment.id)}" aria-label="Remover ${escapeHtml(attachment.name)}">${icon("close", 14)}</button>
      </span>
    `).join("");
  }

  resizeTextarea() {
    this.textarea.style.height = "auto";
    this.textarea.style.height = `${Math.min(this.textarea.scrollHeight, 168)}px`;
    this.textarea.classList.toggle("is-scrollable", this.textarea.scrollHeight > 168);
  }

  updateSubmitButton() {
    if (this.isGenerating) {
      this.submitButton.disabled = false;
      this.submitButton.classList.add("is-stop");
      this.submitButton.setAttribute("aria-label", "Parar resposta");
      this.submitButton.setAttribute("title", "Parar resposta");
      this.submitButton.innerHTML = icon("stop", 18);
      return;
    }
    const hasContent = Boolean(this.textarea?.value.trim() || this.attachments.length);
    const quotaInsufficient = (this.agentMode || this.siteMode) && this.dailyQuota?.remainingMs === 0;
    const shouldDisable = !hasContent || (!this.demoMode && !this.canChat) || Boolean(quotaInsufficient);
    if (this.submitButton.disabled !== shouldDisable) this.submitButton.disabled = shouldDisable;
    this.submitButton.classList.remove("is-stop");
    const submitLabel = quotaInsufficient ? "Saldo diário esgotado" : this.demoMode ? "Entrar para enviar mensagem" : "Enviar mensagem";
    if (this.submitButton.getAttribute?.("aria-label") !== submitLabel) this.submitButton.setAttribute("aria-label", submitLabel);
    if (this.submitButton.getAttribute?.("title") !== submitLabel) this.submitButton.setAttribute("title", submitLabel);
    const sendIcon = icon("arrowUp", 20);
    if (this.submitButton.innerHTML !== sendIcon) this.submitButton.innerHTML = sendIcon;
  }

  submit() {
    if (this.isGenerating) {
      this.handlers.onStop?.();
      return;
    }
    const text = this.textarea.value.trim();
    if (!text && this.attachments.length === 0) return;
    const mode = this.siteMode ? "site" : this.agentMode ? "agent" : "chat";
    const accepted = this.handlers.onSubmit?.(text, [...this.attachments], mode);
    if (accepted === false) return;
    this.textarea.value = "";
    this.attachments = [];
    this.renderAttachments();
    this.resizeTextarea();
    this.updateSubmitButton();
  }

  handleClick(event) {
    const target = event.target.closest("[data-action]");
    if (!target) return;
    if (target.dataset.action === "attach-file") {
      this.fileInput.click();
      return;
    }
    if (target.dataset.action === "toggle-mode-menu") {
      if (target.disabled || !this.modeMenu) return;
      this.closeModelMenu();
      const opening = this.modeMenu.hidden;
      this.modeMenu.hidden = !opening;
      this.modeTrigger?.setAttribute("aria-expanded", String(opening));
      return;
    }
    if (target.dataset.action === "set-conversation-mode") {
      if (target.disabled) return;
      this.setConversationMode(target.dataset.mode);
      this.closeModeMenu();
      return;
    }
    if (target.dataset.action === "toggle-model-menu") {
      if (target.disabled || !this.modelMenu) return;
      this.closeModeMenu();
      const opening = this.modelMenu.hidden;
      this.modelMenu.hidden = !opening;
      this.modelTrigger?.setAttribute("aria-expanded", String(opening));
      return;
    }
    if (target.dataset.action === "open-media-model") {
      const model = this.mediaModelOptions.find((option) => option.id === target.dataset.modelId);
      if (!model) return;
      this.closeModelMenu();
      this.handlers.onOpenMediaModel?.(model);
      return;
    }
    if (target.dataset.action === "select-chat-model") {
      if (target.disabled || this.modelTrigger?.disabled) return;
      const modelId = normalizeModelId(target.dataset.modelId);
      if (!this.modelOptions.some((option) => option.id === modelId)) return;
      this.selectedModelId = modelId;
      this.renderModelMenu();
      this.updateModelLabel();
      this.closeModelMenu();
      if (!this.demoMode) this.handlers.onSelectModel?.(modelId);
      return;
    }
    if (target.dataset.action === "toggle-voice-mode") {
      if (!target.disabled) {
        if (this.demoMode) this.setVoiceMode(!this.voiceMode);
        else this.handlers.onToggleVoiceMode?.();
      }
      return;
    }
    if (target.dataset.action === "voice-input") {
      if (!target.disabled) this.handlers.onVoiceInput?.();
      return;
    }
    if (target.dataset.action === "remove-attachment") {
      this.attachments = this.attachments.filter((attachment) => attachment.id !== target.dataset.id);
      this.renderAttachments();
      this.updateSubmitButton();
      return;
    }
    if (target.dataset.action === "refresh-quota") {
      void this.refreshQuotaStatus();
      return;
    }
  }
}
