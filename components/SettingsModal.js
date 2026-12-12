import { escapeHtml, icon } from "../utils/dom.js";
import { normalizeIntegrationConnections } from "../services/integrationStatus.js";

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function formatTemperature(value) {
  return Number(value ?? 0.7).toFixed(1);
}

function renderIntegrationCard(provider, label, connection, { canManage, loading }) {
  const connected = Boolean(connection?.connected);
  const accountLabel = typeof connection?.accountLabel === "string" ? connection.accountLabel : "";
  const status = loading
    ? "Verificando conexão…"
    : connected
      ? `Conectado${accountLabel ? ` como ${escapeHtml(accountLabel)}` : ""}`
      : "Não conectado";
  const buttonLabel = loading ? "Aguarde" : connected ? "Reconectar" : "Conectar";
  return `
    <article class="integration-card">
      <div class="integration-card-copy">
        <span class="integration-card-title">${label}</span>
        <span class="integration-card-status${connected ? " is-connected" : ""}" role="status">${status}</span>
      </div>
      <div class="integration-card-actions">
        <button class="button button-small${connected ? "" : " button-primary"}" type="button" data-action="connect-integration" data-provider="${provider}" ${!canManage || loading ? "disabled" : ""}>${buttonLabel}</button>
        ${connected ? `<button class="integration-disconnect" type="button" data-action="disconnect-integration" data-provider="${provider}" ${!canManage || loading ? "disabled" : ""}>Desconectar</button>` : ""}
      </div>
    </article>
  `;
}

export class SettingsModal {
  constructor(root, {
    onSave,
    onClose,
    onPreviewTheme,
    onPreviewDeviceMode,
    onClearHistory,
    onLoadIntegrations,
    onConnectIntegration,
    onDisconnectIntegration,
  }) {
    this.root = root;
    this.handlers = {
      onSave,
      onClose,
      onPreviewTheme,
      onPreviewDeviceMode,
      onClearHistory,
      onLoadIntegrations,
      onConnectIntegration,
      onDisconnectIntegration,
    };
    this.root.className = "settings-root";
    this.previousFocus = null;
    this.integrations = { gmail: null, github: null };
    this.integrationsLoading = false;
    this.integrationsError = "";
    this.canManageIntegrations = false;
    this.root.addEventListener("click", (event) => this.handleClick(event));
    this.root.addEventListener("input", (event) => this.handleInput(event));
    this.root.addEventListener("keydown", (event) => this.handleKeydown(event));
  }

  open({ settings, canManageIntegrations = false }) {
    this.previousFocus = document.activeElement;
    this.draftSettings = clone(settings);
    this.originalTheme = settings.theme;
    this.originalDeviceMode = settings.deviceMode === "mobile" ? "mobile" : "auto";
    this.canManageIntegrations = Boolean(canManageIntegrations);
    this.integrationsError = "";
    this.integrationsLoading = this.canManageIntegrations;
    if (!this.canManageIntegrations) this.integrations = { gmail: null, github: null };
    this.render();
    if (this.canManageIntegrations) void this.loadIntegrations();
    this.root.querySelector(".settings-overlay").hidden = false;
    document.body.classList.add("modal-open");
    requestAnimationFrame(() => this.root.querySelector("[data-action='close-settings']")?.focus({ preventScroll: true }));
  }

  setIntegrations(connections = {}) {
    this.integrations = normalizeIntegrationConnections(connections);
    this.renderIfOpen();
  }

  renderIfOpen() {
    if (this.root.querySelector(".settings-overlay") && !this.root.querySelector(".settings-overlay").hidden) this.render();
  }

  async loadIntegrations() {
    if (!this.canManageIntegrations || typeof this.handlers.onLoadIntegrations !== "function") return;
    this.integrationsLoading = true;
    this.integrationsError = "";
    this.renderIfOpen();
    try {
      const result = await this.handlers.onLoadIntegrations();
      this.integrations = normalizeIntegrationConnections(result?.connections);
    } catch (error) {
      this.integrationsError = error instanceof Error ? error.message : "Não foi possível carregar as conexões.";
    } finally {
      this.integrationsLoading = false;
      this.renderIfOpen();
    }
  }

  async connectIntegration(provider) {
    if (!this.canManageIntegrations || typeof this.handlers.onConnectIntegration !== "function") return;
    this.integrationsError = "";
    this.integrationsLoading = true;
    this.renderIfOpen();
    try {
      await this.handlers.onConnectIntegration(provider);
    } catch (error) {
      this.integrationsError = error instanceof Error ? error.message : "Não foi possível iniciar a conexão.";
    } finally {
      this.integrationsLoading = false;
      this.renderIfOpen();
    }
  }

