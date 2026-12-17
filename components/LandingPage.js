import { icon } from "../utils/dom.js";
import { brandMarkMarkup } from "./BrandMark.js";

export class LandingPage {
  constructor(root, { onStart }) {
    this.root = root;
    this.onStart = onStart;
    this.root.className = "landing-root";
    this.root.addEventListener("click", (event) => {
      const start = event.target.closest("[data-landing-start]");
      if (start) this.onStart?.(start.dataset.landingStart === "signin" ? "signin" : "signup");
    });
    this.render();
  }

  show() {
    this.root.hidden = false;
    document.body.classList.add("landing-active");
  }

  hide() {
    this.root.hidden = true;
    document.body.classList.remove("landing-active");
  }

  render() {
    this.root.innerHTML = `
      <main class="landing-page">
        <header class="landing-header">
          <a class="landing-brand" href="./" aria-label="Bloudia, início">
            <span class="landing-brand-icon">${brandMarkMarkup({ className: "landing-brand-mark", decorative: true })}</span>
            <span>Bloudia</span>
          </a>
          <nav class="landing-nav" aria-label="Navegação principal">
            <a href="#landing-features">Recursos</a>
            <a href="#landing-how">Como funciona</a>
          </nav>
          <div class="landing-header-actions">
            <button class="landing-login" type="button" data-landing-start="signin">Entrar</button>
            <button class="landing-header-cta" type="button" data-landing-start="signup">Criar conta</button>
          </div>
        </header>

        <section class="landing-hero">
          <div class="landing-hero-copy">
            <span class="landing-kicker"><span></span> INTELIGÊNCIA PARA TIRAR IDEIAS DO PAPEL</span>
            <h1>Suas ideias.<br><em>Novas possibilidades.</em></h1>
            <p>Um espaço para conversar, pesquisar, desenvolver projetos e transformar suas ideias em algo real — com inteligência artificial.</p>
            <div class="landing-hero-actions">
              <button class="landing-primary-cta" type="button" data-landing-start="signup">Começar agora ${icon("arrow-up-right", 17)}</button>
              <button class="landing-secondary-cta" type="button" data-landing-start="signin">Já tenho uma conta</button>
            </div>
            <div class="landing-proof"><span class="landing-proof-mark">${icon("check", 16)}</span> Conheça a plataforma antes de criar sua conta.</div>
          </div>
          <div class="landing-visual" aria-label="Prévia ilustrativa do Bloudia">
            <div class="landing-orbit landing-orbit-one"></div>
            <div class="landing-orbit landing-orbit-two"></div>
            <div class="landing-glow"></div>
            <div class="landing-preview">
              <div class="landing-preview-top"><span class="landing-preview-dots"><i></i><i></i><i></i></span><span>bloudia.app</span><span class="landing-preview-status"><i aria-hidden="true"></i> online</span></div>
              <div class="landing-preview-body">
                <div class="landing-preview-side"><span class="landing-mini-mark">${brandMarkMarkup({ className: "landing-mini-mark-symbol", decorative: true })}</span><span class="landing-side-icon" aria-hidden="true">${icon("message-square", 16)}</span><span class="landing-side-icon" aria-hidden="true">${icon("folder", 16)}</span><span class="landing-side-icon" aria-hidden="true">${icon("settings", 16)}</span><span class="landing-side-icon" aria-hidden="true">${icon("plus", 16)}</span></div>
                <div class="landing-preview-chat">
                  <div class="landing-preview-label">UM ESPAÇO PARA CRIAR</div>
                  <h2>Por onde começamos?</h2>
                  <p>Suas ideias podem se transformar em projetos, sites e muito mais.</p>
                  <div class="landing-preview-message">Quero tirar uma ideia do papel <span>${icon("arrow-up", 15)}</span></div>
                  <div class="landing-preview-suggestions"><span>Explicar</span><span>Planejar</span><span>Criar um site</span></div>
                </div>
              </div>
            </div>
            <div class="landing-float landing-float-chat">${icon("message-square", 17)} <span>Chat inteligente</span></div>
            <div class="landing-float landing-float-code">${icon("code-2", 17)} <span>Criação de projetos</span></div>
          </div>
        </section>

        <section class="landing-features" id="landing-features">
          <div class="landing-section-heading"><span>UM SÓ LUGAR, VÁRIAS POSSIBILIDADES</span><h2>Mais espaço para fazer acontecer.</h2></div>
          <div class="landing-feature-grid">
            <article class="landing-feature"><span class="landing-feature-icon">${icon("messages-square", 20)}</span><h3>Chat inteligente</h3><p>Converse, tire dúvidas, organize pensamentos e desenvolva ideias.</p></article>
            <article class="landing-feature"><span class="landing-feature-icon">${icon("bot", 20)}</span><h3>Modo Agente</h3><p>Conte com ferramentas para pesquisar e avançar em tarefas.</p></article>
            <article class="landing-feature"><span class="landing-feature-icon">${icon("panels-top-left", 20)}</span><h3>Criação de sites</h3><p>Transforme uma descrição em um projeto web para desenvolver.</p></article>
          </div>
        </section>

        <section class="landing-how" id="landing-how">
          <div><span class="landing-section-kicker">SIMPLES PARA COMEÇAR</span><h2>Primeiro conheça.<br>Depois, crie.</h2></div>
          <p>Explore o que o Bloudia oferece. Quando quiser usar seus recursos e salvar seu trabalho, entre ou crie sua conta.</p>
          <button class="landing-primary-cta" type="button" data-landing-start="signup">Conhecer o Bloudia ${icon("arrow-up-right", 17)}</button>
        </section>

        <footer class="landing-footer"><span class="landing-footer-brand">Bloudia</span><span>Inteligência para suas ideias.</span><button type="button" data-landing-start="signin">Entrar na plataforma</button></footer>
      </main>
    `;
  }
}
