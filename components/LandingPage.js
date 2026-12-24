import { icon } from "../utils/dom.js";
import { brandMarkMarkup } from "./BrandMark.js";

const heroCore = `
  <svg class="landing-core-art" viewBox="0 0 720 720" role="img" aria-label="Escultura abstrata que representa o núcleo de ideias da Bloudia">
    <defs>
      <radialGradient id="core-aura">
        <stop offset="0" stop-color="#a8f4e2" stop-opacity=".38" />
        <stop offset=".42" stop-color="#62b9c9" stop-opacity=".16" />
        <stop offset="1" stop-color="#62b9c9" stop-opacity="0" />
      </radialGradient>
      <linearGradient id="core-glass" x1=".12" y1=".1" x2=".86" y2=".9">
        <stop offset="0" stop-color="#e5fff8" stop-opacity=".88" />
        <stop offset=".22" stop-color="#84d9d4" stop-opacity=".25" />
        <stop offset=".62" stop-color="#6179b3" stop-opacity=".14" />
        <stop offset="1" stop-color="#e9fff9" stop-opacity=".62" />
      </linearGradient>
      <linearGradient id="core-shadow" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0" stop-color="#8bd8e0" stop-opacity=".02" />
        <stop offset=".5" stop-color="#18284d" stop-opacity=".56" />
        <stop offset="1" stop-color="#c0fff0" stop-opacity=".42" />
      </linearGradient>
      <filter id="core-blur"><feGaussianBlur stdDeviation="24" /></filter>
    </defs>
    <circle cx="360" cy="350" r="250" fill="url(#core-aura)" filter="url(#core-blur)" />
    <g class="landing-core-orbits" fill="none">
      <ellipse cx="360" cy="355" rx="258" ry="112" transform="rotate(-27 360 355)" />
      <ellipse cx="360" cy="355" rx="236" ry="148" transform="rotate(48 360 355)" />
      <ellipse cx="360" cy="355" rx="190" ry="256" transform="rotate(12 360 355)" />
      <circle cx="360" cy="355" r="282" />
    </g>
    <g class="landing-core-facets" stroke-linejoin="round">
      <path class="facet facet-a" d="m360 105 132 84-18 154-114 82-133-94 18-142z" />
      <path class="facet facet-b" d="m360 105 114 176-114 144z" />
      <path class="facet facet-c" d="m360 105-115 84 115 92z" />
      <path class="facet facet-d" d="m245 189-18 142 133-50z" />
      <path class="facet facet-e" d="m474 281 18 62-132 82z" />
      <path class="facet facet-f" d="m227 331 133 94-16 134-105-96z" />
      <path class="facet facet-g" d="m474 281 18 62-38 161-110 55 16-134z" />
      <path class="facet facet-h" d="m245 189 115 92 114-92-114-84z" />
      <path class="facet facet-i" d="m245 189 115 92-133 50z" />
      <path class="facet facet-j" d="m360 281 114 0-114 144z" />
      <path class="facet facet-k" d="m360 425 132-82-38 161-110 55z" />
      <path class="facet facet-l" d="m227 331 133-50v144l-16 134-105-96z" />
    </g>
    <g class="landing-core-contours" fill="none">
      <path d="m360 105 132 84-18 154-114 82-133-94 18-142z" />
      <path d="m245 189 229 92m-229 50 247-50m-247 50 265 62m-247-204 114 236m0-320v450m-115-366 115 92 114-92" />
      <path d="m227 331 133 94 132-82m-148 216 16-134 114-144" />
    </g>
    <g class="landing-core-sparks">
      <circle cx="360" cy="105" r="4" /><circle cx="492" cy="189" r="3" />
      <circle cx="474" cy="281" r="4" /><circle cx="492" cy="343" r="3" />
      <circle cx="454" cy="504" r="4" /><circle cx="360" cy="559" r="3" />
      <circle cx="227" cy="331" r="4" /><circle cx="245" cy="189" r="3" />
    </g>
    <circle class="landing-core-center" cx="360" cy="281" r="10" />
    <path class="landing-core-center-ray" d="M360 265v-61m0 170v-77m-16-16h-62m155 0h-61" />
  </svg>`;

