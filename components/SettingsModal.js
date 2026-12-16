import { normalizeIntegrationConnections } from "../services/integrationStatus.js";
import { escapeHtml, icon } from "../utils/dom.js";

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function formatTemperature(value) {
  return Number(value ?? 0.7).toFixed(1);
}

const SETTINGS_ITEMS = [
  { id: "general", label: "Geral", icon: "settings" },
  { id: "integrations", label: "Conectores", icon: "link" },
  { id: "appearance", label: "Aparência", icon: "palette" },
  { id: "notifications", label: "Notificações", icon: "bell" },
  { id: "profile", label: "Perfil", icon: "user" },
];

const COMING_SOON = new Set(["notifications"]);

export class SettingsModal {
  constructor(root, {
    onSave,
    onClose,
    onPreviewTheme,
    onPreviewDeviceMode,
    onClearHistory,
    onOpenConnectors,
    onOpenProfile,
    onLoadIntegrations,
    onConnectIntegration,
    onDisconnectIntegration,
  }) {
    this.root = root;
    this.handlers = {
      onSave, onClose, onPreviewTheme, onPreviewDeviceMode,
      onClearHistory, onOpenConnectors, onOpenProfile,
      onLoadIntegrations, onConnectIntegration, onDisconnectIntegration,
    };
    this.root.className = "settings-root";
    this.previousFocus = null;
    this.root.addEventListener("click", (event) => this.handleClick(event));
    this.root.addEventListener("input", (event) => this.handleInput(event));
    this.root.addEventListener("keydown", (event) => this.handleKeydown(event));
  }

