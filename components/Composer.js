import { DEFAULT_MODEL_ID, MODEL_CATALOG, getModel, getProvider, getSelectableModels, groupModelsByProvider, normalizeModelId } from "../services/modelCatalog.js";
import { formatQuotaHours, normalizeDailyQuota, shouldDisableModelPicker } from "../services/assistantStatus.js";
import { escapeHtml, icon, makeId } from "../utils/dom.js";
import {
  isSupportedSiteImage,
  MAX_SITE_IMAGE_REFERENCES,
  MAX_SITE_IMAGE_REFERENCE_CHARS,
  prepareSiteImageReference,
} from "../utils/siteImageReference.js";

const MAX_FILE_BYTES = 80 * 1024;
const TEXT_FILE_EXTENSIONS = new Set(["txt", "md", "markdown", "csv", "json", "log", "xml", "yaml", "yml", "ini", "js", "ts", "css", "html", "py", "java", "sql"]);

function isTextFile(file) {
  const extension = file.name.split(".").pop()?.toLowerCase() ?? "";
  return file.type.startsWith("text/") || file.type === "application/json" || file.type === "application/xml" || TEXT_FILE_EXTENSIONS.has(extension);
}

export class Composer {
  constructor(root, {
    onSubmit,
    onStop,
    onFileError,
    onModelChange,
    onRefreshQuota,
    onToggleVoiceMode,
    onVoiceInput,
    selectedModelId = DEFAULT_MODEL_ID,
  }) {
    this.root = root;
    this.handlers = { onSubmit, onStop, onFileError, onModelChange, onRefreshQuota, onToggleVoiceMode, onVoiceInput };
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
    this.availableModels = [...MODEL_CATALOG];
    this.dailyQuota = null;
    this.quotaLoading = false;
    this.selectedModelId = normalizeModelId(selectedModelId);

    this.root.innerHTML = `
      <div class="composer-shell">
        <div class="composer-frame">
          <form class="composer-card" id="composer-form" autocomplete="off">
            <div class="composer-attachments" id="composer-attachments" hidden></div>
            <label class="visually-hidden" for="message-input">Sua mensagem</label>
            <textarea class="composer-textarea" id="message-input" rows="1" maxlength="30000" placeholder="Escreva sua mensagem..." enterkeyhint="send" autocapitalize="sentences" spellcheck="true"></textarea>
            <div class="composer-toolbar">
              <input class="file-input-hidden" id="context-file-input" type="file" accept=".txt,.md,.markdown,.csv,.json,.log,.xml,.yaml,.yml,.ini,.js,.ts,.css,.html,.py,.java,.sql,.jpg,.jpeg,.png,.webp,text/*,application/json,image/jpeg,image/png,image/webp" multiple />
              <div class="composer-toolbar-primary">
                <button class="composer-tool-button" type="button" data-action="attach-file" aria-label="Anexar texto ou referência visual" title="Anexar arquivo ou imagem de referência">${icon("plus", 20)}<span class="attach-label">Anexar</span></button>
                <div class="composer-mode-switch" role="group" aria-label="Modo da conversa">
                  <button class="composer-mode-option is-active" type="button" data-action="set-conversation-mode" data-mode="chat" id="composer-chat-mode" aria-pressed="true" title="Usar o chat normal">Chat</button>
                  <button class="composer-mode-option" type="button" data-action="set-conversation-mode" data-mode="agent" id="composer-agent-mode" aria-pressed="false" title="Ativar agente com pesquisa na web e apps conectados">Agente</button>
                  <button class="composer-mode-option" type="button" data-action="set-conversation-mode" data-mode="site" id="composer-site-mode" aria-pressed="false" title="Criar ou revisar um site estático">Site</button>
                </div>
              </div>
              <div class="composer-toolbar-controls">
                <button class="composer-model-selector" type="button" data-action="open-model-picker" id="composer-model-selector" aria-haspopup="dialog" aria-expanded="false" aria-controls="model-picker-overlay">
                  <img class="composer-model-provider-icon" id="composer-model-provider-icon" src="${escapeHtml(getProvider(getModel(this.selectedModelId).provider).logo)}" alt="" width="16" height="16" />
                  <span class="composer-model-label" id="composer-model-label">${escapeHtml(getModel(this.selectedModelId).label)}</span>
                  ${icon("chevron", 14, "composer-model-chevron")}
                </button>
                <button class="composer-voice-mode" type="button" data-action="toggle-voice-mode" id="composer-voice-mode" aria-label="Ativar respostas faladas" aria-pressed="false" title="Ativar respostas faladas">
                  ${icon("volumeOff", 17)}<span class="voice-mode-label">Voz</span>
                </button>
                <button class="composer-mic-button" type="button" data-action="voice-input" id="composer-voice-input" aria-label="Falar mensagem" aria-pressed="false" title="Falar mensagem" disabled>${icon("mic", 18)}</button>
              </div>
              <span class="composer-assistant-status" id="composer-assistant-status">Preparando</span>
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
      <div class="model-picker-overlay" id="model-picker-overlay" hidden>
        <section class="model-picker-dialog" role="dialog" aria-modal="true" aria-labelledby="model-picker-title" aria-describedby="model-picker-copy">
          <span class="model-picker-handle" aria-hidden="true"></span>
          <header class="model-picker-header">
            <div>
              <h2 id="model-picker-title">Escolher modelo</h2>
              <p id="model-picker-copy">Selecione o modelo para esta conversa.</p>
            </div>
            <button class="model-picker-close" type="button" data-action="close-model-picker" aria-label="Fechar seletor">${icon("close", 18)}</button>
          </header>
          <div class="model-picker-options" id="model-picker-options" role="group" aria-label="Modelos disponíveis"></div>
        </section>
      </div>
    `;

    this.form = this.root.querySelector("#composer-form");
    this.textarea = this.root.querySelector("#message-input");
    this.submitButton = this.root.querySelector("#composer-submit");
    this.fileInput = this.root.querySelector("#context-file-input");
    this.attachmentsRoot = this.root.querySelector("#composer-attachments");
    this.assistantStatus = this.root.querySelector("#composer-assistant-status");
    this.modelSelector = this.root.querySelector("#composer-model-selector");
    this.voiceModeButton = this.root.querySelector("#composer-voice-mode");
    this.chatModeButton = this.root.querySelector("#composer-chat-mode");
    this.agentModeButton = this.root.querySelector("#composer-agent-mode");
    this.siteModeButton = this.root.querySelector("#composer-site-mode");
    this.voiceInputButton = this.root.querySelector("#composer-voice-input");
    this.modelProviderIcon = this.root.querySelector("#composer-model-provider-icon");
    this.modelLabel = this.root.querySelector("#composer-model-label");
    this.modelPicker = this.root.querySelector("#model-picker-overlay");
    this.modelOptions = this.root.querySelector("#model-picker-options");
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
      if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
        event.preventDefault();
        this.submit();
      }
    });
    this.fileInput.addEventListener("change", () => this.handleFiles(this.fileInput.files));
    this.root.addEventListener("click", (event) => this.handleClick(event));
    this.root.addEventListener("keydown", (event) => this.handleKeydown(event));
    this.renderModelOptions();
    this.setSelectedModelId(this.selectedModelId);
    this.updateSubmitButton();
    this.updateModelSelectorState();
    this.updateAgentModeButton();
  }

  updateAssistantStatus() {
    if (!this.assistantStatus) return;
    this.assistantStatus.textContent = this.demoMode
      ? "Demo"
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
    const defaultHint = this.agentMode
      ? "Agente ativo · pesquisa na web e consulta apps conectados; pede aprovação antes de enviar ou alterar algo."
      : this.siteMode
        ? "Criação de sites · descreva o público e o estilo. Referências visuais são enviadas para análise e não ficam no histórico local; reenvie-as em revisões futuras."
        : this.demoMode
          ? "Enter envia · Shift + Enter quebra linha"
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
        ? this.voiceCapabilities.recognition
          ? "Modo voz ativo · fale no microfone; a resposta será narrada com voz IA do Gemini."
          : "Modo voz ativo · escreva para ouvir a resposta com voz IA."
        : defaultHint;
  }

  updateAgentModeButton() {
    const modeDisabled = this.demoMode || !this.canAttemptChat || this.isGenerating || this.voiceConversationActive;
    if (this.agentModeButton) {
      this.agentModeButton.disabled = modeDisabled;
      this.agentModeButton.setAttribute("aria-pressed", String(this.agentMode));
      this.agentModeButton.classList.toggle("is-active", this.agentMode);
      this.agentModeButton.title = this.agentMode
        ? "O agente pesquisa a web pública e usa integrações autorizadas."
        : "Ativar agente com pesquisa na web e apps conectados";
    }
    if (this.siteModeButton) {
      this.siteModeButton.disabled = modeDisabled;
      this.siteModeButton.setAttribute("aria-pressed", String(this.siteMode));
      this.siteModeButton.classList.toggle("is-active", this.siteMode);
      this.siteModeButton.title = this.siteMode
        ? "O modo Site cria uma prévia isolada e não usa conectores."
        : "Criar ou revisar um site estático, sem publicação automática";
    }
    const isChatMode = !this.agentMode && !this.siteMode;
    if (this.chatModeButton) {
      this.chatModeButton.disabled = this.isGenerating || this.voiceConversationActive;
      this.chatModeButton.setAttribute("aria-pressed", String(isChatMode));
      this.chatModeButton.classList.toggle("is-active", isChatMode);
      this.chatModeButton.title = isChatMode ? "O chat normal está ativo" : "Voltar ao chat normal";
    }
    this.textarea.placeholder = this.agentMode
      ? "Peça ao agente para pesquisar na web ou consultar apps conectados…"
      : this.siteMode
        ? "Descreva o site, o público e o estilo visual desejado…"
        : "Escreva sua mensagem...";
  }

  setAssistantStatus({ assistantConfigured = false, statusReady = false, canAttemptChat = false, demoMode = false } = {}) {
    this.canAttemptChat = Boolean(canAttemptChat || demoMode);
    this.canChat = this.canAttemptChat;
    this.demoMode = Boolean(demoMode);
    if (!this.canAttemptChat || this.demoMode) {
      this.agentMode = false;
      this.siteMode = false;
    }
    this.statusReady = Boolean(statusReady);
    this.assistantConfigured = Boolean(assistantConfigured);
    this.updateAssistantStatus();
    this.updateModelLabel();
    this.updateModelSelectorState();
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
      this.voiceModeButton.setAttribute("title", this.voiceCapabilities.speech
        ? label
        : "A leitura em voz alta não é compatível com este navegador");
      this.voiceModeButton.setAttribute("aria-pressed", String(this.voiceMode));
      this.voiceModeButton.classList.toggle("is-active", this.voiceMode);
      this.voiceModeButton.innerHTML = `${icon(this.voiceMode ? "volume" : "volumeOff", 17)}<span class="voice-mode-label">Voz IA</span>`;
    }

    if (this.voiceInputButton) {
      const unsupported = !this.voiceCapabilities.recognition;
      const label = this.voiceConversationActive ? "Encerrar conversa por voz" : "Iniciar conversa por voz";
      this.voiceInputButton.disabled = unsupported || !this.canAttemptChat || this.isGenerating;
      this.voiceInputButton.classList.toggle("is-listening", this.voiceListening);
      this.voiceInputButton.classList.toggle("is-conversation-active", this.voiceConversationActive);
      this.voiceInputButton.setAttribute("aria-pressed", String(this.voiceConversationActive));
      this.voiceInputButton.setAttribute("aria-label", this.voiceConversationActive ? label : this.voiceListening ? "Microfone ativo" : label);
      this.voiceInputButton.setAttribute("title", unsupported
        ? "O reconhecimento de voz não é compatível com este navegador"
        : !this.canAttemptChat
          ? "Entre para usar o microfone"
          : this.isGenerating
            ? "Aguarde a resposta terminar para falar"
            : label);
      this.voiceInputButton.innerHTML = icon(this.voiceConversationActive ? "stop" : "mic", this.voiceConversationActive ? 16 : 18);
    }
  }

  setAvailableModels(modelIds) {
    this.availableModels = getSelectableModels(modelIds);

    if (!this.availableModels.some(({ id }) => id === this.selectedModelId)) {
      this.selectedModelId = this.availableModels[0]?.id ?? DEFAULT_MODEL_ID;
    }
    this.renderModelOptions();
    this.updateModelLabel();
    this.updateModelSelectorState();
    this.updateSubmitButton();
    return this.selectedModelId;
  }

  setDailyQuota(value) {
    this.dailyQuota = normalizeDailyQuota(value);
    this.renderModelOptions();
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

  setSelectedModelId(modelId) {
    const normalizedModelId = normalizeModelId(modelId);
    const availableModel = this.availableModels.find(({ id }) => id === normalizedModelId)
      ?? this.availableModels[0];
    this.selectedModelId = availableModel?.id ?? normalizedModelId;
    this.updateModelLabel();
    this.renderModelOptions();
    this.updateSubmitButton();
    return this.selectedModelId;
  }

  updateModelLabel() {
    const model = this.availableModels.find(({ id }) => id === this.selectedModelId) ?? getModel(this.selectedModelId);
    const provider = getProvider(model.provider);
    const automaticChat = !this.demoMode && !this.agentMode && !this.siteMode;
    const label = this.demoMode ? "Modo demo" : automaticChat ? "Auto" : this.siteMode ? "Modo Site" : "Agente";
    this.modelProviderIcon.hidden = true;
    this.modelProviderIcon.setAttribute("src", provider.logo);
    this.modelProviderIcon.dataset.provider = provider.id;
    this.modelLabel.textContent = label;
    this.modelSelector.setAttribute("aria-label", this.demoMode
      ? "Seletor de modelos indisponível na demonstração"
      : automaticChat
        ? "Chat normal: alternância automática entre NVIDIA NIM, Groq e Gemini"
        : `${label}: modelo integrado`);
  }

  updateModelSelectorState() {
    if (!this.modelSelector) return;
    this.modelSelector.disabled = this.agentMode || this.siteMode || shouldDisableModelPicker({
      demoMode: this.demoMode,
      canAttemptChat: this.canAttemptChat,
      isGenerating: this.isGenerating,
      availableModelCount: this.availableModels.length,
    });
    this.modelSelector.title = this.siteMode
      ? "O modo Site usa o agente integrado para criar os arquivos."
      : this.agentMode
        ? "O agente usa o modelo integrado para ferramentas."
        : "O chat alterna automaticamente entre NVIDIA NIM, Groq e Gemini.";
  }

  renderModelOptions() {
    if (!this.modelOptions) return;
    const cloudOptions = groupModelsByProvider(this.availableModels).map((provider) => `
      <section class="model-picker-provider-group" aria-label="${escapeHtml(provider.label)}">
        <h3 class="model-picker-provider-title">
          <img class="model-picker-provider-logo" src="${escapeHtml(provider.logo)}" alt="" width="18" height="18" />
          <span>${escapeHtml(provider.label)}</span>
        </h3>
        <div class="model-picker-provider-options">
          ${provider.models.map((model) => `
            <button class="model-picker-option${model.id === this.selectedModelId ? " is-selected" : ""}" type="button" data-action="select-model" data-model-id="${escapeHtml(model.id)}" aria-pressed="${model.id === this.selectedModelId}">
              <span class="model-picker-option-copy">
                <span class="model-picker-option-title">${escapeHtml(model.label)}${model.preview ? '<span class="model-picker-badge">Prévia</span>' : ""}</span>
                <span class="model-picker-option-description">${escapeHtml(model.description)}</span>
              </span>
              <span class="model-picker-option-check">${icon("check", 16)}</span>
            </button>
          `).join("")}
        </div>
      </section>
    `).join("");
    this.modelOptions.innerHTML = cloudOptions || '<p class="model-picker-empty">Nenhum modelo está disponível agora.</p>';
  }

  openModelPicker() {
    if (this.modelSelector.disabled) return;
    this.root.classList.add("model-picker-open");
    this.modelPicker.hidden = false;
    this.modelSelector.setAttribute("aria-expanded", "true");
    requestAnimationFrame(() => {
      this.modelPicker.querySelector(".model-picker-option.is-selected")?.focus({ preventScroll: true });
    });
  }

  closeModelPicker({ restoreFocus = false } = {}) {
    this.modelPicker.hidden = true;
    this.root.classList.remove("model-picker-open");
    this.modelSelector.setAttribute("aria-expanded", "false");
    if (restoreFocus) this.modelSelector.focus({ preventScroll: true });
  }

  setGenerating(isGenerating) {
    this.isGenerating = Boolean(isGenerating);
    this.updateModelSelectorState();
    this.updateSubmitButton();
    this.updateVoiceControls();
    this.updateAgentModeButton();
  }

  setConversationMode(mode) {
    const allowed = !this.demoMode && this.canAttemptChat && !this.voiceConversationActive && !this.isGenerating;
    this.agentMode = allowed && mode === "agent";
    this.siteMode = allowed && mode === "site";
    this.updateAgentModeButton();
    this.updateModelLabel();
    this.updateModelSelectorState();
    this.updateAssistantStatus();
    this.renderDailyQuotaStatus();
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
      this.submitButton.setAttribute("aria-label", "Parar geração");
      this.submitButton.setAttribute("title", "Parar geração");
      this.submitButton.innerHTML = icon("stop", 18);
      return;
    }
    const hasContent = Boolean(this.textarea?.value.trim() || this.attachments.length);
    const quotaInsufficient = (this.agentMode || this.siteMode) && this.dailyQuota?.remainingMs === 0;
    this.submitButton.disabled = !hasContent || !this.canChat || Boolean(quotaInsufficient);
    this.submitButton.classList.remove("is-stop");
    this.submitButton.setAttribute("aria-label", quotaInsufficient ? "Saldo diário esgotado" : "Enviar mensagem");
    this.submitButton.setAttribute("title", quotaInsufficient ? "Saldo diário esgotado" : "Enviar mensagem");
    this.submitButton.innerHTML = icon("arrowUp", 20);
  }

  submit() {
    if (this.isGenerating) {
      this.handlers.onStop?.();
      return;
    }
    const text = this.textarea.value.trim();
    if (!text && this.attachments.length === 0) return;
    const mode = this.siteMode ? "site" : this.agentMode ? "agent" : "chat";
    const accepted = this.handlers.onSubmit?.(text, [...this.attachments], this.selectedModelId, mode);
    if (accepted === false) return;
    this.textarea.value = "";
    this.attachments = [];
    this.renderAttachments();
    this.resizeTextarea();
    this.updateSubmitButton();
  }

  handleClick(event) {
    const target = event.target.closest("[data-action]");
    if (!target) {
      if (event.target === this.modelPicker) this.closeModelPicker({ restoreFocus: true });
      return;
    }
    if (target.dataset.action === "attach-file") {
      this.fileInput.click();
      return;
    }
    if (target.dataset.action === "set-conversation-mode") {
      if (target.disabled) return;
      this.setConversationMode(target.dataset.mode);
      return;
    }
    if (target.dataset.action === "toggle-voice-mode") {
      if (!target.disabled) this.handlers.onToggleVoiceMode?.();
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
    if (target.dataset.action === "open-model-picker") {
      this.openModelPicker();
      return;
    }
    if (target.dataset.action === "close-model-picker") {
      this.closeModelPicker({ restoreFocus: true });
      return;
    }
    if (target.dataset.action === "refresh-quota") {
      void this.refreshQuotaStatus();
      return;
    }
    if (target.dataset.action === "select-model") {
      const selected = this.availableModels.find(({ id }) => id === target.dataset.modelId);
      if (!selected) return;
      this.selectedModelId = selected.id;
      this.updateModelLabel();
      this.renderModelOptions();
      this.updateSubmitButton();
      this.closeModelPicker({ restoreFocus: true });
      this.handlers.onModelChange?.(selected.id);
    }
  }

  handleKeydown(event) {
    if (event.key !== "Escape" || this.modelPicker.hidden) return;
    event.preventDefault();
    this.closeModelPicker({ restoreFocus: true });
  }
}
