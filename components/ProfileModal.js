import { escapeHtml, icon } from "../utils/dom.js";

const MAX_AVATAR_BYTES = 3 * 1024 * 1024;
const ALLOWED_AVATAR_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);

function profileName(user) {
  const metadata = user?.user_metadata ?? {};
  return String(metadata.display_name ?? metadata.full_name ?? metadata.name ?? "").trim();
}

function initials(name, email) {
  const value = String(name || email || "B").trim();
  return value.split(/\s+/).slice(0, 2).map((part) => Array.from(part)[0] ?? "").join("").toLocaleUpperCase("pt-BR") || "B";
}

export class ProfileModal {
  constructor(root, { onSave }) {
    this.root = root;
    this.handlers = { onSave };
    this.root.className = "profile-root";
    this.pending = false;
    this.selectedFile = null;
    this.removeAvatar = false;
    this.previewObjectUrl = "";

    this.root.addEventListener("click", (event) => this.handleClick(event));
    this.root.addEventListener("change", (event) => this.handleChange(event));
    this.root.addEventListener("submit", (event) => this.handleSubmit(event));
    this.root.addEventListener("keydown", (event) => this.handleKeydown(event));
  }

  open({ session }) {
    this.previousFocus = document.activeElement;
    this.session = session;
    this.pending = false;
    this.selectedFile = null;
    this.removeAvatar = false;
    this.render();
    this.root.querySelector(".profile-overlay").hidden = false;
    document.body.classList.add("modal-open");
    requestAnimationFrame(() => this.root.querySelector("#profile-display-name")?.focus({ preventScroll: true }));
  }

  render() {
    const user = this.session?.user ?? {};
    const metadata = user.user_metadata ?? {};
    const name = profileName(user);
    this.currentAvatar = String(metadata.avatar_url ?? metadata.picture ?? "");
    const email = String(user.email ?? "");

    this.root.innerHTML = `
      <div class="settings-overlay profile-overlay" hidden>
        <section class="settings-dialog profile-dialog" role="dialog" aria-modal="true" aria-labelledby="profile-title">
          <header class="settings-header">
            <h2 class="settings-heading" id="profile-title">Editar perfil</h2>
            <button class="icon-button close-button" type="button" data-action="close-profile" aria-label="Fechar edição de perfil">${icon("close", 19)}</button>
          </header>
          <div class="settings-content profile-content">
            <div class="profile-avatar-row">
              <span class="profile-avatar-preview" aria-hidden="true">
                <img id="profile-avatar-image" alt="" hidden />
                <span id="profile-avatar-fallback">${escapeHtml(initials(name, email))}</span>
              </span>
              <div class="profile-avatar-controls">
                <label class="button button-small" for="profile-avatar-file">Escolher foto</label>
                <input class="file-input-hidden" id="profile-avatar-file" type="file" accept="image/jpeg,image/png,image/webp" aria-label="Escolher foto do perfil" />
                <button class="profile-remove-avatar" type="button" data-action="remove-avatar" hidden>Remover foto</button>
                <p class="settings-section-copy">JPG, PNG ou WebP, até 3 MB.</p>
              </div>
            </div>
            <form id="profile-form" class="profile-form">
              <label class="auth-field profile-field" for="profile-display-name">
                <span>Nome de exibição</span>
                <input id="profile-display-name" name="displayName" type="text" autocomplete="name" maxlength="80" required value="${escapeHtml(name)}" placeholder="Como devemos chamar você?" />
              </label>
              <label class="auth-field profile-field" for="profile-email">
                <span>E-mail</span>
                <input id="profile-email" name="email" type="email" autocomplete="email" inputmode="email" maxlength="254" required value="${escapeHtml(email)}" />
              </label>
              <p class="settings-section-copy profile-email-note">Ao trocar o e-mail, confirme o novo endereço pelo link enviado para concluir a alteração.</p>
              <div class="profile-feedback" id="profile-feedback" role="alert" hidden></div>
            </form>
          </div>
          <footer class="settings-footer">
            <div class="settings-footer-actions">
              <button class="button button-small" type="button" data-action="cancel-profile">Cancelar</button>
              <button class="button button-primary button-small" type="submit" form="profile-form" data-action="save-profile">Salvar perfil</button>
            </div>
          </footer>
        </section>
      </div>
    `;

    this.renderAvatar(this.currentAvatar);
    this.updateAvatarControls();
  }

  clearPreviewObjectUrl() {
    if (this.previewObjectUrl) URL.revokeObjectURL(this.previewObjectUrl);
    this.previewObjectUrl = "";
  }