export class LandingPage {
  constructor(root, { onStart }) {
    this.root = root;
    this.onStart = onStart;
    this.root.className = "landing-root";
    this.handleClick = (event) => {
      const start = event.target.closest?.("[data-landing-start]");
      if (start) this.onStart?.(start.dataset.landingStart === "signin" ? "signin" : "signup");
    };
    this.handlePointerMove = (event) => this.updateParallax(event);
    this.handlePointerLeave = () => this.resetParallax();
    this.handleScroll = () => this.updateScrollMotion();
    this.root.addEventListener("click", this.handleClick);
    this.root.addEventListener("pointermove", this.handlePointerMove, { passive: true });
    this.root.addEventListener("pointerleave", this.handlePointerLeave, { passive: true });
    this.root.addEventListener("scroll", this.handleScroll, { passive: true });
    this.render();
  }

  show() {
    this.root.hidden = false;
    document.body.classList.add("landing-active");
    this.updateScrollMotion();
  }

  hide() {
    this.root.hidden = true;
    document.body.classList.remove("landing-active");
  }

  updateParallax(event) {
    if (globalThis.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
    if (!event.target?.closest?.(".landing-hero")) {
      this.resetParallax();
      return;
    }
    const hero = this.root.querySelector?.(".landing-hero");
    if (!hero) return;
    const bounds = hero.getBoundingClientRect();
    const x = (event.clientX - bounds.left) / Math.max(1, bounds.width) - .5;
    const y = (event.clientY - bounds.top) / Math.max(1, bounds.height) - .5;
    hero.querySelectorAll("[data-depth]").forEach((layer) => {
      const depth = Number(layer.dataset.depth) || .3;
      layer.style.setProperty("--pointer-x", `${(-x * depth * 32).toFixed(1)}px`);
      layer.style.setProperty("--pointer-y", `${(-y * depth * 24).toFixed(1)}px`);
    });
  }

  resetParallax() {
    this.root.querySelectorAll?.("[data-depth]").forEach((layer) => {
      layer.style.setProperty("--pointer-x", "0px");
      layer.style.setProperty("--pointer-y", "0px");
    });
  }

  updateScrollMotion() {
    const hero = this.root.querySelector?.(".landing-hero");
    const stage = this.root.querySelector?.(".landing-hero-art");
    if (!hero || !stage || globalThis.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
    const distance = Math.max(1, hero.offsetHeight);
    const progress = Math.min(1, Math.max(0, this.root.scrollTop / distance));
    stage.style.setProperty("--scroll-y", `${(-progress * 48).toFixed(1)}px`);
    hero.style.setProperty("--scroll-glow", `${(1 - progress).toFixed(3)}`);
  }

  setupRevealMotion() {
    if (!this.root.querySelectorAll || typeof IntersectionObserver !== "function") return;
    if (globalThis.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
    this.root.classList.add("has-motion");
    this.revealObserver = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (entry.isIntersecting) {
          entry.target.classList.add("is-visible");
          this.revealObserver?.unobserve(entry.target);
        }
      }
    }, { root: this.root, threshold: .12 });
    this.root.querySelectorAll(".landing-reveal").forEach((section) => this.revealObserver.observe(section));
  }