  open({ settings, hasAccount = false, profile = null }) {
    this.previousFocus = document.activeElement;
    this.draftSettings = clone(settings);
    this.hasAccount = Boolean(hasAccount);
    this.profile = profile;
    this.connections = normalizeIntegrationConnections();
    this.integrationsLoading = false;
    this.integrationsError = "";
    this.activeCategory = "home";
    this.originalTheme = settings.theme;
    this.originalDeviceMode = settings.deviceMode === "mobile" ? "mobile" : "auto";
    this.render();
    this.root.querySelector(".settings-overlay").hidden = false;
    document.body.classList.add("modal-open");
    if (this.activeCategory === "integrations") void this.loadSettingsIntegrations();
    requestAnimationFrame(() => this.root.querySelector("[data-action='close-settings']")?.focus({ preventScroll: true }));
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

  renderHome(settings) {
    const descriptions = {
      general: "Como o Bloudia responde e trabalha",
      integrations: "Serviços e contas conectadas",
      appearance: "Tema e adaptação da interface",
      notifications: "Avisos e atualizações",
      profile: "Seus dados e informações da conta",
    };
    return `
      <div class="settings-home" data-settings-page="home">
        <p class="settings-home-intro">Personalize sua experiência no Bloudia.</p>
        <nav class="settings-list" aria-label="Categorias de configuração">
          ${SETTINGS_ITEMS.map((item) => `
            <button class="settings-list-row" type="button" data-action="settings-category" data-category="${item.id}">
              <span class="settings-list-icon" aria-hidden="true">${icon(item.icon, 20)}</span>
              <span class="settings-list-text">
                <span class="settings-list-label">${item.label}</span>
                <span class="settings-list-description">${descriptions[item.id]}</span>
              </span>
              ${item.id === "appearance" ? `<span class="settings-list-value">${settings.theme === "light" ? "Claro" : "Escuro"}</span>` : ""}
              <span class="settings-list-arrow" aria-hidden="true">${icon("chevronRight", 17)}</span>
            </button>
          `).join("")}
        </nav>
      </div>
    `;
  }

  renderDetail(settings, temperature) {
    if (this.activeCategory === "general") {
      return `
        <div class="settings-detail-page" data-settings-page="general">
          <section class="settings-section">
            <div class="settings-section-intro">
              <h3 class="settings-section-title">Personalização</h3>
              <p class="settings-section-copy">Defina como o Bloudia deve responder nas conversas.</p>
            </div>
            <div class="settings-field">
              <label for="settings-instructions">Instruções personalizadas</label>
              <textarea class="textarea-large" id="settings-instructions" maxlength="10000" data-setting="systemPrompt" placeholder="Ex.: Seja direto, claro e use exemplos simples.">${escapeHtml(settings.systemPrompt)}</textarea>
            </div>
          </section>
          <section class="settings-section">
            <div class="settings-section-intro">
              <h3 class="settings-section-title">Criatividade</h3>
              <p class="settings-section-copy">Ajuste o equilíbrio entre respostas precisas e imaginativas.</p>
            </div>
            <div class="settings-range-row settings-creativity-row">
              <span class="settings-range-caption">Precisa</span>
              <input id="settings-temperature" type="range" min="0" max="2" step="0.1" value="${temperature}" data-setting="temperature" aria-label="Nível de criatividade" />
              <output class="settings-range-value" id="settings-temperature-output" for="settings-temperature">${temperature}</output>
              <span class="settings-range-caption">Criativa</span>
            </div>
          </section>
        </div>`;
    }
    if (this.activeCategory === "integrations") {
      const integrationRow = (provider, label, symbol) => {
        const connection = this.connections?.[provider];
        const connected = Boolean(connection?.connected);
        const account = typeof connection?.accountLabel === "string" ? connection.accountLabel : "";
        const status = this.integrationsLoading ? "Verificando conexão…" : connected ? `Conectado${account ? ` · ${escapeHtml(account)}` : ""}` : "Não conectado";
        return `
          <article class="settings-integration-row">
            <span class="settings-integration-symbol" aria-hidden="true">${icon(symbol, 21)}</span>
            <div class="settings-integration-info">
              <strong>${label}</strong>
              <span class="settings-integration-status${connected ? " is-connected" : ""}">${status}</span>
            </div>
            <div class="settings-integration-actions">
              <button class="button button-small${connected ? "" : " button-primary"}" type="button" data-action="settings-connect" data-provider="${provider}" ${!this.hasAccount || this.integrationsLoading ? "disabled" : ""}>${this.integrationsLoading ? "Aguarde" : connected ? "Reconectar" : "Conectar"}</button>
              ${connected ? `<button class="integration-disconnect" type="button" data-action="settings-disconnect" data-provider="${provider}" ${!this.hasAccount || this.integrationsLoading ? "disabled" : ""}>Desconectar</button>` : ""}
            </div>
          </article>`;
      };
      return `
        <div class="settings-detail-page" data-settings-page="integrations">
          <section class="settings-section settings-integrations-section">
            <div class="settings-section-intro">
              <h3 class="settings-section-title">Contas conectadas</h3>
              <p class="settings-section-copy">Conecte serviços para o Bloudia trabalhar com suas ferramentas.</p>
            </div>
            <div class="settings-integration-list">
              ${integrationRow("gmail", "Gmail", "mail")}
              ${integrationRow("github", "GitHub", "github")}
            </div>
            ${this.integrationsError ? `<p class="integration-error" role="alert">${escapeHtml(this.integrationsError)}</p>` : ""}
            ${!this.hasAccount ? '<p class="connectors-login-notice">Entre na sua conta do Bloudia para gerenciar conectores.</p>' : ""}
            <p class="settings-integration-note">O Bloudia só acessa suas contas com sua autorização. Ações externas exigem sua confirmação.</p>
          </section>
        </div>`;
    }
    if (this.activeCategory === "profile") {
      const user = this.profile?.user ?? {};
      const metadata = user.user_metadata ?? {};
      const name = String(metadata.display_name ?? metadata.full_name ?? metadata.name ?? "").trim();
      const email = String(user.email ?? "");
      const avatar = String(metadata.avatar_url ?? metadata.picture ?? "");
      const initials = (name || email || "B").split(/\\s+/).slice(0, 2).map((part) => Array.from(part)[0] ?? "").join("").toLocaleUpperCase("pt-BR");
      return `
        <div class="settings-detail-page" data-settings-page="profile">
          <section class="settings-section settings-profile-section">
            <div class="settings-profile-summary">
              <span class="settings-profile-avatar">${avatar ? `<img src="${escapeHtml(avatar)}" alt="" />` : escapeHtml(initials || "B")}</span>
              <div class="settings-profile-identity">
                <strong>${escapeHtml(name || "Seu perfil")}</strong>
                <span>${escapeHtml(email || "E-mail não disponível")}</span>
              </div>
            </div>
            <div class="settings-profile-fields">
              <div class="settings-profile-field"><span>Nome</span><strong>${escapeHtml(name || "Não informado")}</strong></div>
              <div class="settings-profile-field"><span>E-mail</span><strong>${escapeHtml(email || "Não informado")}</strong></div>
            </div>
            <button class="settings-profile-edit" type="button" data-action="open-profile" ${this.hasAccount ? "" : "disabled"}> ${icon("edit", 16)} Editar perfil</button>
            ${!this.hasAccount ? '<p class="connectors-login-notice">Entre na sua conta para editar seus dados.</p>' : ""}
          </section>
        </div>`;
    }
    if (this.activeCategory === "appearance") {
      return `
        <div class="settings-detail-page" data-settings-page="appearance">
          <section class="settings-section">
            <div class="settings-section-intro"><h3 class="settings-section-title">Tema</h3><p class="settings-section-copy">Escolha a aparência do aplicativo.</p></div>
            <div class="theme-options" role="group" aria-label="Tema do aplicativo">
              <button class="theme-option${settings.theme === "dark" ? " is-selected" : ""}" type="button" data-action="theme-choice" data-theme="dark" aria-pressed="${settings.theme === "dark"}">Escuro</button>
              <button class="theme-option${settings.theme === "light" ? " is-selected" : ""}" type="button" data-action="theme-choice" data-theme="light" aria-pressed="${settings.theme === "light"}">Claro</button>
            </div>
          </section>
          <section class="settings-section settings-device-section">
            <div class="settings-section-intro"><h3 class="settings-section-title">Apresentação</h3><p class="settings-section-copy">Automática se adapta à tela. Se necessário, escolha Celular.</p></div>
            <div class="theme-options" role="group" aria-label="Modo de apresentação">
              <button class="theme-option${settings.deviceMode !== "mobile" ? " is-selected" : ""}" type="button" data-action="device-mode-choice" data-mode="auto" aria-pressed="${settings.deviceMode !== "mobile"}">Automática</button>
              <button class="theme-option${settings.deviceMode === "mobile" ? " is-selected" : ""}" type="button" data-action="device-mode-choice" data-mode="mobile" aria-pressed="${settings.deviceMode === "mobile"}">Celular</button>
            </div>
          </section>
        </div>`;
    }
    if (this.activeCategory === "history") {
      return `
        <div class="settings-detail-page" data-settings-page="history">
          <section class="settings-section settings-history-section">
            <div class="settings-history-copy"><h3 class="settings-section-title">Histórico de conversas</h3><p class="settings-section-copy">Apague todas as conversas salvas neste dispositivo.</p></div>
            <button class="settings-clear-history" type="button" data-action="clear-history">${icon("trash", 16)}<span>Limpar histórico</span></button>
          </section>
        </div>`;
    }
    const labels = Object.fromEntries(SETTINGS_ITEMS.map((item) => [item.id, item.label]));
    return `
      <div class="settings-detail-page" data-settings-page="${this.activeCategory}">
        <section class="settings-section settings-coming-soon">
          <span class="settings-coming-icon">${icon(SETTINGS_ITEMS.find((item) => item.id === this.activeCategory)?.icon ?? "settings", 24)}</span>
          <h3 class="settings-section-title">${labels[this.activeCategory] ?? "Configuração"}</h3>
          <p class="settings-section-copy">${COMING_SOON.has(this.activeCategory) ? "Esta área ainda está sendo preparada e ficará disponível em uma atualização futura." : "Configuração selecionada."}</p>
          <span class="settings-coming-label">Em desenvolvimento</span>
        </section>
      </div>`;
  }

  render() {
    const currentOverlay = this.root.querySelector(".settings-overlay");
    const shouldRemainOpen = Boolean(currentOverlay && !currentOverlay.hidden);
    const settings = this.draftSettings;
    const temperature = formatTemperature(settings.temperature);
    const isHome = this.activeCategory === "home";
    const activeItem = SETTINGS_ITEMS.find((item) => item.id === this.activeCategory);
    this.root.innerHTML = `
      <div class="settings-overlay" hidden>
        <section class="settings-dialog" role="dialog" aria-modal="true" aria-labelledby="settings-title">
          <header class="settings-header">
            <div class="settings-title-wrap">
              ${isHome ? "" : `<button class="settings-back-button" type="button" data-action="settings-home" aria-label="Voltar às configurações">${icon("arrowLeft", 20)}</button>`}
              <h2 class="settings-heading" id="settings-title">${isHome ? "Configurações" : escapeHtml(activeItem?.label ?? "Configurações")}</h2>
            </div>
            <button class="icon-button close-button" type="button" data-action="close-settings" aria-label="Fechar configurações">${icon("close", 19)}</button>
          </header>
          <div class="settings-content" id="settings-content" role="region" aria-label="Configurações do Bloudia">
            ${isHome ? this.renderHome(settings) : this.renderDetail(settings, temperature)}
          </div>
          <footer class="settings-footer" ${isHome || !["general", "appearance"].includes(this.activeCategory) ? "hidden" : ""}>
            <div class="settings-footer-actions">
              <button class="button button-small" type="button" data-action="cancel-settings">Cancelar</button>
              <button class="button button-primary button-small" type="button" data-action="save-settings">Salvar</button>
            </div>
          </footer>
        </section>
      </div>`;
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
    if (action === "settings-category") {
      const category = target.dataset.category;
      if (!SETTINGS_ITEMS.some((item) => item.id === category)) return;
      this.activeCategory = category;
      this.render();
      if (category === "integrations") void this.loadSettingsIntegrations();
      return;
    }
    if (action === "settings-home") {
      this.activeCategory = "home";
      this.render();
      return;
    }
    if (action === "close-settings" || action === "cancel-settings") {
      this.close();
      return;
    }
    if (action === "save-settings") {
      this.saveAll();
      return;
    }
    if (action === "settings-connect" || action === "settings-disconnect") {
      void this.handleSettingsIntegration(action, target.dataset.provider);
      return;
    }
    if (action === "open-connectors" || action === "open-profile") {
      this.close();
      if (action === "open-connectors") this.handlers.onOpenConnectors?.();
      else if (this.hasAccount) this.handlers.onOpenProfile?.();
      return;
    }
    if (action === "clear-history") {
      if (window.confirm("Apagar todas as conversas? Esta ação não pode ser desfeita.")) {
        this.handlers.onClearHistory?.();
      }
      return;
    }
    if (action === "theme-choice") {
      this.draftSettings.theme = target.dataset.theme === "light" ? "light" : "dark";
      this.handlers.onPreviewTheme?.(this.draftSettings.theme);
      this.render();
      return;
    }
    if (action === "device-mode-choice") {
      this.draftSettings.deviceMode = target.dataset.mode === "mobile" ? "mobile" : "auto";
      this.handlers.onPreviewDeviceMode?.(this.draftSettings.deviceMode);
      this.render();
    }
  }

  async loadSettingsIntegrations() {
    if (!this.hasAccount || typeof this.handlers.onLoadIntegrations !== "function") return;
    this.integrationsLoading = true;
    this.integrationsError = "";
    this.render();
    try {
      const result = await this.handlers.onLoadIntegrations();
      this.connections = normalizeIntegrationConnections(result?.connections);
    } catch (error) {
      this.integrationsError = error instanceof Error ? error.message : "Não foi possível carregar os conectores.";
    } finally {
      this.integrationsLoading = false;
      if (this.activeCategory === "integrations") this.render();
    }
  }

  async handleSettingsIntegration(action, provider) {
    if (!this.hasAccount || this.integrationsLoading || !["gmail", "github"].includes(provider)) return;
    if (action === "settings-disconnect") {
      const label = provider === "gmail" ? "Gmail" : "GitHub";
      if (!window.confirm(`Desconectar ${label} do Bloudia?`)) return;
    }
    this.integrationsLoading = true;
    this.integrationsError = "";
    this.render();
    try {
      if (action === "settings-connect") {
        await this.handlers.onConnectIntegration?.(provider);
      } else {
        const result = await this.handlers.onDisconnectIntegration?.(provider);
        this.connections = normalizeIntegrationConnections(result?.connections);
      }
    } catch (error) {
      this.integrationsError = error instanceof Error ? error.message : "Não foi possível atualizar a conexão.";
    } finally {
      this.integrationsLoading = false;
      if (this.activeCategory === "integrations") this.render();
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
      if (this.activeCategory !== "home") {
        this.activeCategory = "home";
        this.render();
      } else {
        this.close();
      }
    }
  }

  saveAll() {
    this.handlers.onSave?.({ settings: this.draftSettings });
    this.close({ restoreTheme: false, saved: true });
  }
}