  async disconnectIntegration(provider) {
    if (!this.canManageIntegrations || typeof this.handlers.onDisconnectIntegration !== "function") return;
    const label = provider === "gmail" ? "Gmail" : "GitHub";
    if (!window.confirm(`Desconectar ${label} do Bloudia?`)) return;
    this.integrationsError = "";
    this.integrationsLoading = true;
    this.renderIfOpen();
    try {
      const result = await this.handlers.onDisconnectIntegration(provider);
      this.integrations = normalizeIntegrationConnections(result?.connections);
    } catch (error) {
      this.integrationsError = error instanceof Error ? error.message : "Não foi possível desconectar o app.";
    } finally {
      this.integrationsLoading = false;
      this.renderIfOpen();
    }
  }

  close({ restoreTheme = true, saved = false } = {}) {
    const overlay = this.root.querySelector(".settings-overlay");
    if (overlay) overlay.hidden = true;
    document.body.classList.remove("modal-open");
    if (restoreTheme && !saved) this.handlers.onPreviewTheme?.(this.originalTheme ?? "dark");
    if (!saved) this.handlers.onPreviewDeviceMode?.(this.originalDeviceMode ?? "auto");
    this.handlers.onClose?.({ saved });
    this.previousFocus?.focus?.({ preventScroll: true });
  }

  render() {
    const currentOverlay = this.root.querySelector(".settings-overlay");
    const shouldRemainOpen = Boolean(currentOverlay && !currentOverlay.hidden);
    const settings = this.draftSettings;
    const temperature = formatTemperature(settings.temperature);
    const integrationsNotice = this.integrationsError
      ? `<p class="integration-error" role="alert">${escapeHtml(this.integrationsError)}</p>`
      : !this.canManageIntegrations
        ? `<p class="settings-section-copy">Entre na sua conta para conectar apps.</p>`
        : "";

    this.root.innerHTML = `
      <div class="settings-overlay" hidden>
        <section class="settings-dialog" role="dialog" aria-modal="true" aria-labelledby="settings-title">
          <header class="settings-header">
            <h2 class="settings-heading" id="settings-title">Configurações</h2>
            <button class="icon-button close-button" type="button" data-action="close-settings" aria-label="Fechar configurações">${icon("close", 19)}</button>
          </header>
          <div class="settings-content" id="settings-content" role="region" aria-label="Preferências do Bloudia">
            <section class="settings-section" aria-labelledby="personality-title">
              <div class="settings-section-intro">
                <h3 class="settings-section-title" id="personality-title">Personalidade</h3>
                <p class="settings-section-copy">Dê um tom próprio às conversas.</p>
              </div>
              <div class="settings-field">
                <label for="settings-instructions">Instruções</label>
                <textarea class="textarea-large" id="settings-instructions" maxlength="10000" data-setting="systemPrompt" placeholder="Ex.: Seja direto, acolhedor e use exemplos simples.">${escapeHtml(settings.systemPrompt)}</textarea>
              </div>
            </section>

            <section class="settings-section" aria-labelledby="creativity-title">
              <div class="settings-section-intro">
                <h3 class="settings-section-title" id="creativity-title">Criatividade</h3>
                <p class="settings-section-copy">Escolha entre respostas mais precisas ou mais imaginativas.</p>
              </div>
              <div class="settings-range-row settings-creativity-row">
                <span class="settings-range-caption">Precisa</span>
                <input id="settings-temperature" type="range" min="0" max="2" step="0.1" value="${temperature}" data-setting="temperature" aria-label="Nível de criatividade" />
                <output class="settings-range-value" id="settings-temperature-output" for="settings-temperature">${temperature}</output>
                <span class="settings-range-caption">Criativa</span>
              </div>
            </section>

            <section class="settings-section integrations-section" aria-labelledby="integrations-title">
              <div class="settings-section-intro">
                <h3 class="settings-section-title" id="integrations-title">Apps conectados</h3>
                <p class="settings-section-copy">Conecte suas contas para o agente consultar informações. Ele pedirá sua aprovação antes de enviar ou alterar algo.</p>
              </div>
              <div class="integration-list">
                ${renderIntegrationCard("gmail", "Gmail", this.integrations.gmail, { canManage: this.canManageIntegrations, loading: this.integrationsLoading })}
                ${renderIntegrationCard("github", "GitHub", this.integrations.github, { canManage: this.canManageIntegrations, loading: this.integrationsLoading })}
              </div>
              ${integrationsNotice}
            </section>

            <section class="settings-section settings-history-section" aria-labelledby="history-title">
              <div class="settings-history-copy">
                <h3 class="settings-section-title" id="history-title">Histórico</h3>
                <p class="settings-section-copy">Apague todas as conversas deste dispositivo.</p>
              </div>
              <button class="settings-clear-history" type="button" data-action="clear-history">${icon("trash", 16)}<span>Limpar histórico</span></button>
            </section>

            <section class="settings-section settings-appearance-section" aria-labelledby="appearance-title">
              <div class="settings-section-intro">
                <h3 class="settings-section-title" id="appearance-title">Tema</h3>
              </div>
              <div class="theme-options" role="group" aria-label="Tema do aplicativo">
                <button class="theme-option${settings.theme === "dark" ? " is-selected" : ""}" type="button" data-action="theme-choice" data-theme="dark" aria-pressed="${settings.theme === "dark"}">Escuro</button>
                <button class="theme-option${settings.theme === "light" ? " is-selected" : ""}" type="button" data-action="theme-choice" data-theme="light" aria-pressed="${settings.theme === "light"}">Claro</button>
              </div>
            </section>

            <section class="settings-section settings-device-section" aria-labelledby="device-mode-title">
              <div class="settings-section-intro">
                <h3 class="settings-section-title" id="device-mode-title">Apresentação</h3>
                <p class="settings-section-copy">Automática se adapta à tela. Se o celular abrir em modo computador, escolha Celular.</p>
              </div>
              <div class="theme-options" role="group" aria-label="Modo de apresentação">
                <button class="theme-option${settings.deviceMode !== "mobile" ? " is-selected" : ""}" type="button" data-action="device-mode-choice" data-mode="auto" aria-pressed="${settings.deviceMode !== "mobile"}">Automática</button>
                <button class="theme-option${settings.deviceMode === "mobile" ? " is-selected" : ""}" type="button" data-action="device-mode-choice" data-mode="mobile" aria-pressed="${settings.deviceMode === "mobile"}">Celular</button>
              </div>
            </section>
          </div>
          <footer class="settings-footer">
            <div class="settings-footer-actions">
              <button class="button button-small" type="button" data-action="cancel-settings">Cancelar</button>
              <button class="button button-primary button-small" type="button" data-action="save-settings">Salvar</button>
            </div>
          </footer>
        </section>
      </div>
    `;
    const nextOverlay = this.root.querySelector(".settings-overlay");
    if (nextOverlay) nextOverlay.hidden = !shouldRemainOpen;
  }

