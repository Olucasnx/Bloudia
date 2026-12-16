import { escapeHtml, icon } from "../utils/dom.js";

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function formatTemperature(value) {
  return Number(value ?? 0.7).toFixed(1);
}

const SETTINGS_ITEMS = [
  { id: "general", label: "Geral", icon: "settings" },
  { id: "notifications", label: "Notificações", icon: "bell" },
  { id: "account", label: "Conta", icon: "user" },
  { id: "usage", label: "Uso", icon: "gauge" },
  { id: "rewards", label: "Recompensas", icon: "gift" },
  { id: "integrations", label: "Integrações", icon: "grid" },
  { id: "wallet", label: "Carteira", icon: "creditCard" },
  { id: "providers", label: "Provedores de modelos", icon: "key", external: true },
  { id: "developer", label: "API para desenvolvedores", icon: "code", external: true },
  { id: "projects", label: "Configurações de projetos", icon: "folder", external: true },
  { id: "skills", label: "Habilidades", icon: "spark", external: true },
  { id: "appearance", label: "Aparência", icon: "palette", value: "Automático" },
  { id: "history", label: "Histórico de conversas", icon: "clock" },
  { id: "shortcuts", label: "Atalhos do teclado", icon: "keyboard", external: true },
  { id: "archived", label: "Conversas arquivadas", icon: "archive" },
];

const COMING_SOON = new Set([
  "notifications", "usage", "rewards", "wallet", "providers",
  "developer", "projects", "skills", "shortcuts", "archived",
]);

export class SettingsModal {
  constructor(root, {
    onSave,
    onClose,
    onPreviewTheme,
    onPreviewDeviceMode,
    onClearHistory,
    onOpenConnectors,
    onOpenProfile,
  }) {
    this.root = root;
    this.handlers = {
      onSave, onClose, onPreviewTheme, onPreviewDeviceMode,
      onClearHistory, onOpenConnectors, onOpenProfile,
    };
    this.root.className = "settings-root";
    this.previousFocus = null;
    this.root.addEventListener("click", (event) => this.handleClick(event));
    this.root.addEventListener("input", (event) => this.handleInput(event));
    this.root.addEventListener("keydown", (event) => this.handleKeydown(event));
  }

  open({ settings, hasAccount = false }) {
    this.previousFocus = document.activeElement;
    this.draftSettings = clone(settings);
    this.hasAccount = Boolean(hasAccount);
    this.activeCategory = "home";
    this.originalTheme = settings.theme;
    this.originalDeviceMode = settings.deviceMode === "mobile" ? "mobile" : "auto";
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
    if (!saved) this.handlers.onPreviewDeviceMode?.(this.originalDeviceMode ?? "auto");
    this.handlers.onClose?.({ saved });
    this.previousFocus?.focus?.({ preventScroll: true });
  }

  renderHome(settings) {
    return `
      <div class="settings-home" data-settings-page="home">
        <div class="settings-list">
          ${SETTINGS_ITEMS.map((item) => `
            <button class="settings-list-row" type="button" data-action="settings-category" data-category="${item.id}">
              <span class="settings-list-icon" aria-hidden="true">${icon(item.icon, 21)}</span>
              <span class="settings-list-label">${item.label}</span>
              ${item.id === "appearance" ? `<span class="settings-list-value">${settings.theme === "light" ? "Claro" : "Escuro"}</span>` : ""}
              <span class="settings-list-arrow" aria-hidden="true">${icon(item.external ? "externalLink" : "chevronRight", 18)}</span>
            </button>
          `).join("")}
        </div>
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
    if (this.activeCategory === "account") {
      return `
        <div class="settings-detail-page" data-settings-page="account">
          <section class="settings-section">
            <div class="settings-section-intro">
              <h3 class="settings-section-title">Sua conta</h3>
              <p class="settings-section-copy">Gerencie suas informações pessoais e serviços conectados.</p>
            </div>
            <div class="settings-hub-grid">
              <button class="settings-hub-card" type="button" data-action="open-profile" ${this.hasAccount ? "" : "disabled"}>
                <span class="settings-hub-icon">${icon("user", 19)}</span>
                <span class="settings-hub-copy"><strong>Perfil</strong><small>${this.hasAccount ? "Nome, e-mail e foto" : "Entre para editar seu perfil"}</small></span>
                <span class="settings-hub-arrow">${icon("chevron", 16)}</span>
              </button>
              <button class="settings-hub-card" type="button" data-action="open-connectors">
                <span class="settings-hub-icon">${icon("link", 19)}</span>
                <span class="settings-hub-copy"><strong>Conectores</strong><small>Gmail e GitHub</small></span>
                <span class="settings-hub-arrow">${icon("chevron", 16)}</span>
              </button>
            </div>
          </section>
        </div>`;
    }
    if (this.activeCategory === "integrations") {
      return `
        <div class="settings-detail-page" data-settings-page="integrations">
          <section class="settings-section">
            <div class="settings-section-intro">
              <h3 class="settings-section-title">Integrações</h3>
              <p class="settings-section-copy">Conecte serviços para ampliar o que o Bloudia pode fazer.</p>
            </div>
            <button class="settings-hub-card" type="button" data-action="open-connectors">
              <span class="settings-hub-icon">${icon("link", 19)}</span>
              <span class="settings-hub-copy"><strong>Conectores</strong><small>Gerenciar Gmail e GitHub</small></span>
              <span class="settings-hub-arrow">${icon("chevron", 16)}</span>
            </button>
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
          <footer class="settings-footer" ${isHome ? "hidden" : ""}>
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
