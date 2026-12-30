const modeExamples = [
  ["“Me ajuda a organizar a ideia do meu app.”", "Tire dúvidas, organize o pensamento e desenvolva ideias conversando."],
  ["“Pesquise o que existe de parecido e compare.”", "O Agente pesquisa na web. Com seus apps conectados, prepara e-mails e issues, e só envia depois que você aprova."],
  ["“Crie um site para a minha cafeteria.”", "Descreva o que precisa e receba um projeto web para continuar desenvolvendo."],
  ["“Vamos pensar em voz alta sobre o lançamento.”", "Fale, ouça a resposta narrada e releia tudo no histórico."],
];

const markPaths = [
  "M24 5C13.5 5 5 13.5 5 24s8.5 19 19 19 19-8.5 19-19H31.5c0 4.2-3.3 7.5-7.5 7.5s-7.5-3.3-7.5-7.5 3.3-7.5 7.5-7.5V5Z",
  "M24 17.5 29.3 6.5h13L31.3 17.5H24Zm0 12.5 7.4-12h10.8L30.5 30H24Z",
];

export class LandingPage {
  constructor(root, { onStart, onOpenBlou } = {}) {
    this.root = root;
    this.onStart = onStart;
    this.onOpenBlou = onOpenBlou;
    this.root.className = "landing-root";
    this.frame = 0;
    this.pointer = { x: -999, y: -999 };
    this.selectedMode = 0;
    this.handleClick = (event) => {
      const blou = event.target.closest?.("[data-landing-blou]");
      if (blou) {
        event.preventDefault();
        this.onOpenBlou?.();
        return;
      }
      const start = event.target.closest?.("[data-landing-start]");
      if (start) {
        event.preventDefault();
        this.onStart?.(start.dataset.landingStart === "signin" ? "signin" : "signup");
        return;
      }
      const tab = event.target.closest?.("[data-landing-mode]");
      if (tab) this.pickMode(Number(tab.dataset.landingMode));
    };
    this.handleKeydown = (event) => {
      const tab = event.target.closest?.("[data-landing-mode]");
      if (!tab || !["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
      event.preventDefault();
      const next = event.key === "Home" ? 0 : event.key === "End" ? modeExamples.length - 1
        : (Number(tab.dataset.landingMode) + (event.key === "ArrowRight" ? 1 : -1) + modeExamples.length) % modeExamples.length;
      this.pickMode(next, true);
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

  pickMode(index, focus = false) {
    const selected = Math.max(0, Math.min(modeExamples.length - 1, Number(index) || 0));
    this.selectedMode = selected;
    this.root.querySelectorAll?.("[data-landing-mode]")?.forEach((tab, tabIndex) => {
      const active = selected === tabIndex;
      tab.setAttribute("aria-selected", String(active));
      tab.tabIndex = active ? 0 : -1;
      if (active && focus) tab.focus({ preventScroll: true });
    });
    const ask = this.root.querySelector?.(".ask");
    const answer = this.root.querySelector?.(".answer");
    if (answer) answer.textContent = modeExamples[selected][1];
    clearInterval(this.typingTimer);
    const text = modeExamples[selected][0];
    if (globalThis.matchMedia?.("(prefers-reduced-motion: reduce)").matches || !ask) {
      if (ask) ask.textContent = text;
      return;
    }
    ask.textContent = "";
    let indexInText = 0;
    this.typingTimer = setInterval(() => {
      ask.textContent = text.slice(0, ++indexInText);
      if (indexInText >= text.length) clearInterval(this.typingTimer);
    }, 22);
  }

  buildCanvas() {
    if (typeof document.createElement !== "function" || typeof Path2D !== "function") return [];
    this.measureContext = document.createElement("canvas").getContext("2d");
    if (!this.measureContext) return [];
    return markPaths.map((path) => new Path2D(path));
  }

  setupCanvas() {
    this.canvas = this.root.querySelector?.("#landing-points");
    this.context = this.canvas?.getContext?.("2d") ?? null;
    if (!this.canvas || !this.context) return;
    this.markPoints = this.buildCanvas();
    this.resizeCanvas();
    this.canvas.onpointermove = (event) => {
      const bounds = this.canvas.getBoundingClientRect();
      this.pointer = { x: event.clientX - bounds.left, y: event.clientY - bounds.top };
    };
    this.canvas.onpointerdown = (event) => {
      const bounds = this.canvas.getBoundingClientRect();
      this.pointer = { x: event.clientX - bounds.left, y: event.clientY - bounds.top };
      this.burst = 9;
    };
    this.canvas.onpointerleave = this.canvas.onpointerup = this.canvas.onpointercancel = () => {
      this.pointer = { x: -999, y: -999 };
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
    const ratio = Math.min(globalThis.devicePixelRatio || 1, 2);
    this.width = Math.max(1, this.canvas.clientWidth);
    this.height = Math.max(1, this.canvas.clientHeight);
    this.canvas.width = Math.round(this.width * ratio);
    this.canvas.height = Math.round(this.height * ratio);
    this.context.setTransform(ratio, 0, 0, ratio, 0, 0);
    const size = Math.min(this.width, this.height) * .92;
    const scale = size / 48;
    const offsetX = (this.width - size) / 2;
    const offsetY = (this.height - size) / 2;
    const step = Math.max(7, size / 42);
    const reducedMotion = globalThis.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    this.dots = [];
    for (let y = 0; y < size; y += step) {
      for (let x = 0; x < size; x += step) {
        if (!this.markPoints.some((path) => this.measureContext.isPointInPath(path, x / scale, y / scale))) continue;
        const homeX = offsetX + x;
        const homeY = offsetY + y;
        this.dots.push({ x: reducedMotion ? homeX : Math.random() * this.width, y: reducedMotion ? homeY : Math.random() * this.height,
          homeX, homeY, vx: 0, vy: 0, radius: step * .36, phase: (homeX + homeY) / 60 });
      }
    }
    this.drawCanvas(0, true);
  }

  drawCanvas(time, stationary = false) {
    if (!this.context || !this.dots) return;
    this.context.clearRect(0, 0, this.width, this.height);
    this.context.fillStyle = globalThis.getComputedStyle?.(this.canvas)?.getPropertyValue("--ui-accent")?.trim() || "#1f5bff";
    const reducedMotion = globalThis.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    for (const dot of this.dots) {
      if (!stationary && !reducedMotion) {
        const dx = dot.x - this.pointer.x;
        const dy = dot.y - this.pointer.y;
        const distance = Math.hypot(dx, dy) || 1;
        const force = distance < 90 ? (90 - distance) / 14 + (this.burst || 0) : 0;
        dot.vx = (dot.vx + (dot.homeX - dot.x) * .03 + dx / distance * force) * .84;
        dot.vy = (dot.vy + (dot.homeY - dot.y) * .03 + dy / distance * force) * .84;
        dot.x += dot.vx;
        dot.y += dot.vy;
      }
      const size = dot.radius * (reducedMotion ? 1 : 1 + Math.sin(time / 800 + dot.phase) * .3);
      this.context.beginPath();
      this.context.arc(dot.x, dot.y, size, 0, Math.PI * 2);
      this.context.fill();
    }
    this.burst = Math.max(0, (this.burst || 0) - .7);
  }

  startCanvas() {
    if (!this.canvas) this.setupCanvas();
    if (!this.context || globalThis.matchMedia?.("(prefers-reduced-motion: reduce)").matches || this.frame) return;
    const animate = (time) => {
      if (this.root.hidden) { this.frame = 0; return; }
      this.drawCanvas(time || 0);
      this.frame = requestAnimationFrame(animate);
    };
    this.frame = requestAnimationFrame(animate);
  }

  stopCanvas() {
    if (this.frame) cancelAnimationFrame(this.frame);
    this.frame = 0;
  }

  render() {
    this.root.innerHTML = `
      <div class="landing-page">
        <header class="pad landing-nav-header"><b>Bloudia</b><nav aria-label="Acesso"><a href="#bloud" data-landing-blou>Bloud</a><a href="#entrar" data-landing-start="signin">Entrar</a></nav></header>
        <main>
          <div class="hero">
            <canvas id="landing-points" aria-label="Símbolo do Bloudia em pontos; toque para espalhar" role="img"></canvas>
            <h1 class="pad">Bloudia</h1>
            <div class="intro pad"><p>Converse, pesquise e crie sites no mesmo lugar.</p><a class="go" href="#cadastro" data-landing-start="signup">Criar conta</a></div>
          </div>
          <section class="pad landing-modes">
            <h2>Escolha como quer trabalhar.</h2>
            <div class="tabs" role="tablist" aria-label="Modos da Bloudia">
              <button type="button" id="landing-tab-chat" role="tab" aria-controls="landing-examples" aria-selected="true" tabindex="0" data-landing-mode="0">Chat</button>
              <button type="button" id="landing-tab-agent" role="tab" aria-controls="landing-examples" aria-selected="false" tabindex="-1" data-landing-mode="1">Agente</button>
              <button type="button" id="landing-tab-site" role="tab" aria-controls="landing-examples" aria-selected="false" tabindex="-1" data-landing-mode="2">Site</button>
              <button type="button" id="landing-tab-voice" role="tab" aria-controls="landing-examples" aria-selected="false" tabindex="-1" data-landing-mode="3">Voz</button>
            </div>
            <div class="demo" id="landing-examples" role="tabpanel" aria-live="polite" aria-labelledby="landing-tab-chat"><p class="ask">“Me ajuda a organizar a ideia do meu app.”</p><p class="answer">Tire dúvidas, organize o pensamento e desenvolva ideias conversando.</p></div>
          </section>
        </main>
        <footer class="pad landing-footer"><a href="#cadastro" data-landing-start="signup">Criar conta</a><p>Os exemplos desta página são ilustrativos.</p></footer>
      </div>`;
    this.pickMode(0);
    this.setupCanvas();
  }
}
