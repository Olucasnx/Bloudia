import { DEFAULT_MODEL_ID, LOCAL_MODELS, getModel, getProvider, getSelectableModels, groupModelsByProvider, normalizeModelId } from "../services/groqModels.js";
import { normalizeDailyQuota, shouldDisableModelPicker } from "../services/assistantStatus.js";
import { escapeHtml, icon, makeId } from "../utils/dom.js";

const MAX_FILE_BYTES = 80 * 1024;
const TEXT_FILE_EXTENSIONS = new Set(["txt", "md", "markdown", "csv", "json", "log", "xml", "yaml", "yml", "ini", "js", "ts", "css", "html", "py", "java", "sql"]);

function isTextFile(file) {
  const extension = file.name.split(".").pop()?.toLowerCase() ?? "";
  return file.type.startsWith("text/") || file.type === "application/json" || file.type === "application/xml" || TEXT_FILE_EXTENSIONS.has(extension);
}

function formatQuotaResetTime(value) {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return "";
  return new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit" }).format(date);
}

function formatQuotaMinutes(value) {
  return `${Math.max(0, Math.ceil(Number(value) || 0))} min`;
}

function quotaLevel(value, limit) {
  const percent = Math.min(100, Math.max(0, (value / limit) * 100));
  return `${percent.toFixed(1)}%`;
}

export function renderDailyQuotaMarkup(value) {
  const quota = normalizeDailyQuota(value);
  if (!quota) return "";

  const resetTime = formatQuotaResetTime(quota.resetAt);
  const buckets = [
    { key: "used", label: "Usado", value: quota.usedMinutes, valueText: `${formatQuotaMinutes(quota.usedMinutes)} usados de ${formatQuotaMinutes(quota.dailyLimitMinutes)}` },
    { key: "reserved", label: "Reservado", value: quota.reservedMinutes, valueText: `${formatQuotaMinutes(quota.reservedMinutes)} reservados de ${formatQuotaMinutes(quota.dailyLimitMinutes)}` },
    { key: "remaining", label: "Restante", value: quota.remainingMinutes, valueText: `${formatQuotaMinutes(quota.remainingMinutes)} restantes de ${formatQuotaMinutes(quota.dailyLimitMinutes)}` },
  ];

  return `
    <div class="composer-quota-header">
      <span class="composer-quota-title">Cota diária · ${formatQuotaMinutes(quota.dailyLimitMinutes)}</span>
      ${resetTime ? `<span class="composer-quota-reset">Renova às ${resetTime}</span>` : ""}
    </div>
    <div class="composer-quota-pots" role="group" aria-label="Cota diária dividida por estado">
      ${buckets.map(({ key, label, value: amount, valueText }) => `
        <div class="composer-quota-item" data-quota-state="${key}" role="meter" aria-label="${label}" aria-valuemin="0" aria-valuemax="${quota.dailyLimitMinutes}" aria-valuenow="${amount}" aria-valuetext="${valueText}">
          <span class="composer-quota-pot${amount > 0 ? "" : " is-empty"}" style="--quota-level: ${quotaLevel(amount, quota.dailyLimitMinutes)}" aria-hidden="true"><span class="composer-quota-liquid"></span></span>
          <span class="composer-quota-value">${formatQuotaMinutes(amount)}</span>
          <span class="composer-quota-label">${label}</span>
        </div>
      `).join("")}
    </div>
  `;
}