  renderAvatar(url) {
    const image = this.root.querySelector("#profile-avatar-image");
    const fallback = this.root.querySelector("#profile-avatar-fallback");
    if (!image || !fallback) return;
    image.onerror = () => {
      image.hidden = true;
      fallback.hidden = false;
    };
    if (url) {
      image.src = url;
      image.hidden = false;
      fallback.hidden = true;
    } else {
      image.removeAttribute("src");
      image.hidden = true;
      fallback.hidden = false;
    }
  }

  updateAvatarControls() {
    const button = this.root.querySelector("[data-action='remove-avatar']");
    if (!button) return;
    const hasPhoto = Boolean(this.currentAvatar || this.selectedFile);
    button.hidden = !hasPhoto;
    button.textContent = this.selectedFile
      ? "Cancelar troca"
      : this.removeAvatar
        ? "Manter foto atual"
        : "Remover foto";
    button.setAttribute("aria-pressed", String(this.removeAvatar));
  }

  handleClick(event) {
    const target = event.target.closest("[data-action]");
    if (!target) {
      if (event.target.classList.contains("profile-overlay")) this.close();
      return;
    }

    if (target.dataset.action === "close-profile" || target.dataset.action === "cancel-profile") {
      this.close();
      return;
    }
    if (target.dataset.action === "remove-avatar") {
      if (this.pending) return;
      if (this.selectedFile) {
        this.selectedFile = null;
        this.removeAvatar = false;
        const input = this.root.querySelector("#profile-avatar-file");
        if (input) input.value = "";
        this.clearPreviewObjectUrl();
        this.renderAvatar(this.currentAvatar);
      } else if (this.currentAvatar) {
        this.removeAvatar = !this.removeAvatar;
        this.renderAvatar(this.removeAvatar ? "" : this.currentAvatar);
      }
      this.updateAvatarControls();
      this.clearFeedback();
    }
  }

  handleChange(event) {
    if (event.target.id !== "profile-avatar-file" || this.pending) return;
    const file = event.target.files?.[0] ?? null;
    if (!file) return;
    if (!ALLOWED_AVATAR_TYPES.has(file.type) || file.size > MAX_AVATAR_BYTES) {
      event.target.value = "";
      this.selectedFile = null;
      this.clearPreviewObjectUrl();
      this.setFeedback("Escolha uma foto JPG, PNG ou WebP de até 3 MB.");
      this.renderAvatar(this.currentAvatar);
      this.updateAvatarControls();
      return;
    }

    this.selectedFile = file;
    this.removeAvatar = false;
    this.clearPreviewObjectUrl();
    this.previewObjectUrl = URL.createObjectURL(file);
    this.renderAvatar(this.previewObjectUrl);
    this.updateAvatarControls();
    this.clearFeedback();
  }

  setFeedback(message) {
    const feedback = this.root.querySelector("#profile-feedback");
    if (!feedback) return;
    feedback.textContent = String(message ?? "");
    feedback.hidden = !message;
  }

  clearFeedback() {
    this.setFeedback("");
  }

  setPending(pending) {
    this.pending = Boolean(pending);
    const overlay = this.root.querySelector(".profile-overlay");
    if (!overlay) return;
    overlay.querySelectorAll("button, input").forEach((control) => { control.disabled = this.pending; });
    const save = overlay.querySelector("[data-action='save-profile']");
    if (save) save.textContent = this.pending ? "Salvando…" : "Salvar perfil";
  }

  async handleSubmit(event) {
    const form = event.target.closest("#profile-form");
    if (!form) return;
    event.preventDefault();
    if (this.pending || !form.reportValidity()) return;

    const formData = new FormData(form);
    const profile = {
      displayName: String(formData.get("displayName") ?? "").trim(),
      email: String(formData.get("email") ?? "").trim(),
      avatarFile: this.selectedFile,
      removeAvatar: this.removeAvatar,
    };
    this.clearFeedback();
    this.setPending(true);
    try {
      await this.handlers.onSave?.(profile);
      this.setPending(false);
      this.close({ saved: true });
    } catch (error) {
      this.setPending(false);
      this.setFeedback(error?.message ?? "Não foi possível atualizar o perfil. Tente novamente.");
    }
  }

  handleKeydown(event) {
    if (event.key === "Escape" && !this.root.querySelector(".profile-overlay")?.hidden && !this.pending) {
      event.preventDefault();
      this.close();
    }
  }

  close({ saved = false } = {}) {
    if (this.pending) return;
    const overlay = this.root.querySelector(".profile-overlay");
    if (overlay) overlay.hidden = true;
    document.body.classList.remove("modal-open");
    this.clearPreviewObjectUrl();
    if (!saved) this.previousFocus?.focus?.({ preventScroll: true });
  }
}
