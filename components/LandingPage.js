import { icon } from "../utils/dom.js";
import { brandMarkMarkup } from "./BrandMark.js";

const systemArtwork = `
  <svg class="landing-wireframe-art" viewBox="0 0 620 500" role="img" aria-label="Diagrama abstrato de uma rede de ideias em construção">
    <defs>
      <pattern id="landing-grid" width="24" height="24" patternUnits="userSpaceOnUse">
        <path d="M24 0H0V24" fill="none" stroke="currentColor" stroke-opacity=".12" stroke-width=".7" />
      </pattern>
      <radialGradient id="landing-core-glow">
        <stop offset="0" stop-color="currentColor" stop-opacity=".22" />
        <stop offset="1" stop-color="currentColor" stop-opacity="0" />
      </radialGradient>
      <linearGradient id="landing-core-face" x1="0" x2="1" y1="0" y2="1">
        <stop offset="0" stop-color="currentColor" stop-opacity=".22" />
        <stop offset="1" stop-color="currentColor" stop-opacity=".025" />
      </linearGradient>
    </defs>
    <rect x="32" y="24" width="556" height="452" fill="url(#landing-grid)" opacity=".75" />
    <ellipse class="landing-art-orbit landing-art-orbit-a" cx="318" cy="255" rx="210" ry="92" transform="rotate(-25 318 255)" />
    <ellipse class="landing-art-orbit landing-art-orbit-b" cx="318" cy="255" rx="177" ry="126" transform="rotate(39 318 255)" />
    <ellipse class="landing-art-orbit landing-art-orbit-c" cx="318" cy="255" rx="144" ry="158" transform="rotate(88 318 255)" />
    <g class="landing-art-lines">
      <path d="M112 322 207 260 300 300 411 204 511 239" />
      <path d="m207 260 13-105 103 44 88 5" />
      <path d="m300 300 25 95 105-31 81-125" />
      <path d="m220 155 81-72 107 76" />
      <path d="m411 204 30-107 84 40-14 102" />
      <path d="m112 322 72 83 141-10" />
      <path d="m325 395 4-94 82-97" />
      <path d="m301 300 110-96 99 35" />
    </g>
    <g class="landing-art-cubes">
      <path d="m274 176 44-25 44 25v51l-44 26-44-26z M318 151v51m-44-26 44 26 44-26m-44 26v51" />
      <path d="m123 281 28-16 28 16v33l-28 16-28-16z M151 265v33m-28-17 28 17 28-17m-28 17v33" />
      <path d="m395 321 35-20 35 20v40l-35 20-35-20z M430 301v40m-35-20 35 20 35-20m-35 20v40" />
    </g>
    <circle class="landing-art-halo" cx="318" cy="202" r="92" fill="url(#landing-core-glow)" />
    <path class="landing-art-core" d="m318 164 34 19v39l-34 20-34-20v-39z M318 164v39m-34-20 34 20 34-20m-34 20v39" />
    <g class="landing-art-nodes">
      <circle cx="112" cy="322" r="5" /><circle cx="207" cy="260" r="4" />
      <circle cx="220" cy="155" r="4" /><circle cx="301" cy="83" r="4" />
      <circle cx="411" cy="204" r="5" /><circle cx="511" cy="239" r="4" />
      <circle cx="325" cy="395" r="5" /><circle cx="184" cy="405" r="3" />
      <circle cx="441" cy="97" r="3" /><circle cx="510" cy="137" r="5" />
    </g>
    <g class="landing-art-sparks"><path d="M87 180h12m-6-6v12m384 206h12m-6-6v12M473 76h10m-5-5v10" /></g>
  </svg>`;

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
            <span class="landing-brand-word">BLOUDIA<span class="landing-brand-signal">.</span></span>
          </a>
          <nav class="landing-nav" aria-label="Navegação principal">
            <a href="#landing-modules">Módulos</a>
            <a href="#landing-how">Como funciona</a>
          </nav>
          <div class="landing-header-actions">
            <button class="landing-login" type="button" data-landing-start="signin">Entrar</button>
            <button class="landing-header-cta" type="button" data-landing-start="signup">Criar conta <span>${icon("arrow-up-right", 15)}</span></button>
          </div>
        </header>

        <section class="landing-hero" aria-labelledby="landing-title">
          <div class="landing-hero-copy">
            <div class="landing-kicker"><span class="landing-kicker-dot"></span> BLOUDIA / SUA IA PRÓPRIA <span class="landing-kicker-divider">·</span> SOLO OU SQUAD</div>
            <h1 id="landing-title">IDEIAS EM<br><em>MODO PLAY.</em></h1>
            <p>Converse, pesquise e tire projetos do rascunho sem perder o ritmo. Uma IA própria para transformar curiosidade em próximo passo.</p>
            <div class="landing-hero-actions">
              <button class="landing-primary-cta" type="button" data-landing-start="signup">Abrir meu espaço ${icon("arrow-up-right", 17)}</button>
              <a class="landing-secondary-cta" href="#landing-modules">Ver o que dá para fazer <span>${icon("arrow-down-right", 15)}</span></a>
            </div>
            <div class="landing-proof"><span class="landing-proof-mark">${icon("sparkles", 14)}</span> Uma boa ideia fica melhor em boa companhia.</div>
          </div>
          <div class="landing-visual" aria-label="Visualização abstrata do sistema Bloudia">
            <div class="landing-visual-meta"><span>MAPA DE IDEIAS <b>01 / 03</b></span><span class="landing-visual-live"><i></i> IDEIA EM MOVIMENTO</span></div>
            <div class="landing-visual-frame">
              <div class="landing-art-caption landing-art-caption-top"><span>BLD—CORE</span><span>COORD. 04.27</span></div>
              ${systemArtwork}
              <div class="landing-art-tag landing-art-tag-a"><span>01</span> CONTEXTO</div>
              <div class="landing-art-tag landing-art-tag-b"><span>02</span> IDEIA</div>
              <div class="landing-art-tag landing-art-tag-c"><span>03</span> PRÓXIMO PASSO</div>
              <div class="landing-art-caption landing-art-caption-bottom"><span>ENTRADA / CONVERSA</span><span>SAÍDA / POSSIBILIDADES</span></div>
            </div>
            <div class="landing-visual-index"><span>FIG. 01</span><span>SOLO OU SQUAD. SEM PERDER O FIO.</span></div>
          </div>
        </section>

        <section class="landing-showcase" id="landing-modules" aria-labelledby="landing-showcase-title">
          <aside class="landing-vertical-label"><span>01 / SISTEMA EM USO</span><i></i><span>BLOUDIA — CORE</span></aside>
          <div class="landing-showcase-content">
            <div class="landing-showcase-heading">
              <div class="landing-section-eyebrow">NÚCLEO DE IDEIAS <span>·</span> SESSÃO DEMO</div>
              <h2 id="landing-showcase-title">Sua próxima<br>missão começa aqui.</h2>
              <p>De uma ideia solta a um plano que dá para colocar em prática. Escolha um caminho, mude de rota, continue a conversa.</p>
              <div class="landing-spec-list">
                <div><span class="landing-spec-index">01</span><span><b>CONVERSAR</b><small>Construa contexto sem começar do zero</small></span><span class="landing-spec-mark">${icon("arrow-up-right", 14)}</span></div>
                <div><span class="landing-spec-index">02</span><span><b>EXPLORAR</b><small>Pesquise e compare caminhos possíveis</small></span><span class="landing-spec-mark">${icon("arrow-up-right", 14)}</span></div>
                <div><span class="landing-spec-index">03</span><span><b>CONSTRUIR</b><small>Transforme um plano em projeto</small></span><span class="landing-spec-mark">${icon("arrow-up-right", 14)}</span></div>
              </div>
              <button class="landing-text-link" type="button" data-landing-start="signup">Experimentar a Bloudia ${icon("arrow-up-right", 15)}</button>
            </div>
            <div class="landing-demo-shell" aria-label="Exemplo de conversa na Bloudia">
              <div class="landing-demo-top"><span><i></i> BLOUDIA / CONVERSA</span><span>DEMO—001</span></div>
              <div class="landing-demo-window">
                <div class="landing-demo-rail"><span>${brandMarkMarkup({ className: "landing-demo-brand-mark", decorative: true })}</span><i></i><i></i><i></i><b>+</b></div>
                <div class="landing-demo-chat">
                  <div class="landing-demo-overline">UMA CONVERSA, UM PRIMEIRO PASSO</div>
                  <h3>Vamos por partes.</h3>
                  <p class="landing-demo-lead">Não precisa ter tudo resolvido para começar.</p>
                  <div class="landing-demo-question"><span>VOCÊ / SQUAD</span><p>A galera quer organizar uma noite de jogos. Como a gente transforma isso num evento legal?</p></div>
                  <div class="landing-demo-answer"><span class="landing-demo-answer-mark">${brandMarkMarkup({ className: "landing-demo-answer-brand", decorative: true })}</span><div><span>BLOUDIA</span><p>Vamos fechar jogo, formato e horário primeiro. Depois montamos uma chamada simples e um jeito fácil de confirmar quem vem.</p></div></div>
                  <div class="landing-demo-compose"><span>Continue a ideia...</span><span>${icon("arrow-up", 14)}</span></div>
                </div>
              </div>
              <div class="landing-demo-foot"><span>01 / CONVERSA COM CONTEXTO</span><span>SEU PRÓXIMO PASSO COMEÇA AQUI <b>↗</b></span></div>
            </div>
          </div>
        </section>

        <section class="landing-how" id="landing-how" aria-labelledby="landing-how-title">
          <div class="landing-how-art" aria-hidden="true">
            <div class="landing-how-art-grid"></div>
            <svg viewBox="0 0 440 270" class="landing-network-art">
              <path d="M38 185h74l39-94h74l46 94h66l58-104" />
              <path d="M38 185l68-73 45-21 74 98 53-113 59 113 58-104" />
              <path d="M112 185l-6-73m45-21 74 98m0-98 74 98m-21 0 53-113" />
              <path d="M38 185h74m0 0h39m0 0h74m0 0h46m0 0h66" class="landing-network-baseline" />
              <circle cx="38" cy="185" r="6" /><circle cx="106" cy="112" r="5" /><circle cx="151" cy="91" r="7" /><circle cx="225" cy="91" r="5" /><circle cx="225" cy="185" r="8" /><circle cx="278" cy="72" r="5" /><circle cx="337" cy="185" r="7" /><circle cx="395" cy="81" r="6" />
              <rect x="137" y="77" width="28" height="28" rx="2" /><rect x="211" y="171" width="28" height="28" rx="2" /><rect x="323" y="171" width="28" height="28" rx="2" />
            </svg>
            <div class="landing-how-art-label">IDEIA <span>→</span> CAMINHO</div>
            <span class="landing-how-art-coord">MAPA / 02.01</span>
          </div>
          <div class="landing-how-copy">
            <div class="landing-section-eyebrow">POR QUE E COMO <span>·</span> SEM COMPLICAÇÃO</div>
            <h2 id="landing-how-title">Puxe o fio.<br><em>Veja até onde vai.</em></h2>
            <p>Traga uma curiosidade, um desafio do seu squad ou um projeto pela metade. A Bloudia ajuda a entender o que importa, explorar opções e avançar — sem exigir que tudo esteja pronto.</p>
            <div class="landing-how-steps"><span><b>01</b> Pense junto</span><span><b>02</b> Explore opções</span><span><b>03</b> Construa no seu ritmo</span></div>
          </div>
        </section>

        <section class="landing-metrics" aria-label="O que move a Bloudia">
          <div class="landing-metric-intro"><span>SEU PRÓXIMO NÍVEL, NO SEU RITMO</span><p>Uma ideia de cada vez.<br>Sem tela de game over.</p></div>
          <div class="landing-metric"><strong>01</strong><span>IA própria</span></div>
          <div class="landing-metric"><strong>03</strong><span>modos: conversar, explorar, criar</span></div>
          <div class="landing-metric"><strong>∞</strong><span>próximas fases para inventar</span></div>
        </section>

        <footer class="landing-footer">
          <a class="landing-footer-brand" href="./">BLOUDIA<span>.</span></a>
          <span class="landing-footer-note">INTELIGÊNCIA PRÓPRIA. IDEIAS EM MOVIMENTO.</span>
          <div class="landing-footer-links"><a href="#landing-modules">Módulos</a><a href="#landing-how">Como funciona</a><button type="button" data-landing-start="signin">Entrar</button></div>
        </footer>
      </main>
    `;
  }
}
