import { getInitialRegistry, GROQ_KEY_REFS, PROVIDER_DEFINITIONS } from "../services/modelRegistry.js";
import { escapeHtml, icon, makeId } from "../utils/dom.js";

const KEY_ITEMS = [
  ...Object.entries(PROVIDER_DEFINITIONS)
    .filter(([provider]) => provider !== "groq")
    .map(([provider, definition]) => ({
      provider,
      keyRef: definition.keyRef,
      label: definition.label,
      mark: definition.mark,
    })),
  ...GROQ_KEY_REFS.map((keyRef, index) => ({
    provider: "groq",
    keyRef,
    label: `Groq · API ${index + 1}`,
    mark: "GQ",
  })),
];

const TABS = [
  { id: "keys", label: "Secrets do servidor", icon: "key" },
  { id: "models", label: "Modelos", icon: "spark" },
  { id: "behavior", label: "Comportamento", icon: "settings" },
];

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function providerOptions(selected) {
  return Object.entries(PROVIDER_DEFINITIONS).map(([provider, definition]) => `
    <option value="${provider}"${provider === selected ? " selected" : ""}>${escapeHtml(definition.label)}</option>
  `).join("");
}

function keyRefOptions(selected, provider) {
  const keyRefs = PROVIDER_DEFINITIONS[provider]?.keyRefs ?? [];
  return keyRefs.map((keyRef) => `
    <option value="${keyRef}"${keyRef === selected ? " selected" : ""}>${keyRef}</option>
  `).join("");
}

function adapterEndpoint(provider, modelId, supportsStream) {
  if (provider === "gemini") {
    const action = supportsStream ? "streamGenerateContent?alt=sse" : "generateContent";
    return `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(modelId)}:${action}`;
  }
  return {
    openai: "https://api.openai.com/v1/chat/completions",
    groq: "https://api.groq.com/openai/v1/chat/completions",
    openrouter: "https://openrouter.ai/api/v1/chat/completions",
    anthropic: "https://api.anthropic.com/v1/messages",
  }[provider] ?? "";
}

function secretNameFor(item) {
  if (item.provider === "groq") {
    const secretName = `GROQ_API_KEY_${item.keyRef.split("_").pop()}`;
    return item.keyRef === "key_groq_1" ? `${secretName} (alternativa legada: GROQ_API_KEY)` : secretName;
  }
  return {
    openai: "OPENAI_API_KEY",
    gemini: "GEMINI_API_KEY",
    anthropic: "ANTHROPIC_API_KEY",
    openrouter: "OPENROUTER_API_KEY",
  }[item.provider] ?? "";
}

function textField(name, label, value, { type = "text", required = false, placeholder = "", help = "", min, max, step, readonly = false } = {}) {
  const bounds = [min !== undefined ? `min="${min}"` : "", max !== undefined ? `max="${max}"` : "", step !== undefined ? `step="${step}"` : ""].filter(Boolean).join(" ");
  return `<div class="settings-field"><label for="model-${name}">${escapeHtml(label)}</label><input id="model-${name}" name="${escapeHtml(name)}" type="${type}" value="${escapeHtml(value)}"${required ? " required" : ""}${placeholder ? ` placeholder="${escapeHtml(placeholder)}"` : ""}${readonly ? " readonly" : ""}${bounds ? ` ${bounds}` : ""}/>${help ? `<small>${escapeHtml(help)}</small>` : ""}</div>`;
}

export class SettingsModal {
  constructor(root, { onSave, onClose, onTestConnection, onPreviewTheme }) {
    this.root = root;
    this.handlers = { onSave, onClose, onTestConnection, onPreviewTheme };
    this.root.className = "settings-root";
    this.activeTab = "keys";
    this.editingId = null;
    this.modelFeedback = "";
    this.previousFocus = null;

    this.root.addEventListener("click", (event) => this.handleClick(event));
    this.root.addEventListener("input", (event) => this.handleInput(event));
    this.root.addEventListener("change", (event) => this.handleChange(event));
    this.root.addEventListener("submit", (event) => this.handleSubmit(event));
    this.root.addEventListener("keydown", (event) => this.handleKeydown(event));
  }