  handleClick(event) {
    const target = event.target.closest("[data-action]");
    if (!target) {
      if (event.target.classList.contains("settings-overlay")) this.close();
      return;
    }

    const { action } = target.dataset;
    if (action === "close-settings" || action === "cancel-settings") {
      this.close();
      return;
    }
    if (action === "save-settings") {
      this.saveAll();
      return;
    }
    if (action === "clear-history") {
      if (window.confirm("Apagar todas as conversas? Esta ação não pode ser desfeita.")) {
        this.handlers.onClearHistory?.();
      }
      return;
    }
    if (action === "connect-integration") {
      const provider = target.dataset.provider;
      if (provider === "gmail" || provider === "github") void this.connectIntegration(provider);
      return;
    }
    if (action === "disconnect-integration") {
      const provider = target.dataset.provider;
      if (provider === "gmail" || provider === "github") void this.disconnectIntegration(provider);
      return;
    }
    if (action === "theme-choice") {
      this.draftSettings.theme = target.dataset.theme === "light" ? "light" : "dark";
      this.handlers.onPreviewTheme?.(this.draftSettings.theme);
      this.render();
      this.root.querySelector(`[data-theme="${this.draftSettings.theme}"]`)?.focus({ preventScroll: true });
      return;
    }
    if (action === "device-mode-choice") {
      this.draftSettings.deviceMode = target.dataset.mode === "mobile" ? "mobile" : "auto";
      this.handlers.onPreviewDeviceMode?.(this.draftSettings.deviceMode);
      this.render();
      this.root.querySelector(`[data-mode="${this.draftSettings.deviceMode}"]`)?.focus({ preventScroll: true });
    }
  }

  handleInput(event) {
    const target = event.target;
    if (target.dataset.setting === "systemPrompt") {
      this.draftSettings.systemPrompt = target.value.slice(0, 10000);
    }
    if (target.dataset.setting === "temperature") {
      this.draftSettings.temperature = Number(target.value);
      const output = this.root.querySelector("#settings-temperature-output");
      if (output) {
        output.value = formatTemperature(target.value);
        output.textContent = formatTemperature(target.value);
      }
    }
  }

  handleKeydown(event) {
    if (event.key === "Escape" && !this.root.querySelector(".settings-overlay")?.hidden) {
      event.preventDefault();
      this.close();
    }
  }

  saveAll() {
    this.handlers.onSave?.({ settings: this.draftSettings });
    this.close({ restoreTheme: false, saved: true });
  }
}
