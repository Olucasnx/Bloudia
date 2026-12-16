import { escapeHtml, icon } from "../utils/dom.js";

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function formatTemperature(value) {
  return Number(value ?? 0.7).toFixed(1);
}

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
      onSave,
      onClose,
      onPreviewTheme,
      onPreviewDeviceMode,
      onClearHistory,
      onOpenConnectors,
      onOpenProfile,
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
    this.activeCategory = "account";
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

  render() {
    const currentOverlay = this.root.querySelector(".settings-overlay");
    const shouldRemainOpen = Boolean(currentOverlay && !currentOverlay.hidden);
    const settings = this.draftSettings;
    const temperature = formatTemperature(settings.temperature);

    this.root.innerHTML = `
      <div class="settings-overlay" hidden>
        <section class="settings-dialog" role="dialog" aria-modal="true" aria-labelledby="settings-title">
          <header class="settings-header">
            <h2 class="settings-heading" id="settings-title">Configurações</h2>
            <button class="icon-button close-button" type="button" data-action="close-settings" aria-label="Fechar configurações">${icon("close", 19)}</button>
          </header>
          <div class="settings-content" id="settings-content" role="region" aria-label="Preferências do Bloudia">
            <div class="settings-layout">
              <nav class="settings-nav" aria-label="Categorias de configuração">
                <p class="settings-nav-label">GERAL</p>
                <button class="settings-nav-item is-active" type="button" data-action="settings-category" data-category="account" aria-current="page"><span class="settings-nav-icon">${icon("user", 17)}</span><span>Conta</span></button>
                <button class="settings-nav-item" type="button" data-action="settings-category" data-category="personalization"><span class="settings-nav-icon">${icon("sliders", 17)}</span><span>Personalização</span></button>
                <button class="settings-nav-item" type="button" data-action="settings-category" data-category="appearance"><span class="settings-nav-icon">${icon("sun", 17)}</span><span>Aparência</span></button>
                <button class="settings-nav-item" type="button" data-action="settings-category" data-category="history"><span class="settings-nav-icon">${icon("clock", 17)}</span><span>Histórico</span></button>
              </nav>
              <div class="settings-pages">
                <div class="settings-page" data-settings-page="account">
                  <section class="settings-section settings-account-section" aria-labelledby="account-settings-title">
              <div class="settings-section-intro">
                <h3 class="settings-section-title" id="account-settings-title">Conta e integrações</h3>
                <p class="settings-section-copy">Gerencie seu perfil e conecte os serviços usados pelo Bloudia.</p>
              </div>
              <div class="settings-hub-grid">
                <button class="settings-hub-card" type="button" data-action="open-connectors">
                  <span class="settings-hub-icon">${icon("link", 19)}</span>
                  <span class="settings-hub-copy"><strong>Conectores</strong><small>Gmail e GitHub</small></span>
                  <span class="settings-hub-arrow">${icon("chevron", 16)}</span>
                </button>
                <button class="settings-hub-card" type="button" data-action="open-profile" ${this.hasAccount ? "" : "disabled"}>
                  <span class="settings-hub-icon">${icon("user", 19)}</span>
                  <span class="settings-hub-copy"><strong>Perfil</strong><small>${this.hasAccount ? "Nome, e-mail e foto" : "Entre para editar seu perfil"}</small></span>
                  <span class="settings-hub-arrow">${icon("chevron", 16)}</span>
                </button>
              </div>
            </section>
                </div>
                <div class="settings-page" data-settings-page="personalization">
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

                </div>
                <div class="settings-page" data-settings-page="history">
                  <section class="settings-section settings-history-section" aria-labelledby="history-title">
              <div class="settings-history-copy">
                <h3 class="settings-section-title" id="history-title">Histórico</h3>
                <p class="settings-section-copy">Apague todas as conversas deste dispositivo.</p>
              </div>
              <button class="settings-clear-history" type="button" data-action="clear-history">${icon("trash", 16)}<span>Limpar histórico</span></button>
            </section>

                </div>
                <div class="settings-page" data-settings-page="appearance">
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
              </div>
            </div>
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
    this.root.querySelectorAll("[data-settings-page]").forEach((page) => {
      page.hidden = page.dataset.settingsPage !== this.activeCategory;
    });
    this.root.querySelectorAll("[data-action='settings-category']").forEach((button) => {
      const active = button.dataset.category === this.activeCategory;
      button.classList.toggle("is-active", active);
      if (active) button.setAttribute("aria-current", "page");
      else button.removeAttribute("aria-current");
    });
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
      if (!["account", "personalization", "appearance", "history"].includes(category)) return;
      this.activeCategory = category;
      this.root.querySelectorAll("[data-settings-page]").forEach((page) => {
        page.hidden = page.dataset.settingsPage !== category;
      });
      this.root.querySelectorAll("[data-action='settings-category']").forEach((button) => {
        const active = button.dataset.category === category;
        button.classList.toggle("is-active", active);
        if (active) button.setAttribute("aria-current", "page");
        else button.removeAttribute("aria-current");
      });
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