  render() {
    this.root.innerHTML = `
      <main class="landing-page">
        <header class="landing-header">
          <a class="landing-brand" href="./" aria-label="Bloudia IA, início">
            <span class="landing-brand-icon">${brandMarkMarkup({ className: "landing-brand-mark", decorative: true })}</span>
            <span>BLOUDIA <i>IA</i></span>
          </a>
          <nav class="landing-nav" aria-label="Navegação principal">
            <a href="#landing-capabilities">Capacidades</a>
            <a href="#landing-approach">Como funciona</a>
          </nav>
          <div class="landing-header-actions">
            <button class="landing-login" type="button" data-landing-start="signin">Entrar</button>
            <button class="landing-header-cta" type="button" data-landing-start="signup">Conhecer a Bloudia <span>↗</span></button>
          </div>
        </header>

        <section class="landing-hero" aria-labelledby="landing-title">
          <div class="landing-hero-grain" aria-hidden="true"></div>
          <div class="landing-hero-copy" data-depth=".1">
            <div class="landing-kicker"><span></span> INTELIGÊNCIA PRÓPRIA <i>·</i> IDEIAS EM MOVIMENTO</div>
            <h1 id="landing-title">PENSE<br>EM OUTRA<br><em>DIMENSÃO.</em></h1>
            <p>Uma IA para dar forma ao que você imagina. Clareza para começar. Espaço para ir além.</p>
            <div class="landing-hero-actions">
              <button class="landing-primary-cta" type="button" data-landing-start="signup">Começar com a Bloudia <span>↗</span></button>
              <a class="landing-secondary-cta" href="#landing-capabilities">Explore o sistema <span>↓</span></a>
            </div>
            <div class="landing-hero-note"><span class="landing-note-dot"></span> SUA IDEIA É O PONTO DE PARTIDA</div>
          </div>
          <div class="landing-hero-art" data-depth=".7" aria-hidden="true">
            <div class="landing-art-aura" data-depth=".3"></div>
            <div class="landing-art-orbit landing-art-orbit-one" data-depth=".4"></div>
            <div class="landing-art-orbit landing-art-orbit-two" data-depth=".25"></div>
            <div class="landing-art-object" data-depth="1">${heroCore}</div>
            <div class="landing-art-crosshair landing-art-crosshair-a" data-depth=".2">+</div>
            <div class="landing-art-crosshair landing-art-crosshair-b" data-depth=".35">+</div>
            <span class="landing-art-coordinate landing-art-coordinate-a" data-depth=".18">B / 001</span>
            <span class="landing-art-coordinate landing-art-coordinate-b" data-depth=".5">IDEA<br>ENGINE</span>
            <span class="landing-art-caption">NÚCLEO DE POSSIBILIDADES <b>01—03</b></span>
          </div>
          <div class="landing-hero-index"><span>01 / 04</span><span>UMA INTELIGÊNCIA FEITA PARA O PRÓXIMO PASSO</span><span>SCROLL PARA EXPLORAR ↓</span></div>
        </section>

        <section class="landing-capabilities landing-section-light" id="landing-capabilities" aria-labelledby="landing-capabilities-title">
          <div class="landing-section-intro landing-reveal">
            <div class="landing-eyebrow"><span>01</span> CAPACIDADES / UM NOVO FLUXO</div>
            <h2 id="landing-capabilities-title">Não é só uma resposta.<br><em>É impulso para seguir.</em></h2>
            <p>Da primeira pergunta ao projeto em construção — tudo começa com uma conversa.</p>
          </div>
          <div class="landing-capability-stage">
            <div class="landing-stage-mark landing-stage-mark-top">BLD / SYSTEMS</div>
            <div class="landing-capability-grid">
              <article class="landing-capability-card landing-capability-card-one landing-reveal" data-depth=".18">
                <div class="landing-card-top"><span>CAPACIDADE 01</span><span>THINK / 01</span></div>
                <div class="landing-card-visual landing-card-visual-think"><span class="landing-think-ring"></span><span class="landing-think-core">${icon("brain", 42)}</span><i></i><b></b></div>
                <h3>Pense com clareza.</h3>
                <p>Organize pensamentos, encontre conexões e descubra a pergunta certa.</p>
                <span class="landing-card-index">A—01</span>
              </article>
              <article class="landing-capability-card landing-capability-card-two landing-reveal" data-depth=".34">
                <div class="landing-card-top"><span>CAPACIDADE 02</span><span>EXPLORE / 02</span></div>
                <div class="landing-card-visual landing-card-visual-explore"><span class="landing-explore-grid"></span><span class="landing-explore-signal">${icon("search", 35)}</span><i></i><i></i><i></i></div>
                <h3>Explore sem se perder.</h3>
                <p>Pesquise um caminho, compare possibilidades e mantenha o contexto junto.</p>
                <span class="landing-card-index">B—02</span>
              </article>
              <article class="landing-capability-card landing-capability-card-three landing-reveal" data-depth=".5">
                <div class="landing-card-top"><span>CAPACIDADE 03</span><span>MAKE / 03</span></div>
                <div class="landing-card-visual landing-card-visual-make"><span class="landing-make-plane landing-make-plane-back"></span><span class="landing-make-plane landing-make-plane-front">${icon("code-2", 34)}</span><i></i></div>
                <h3>Transforme em projeto.</h3>
                <p>Saia do rascunho com um plano claro para testar, criar e melhorar.</p>
                <span class="landing-card-index">C—03</span>
              </article>
            </div>
            <div class="landing-stage-mark landing-stage-mark-bottom"><span>GRADE / 03</span><span>ARRASTE A IDEIA. MUDE A PERSPECTIVA.</span><span>↗</span></div>
          </div>
        </section>

        <section class="landing-conversation landing-section-dark" aria-labelledby="landing-conversation-title">
          <div class="landing-conversation-copy landing-reveal">
            <div class="landing-eyebrow"><span>02</span> CONVERSA / CONTEXTO VIVO</div>
            <h2 id="landing-conversation-title">O começo<br>pode ser simples.</h2>
            <p>Uma boa conversa não precisa de um briefing perfeito. Traga a ideia como ela está; a Bloudia ajuda a construir o próximo passo com você.</p>
            <button class="landing-quiet-cta" type="button" data-landing-start="signup">Abra seu espaço <span>↗</span></button>
          </div>
          <div class="landing-conversation-preview landing-reveal" aria-label="Prévia de uma conversa com Bloudia IA">
            <div class="landing-preview-header"><span class="landing-preview-brand">${brandMarkMarkup({ className: "landing-preview-mark", decorative: true })} BLOUDIA IA</span><span class="landing-preview-session"><i></i> CONVERSA NOVA</span><span class="landing-preview-menu">•••</span></div>
            <div class="landing-preview-content">
              <div class="landing-preview-kicker">SEU PONTO DE PARTIDA</div>
              <h3>Vamos por partes.</h3>
              <p>Não precisa ter tudo resolvido para começar.</p>
              <div class="landing-message-user"><span>VOCÊ</span><p>Quero criar algo novo, mas ainda estou juntando as ideias.</p></div>
              <div class="landing-message-assistant"><span class="landing-message-mark">${brandMarkMarkup({ className: "landing-preview-mark", decorative: true })}</span><div><span>BLOUDIA IA</span><p>Ótimo lugar para começar. O que você gostaria que essa ideia mudasse ou tornasse possível?</p></div></div>
              <div class="landing-message-compose"><span>Continue a ideia...</span><span class="landing-compose-send">${icon("arrow-up", 15)}</span></div>
            </div>
            <div class="landing-preview-foot"><span>CONTEXTO CONTINUA COM VOCÊ</span><span>PREVIEW / 001</span></div>
          </div>
        </section>

        <section class="landing-approach landing-section-light" id="landing-approach" aria-labelledby="landing-approach-title">
          <div class="landing-approach-art landing-reveal" aria-hidden="true">
            <div class="landing-approach-art-grid"></div>
            <div class="landing-approach-ring landing-approach-ring-one"></div>
            <div class="landing-approach-ring landing-approach-ring-two"></div>
            <div class="landing-approach-node landing-approach-node-one">01</div>
            <div class="landing-approach-node landing-approach-node-two">02</div>
            <div class="landing-approach-node landing-approach-node-three">03</div>
            <div class="landing-approach-axis"></div>
            <span class="landing-approach-coord">IDEA → IMPACT</span>
            <span class="landing-approach-signature">BLOUDIA / INTELLIGENCE</span>
          </div>
          <div class="landing-approach-copy landing-reveal">
            <div class="landing-eyebrow"><span>03</span> COMO FUNCIONA / POR DESIGN</div>
            <h2 id="landing-approach-title">Menos atrito.<br><em>Mais intenção.</em></h2>
            <p>A Bloudia acompanha o fio da conversa: entende o que você quer fazer, abre caminhos e ajuda a transformar um plano em algo que existe.</p>
            <ol class="landing-approach-steps">
              <li><span>01</span><div><b>Entenda</b><small>Encontre o que importa na ideia.</small></div></li>
              <li><span>02</span><div><b>Explore</b><small>Veja opções sem perder o contexto.</small></div></li>
              <li><span>03</span><div><b>Avance</b><small>Leve a conversa para a prática.</small></div></li>
            </ol>
          </div>
        </section>

        <section class="landing-final-cta landing-section-dark" aria-labelledby="landing-final-title">
          <div class="landing-final-orbit" aria-hidden="true"></div>
          <div class="landing-final-copy landing-reveal">
            <div class="landing-eyebrow"><span>04</span> PRONTO QUANDO VOCÊ ESTIVER</div>
            <h2 id="landing-final-title">A próxima ideia<br>pode começar <em>aqui.</em></h2>
            <p>Sem precisar ter tudo pronto. Só precisa dar o primeiro passo.</p>
            <button class="landing-primary-cta" type="button" data-landing-start="signup">Começar agora <span>↗</span></button>
          </div>
          <div class="landing-final-mark" aria-hidden="true">${brandMarkMarkup({ className: "landing-final-brand-mark", decorative: true })}</div>
        </section>

        <footer class="landing-footer">
          <a class="landing-footer-brand" href="./">BLOUDIA <span>IA</span></a>
          <span class="landing-footer-note">INTELIGÊNCIA PARA IDEIAS EM MOVIMENTO.</span>
          <div class="landing-footer-links"><a href="#landing-capabilities">Capacidades</a><a href="#landing-approach">Como funciona</a><button type="button" data-landing-start="signin">Entrar</button></div>
        </footer>
      </main>
    `;
    this.setupRevealMotion();
    this.updateScrollMotion();
  }
}
