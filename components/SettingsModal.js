import { escapeHtml, icon } from "../utils/dom.js";

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

export class SettingsModal {
  constructor(root, { onSave, onClose, onPreviewTheme }) {
    this.root = root;
    this.handlers = { onSave, onClose, onPreviewTheme };
    this.root.className = "settings-root";
    this.previousFocus = null;

    this.root.addEventListener("click", (event) => this.handleClick(event));
    this.root.addEventListener("input", (event) => this.handleInput(event));
    this.root.addEventListener("keydown", (event) => this.handleKeydown(event));
  }

  open({ settings }) {
    this.previousFocus = document.activeElement;
    this.draftSettings = clone(settings);
    this.originalTheme = settings.theme;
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
    const settings = this.draftSettings;

    this.root.innerHTML = `
      <div class="settings-overlay" hidden>
        <section class="settings-dialog" role="dialog" aria-modal="true" aria-labelledby="settings-title" aria-describedby="settings-subtitle">
          <header class="settings-header">
            <div><h2 class="settings-heading" id="settings-title">Preferências</h2><p class="settings-subtitle" id="settings-subtitle">Ajuste o jeito de conversar com o Bloudia.</p></div>
            <button class="icon-button close-button" type="button" data-action="close-settings" aria-label="Fechar preferências">${icon("close", 19)}</button>
          </header>
          <div class="settings-content" id="settings-content" role="region" aria-label="Preferências do chat">
            <div class="settings-section-intro">
              <h3 class="settings-section-title">Personalize seu chat</h3>
              <p class="settings-section-copy">A conexão com a IA é gerenciada automaticamente. Ajuste as instruções, a criatividade e a aparência do Bloudia.</p>
            </div>
            <div class="settings-behavior-grid">
              <div class="settings-field full-width">
                <label for="global-system-prompt">Instruções para o Bloudia</label>
                <textarea class="textarea-large" id="global-system-prompt" data-setting="systemPrompt" maxlength="10000" placeholder="Ex.: Responda em português, com clareza e sem rodeios.">${escapeHtml(settings.systemPrompt)}</textarea>
                <small>Estas preferências orientam as respostas em todas as conversas.</small>
              </div>
              <div class="settings-field full-width">
                <label for="global-temperature">Criatividade das respostas</label>
                <div class="settings-range-row"><input id="global-temperature" type="range" min="0" max="2" step="0.1" value="${Number(settings.temperature).toFixed(1)}" data-setting="temperature" /><output class="settings-range-value" id="temperature-output">${Number(settings.temperature).toFixed(1)}</output></div>
                <small>Mais baixo deixa as respostas previsíveis; mais alto abre espaço para ideias variadas.</small>
              </div>
              <div class="settings-field full-width">
                <span class="settings-field-label">Aparência</span>
                <div class="theme-options" role="group" aria-label="Tema do aplicativo">
                  <button class="theme-option${settings.theme === "dark" ? " is-selected" : ""}" type="button" data-action="theme-choice" data-theme="dark" aria-pressed="${settings.theme === "dark"}">${icon("moon", 18)}<span>Escuro</span></button>
                  <button class="theme-option${settings.theme === "light" ? " is-selected" : ""}" type="button" data-action="theme-choice" data-theme="light" aria-pressed="${settings.theme === "light"}">${icon("sun", 18)}<span>Claro</span></button>
                </div>
              </div>
            </div>
          </div>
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

  handleClick(event) {
    const target = event.target.closest("[data-action]");
    if (!target) {
      if (event.target.classList.contains("settings-overlay")) this.close();
      return;
    }

    if (target.dataset.action === "close-settings" || target.dataset.action === "cancel-settings") {
      this.close();
      return;
    }
    if (target.dataset.action === "save-settings") {
      this.saveAll();
      return;
    }
    if (target.dataset.action === "theme-choice") {
      this.draftSettings.theme = target.dataset.theme === "light" ? "light" : "dark";
      this.handlers.onPreviewTheme?.(this.draftSettings.theme);
      this.render();
    }
  }

  handleInput(event) {
    const target = event.target;
    if (target.dataset.setting === "systemPrompt") this.draftSettings.systemPrompt = target.value;
    if (target.dataset.setting === "temperature") {
      this.draftSettings.temperature = Number(target.value);
      const output = this.root.querySelector("#temperature-output");
      if (output) {
        output.value = Number(target.value).toFixed(1);
        output.textContent = Number(target.value).toFixed(1);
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