  open({ registry, settings }) {
    this.previousFocus = document.activeElement;
    this.draftRegistry = clone(registry);
    this.draftSettings = clone(settings);
    this.originalTheme = settings.theme;
    this.activeTab = "keys";
    this.editingId = null;
    this.modelFeedback = "";
    this.render();
    this.root.querySelector(".settings-overlay").hidden = false;
    document.body.classList.add("modal-open");
    requestAnimationFrame(() => this.root.querySelector("[data-action='close-settings']")?.focus({ preventScroll: true }));
  }

  close({ restoreTheme = true, saved = false } = {}) {
    const overlay = this.root.querySelector(".settings-overlay");
    if (overlay) overlay.hidden = true;
    document.body.classList.remove("modal-open");
    if (restoreTheme && !saved) this.handlers.onPreviewTheme?.(this.originalTheme ?? "dark");
    this.handlers.onClose?.();
    this.previousFocus?.focus?.({ preventScroll: true });
  }

  render() {
    const currentOverlay = this.root.querySelector(".settings-overlay");
    const shouldRemainOpen = Boolean(currentOverlay && !currentOverlay.hidden);
    const content = this.activeTab === "keys"
      ? this.renderKeysTab()
      : this.activeTab === "models"
        ? this.renderModelsTab()
        : this.renderBehaviorTab();

    this.root.innerHTML = `
      <div class="settings-overlay" hidden>
        <section class="settings-dialog" role="dialog" aria-modal="true" aria-labelledby="settings-title" aria-describedby="settings-subtitle">
          <header class="settings-header">
            <div><h2 class="settings-heading" id="settings-title">Configurações</h2><p class="settings-subtitle" id="settings-subtitle">Personalize seu espaço e seus modelos de IA.</p></div>
            <button class="icon-button close-button" type="button" data-action="close-settings" aria-label="Fechar configurações">${icon("close", 19)}</button>
          </header>
          <nav class="settings-tabs" role="tablist" aria-label="Seções das configurações">
            ${TABS.map((tab) => `<button class="settings-tab${tab.id === this.activeTab ? " is-active" : ""}" type="button" role="tab" aria-selected="${tab.id === this.activeTab}" data-action="settings-tab" data-tab="${tab.id}">${icon(tab.icon, 15)}<span>${tab.label}</span></button>`).join("")}
          </nav>
          <div class="settings-content" id="settings-content" role="tabpanel">${content}</div>
          <footer class="settings-footer">
            <span class="settings-footer-note">As alterações são salvas neste dispositivo.</span>
            <div class="settings-footer-actions">
              <button class="button button-small" type="button" data-action="cancel-settings">Cancelar</button>
              <button class="button button-primary button-small" type="button" data-action="save-settings">${icon("check", 15)}Salvar alterações</button>
            </div>
          </footer>
        </section>
      </div>
    `;
    const nextOverlay = this.root.querySelector(".settings-overlay");
    if (nextOverlay) nextOverlay.hidden = !shouldRemainOpen;
  }

