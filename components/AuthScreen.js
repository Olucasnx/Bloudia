import { escapeHtml, icon } from "../utils/dom.js";
import { brandMarkMarkup } from "./BrandMark.js";

export class AuthScreen {
  constructor(root, { onAuthenticate, onAuthenticated, onGoogleSignIn, onBack, onModeChange }) {
    this.root = root;
    this.root.id = "auth";
    this.root.className = "auth-root";
    this.handlers = { onAuthenticate, onAuthenticated, onGoogleSignIn, onBack, onModeChange };
    this.pending = false;
    this.mode = "signin";
    this.error = "";
    this.success = "";

    this.root.addEventListener("submit", (event) => this.handleSubmit(event));
    this.root.addEventListener("click", (event) => {
      const backButton = event.target.closest("[data-auth-back]");
      if (backButton && !this.pending) {
        this.hide();
        this.handlers.onBack?.();
        return;
      }

      const modeButton = event.target.closest("[data-auth-mode]");
      if (modeButton && !this.pending) {
        this.mode = modeButton.dataset.authMode === "signup" ? "signup" : "signin";
        this.error = "";
        this.success = "";
        this.render();
        this.handlers.onModeChange?.(this.mode);
        this.root.querySelector("input[name='email']")?.focus({ preventScroll: true });
        return;
      }

      const googleButton = event.target.closest("[data-auth-google]");
      if (googleButton && !this.pending) {
        void this.handleGoogleSignIn();
        return;
      }

      const demoButton = event.target.closest("[data-auth-demo]");
      if (!demoButton || this.pending) return;
      this.hide();
      this.handlers.onAuthenticated?.({ demo: true, user: { email: "Demonstração local" } });
    });
  }

  show(mode = "signin") {
    this.pending = false;
    this.mode = mode === "signup" ? "signup" : "signin";
    this.error = "";
    this.success = "";
    this.render();
    const overlay = this.root.querySelector(".auth-overlay");
    if (overlay) overlay.hidden = false;
  }

  hide() {
    const overlay = this.root.querySelector(".auth-overlay");
    if (overlay) overlay.hidden = true;
  }

  setError(message) {
    this.pending = false;
    this.error = message;
    this.success = "";
    this.render();
  }

  async handleGoogleSignIn() {
    this.pending = true;
    this.error = "";
    this.success = "";
    this.render();
    try {
      await this.handlers.onGoogleSignIn?.();
    } catch (error) {
      this.setError(error?.message ?? "Não foi possível entrar com Google. Tente novamente.");
    }
  }

  render() {
    const isSignup = this.mode === "signup";
    const feedback = this.error
      ? `<div class="auth-feedback is-error" role="alert">${icon("info", 16)}<span>${escapeHtml(this.error)}</span></div>`
      : this.success
        ? `<div class="auth-feedback is-success" role="status">${icon("check", 16)}<span>${escapeHtml(this.success)}</span></div>`
        : "";

    this.root.innerHTML = `
      <section class="auth-overlay" hidden aria-label="Acesso ao Bloudia">
        <div class="auth-stage">
          <div class="auth-hero"><canvas class="auth-points" aria-hidden="true"></canvas></div>
          <div class="auth-card">
          ${this.handlers.onBack ? `<button class="auth-back-button" type="button" data-auth-back>← Voltar à página inicial</button>` : ""}
          <div class="auth-brand">${brandMarkMarkup({ className: "auth-brand-mark", decorative: true })}<span class="auth-brand-copy"><strong>Bloudia</strong><small>agente de ideias</small></span></div>
          <p class="auth-eyebrow">Acesso ao seu espaço</p>
          <h1 class="auth-title">${isSignup ? "Crie sua conta" : "Entre no Bloudia"}</h1>
          <p class="auth-copy">${isSignup ? "Crie sua conta e comece." : "Acesse seu espaço de ideias. A sessão fica neste navegador até você sair."}</p>
          ${feedback}
          <form class="auth-form" data-auth-form>
            <label class="auth-field"><span>E-mail</span><input name="email" type="email" autocomplete="email" inputmode="email" required maxlength="254" placeholder="voce@exemplo.com" /></label>
            <label class="auth-field"><span>Senha</span><input name="password" type="password" autocomplete="${isSignup ? "new-password" : "current-password"}" required minlength="6" maxlength="128" placeholder="${isSignup ? "Senha com ao menos 6 caracteres" : "Sua senha"}" /></label>
            <button class="button button-primary auth-submit" type="submit"${this.pending ? " disabled" : ""}>${this.pending ? "Aguarde…" : isSignup ? "Criar conta" : "Entrar"}</button>
          </form>
          <div class="auth-switch-row"><span>${isSignup ? "Já tem uma conta?" : "Primeira vez aqui?"}</span><button type="button" data-auth-mode="${isSignup ? "signin" : "signup"}"${this.pending ? " disabled" : ""}>${isSignup ? "Entrar" : "Criar conta"}</button></div>
          <div class="auth-divider"><span>ou</span></div>
          <button class="button auth-google-button" type="button" data-auth-google${this.pending ? " disabled" : ""}><span class="auth-google-mark" aria-hidden="true">G</span>Continuar com Google</button>
          <button class="button auth-demo-button" type="button" data-auth-demo${this.pending ? " disabled" : ""}>Usar demonstração</button>
          <p class="auth-demo-copy">Respostas de exemplo para conhecer o Bloudia.</p>
          ${isSignup ? `<p class="auth-security-note">Confirme seu e-mail para ativar a conta.</p>` : ""}
          </div>
        </div>
      </section>
    `;
    const overlay = this.root.querySelector(".auth-overlay");
    if (overlay) overlay.hidden = false;
    this.setupPoints();
  }

