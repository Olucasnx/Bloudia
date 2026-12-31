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
          <section class="landing-workspace" aria-labelledby="landing-example-title">
            <div class="landing-capabilities-heading">
              <h2 id="landing-example-title">Veja a Bloudia em ação.</h2>
            </div>
            <section class="landing-console" id="landing-example-panel" aria-label="Exemplo de conversa">
              <p class="landing-console-heading">Exemplo de conversa</p>
              <p class="ask">“Me ajuda a organizar a ideia do meu app.”</p>
              <div class="landing-console-rule" aria-hidden="true"></div>
              <p class="answer">Tire dúvidas, organize o pensamento e desenvolva ideias conversando.</p>
            </section>
          </section>
        </main>
        <footer class="pad landing-footer"><p>Os exemplos são ilustrativos.</p></footer>
      </div>`;
  }
}
