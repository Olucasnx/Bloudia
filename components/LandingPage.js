import { brandMarkMarkup } from "./BrandMark.js";

const modeCopy = [
  { id: "chat", label: "Chat", title: "Pense em voz alta.", copy: "Converse com a Bloudia, organize ideias e transforme dúvidas em próximos passos." },
  { id: "agent", label: "Agente", title: "Pesquise com contexto.", copy: "Explore a web e apps conectados. Ações externas continuam sujeitas à sua aprovação." },
  { id: "site", label: "Site", title: "Tire projetos do papel.", copy: "Descreva seu site, revise os arquivos gerados e salve o projeto no seu dispositivo." },
  { id: "voice", label: "Voz", title: "Converse falando.", copy: "Use o microfone e a narração quando o navegador e os serviços de voz forem compatíveis." },
];

const maskPaths = [
  "M24 16C19.6 16 16 19.6 16 24l7.2 7.7c.3.2.7.3 1.1.3 4.2 0 7.7-3.6 7.7-8h-4.1c0 2.2-1.8 3.9-3.9 4l-3.9-4c0-2.2 1.8-4 4-4v-4Z",
  "M24 20 28 16h4l-4 4h-4Zm0 4 4-4h4l-4 4h-4Z",
];

export class LandingPage {
  constructor(root, { onStart } = {}) {
    this.root = root;
    this.onStart = onStart;
    this.root.className = "landing-root";
    this.frame = 0;
    this.pointer = { x: -1000, y: -1000, active: false };
    this.handleClick = (event) => {
      const start = event.target.closest?.("[data-landing-start]");
      if (start) {
        event.preventDefault?.();
        this.onStart?.(start.dataset.landingStart === "signin" ? "signin" : "signup");
        return;
      }
      const tab = event.target.closest?.("[data-landing-tab]");
      if (tab) this.selectMode(tab.dataset.landingTab, true);
    };
    this.handleKeydown = (event) => {
      const tab = event.target.closest?.("[data-landing-tab]");
      if (!tab || !["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
      event.preventDefault();
      const index = modeCopy.findIndex(({ id }) => id === tab.dataset.landingTab);
      const next = event.key === "Home" ? 0 : event.key === "End" ? modeCopy.length - 1
        : (index + (event.key === "ArrowRight" ? 1 : -1) + modeCopy.length) % modeCopy.length;
      this.selectMode(modeCopy[next].id, true);
    };
    this.root.addEventListener("click", this.handleClick);
    this.root.addEventListener("keydown", this.handleKeydown);
    this.render();
  }

  show() {
    this.root.hidden = false;
    document.body.classList.add("landing-active");
    this.startCanvas();
  }

  hide() {
    this.root.hidden = true;
    document.body.classList.remove("landing-active");
    this.stopCanvas();
  }

  selectMode(id, focus = false) {
    const index = modeCopy.findIndex((mode) => mode.id === id);
    if (index < 0) return;
    this.root.querySelectorAll?.("[data-landing-tab]")?.forEach((tab, i) => {
      const selected = i === index;
      tab.setAttribute("aria-selected", String(selected));
      tab.tabIndex = selected ? 0 : -1;
      if (selected && focus) tab.focus({ preventScroll: true });
    });
    const panel = this.root.querySelector("[data-landing-mode-panel]");
    if (!panel) return;
    panel.setAttribute("aria-labelledby", `landing-tab-${id}`);
    panel.innerHTML = `<span class="landing-mode-index">0${index + 1} / 04</span><div><h3>${modeCopy[index].title}</h3><p>${modeCopy[index].copy}</p></div>`;
  }

  createDotMask() {
    if (typeof document.createElement !== "function" || typeof Path2D !== "function") return [];
    const size = 144;
    const mask = document.createElement("canvas");
    mask.width = size;
    mask.height = size;
    const context = mask.getContext("2d", { willReadFrequently: true });
    if (!context) return [];
    context.setTransform(3, 0, 0, 3, -100.8, -100.8);
    context.fillStyle = "#fff";
    for (const path of maskPaths) context.fill(new Path2D(path));
    context.setTransform(1, 0, 0, 1, 0, 0);
    const pixels = context.getImageData(0, 0, size, size).data;
    const points = [];
    for (let y = 2; y < size; y += 4) {
      for (let x = 2; x < size; x += 4) {
        if (pixels[(y * size + x) * 4 + 3] > 40) points.push({ x, y });
      }
    }
    return points;
  }

  setupCanvas() {
    this.canvas = this.root.querySelector?.("#landing-points");
    if (!this.canvas || typeof this.canvas.getContext !== "function") return;
    this.context = this.canvas.getContext("2d");
    if (!this.context) return;
    this.maskPoints = this.createDotMask();
    this.resizeCanvas();
    this.canvas.onpointermove = (event) => {
      const bounds = this.canvas.getBoundingClientRect();
      this.pointer = { x: event.clientX - bounds.left, y: event.clientY - bounds.top, active: true };
    };
    this.canvas.onpointerdown = (event) => {
      const bounds = this.canvas.getBoundingClientRect();
      this.pointer = { x: event.clientX - bounds.left, y: event.clientY - bounds.top, active: true, burst: 12 };
    };
    this.canvas.onpointerleave = this.canvas.onpointercancel = () => {
      this.pointer.active = false;
      this.pointer.burst = 0;
    };
    if (typeof ResizeObserver === "function") {
      this.resizeObserver = new ResizeObserver(() => this.resizeCanvas());
      this.resizeObserver.observe(this.canvas);
    } else {
      this.resizeHandler = () => this.resizeCanvas();
      window.addEventListener("resize", this.resizeHandler, { passive: true });
    }
  }

  resizeCanvas() {
    if (!this.canvas || !this.context) return;
    const rect = this.canvas.getBoundingClientRect();
    const ratio = Math.min(globalThis.devicePixelRatio || 1, 2);
    this.width = Math.max(1, rect.width);
    this.height = Math.max(1, rect.height);
    this.canvas.width = Math.round(this.width * ratio);
    this.canvas.height = Math.round(this.height * ratio);
    this.context.setTransform(ratio, 0, 0, ratio, 0, 0);
    const symbolSize = Math.min(this.width * .72, this.height * .92, 390);
    const scale = symbolSize / 144;
    const left = (this.width - symbolSize) / 2;
    const top = (this.height - symbolSize) / 2;
    const reducedMotion = globalThis.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    this.dots = this.maskPoints.map(({ x, y }, index) => {
      const homeX = left + x * scale;
      const homeY = top + y * scale;
      return { x: homeX, y: homeY, homeX, homeY, vx: 0, vy: 0, radius: Math.max(1, scale * (index % 3 ? 1.05 : 1.3)), phase: index * .17, reducedMotion };
    });
    this.drawCanvas(0, true);
  }

  drawCanvas(time = 0, stationary = false) {
    if (!this.context || !this.dots?.length) return;
    const context = this.context;
    context.clearRect(0, 0, this.width, this.height);
    context.fillStyle = "#fff";
    for (const dot of this.dots) {
      if (!stationary && !dot.reducedMotion) {
        const dx = dot.x - this.pointer.x;
        const dy = dot.y - this.pointer.y;
        const distance = Math.hypot(dx, dy) || 1;
        const force = this.pointer.active && distance < 88 ? (88 - distance) * .2 + (this.pointer.burst || 0) : 0;
        dot.vx = (dot.vx + (dot.homeX - dot.x) * .035 + dx / distance * force) * .82;
        dot.vy = (dot.vy + (dot.homeY - dot.y) * .035 + dy / distance * force) * .82;
        dot.x += dot.vx;
        dot.y += dot.vy;
      }
      const pulse = dot.reducedMotion ? 1 : 1 + Math.sin(time / 850 + dot.phase) * .12;
      context.beginPath();
      context.arc(dot.x, dot.y, dot.radius * pulse, 0, Math.PI * 2);
      context.fill();
    }
    if (this.pointer.burst) this.pointer.burst = Math.max(0, this.pointer.burst - .7);
  }

  startCanvas() {
    if (!this.canvas) this.setupCanvas();
    if (!this.context || globalThis.matchMedia?.("(prefers-reduced-motion: reduce)").matches || this.frame) return;
    const tick = (time) => {
      if (this.root.hidden) { this.frame = 0; return; }
      this.drawCanvas(time);
      this.frame = requestAnimationFrame(tick);
    };
    this.frame = requestAnimationFrame(tick);
  }

  stopCanvas() {
    if (this.frame) cancelAnimationFrame(this.frame);
    this.frame = 0;
  }

  render() {
    this.root.innerHTML = `
      <main class="landing-page">
        <header class="landing-header">
          <a class="landing-brand" href="./" aria-label="Bloudia IA, início">
            ${brandMarkMarkup({ className: "landing-brand-mark", decorative: true })}<span>Bloudia</span>
          </a>
          <nav class="landing-nav" aria-label="Navegação principal">
            <a href="#landing-modes">O que você pode fazer</a>
          </nav>
          <div class="landing-header-actions">
            <button class="landing-login" type="button" data-landing-start="signin">Entrar</button>
            <button class="landing-header-cta" type="button" data-landing-start="signup">Criar conta <span aria-hidden="true">↗</span></button>
          </div>
        </header>
        <section class="landing-hero" aria-labelledby="landing-title">
          <canvas id="landing-points" class="landing-points" role="img" aria-label="Símbolo da Bloudia formado por pontos; mova o ponteiro ou toque para espalhá-los"></canvas>
          <h1 id="landing-title">Bloudia</h1>
          <div class="landing-intro">
            <p>Converse, pesquise e crie sites no mesmo lugar.</p>
            <button class="landing-primary-cta" type="button" data-landing-start="signup">Criar conta <span aria-hidden="true">↗</span></button>
          </div>
          <span class="landing-hero-index" aria-hidden="true">INTELIGÊNCIA PARA IDEIAS EM MOVIMENTO · 01—04</span>
        </section>
        <section class="landing-mode-section" id="landing-modes" aria-labelledby="landing-modes-title">
          <p class="landing-eyebrow">UM ESPAÇO, VÁRIAS FORMAS DE AVANÇAR</p>
          <h2 id="landing-modes-title">Escolha como quer trabalhar.</h2>
          <div class="landing-tabs" role="tablist" aria-label="Modos da Bloudia">
            ${modeCopy.map((mode, index) => `<button id="landing-tab-${mode.id}" type="button" role="tab" aria-controls="landing-mode-panel" aria-selected="${index === 0}" tabindex="${index === 0 ? 0 : -1}" data-landing-tab="${mode.id}">${mode.label}</button>`).join("")}
          </div>
          <div class="landing-mode-panel" id="landing-mode-panel" role="tabpanel" aria-live="polite" aria-labelledby="landing-tab-chat" data-landing-mode-panel>
            <span class="landing-mode-index">01 / 04</span><div><h3>${modeCopy[0].title}</h3><p>${modeCopy[0].copy}</p></div>
          </div>
          <p class="landing-mode-note">Os modos disponíveis dependem da sua conta, das permissões e dos recursos de voz do dispositivo.</p>
        </section>
        <footer class="landing-footer">
          <p class="landing-footer-kicker">IDEIAS EM MOVIMENTO</p>
          <h2>O próximo passo<br>começa com uma conversa.</h2>
          <button class="landing-footer-cta" type="button" data-landing-start="signup">Começar com a Bloudia <span aria-hidden="true">↗</span></button>
          <div class="landing-footer-bottom"><a href="./" aria-label="Bloudia, voltar ao início">BLOUDIA <span>IA</span></a><span>INTELIGÊNCIA PRÓPRIA · IDEIAS EM MOVIMENTO</span><button type="button" data-landing-start="signin">Entrar</button></div>
        </footer>
      </main>`;
    this.selectMode("chat");
    this.setupCanvas();
  }
}
