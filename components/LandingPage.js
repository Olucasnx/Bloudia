import { brandMarkMarkup } from "./BrandMark.js";

export class LandingPage {
  constructor(root, { onStart } = {}) {
    this.root = root;
    this.onStart = onStart;
    this.root.className = "landing-root";
    this.handleClick = (event) => {
      const start = event.target.closest?.("[data-landing-start]");
      if (!start) return;
      event.preventDefault();
      this.onStart?.(start.dataset.landingStart === "signin" ? "signin" : "signup");
    };
    this.root.addEventListener("click", this.handleClick);
    this.render();
  }

  show() {
    this.root.hidden = false;
    globalThis.document?.body?.classList?.add("landing-active");
  }

  hide() {
    this.root.hidden = true;
    globalThis.document?.body?.classList?.remove("landing-active");
  }

  render() {
    this.root.innerHTML = `
      <div class="landing-page">
        <header class="pad landing-nav-header">
          <a class="landing-brand-lockup" href="./" aria-label="Bloudia, início">
            ${brandMarkMarkup({ className: "landing-hero-symbol", decorative: true })}<b>Bloudia</b>
          </a>
          <nav aria-label="Acesso"><a href="#entrar" data-landing-start="signin">Entrar</a></nav>
        </header>
        <main class="landing-editorial">
          <section class="hero" aria-labelledby="landing-title">
            <div class="landing-hero-copy">
              <h1 id="landing-title">Do primeiro rascunho ao <em>próximo passo.</em></h1>
              <p class="intro-copy">Converse, pesquise e crie sites no mesmo lugar — com espaço para desenvolver suas ideias com clareza.</p>
              <div class="landing-hero-actions">
                <a class="go" href="#cadastro" data-landing-start="signup">Criar conta</a>
              </div>
              <section class="landing-download-options" aria-label="Disponibilidade do aplicativo Bloudia">
                <p><strong>Aplicativo Bloudia</strong><span>Downloads disponíveis no lançamento</span></p>
                <div class="landing-download-platforms" role="group" aria-label="Plataformas previstas">
                  <span class="landing-download-platform"><span>Android</span><small>Em breve</small></span>
                  <span class="landing-download-platform"><span>iOS</span><small>Em breve</small></span>
                </div>
              </section>
            </div>
          </section>
          <section class="landing-workspace" aria-labelledby="landing-capabilities-title">
            <div class="landing-capabilities-heading">
              <h2 id="landing-capabilities-title">O que você pode fazer com a Bloudia</h2>
            </div>
            <div class="landing-capabilities-list">
              <article class="landing-capability-item">
                <h3 class="landing-capability-title">Conversa</h3>
                <p class="landing-capability-copy">Converse usando os modelos disponíveis e desenvolva suas ideias no seu ritmo.</p>
              </article>
              <article class="landing-capability-item">
                <h3 class="landing-capability-title">Bloud</h3>
                <p class="landing-capability-copy">Entre em uma conversa dedicada com o assistente Bloud.</p>
              </article>
              <article class="landing-capability-item">
                <h3 class="landing-capability-title">Agente</h3>
                <p class="landing-capability-copy">Pesquise na web e consulte serviços conectados. Ações externas pedem sua aprovação.</p>
              </article>
              <article class="landing-capability-item">
                <h3 class="landing-capability-title">Criação de sites</h3>
                <p class="landing-capability-copy">Crie e revise páginas web; confira a proposta antes de aprovar qualquer alteração.</p>
              </article>
              <article class="landing-capability-item">
                <h3 class="landing-capability-title">Voz</h3>
                <p class="landing-capability-copy">Dite mensagens e ouça respostas, conforme o suporte do seu aparelho e navegador.</p>
              </article>
            </div>
          </section>
        </main>
        <footer class="pad landing-footer"><p>Converse, pesquise e crie no seu ritmo.</p></footer>
      </div>`;
  }
}