  renderKeysTab() {
    return `
      <div class="settings-section-intro">
        <h3 class="settings-section-title">Chaves protegidas no servidor</h3>
        <p class="settings-section-copy">O cadastro é aberto e qualquer pessoa pode criar uma conta. As chaves dos provedores nunca são digitadas nem salvas neste navegador; configure cada secret separadamente no painel do Supabase em <strong>Edge Functions → Secrets</strong>. Para Groq, cada slot contém uma chave e o proxy alterna em respostas HTTP 429 por limite ou cota.</p>
      </div>
      <div class="settings-notice">${icon("lock", 15)}<span>O proxy exige uma sessão Supabase válida, mas não limita o acesso por lista de e-mails. Nunca coloque valores de chaves no código, em tabelas públicas ou no chat.</span></div>
      <div class="settings-key-list">
        ${KEY_ITEMS.map((item) => `
          <section class="settings-key-card" aria-label="Secret de ${escapeHtml(item.label)}">
            <span class="settings-provider-mark" aria-hidden="true">${escapeHtml(item.mark)}</span>
            <div class="settings-key-main">
              <div class="settings-key-heading"><span class="settings-key-title">${escapeHtml(item.label)}</span><code class="settings-key-ref">${item.keyRef}</code></div>
              <div class="settings-secret-control">
                <code class="settings-secret-name">${escapeHtml(secretNameFor(item))}</code>
                <button class="button settings-key-test" type="button" data-action="test-provider" data-provider="${item.provider}" data-key-ref="${item.keyRef}">Testar conexão</button>
              </div>
              <div class="settings-test-status" id="test-status-${item.keyRef}" role="status"></div>
            </div>
          </section>
        `).join("")}
      </div>
    `;
  }

  renderModelsTab() {
    const existing = this.editingId === null ? null : this.draftRegistry.models.find((model) => model.id === this.editingId);
    const model = existing ?? {
      id: "",
      name: "",
      provider: "openai",
      modelId: "",
      endpoint: "https://api.openai.com/v1/chat/completions",
      apiKeyRef: "key_openai",
      badge: "",
      systemPrompt: "",
      temperature: 0.7,
      maxTokens: 4096,
      supportsStream: true,
      enabled: true,
    };
    const form = this.editingId !== null ? this.renderModelForm(model, Boolean(existing)) : "";
    const modelCards = this.draftRegistry.models.map((item) => this.renderModelCard(item)).join("");

    return `
      <div class="settings-section-intro">
        <h3 class="settings-section-title">Catálogo de modelos</h3>
        <p class="settings-section-copy">Ative os modelos disponíveis, defina o padrão ou cadastre um modelo. O endpoint é selecionado pelo adapter seguro do provedor e cada modelo aponta para o secret correspondente no servidor.</p>
      </div>
      <div class="settings-form-top" style="margin: 0 0 13px;">
        <span class="settings-field-label">${this.draftRegistry.models.length} modelo(s) cadastrado(s)</span>
        <button class="button button-small" type="button" data-action="add-model">${icon("plus", 15)}Adicionar modelo</button>
      </div>
      ${this.modelFeedback ? `<div class="settings-notice" role="status">${icon("info", 15)}<span>${escapeHtml(this.modelFeedback)}</span></div>` : ""}
      ${form}
      <div class="settings-model-list" style="margin-top: 12px;">
        ${modelCards || `<div class="settings-empty">Nenhum modelo foi cadastrado.</div>`}
      </div>
    `;
  }

  renderModelCard(model) {
    const providerName = PROVIDER_DEFINITIONS[model.provider]?.label ?? model.provider;
    const isDefault = model.id === this.draftRegistry.defaultModelId;
    return `
      <article class="settings-model-card">
        <div class="settings-model-card-main">
          <div class="settings-model-topline"><span class="settings-model-name">${escapeHtml(model.name)}</span>${isDefault ? `<span class="settings-model-default">${icon("check", 12)}Padrão</span>` : ""}</div>
          <div class="settings-model-meta">
            <span class="settings-model-tag">${escapeHtml(providerName)}</span>
            <span class="settings-model-tag">${escapeHtml(model.badge || "Sem badge")}</span>
            <code class="settings-model-id">${escapeHtml(model.modelId)}</code>
          </div>
        </div>
        <div class="settings-model-actions">
          <label class="switch-control" title="${model.enabled ? "Desativar" : "Ativar"} ${escapeHtml(model.name)}">
            <input type="checkbox" data-model-enabled="${escapeHtml(model.id)}" aria-label="Ativar modelo ${escapeHtml(model.name)}"${model.enabled ? " checked" : ""} />
            <span class="switch-track"></span>
          </label>
          ${!isDefault ? `<button class="button button-small" type="button" data-action="set-default-model" data-id="${escapeHtml(model.id)}"${model.enabled ? "" : " disabled"}>Tornar padrão</button>` : ""}
          <button class="icon-button" type="button" data-action="edit-model" data-id="${escapeHtml(model.id)}" aria-label="Editar modelo ${escapeHtml(model.name)}" title="Editar">${icon("edit", 16)}</button>
          <button class="icon-button" type="button" data-action="delete-model" data-id="${escapeHtml(model.id)}" aria-label="Excluir modelo ${escapeHtml(model.name)}" title="Excluir">${icon("trash", 16)}</button>
        </div>
      </article>
    `;
  }

