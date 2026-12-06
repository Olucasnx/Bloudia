import { DEFAULT_PROFILE_ID, normalizeProfiles } from "../services/modelProfiles.js";
import { normalizeModelCatalog } from "../services/modelCatalog.js";
import { escapeHtml, icon, makeId } from "../utils/dom.js";

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function currentProfile(settings) {
  return settings.profiles.find((profile) => profile.id === settings.selectedProfileId)
    ?? settings.profiles.find((profile) => profile.id === DEFAULT_PROFILE_ID)
    ?? settings.profiles[0];
}

function formatTemperature(value) {
  return Number(value ?? 0.7).toFixed(1);
}

export class SettingsModal {
  constructor(root, { onSave, onClose, onPreviewTheme }) {
    this.root = root;
    this.handlers = { onSave, onClose, onPreviewTheme };
    this.root.className = "settings-root";
    this.previousFocus = null;
    this.root.addEventListener("click", (event) => this.handleClick(event));
    this.root.addEventListener("input", (event) => this.handleInput(event));
    this.root.addEventListener("change", (event) => this.handleChange(event));
    this.root.addEventListener("keydown", (event) => this.handleKeydown(event));
  }

  open({ settings, modelCatalog, modelCatalogSupported = true }) {
    this.previousFocus = document.activeElement;
    this.draftSettings = clone(settings);
    this.draftSettings.profiles = normalizeProfiles(this.draftSettings.profiles, this.draftSettings);
    this.modelCatalog = normalizeModelCatalog(modelCatalog);
    this.modelCatalogSupported = Boolean(modelCatalogSupported);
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

  renderRouteOptions(selectedRouteId) {
    return this.modelCatalog.map((model) => {
      const selected = model.id === selectedRouteId;
      const routeState = model.configured ? "Ativo" : "Inativo";
      return `<option value="${escapeHtml(model.id)}"${selected ? " selected" : ""}>${escapeHtml(model.name)} · ${routeState}</option>`;
    }).join("");
  }

  renderProfileOptions() {
    return this.draftSettings.profiles.map((profile) => {
      const route = this.modelCatalog.find((model) => model.id === profile.routeId);
      const current = profile.id === this.draftSettings.selectedProfileId;
      return `<option value="${escapeHtml(profile.id)}"${current ? " selected" : ""}>${escapeHtml(profile.name)}${route ? ` · ${escapeHtml(route.name)}` : ""}</option>`;
    }).join("");
  }

  renderRouteCards() {
    return this.modelCatalog.map((model) => `
      <article class="settings-route-card${model.configured ? " is-configured" : ""}">
        <span class="settings-route-dot" aria-hidden="true"></span>
        <span class="settings-route-info">
          <strong>${escapeHtml(model.name)}</strong>
          <small>${escapeHtml(model.provider || "Gateway Bloudia")} · ${escapeHtml(model.endpointLabel)}</small>
        </span>
        <span class="settings-route-state">${model.configured ? "Ativo" : "Inativo"}</span>
      </article>
    `).join("");
  }

  renderProfileEditor(profile) {
    const isDefault = profile.id === DEFAULT_PROFILE_ID;
    const settings = this.draftSettings;
    const systemPrompt = isDefault ? settings.systemPrompt : profile.systemPrompt;
    const temperature = isDefault ? settings.temperature : profile.temperature;
    const maxTokens = isDefault ? settings.maxTokens : profile.maxTokens;
    const promptBinding = isDefault
      ? `data-setting="systemPrompt"`
      : `data-profile-field="systemPrompt" data-profile-id="${escapeHtml(profile.id)}"`;
    const temperatureBinding = isDefault
      ? `data-setting="temperature"`
      : `data-profile-field="temperature" data-profile-id="${escapeHtml(profile.id)}"`;
    const maxTokensBinding = isDefault
      ? `data-setting="maxTokens"`
      : `data-profile-field="maxTokens" data-profile-id="${escapeHtml(profile.id)}"`;

    return `
      ${!isDefault ? `<div class="settings-profile-heading"><button class="button button-small button-danger-outline" type="button" data-action="delete-profile" data-id="${escapeHtml(profile.id)}">${icon("trash", 15)}<span>Excluir perfil</span></button></div>` : ""}
      <div class="settings-profile-grid">
        <div class="settings-field">
          <label for="profile-name">Nome</label>
          <input id="profile-name" type="text" maxlength="48" value="${escapeHtml(profile.name)}" data-profile-field="name" data-profile-id="${escapeHtml(profile.id)}" ${isDefault ? "disabled" : ""} />
        </div>
        <div class="settings-field">
          <label for="profile-route">Modelo</label>
          <select id="profile-route" data-profile-field="routeId" data-profile-id="${escapeHtml(profile.id)}" ${isDefault ? "disabled" : ""}>${this.renderRouteOptions(profile.routeId)}</select>
        </div>
        <div class="settings-field full-width">
          <label for="profile-system-prompt">Instruções</label>
          <textarea class="textarea-large" id="profile-system-prompt" maxlength="10000" ${promptBinding} placeholder="Como o assistente deve responder?">${escapeHtml(systemPrompt)}</textarea>
        </div>
        <div class="settings-field full-width">
          <label for="profile-temperature">Criatividade</label>
          <div class="settings-range-row"><input id="profile-temperature" type="range" min="0" max="2" step="0.1" value="${formatTemperature(temperature)}" ${temperatureBinding} /><output class="settings-range-value" id="profile-temperature-output">${formatTemperature(temperature)}</output></div>
        </div>
        <div class="settings-field">
          <label for="profile-max-tokens">Limite</label>
          <input id="profile-max-tokens" type="number" min="128" max="8192" step="128" value="${Number(maxTokens)}" ${maxTokensBinding} />
        </div>
      </div>
    `;
  }

  render() {
    const currentOverlay = this.root.querySelector(".settings-overlay");
    const shouldRemainOpen = Boolean(currentOverlay && !currentOverlay.hidden);
    const settings = this.draftSettings;
    const profile = currentProfile(settings);
    const canAddProfile = settings.profiles.length < 13;

    this.root.innerHTML = `
      <div class="settings-overlay" hidden>
        <section class="settings-dialog" role="dialog" aria-modal="true" aria-labelledby="settings-title">
          <header class="settings-header">
            <h2 class="settings-heading" id="settings-title">Configurações</h2>
            <button class="icon-button close-button" type="button" data-action="close-settings" aria-label="Fechar configurações">${icon("close", 19)}</button>
          </header>
          <div class="settings-content" id="settings-content" role="region" aria-label="Configurações do Bloudia">
            <section class="settings-section" aria-labelledby="gateway-title">
              <div class="settings-section-intro">
                <h3 class="settings-section-title" id="gateway-title">Modelos</h3>
                <p class="settings-section-copy">Rotas disponíveis.</p>
              </div>
              <div class="settings-route-list" aria-label="Modelos registrados">${this.renderRouteCards()}</div>
              <p class="settings-security-callout">Chaves protegidas no servidor.</p>
              ${this.modelCatalogSupported ? "" : `<p class="settings-security-callout settings-gateway-update-note">Atualize o gateway para ativar as rotas individuais.</p>`}
            </section>

            <section class="settings-section settings-profiles-section" aria-labelledby="profiles-title">
              <div class="settings-section-heading-row">
                <div class="settings-section-intro">
                  <h3 class="settings-section-title" id="profiles-title">Perfis</h3>
                  <p class="settings-section-copy">Respostas no seu estilo.</p>
                </div>
                <button class="button button-small settings-add-profile" type="button" data-action="add-profile" ${canAddProfile ? "" : "disabled"}>${icon("plus", 15)}<span>Novo perfil</span></button>
              </div>
              <div class="settings-profile-picker">
                <label class="settings-field-label" for="settings-profile-picker">Perfil</label>
                <select id="settings-profile-picker" data-setting="selectedProfileId">${this.renderProfileOptions()}</select>
              </div>
              <div class="settings-profile-editor" aria-live="polite">${this.renderProfileEditor(profile)}</div>
            </section>

            <section class="settings-section settings-appearance-section" aria-labelledby="appearance-title">
              <div class="settings-section-intro">
                <h3 class="settings-section-title" id="appearance-title">Aparência</h3>
              </div>
              <div class="theme-options" role="group" aria-label="Tema do aplicativo">
                <button class="theme-option${settings.theme === "dark" ? " is-selected" : ""}" type="button" data-action="theme-choice" data-theme="dark" aria-pressed="${settings.theme === "dark"}">Escuro</button>
                <button class="theme-option${settings.theme === "light" ? " is-selected" : ""}" type="button" data-action="theme-choice" data-theme="light" aria-pressed="${settings.theme === "light"}">Claro</button>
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
    if (action === "theme-choice") {
      this.draftSettings.theme = target.dataset.theme === "light" ? "light" : "dark";
      this.handlers.onPreviewTheme?.(this.draftSettings.theme);
      this.render();
      this.root.querySelector(`[data-theme="${this.draftSettings.theme}"]`)?.focus({ preventScroll: true });
      return;
    }
    if (action === "add-profile") {
      this.addProfile();
      return;
    }
    if (action === "delete-profile") {
      this.deleteProfile(target.dataset.id);
    }
  }

  handleInput(event) {
    const target = event.target;
    if (target.dataset.setting) {
      if (target.dataset.setting === "systemPrompt") this.draftSettings.systemPrompt = target.value;
      if (target.dataset.setting === "temperature") this.draftSettings.temperature = Number(target.value);
      if (target.dataset.setting === "maxTokens") this.draftSettings.maxTokens = Number(target.value);
    }

    if (target.dataset.profileField) {
      const profile = this.draftSettings.profiles.find((item) => item.id === target.dataset.profileId);
      if (profile) this.updateProfileField(profile, target.dataset.profileField, target.value);
    }

    const output = this.root.querySelector("#profile-temperature-output");
    if (output && (target.dataset.profileField === "temperature" || target.dataset.setting === "temperature")) {
      output.value = formatTemperature(target.value);
      output.textContent = formatTemperature(target.value);
    }
  }

  handleChange(event) {
    const target = event.target;
    if (target.dataset.setting === "selectedProfileId") {
      this.draftSettings.selectedProfileId = target.value;
      this.render();
      this.root.querySelector("#settings-profile-picker")?.focus({ preventScroll: true });
      return;
    }
    if (target.dataset.profileField) {
      const profile = this.draftSettings.profiles.find((item) => item.id === target.dataset.profileId);
      if (profile) this.updateProfileField(profile, target.dataset.profileField, target.value);
      if (target.dataset.profileField === "routeId") {
        const profileId = target.dataset.profileId;
        this.render();
        this.root.querySelector(`[data-profile-field="routeId"][data-profile-id="${profileId}"]`)?.focus({ preventScroll: true });
      }
    }
  }

  updateProfileField(profile, field, value) {
    if (field === "name") profile.name = String(value).trimStart().slice(0, 48);
    if (field === "routeId") profile.routeId = String(value);
    if (field === "systemPrompt") profile.systemPrompt = String(value).slice(0, 10000);
    if (field === "temperature") profile.temperature = Number(value);
    if (field === "maxTokens") profile.maxTokens = Number(value);
  }

  addProfile() {
    if (this.draftSettings.profiles.length >= 13) return;
    const route = this.modelCatalog.find((model) => model.configured && model.id !== "auto")
      ?? this.modelCatalog.find((model) => model.id === "auto")
      ?? this.modelCatalog[0];
    const profile = {
      id: makeId("profile"),
      name: "Novo perfil",
      routeId: route?.id ?? "auto",
      systemPrompt: "",
      temperature: this.draftSettings.temperature,
      maxTokens: this.draftSettings.maxTokens,
      builtIn: false,
    };
    this.draftSettings.profiles = [...this.draftSettings.profiles, profile];
    this.draftSettings.selectedProfileId = profile.id;
    this.render();
    this.root.querySelector("#profile-name")?.focus({ preventScroll: true });
    this.root.querySelector("#profile-name")?.select();
  }

  deleteProfile(id) {
    if (!id || id === DEFAULT_PROFILE_ID) return;
    this.draftSettings.profiles = this.draftSettings.profiles.filter((profile) => profile.id !== id);
    this.draftSettings.selectedProfileId = DEFAULT_PROFILE_ID;
    this.render();
    this.root.querySelector("#settings-profile-picker")?.focus({ preventScroll: true });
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