export class Composer {
  constructor(root, { onSubmit, onStop, onFileError, onModelChange, selectedModelId = DEFAULT_MODEL_ID }) {
    this.root = root;
    this.handlers = { onSubmit, onStop, onFileError, onModelChange };
    this.attachments = [];
    this.isGenerating = false;
    this.canChat = false;
    this.canAttemptChat = false;
    this.demoMode = false;
    this.statusReady = false;
    this.assistantConfigured = false;
    this.availableModels = [...LOCAL_MODELS];
    this.dailyQuota = null;
    this.selectedModelId = normalizeModelId(selectedModelId);

    this.root.innerHTML = `
      <div class="composer-shell">
        <div class="composer-frame">
          <form class="composer-card" id="composer-form" autocomplete="off">
            <div class="composer-attachments" id="composer-attachments" hidden></div>
            <label class="visually-hidden" for="message-input">Sua mensagem</label>
            <textarea class="composer-textarea" id="message-input" rows="1" maxlength="30000" placeholder="Escreva sua mensagem..." enterkeyhint="send" autocapitalize="sentences" spellcheck="true"></textarea>
            <div class="composer-toolbar">
              <input class="file-input-hidden" id="context-file-input" type="file" accept=".txt,.md,.markdown,.csv,.json,.log,.xml,.yaml,.yml,.ini,.js,.ts,.css,.html,.py,.java,.sql,text/*,application/json" multiple />
              <button class="composer-tool-button" type="button" data-action="attach-file" aria-label="Anexar arquivo de texto" title="Anexar arquivo">${icon("plus", 20)}<span class="attach-label">Anexar</span></button>
              <button class="composer-model-selector" type="button" data-action="open-model-picker" id="composer-model-selector" aria-haspopup="dialog" aria-expanded="false" aria-controls="model-picker-overlay">
                <img class="composer-model-provider-icon" id="composer-model-provider-icon" src="${escapeHtml(getProvider(getModel(this.selectedModelId).provider).logo)}" alt="" width="16" height="16" />
                <span class="composer-model-label" id="composer-model-label">${escapeHtml(getModel(this.selectedModelId).label)}</span>
                ${icon("chevron", 14, "composer-model-chevron")}
              </button>
              <span class="composer-assistant-status" id="composer-assistant-status">Preparando</span>
              <button class="composer-submit" type="submit" id="composer-submit" aria-label="Enviar mensagem" title="Enviar mensagem">${icon("arrowUp", 20)}</button>
            </div>
          </form>
          <div class="composer-quota" id="composer-quota" hidden aria-live="polite" aria-atomic="true"></div>
          <div class="composer-hint" id="composer-hint">Enter para enviar · Shift + Enter para nova linha</div>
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
    this.quotaRoot = this.root.querySelector("#composer-quota");
    this.assistantStatus = this.root.querySelector("#composer-assistant-status");
    this.modelSelector = this.root.querySelector("#composer-model-selector");
    this.modelProviderIcon = this.root.querySelector("#composer-model-provider-icon");
    this.modelLabel = this.root.querySelector("#composer-model-label");
    this.modelPicker = this.root.querySelector("#model-picker-overlay");
    this.modelOptions = this.root.querySelector("#model-picker-options");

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
  }

  setAssistantStatus({ assistantConfigured = false, statusReady = false, canAttemptChat = false, demoMode = false } = {}) {
    this.canAttemptChat = Boolean(canAttemptChat || demoMode);
    this.canChat = this.canAttemptChat;
    this.demoMode = Boolean(demoMode);
    this.statusReady = Boolean(statusReady);
    this.assistantConfigured = Boolean(assistantConfigured);
    this.assistantStatus.textContent = demoMode
      ? "Demo"
      : !this.canAttemptChat
        ? "Entre"
        : !statusReady
          ? "Verificando"
          : assistantConfigured
            ? "Pronto"
            : "Tentar";
    this.assistantStatus.classList.toggle("is-configured", statusReady && assistantConfigured && !demoMode);
    const hint = this.root.querySelector("#composer-hint");
    if (hint) {
      hint.textContent = demoMode
        ? "Enter envia · Shift + Enter quebra linha"
        : !this.canAttemptChat
          ? "Entre para enviar mensagens."
          : !statusReady
            ? "Você já pode enviar enquanto verificamos a disponibilidade."
            : !assistantConfigured
              ? "Não foi possível confirmar agora. Você ainda pode tentar enviar."
              : "Enter envia · Shift + Enter quebra linha";
    }
    this.updateModelLabel();
    this.updateModelSelectorState();
    this.updateSubmitButton();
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
    this.quotaRoot.innerHTML = renderDailyQuotaMarkup(this.dailyQuota);
    this.quotaRoot.hidden = !this.dailyQuota;
    this.renderModelOptions();
    this.updateSubmitButton();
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
    const label = this.demoMode ? "Modo demo" : model.label;
    this.modelProviderIcon.hidden = this.demoMode;
    this.modelProviderIcon.setAttribute("src", provider.logo);
    this.modelProviderIcon.dataset.provider = provider.id;
    this.modelLabel.textContent = label;
    this.modelSelector.setAttribute("aria-label", this.demoMode
      ? "Seletor de modelos indisponível na demonstração"
      : `Modelo atual: ${label} (${provider.label}). Alterar modelo`);
  }

  updateModelSelectorState() {
    if (!this.modelSelector) return;
    this.modelSelector.disabled = shouldDisableModelPicker({
      demoMode: this.demoMode,
      canAttemptChat: this.canAttemptChat,
      isGenerating: this.isGenerating,
      availableModelCount: this.availableModels.length,
    });
  }

  renderModelOptions() {
    if (!this.modelOptions) return;
    if (!this.availableModels.length) {
      this.modelOptions.innerHTML = '<p class="model-picker-empty">Nenhum modelo está disponível agora.</p>';
      return;
    }
    this.modelOptions.innerHTML = groupModelsByProvider(this.availableModels).map((provider) => `
      <section class="model-picker-provider-group" aria-label="${escapeHtml(provider.label)}">
        <h3 class="model-picker-provider-title">
          <img class="model-picker-provider-logo" src="${escapeHtml(provider.logo)}" alt="" width="18" height="18" />
          <span>${escapeHtml(provider.label)}</span>
        </h3>
        <div class="model-picker-provider-options">
          ${provider.models.map((model) => {
            const cost = Number(model.quotaCostMinutes) || 0;
            const remaining = this.dailyQuota?.remainingMinutes;
            const exhausted = Number.isInteger(remaining) && remaining < cost;
            const resetTime = this.dailyQuota ? formatQuotaResetTime(this.dailyQuota.resetAt) : "";
            const quotaMessage = this.dailyQuota
              ? `${formatQuotaMinutes(remaining)} restantes · ${formatQuotaMinutes(cost)} por resposta${resetTime ? ` · renova às ${resetTime}` : ""}`
              : `${formatQuotaMinutes(cost)} por resposta`;
            return `
              <button class="model-picker-option${model.id === this.selectedModelId ? " is-selected" : ""}" type="button" data-action="select-model" data-model-id="${escapeHtml(model.id)}" aria-pressed="${model.id === this.selectedModelId}">
                <span class="model-picker-option-copy">
                  <span class="model-picker-option-title">${escapeHtml(model.label)}${model.preview ? '<span class="model-picker-badge">Prévia</span>' : ""}</span>
                  <span class="model-picker-option-description">${escapeHtml(model.description)}</span>
                  <span class="model-picker-option-quota${exhausted ? " is-exhausted" : ""}">${escapeHtml(exhausted ? `Saldo insuficiente · ${quotaMessage}` : quotaMessage)}</span>
                </span>
                <span class="model-picker-option-check">${icon("check", 16)}</span>
              </button>
            `;
          }).join("")}
        </div>
      </section>
    `).join("");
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
  }

  setDraft(text) {
    this.textarea.value = String(text ?? "");
    this.resizeTextarea();
    this.updateSubmitButton();
    this.textarea.focus({ preventScroll: true });
    const end = this.textarea.value.length;
    this.textarea.setSelectionRange(end, end);
  }

  async handleFiles(fileList) {
    const files = Array.from(fileList ?? []);
    this.fileInput.value = "";
    if (!files.length) return;

    const accepted = [];
    for (const file of files) {
      if (!isTextFile(file)) {
        this.handlers.onFileError?.(`${file.name}: anexe arquivos de texto (.txt, .md, .csv, .json ou código).`);
        continue;
      }
      if (file.size > MAX_FILE_BYTES) {
        this.handlers.onFileError?.(`${file.name}: o limite por arquivo é de 80 KB.`);
        continue;
      }
      try {
        const text = await file.text();
        accepted.push({ id: makeId("attachment"), name: file.name, type: file.type || "text/plain", size: file.size, text });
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
      <span class="attachment-chip" title="${escapeHtml(attachment.name)}">
        ${icon("file", 14)}<span class="attachment-chip-name">${escapeHtml(attachment.name)}</span>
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
    const selectedModel = getModel(this.selectedModelId);
    const quotaInsufficient = this.dailyQuota
      && this.dailyQuota.remainingMinutes < (Number(selectedModel.quotaCostMinutes) || 0);
    this.submitButton.disabled = !hasContent || !this.canChat || Boolean(quotaInsufficient);
    this.submitButton.classList.remove("is-stop");
    this.submitButton.setAttribute("aria-label", quotaInsufficient ? "Saldo diário insuficiente para este modelo" : "Enviar mensagem");
    this.submitButton.setAttribute("title", quotaInsufficient ? "Saldo diário insuficiente para este modelo" : "Enviar mensagem");
    this.submitButton.innerHTML = icon("arrowUp", 20);
  }

  submit() {
    if (this.isGenerating) {
      this.handlers.onStop?.();
      return;
    }
    const text = this.textarea.value.trim();
    if (!text && this.attachments.length === 0) return;
    const accepted = this.handlers.onSubmit?.(text, [...this.attachments], this.selectedModelId);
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
    if (event.key === "Escape" && !this.modelPicker.hidden) {
      event.preventDefault();
      this.closeModelPicker({ restoreFocus: true });
    }
  }
}