  renderModelForm(model, isEditing) {
    return `
      <form class="settings-model-form" data-model-form novalidate>
        <div class="settings-form-top"><h4 class="settings-form-title">${isEditing ? "Editar modelo" : "Novo modelo"}</h4><button class="icon-button" type="button" data-action="cancel-model-form" aria-label="Fechar formulário">${icon("close", 17)}</button></div>
        ${textField("id", "ID interno", model.id, { required: true, placeholder: "meu-modelo", readonly: isEditing, help: "Identificador estável usado para associar o modelo às conversas." })}
        ${textField("name", "Nome exibido", model.name, { required: true, placeholder: "Meu modelo" })}
        <div class="settings-field"><label for="model-provider">Provedor</label><select id="model-provider" name="provider" data-model-provider required>${providerOptions(model.provider)}</select></div>
        ${textField("modelId", "ID do modelo no provedor", model.modelId, { required: true, placeholder: "ex.: modelo-versao" })}
        ${textField("endpoint", "Endpoint do adapter", adapterEndpoint(model.provider, model.modelId, model.supportsStream), { type: "url", required: true, readonly: true, help: "Gerenciado pelo Bloudia para manter as chamadas no endpoint oficial do provedor." })}
        <div class="settings-field"><label for="model-apiKeyRef">Secret do servidor vinculado</label><select id="model-apiKeyRef" name="apiKeyRef" required>${keyRefOptions(model.apiKeyRef, model.provider)}</select><small>Para Groq, este é o primeiro slot tentado; se receber HTTP 429 por limite ou cota, o proxy tenta os outros slots Groq configurados.</small></div>
        ${textField("badge", "Badge curto", model.badge, { placeholder: "Equilibrado" })}
        ${textField("temperature", "Temperatura", model.temperature, { type: "number", min: 0, max: 2, step: 0.1, required: true })}
        ${textField("maxTokens", "Máximo de tokens", model.maxTokens, { type: "number", min: 1, max: 32000, step: 1, required: true })}
        <div class="settings-field full-width"><label for="model-systemPrompt">System prompt do modelo</label><textarea id="model-systemPrompt" name="systemPrompt" placeholder="Instruções específicas para este modelo">${escapeHtml(model.systemPrompt)}</textarea></div>
        <div class="settings-form-checks">
          <label class="settings-check-label"><input type="checkbox" name="supportsStream"${model.supportsStream ? " checked" : ""} /> Suporta streaming</label>
          <label class="settings-check-label"><input type="checkbox" name="enabled"${model.enabled ? " checked" : ""} /> Modelo ativo</label>
        </div>
        <div class="settings-form-actions">
          <button class="button button-small" type="button" data-action="cancel-model-form">Cancelar</button>
          <button class="button button-primary button-small" type="submit">${icon("check", 14)}${isEditing ? "Salvar modelo" : "Adicionar modelo"}</button>
        </div>
      </form>
    `;
  }

