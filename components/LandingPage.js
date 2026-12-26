import { icon } from "../utils/dom.js";
import { brandMarkMarkup } from "./BrandMark.js";

export class LandingPage {
  constructor(root, { onStart }) {
    this.root = root;
    this.onStart = onStart;
    this.root.className = "landing-root";
    this.root.addEventListener("click", (event) => {
      if (event.target.closest("[data-landing-intro-continue]")) { this.root.classList.add("landing-intro-dismissed"); return; }
      const start = event.target.closest("[data-landing-start]");
      if (start) this.onStart?.(start.dataset.landingStart === "signin" ? "signin" : "signup");
    });
    this.dragState = null;
    this.root.addEventListener("pointerdown", (event) => {
      const orb = event.target.closest("[data-landing-orb]");
      if (!orb || event.button > 0) return;
      this.dragState = { id: event.pointerId, x: event.clientX, y: event.clientY, rx: Number(orb.dataset.rx || 0), ry: Number(orb.dataset.ry || 0) };
      orb.setPointerCapture?.(event.pointerId);
      orb.classList.add("is-dragging");
    });
    this.root.addEventListener("pointermove", (event) => {
      const orb = this.root.querySelector("[data-landing-orb]");
      if (!orb || this.dragState?.id !== event.pointerId) return;
      const rx = Math.max(-24, Math.min(24, this.dragState.rx - (event.clientY - this.dragState.y) * 0.18));
      const ry = Math.max(-32, Math.min(32, this.dragState.ry + (event.clientX - this.dragState.x) * 0.22));
      orb.style.setProperty("--orb-rotate-x", rx + "deg");
      orb.style.setProperty("--orb-rotate-y", ry + "deg");
      orb.dataset.rx = String(rx); orb.dataset.ry = String(ry);
    });
    const releaseOrb = (event) => {
      if (this.dragState?.id !== event.pointerId) return;
      this.dragState = null;
      this.root.querySelector("[data-landing-orb]")?.classList.remove("is-dragging");
    };
    this.root.addEventListener("pointerup", releaseOrb);
    this.root.addEventListener("pointercancel", releaseOrb);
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
      <section class="landing-intro" aria-label="Abertura interativa do Bloudia">
        <div class="landing-intro-top"><b>BLOUDIA<span>.</span></b><small>EXPERIÊNCIA INTERATIVA / 01</small></div>
        <div class="landing-intro-center">
          <div class="landing-intro-orbit-label left">BLOUDIA CORE <i></i></div>
          <div class="landing-intro-orbit-label right"><i></i> IDEIAS EM MOVIMENTO</div>
          <div class="landing-intro-orb-wrap"><div class="landing-intro-orb" data-landing-orb aria-label="Arraste o símbolo para girar" role="img">
            <div class="landing-orb-shell"><div class="landing-orb-wire"></div><div class="landing-orb-ring ring-a"></div><div class="landing-orb-ring ring-b"></div><div class="landing-orb-core">${brandMarkMarkup({ className: 'landing-orb-mark', decorative: true })}</div><i class="orb-light light-a"></i><i class="orb-light light-b"></i></div>
          </div></div>
          <div class="landing-intro-caption"><span>UM NÚCLEO. MUITAS POSSIBILIDADES.</span><span>TOQUE E ARRASTE PARA EXPLORAR</span></div>
        </div>
        <div class="landing-intro-bottom"><div><small>PENSE · EXPLORE · CONSTRUA</small><h1>Ideias em<br><em>movimento.</em></h1><p>Conheça o Bloudia por uma nova perspectiva.</p></div><button type="button" data-landing-intro-continue>Explorar o Bloudia <span>↗</span></button></div>
        <button class="landing-intro-skip" type="button" data-landing-intro-continue>Pular introdução</button>
      </section>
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
