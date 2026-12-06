import { escapeHtml, icon } from "../utils/dom.js";

export class AuthScreen {
  constructor(root, { onAuthenticate, onAuthenticated }) {
    this.root = root;
    this.root.className = "auth-root";
    this.handlers = { onAuthenticate, onAuthenticated };
    this.pending = false;
    this.mode = "signin";
    this.error = "";
    this.success = "";

    this.root.addEventListener("submit", (event) => this.handleSubmit(event));
    this.root.addEventListener("click", (event) => {
      const modeButton = event.target.closest("[data-auth-mode]");
      if (modeButton && !this.pending) {
        this.mode = modeButton.dataset.authMode === "signup" ? "signup" : "signin";
        this.error = "";
        this.success = "";
        this.render();
        this.root.querySelector("input[name='email']")?.focus({ preventScroll: true });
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

  render() {
    const isSignup = this.mode === "signup";
    const feedback = this.error
      ? `<div class="auth-feedback is-error" role="alert">${icon("info", 16)}<span>${escapeHtml(this.error)}</span></div>`
      : this.success
        ? `<div class="auth-feedback is-success" role="status">${icon("check", 16)}<span>${escapeHtml(this.success)}</span></div>`
        : "";

    this.root.innerHTML = `
      <section class="auth-overlay" hidden aria-label="Acesso público ao Bloudia">
        <div class="auth-card">
          <div class="auth-brand"><span class="auth-brand-mark"><img src="./assets/app-icon.svg" alt="" width="38" height="38" /></span><span><strong>Bloudia</strong><small>seu espaço de ideias</small></span></div>
          <p class="auth-eyebrow">Seu espaço de IA</p>
          <h1 class="auth-title">${isSignup ? "Crie sua conta" : "Entre no Bloudia"}</h1>
          <p class="auth-copy">${isSignup ? "O cadastro é aberto. Crie sua conta para começar a conversar." : "Entre com sua conta ou crie uma gratuitamente para acessar o chat."}</p>
          ${feedback}
          <form class="auth-form" data-auth-form>
            <label class="auth-field"><span>E-mail</span><input name="email" type="email" autocomplete="email" inputmode="email" required maxlength="254" placeholder="voce@exemplo.com" /></label>
            <label class="auth-field"><span>Senha</span><input name="password" type="password" autocomplete="${isSignup ? "new-password" : "current-password"}" required minlength="6" maxlength="128" placeholder="${isSignup ? "Crie uma senha com pelo menos 6 caracteres" : "Sua senha"}" /></label>
            <button class="button button-primary auth-submit" type="submit"${this.pending ? " disabled" : ""}>${this.pending ? "Aguarde…" : isSignup ? "Criar conta" : "Entrar"}</button>
          </form>
          <div class="auth-switch-row"><span>${isSignup ? "Já tem uma conta?" : "Primeira vez aqui?"}</span><button type="button" data-auth-mode="${isSignup ? "signin" : "signup"}"${this.pending ? " disabled" : ""}>${isSignup ? "Entrar" : "Criar conta"}</button></div>
          <div class="auth-divider"><span>ou</span></div>
          <button class="button auth-demo-button" type="button" data-auth-demo${this.pending ? " disabled" : ""}>Continuar em modo demonstração</button>
          <p class="auth-demo-copy">A demonstração é local e não envia mensagens aos provedores.</p>
          <p class="auth-security-note">O acesso ao proxy exige uma sessão válida. As chaves dos provedores permanecem no servidor.${isSignup ? " Você precisará confirmar seu e-mail para ativar a conta." : ""}</p>
        </div>
      </section>
    `;
    const overlay = this.root.querySelector(".auth-overlay");
    if (overlay) overlay.hidden = false;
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
        this.root.querySelector("input[name='email']")?.focus({ preventScroll: true });
        return;
      }
      if (!session) throw new Error("O Supabase não retornou uma sessão. Confirme o e-mail e tente entrar novamente.");

      this.hide();
      this.handlers.onAuthenticated?.(session);
    } catch (error) {
      this.pending = false;
      this.error = error?.message ?? "Não foi possível autenticar. Tente novamente.";
      this.render();
    }
  }
}