  renderBehaviorTab() {
    const settings = this.draftSettings;
    return `
      <div class="settings-section-intro">
        <h3 class="settings-section-title">Seu jeito de conversar</h3>
        <p class="settings-section-copy">Defina instruções globais, o comportamento de temperatura e a aparência do aplicativo. O system prompt do modelo continua sendo aplicado junto com as instruções globais.</p>
      </div>
      <div class="settings-behavior-grid">
        <div class="settings-field full-width">
          <label for="global-system-prompt">System prompt global</label>
          <textarea class="textarea-large" id="global-system-prompt" data-setting="systemPrompt" placeholder="Ex.: Responda em português, com clareza e sem rodeios.">${escapeHtml(settings.systemPrompt)}</textarea>
          <small>Este texto é combinado com o system prompt configurado em cada modelo.</small>
        </div>
        <div class="settings-field full-width">
          <label for="global-temperature">Temperatura padrão</label>
          <div class="settings-range-row"><input id="global-temperature" type="range" min="0" max="2" step="0.1" value="${Number(settings.temperature).toFixed(1)}" data-setting="temperature" /><output class="settings-range-value" id="temperature-output">${Number(settings.temperature).toFixed(1)}</output></div>
          <small>Valores menores tendem a respostas mais previsíveis; valores maiores favorecem variedade.</small>
        </div>
        <div class="settings-behavior-option">
          <div class="settings-option-copy"><div class="settings-option-title">Aplicar em todos os modelos</div><div class="settings-option-description">Quando desligado, cada modelo usa sua própria temperatura.</div></div>
          <label class="switch-control"><input type="checkbox" data-setting="useGlobalTemperature" aria-label="Aplicar temperatura global em todos os modelos"${settings.useGlobalTemperature ? " checked" : ""} /><span class="switch-track"></span></label>
        </div>
        <div class="settings-field full-width">
          <span class="settings-field-label">Aparência</span>
          <div class="theme-options" role="group" aria-label="Tema do aplicativo">
            <button class="theme-option${settings.theme === "dark" ? " is-selected" : ""}" type="button" data-action="theme-choice" data-theme="dark" aria-pressed="${settings.theme === "dark"}">${icon("moon", 18)}<span>Dark mode</span></button>
            <button class="theme-option${settings.theme === "light" ? " is-selected" : ""}" type="button" data-action="theme-choice" data-theme="light" aria-pressed="${settings.theme === "light"}">${icon("sun", 18)}<span>Light mode</span></button>
          </div>
        </div>
      </div>
    `;
  }

  handleClick(event) {
    const target = event.target.closest("[data-action]");
    if (!target) {
      if (event.target.classList.contains("settings-overlay")) this.close();
      return;
    }

    const { action, tab, id, provider, keyRef } = target.dataset;
    if (action === "close-settings" || action === "cancel-settings") {
      this.close();
      return;
    }
    if (action === "save-settings") {
      this.saveAll();
      return;
    }
    if (action === "settings-tab") {
      this.activeTab = tab;
      this.render();
      this.root.querySelector("[role='tabpanel']")?.focus?.({ preventScroll: true });
      return;
    }
    if (action === "add-model") {
      this.editingId = "";
      this.modelFeedback = "";
      this.render();
      this.root.querySelector("#model-id")?.focus({ preventScroll: true });
      return;
    }
    if (action === "edit-model") {
      this.editingId = id;
      this.modelFeedback = "";
      this.render();
      this.root.querySelector("#model-name")?.focus({ preventScroll: true });
      return;
    }
    if (action === "cancel-model-form") {
      this.editingId = null;
      this.modelFeedback = "";
      this.render();
      return;
    }
    if (action === "set-default-model") {
      const model = this.draftRegistry.models.find((item) => item.id === id);
      if (model?.enabled) {
        this.draftRegistry.defaultModelId = model.id;
        this.render();
      }
      return;
    }
    if (action === "delete-model") {
      const model = this.draftRegistry.models.find((item) => item.id === id);
      if (!model) return;
      if (!window.confirm(`Excluir o modelo “${model.name}”? As conversas existentes permanecem salvas.`)) return;
      if (this.draftRegistry.models.length === 1) {
        this.modelFeedback = "O catálogo precisa manter ao menos um modelo. Cadastre outro antes de excluir este.";
        this.render();
        return;
      }
      this.draftRegistry.models = this.draftRegistry.models.filter((item) => item.id !== id);
      if (this.draftRegistry.defaultModelId === id) {
        this.draftRegistry.defaultModelId = this.draftRegistry.models.find((item) => item.enabled)?.id ?? this.draftRegistry.models[0].id;
      }
      this.render();
      return;
    }
    if (action === "theme-choice") {
      this.draftSettings.theme = target.dataset.theme === "light" ? "light" : "dark";
      this.handlers.onPreviewTheme?.(this.draftSettings.theme);
      this.render();
      return;
    }
    if (action === "test-provider") {
      this.testProvider(provider, keyRef, target);
    }
  }