  setupPoints() {
    const canvas = this.root.querySelector(".auth-points");
    const context = canvas?.getContext?.("2d");
    if (!canvas || !context || typeof Path2D !== "function") return;
    const width = Math.max(1, canvas.clientWidth || 340);
    const height = 170;
    const ratio = Math.min(globalThis.devicePixelRatio || 1, 2);
    canvas.width = Math.round(width * ratio);
    canvas.height = Math.round(height * ratio);
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    context.clearRect(0, 0, width, height);
    const mark = new Path2D("M24 5C13.5 5 5 13.5 5 24s8.5 19 19 19 19-8.5 19-19H31.5c0 4.2-3.3 7.5-7.5 7.5s-7.5-3.3-7.5-7.5 3.3-7.5 7.5-7.5V5Z M24 17.5 29.3 6.5h13L31.3 17.5H24Zm0 12.5 7.4-12h10.8L30.5 30H24Z");
    const scale = Math.min(width * .72, height * .82) / 48;
    const offsetX = (width - 48 * scale) / 2;
    const offsetY = (height - 48 * scale) / 2;
    context.fillStyle = "#fff";
    for (let y = 2; y < 46; y += 1.7) {
      for (let x = 2; x < 46; x += 1.7) {
        if (!context.isPointInPath(mark, x, y)) continue;
        context.beginPath();
        context.arc(offsetX + x * scale, offsetY + y * scale, Math.max(1, scale * .16), 0, Math.PI * 2);
        context.fill();
      }
    }
  }

  async handleSubmit(event) {
    const form = event.target.closest("[data-auth-form]");
    if (!form) return;
    event.preventDefault();
    if (!form.reportValidity() || this.pending) return;

    const mode = this.mode;
    const data = new FormData(form);
    const email = String(data.get("email") ?? "").trim().toLowerCase();
    const password = String(data.get("password") ?? "");
    this.pending = true;
    this.error = "";
    this.success = "";
    this.render();

    try {
      const result = await this.handlers.onAuthenticate?.({ email, password, mode });
      const session = mode === "signup" ? result?.session : result;
      this.pending = false;

      if (mode === "signup" && !session) {
        this.mode = "signin";
        this.success = "Conta criada. Confira o e-mail para confirmar o cadastro e depois entre no Bloudia.";
        this.render();
        this.handlers.onModeChange?.(this.mode);
        this.root.querySelector("input[name='email']")?.focus({ preventScroll: true });
        return;
      }
      if (!session) throw new Error("Confirme seu e-mail e tente entrar novamente.");

      this.hide();
      this.handlers.onAuthenticated?.(session);
    } catch (error) {
      this.pending = false;
      this.error = error?.message ?? "Não foi possível autenticar. Tente novamente.";
      this.render();
    }
  }
}