  handleInput(event) {
    const target = event.target;
    if (target.dataset.setting === "systemPrompt") this.draftSettings.systemPrompt = target.value;
    if (target.dataset.setting === "temperature") {
      this.draftSettings.temperature = Number(target.value);
      const output = this.root.querySelector("#temperature-output");
      if (output) output.value = Number(target.value).toFixed(1);
      if (output) output.textContent = Number(target.value).toFixed(1);
    }
    if (target.name === "modelId") this.syncAdapterEndpoint(target.closest("[data-model-form]"));
  }

  syncAdapterEndpoint(form) {
    if (!form) return;
    const provider = form.elements.namedItem("provider")?.value ?? "";
    const modelId = form.elements.namedItem("modelId")?.value ?? "";
    const supportsStream = Boolean(form.elements.namedItem("supportsStream")?.checked);
    const endpoint = form.elements.namedItem("endpoint");
    if (endpoint) endpoint.value = adapterEndpoint(provider, modelId, supportsStream);
  }

  handleChange(event) {
    const target = event.target;
    if (target.dataset.setting === "useGlobalTemperature") this.draftSettings.useGlobalTemperature = target.checked;
    if (target.dataset.setting === "temperature") this.draftSettings.temperature = Number(target.value);
    if (target.matches("[data-model-enabled]")) {
      const id = target.dataset.modelEnabled;
      const model = this.draftRegistry.models.find((item) => item.id === id);
      if (!model) return;
      if (model.enabled && this.draftRegistry.models.filter((item) => item.enabled).length === 1) {
        target.checked = true;
        this.modelFeedback = "Mantenha ao menos um modelo ativo para continuar conversando.";
        this.render();
        return;
      }
      model.enabled = target.checked;
      if (!model.enabled && this.draftRegistry.defaultModelId === model.id) {
        this.draftRegistry.defaultModelId = this.draftRegistry.models.find((item) => item.enabled)?.id ?? model.id;
      }
      this.modelFeedback = "";
      this.render();
      return;
    }
    if (target.matches("[data-model-provider]")) {
      const keyRef = PROVIDER_DEFINITIONS[target.value]?.keyRef;
      const form = target.closest("[data-model-form]");
      const keySelect = form?.elements.namedItem("apiKeyRef");
      if (keySelect && keyRef) {
        keySelect.innerHTML = keyRefOptions(keyRef, target.value);
        keySelect.value = keyRef;
      }
      this.syncAdapterEndpoint(form);
    }
    if (target.name === "supportsStream") this.syncAdapterEndpoint(target.closest("[data-model-form]"));
  }

  handleSubmit(event) {
    const form = event.target.closest("[data-model-form]");
    if (!form) return;
    event.preventDefault();
    this.saveModelForm(form);
  }

  handleKeydown(event) {
    if (event.key === "Escape" && !this.root.querySelector(".settings-overlay")?.hidden) {
      event.preventDefault();
      this.close();
    }
  }

  saveModelForm(form) {
    if (!form.reportValidity()) return false;
    const data = new FormData(form);
    const model = {
      id: String(data.get("id") ?? "").trim(),
      name: String(data.get("name") ?? "").trim(),
      provider: String(data.get("provider") ?? "openai"),
      modelId: String(data.get("modelId") ?? "").trim(),
      endpoint: String(data.get("endpoint") ?? "").trim(),
      apiKeyRef: String(data.get("apiKeyRef") ?? "key_openai"),
      badge: String(data.get("badge") ?? "").trim(),
      systemPrompt: String(data.get("systemPrompt") ?? ""),
      temperature: Math.min(2, Math.max(0, Number(data.get("temperature")))),
      maxTokens: Math.round(Math.min(32000, Math.max(1, Number(data.get("maxTokens"))))),
      supportsStream: form.elements.namedItem("supportsStream").checked,
      enabled: form.elements.namedItem("enabled").checked,
    };

    const duplicate = this.draftRegistry.models.some((item) => item.id === model.id && item.id !== this.editingId);
    if (duplicate) {
      this.modelFeedback = "Já existe um modelo com esse ID interno. Escolha outro ID.";
      this.render();
      return false;
    }
    if (!PROVIDER_DEFINITIONS[model.provider]) {
      this.modelFeedback = "Selecione um provedor válido.";
      this.render();
      return false;
    }

    const existingIndex = this.draftRegistry.models.findIndex((item) => item.id === this.editingId);
    if (existingIndex >= 0) {
      this.draftRegistry.models[existingIndex] = model;
      if (this.draftRegistry.defaultModelId === this.editingId && !model.enabled) {
        this.draftRegistry.defaultModelId = this.draftRegistry.models.find((item) => item.enabled && item.id !== model.id)?.id ?? model.id;
      }
    } else {
      if (!this.editingId) model.id = model.id || makeId("model");
      this.draftRegistry.models.push(model);
      if (this.draftRegistry.models.length === 1 || (!this.draftRegistry.defaultModelId && model.enabled)) {
        this.draftRegistry.defaultModelId = model.id;
      }
    }
    this.editingId = null;
    this.modelFeedback = "";
    this.render();
    return true;
  }

  async testProvider(provider, keyRef, button) {
    const definition = PROVIDER_DEFINITIONS[provider];
    if (!definition || !keyRef) return;
    const status = this.root.querySelector(`#test-status-${keyRef}`);
    const model = this.draftRegistry.models.find((item) => item.provider === provider) ?? getInitialRegistry().models.find((item) => item.provider === provider);
    if (!model) {
      if (status) {
        status.className = "settings-test-status is-error";
        status.textContent = "Cadastre um modelo para este provedor antes de testar.";
      }
      return;
    }

    const originalLabel = button.textContent;
    button.disabled = true;
    button.textContent = "Testando…";
    if (status) {
      status.className = "settings-test-status";
      status.textContent = "Verificando o secret no Supabase e enviando uma chamada curta…";
    }
    try {
      await this.handlers.onTestConnection?.({ provider, model: { ...model, apiKeyRef: keyRef } });
      if (status) {
        status.className = "settings-test-status is-success";
        status.textContent = "Conexão confirmada. O secret do servidor e o endpoint responderam.";
      }
    } catch (error) {
      if (status) {
        status.className = "settings-test-status is-error";
        status.textContent = error?.message ?? "Não foi possível testar a conexão.";
      }
    } finally {
      button.disabled = false;
      button.textContent = originalLabel;
    }
  }

  saveAll() {
    const modelForm = this.root.querySelector("[data-model-form]");
    if (modelForm && !this.saveModelForm(modelForm)) return;
    this.handlers.onSave?.({ registry: this.draftRegistry, settings: this.draftSettings });
    this.close({ restoreTheme: false, saved: true });
  }
}
