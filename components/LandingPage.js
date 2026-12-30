import { brandMarkMarkup } from "./BrandMark.js";

const modeExamples = [
  { name: "Chat", detail: "Ideias e conversas", prompt: "“Me ajuda a organizar a ideia do meu app.”", response: "Tire dúvidas, organize o pensamento e desenvolva ideias conversando." },
  { name: "Agente", detail: "Pesquisa e tarefas", prompt: "“Pesquise o que existe de parecido e compare.”", response: "O Agente pesquisa na web e prepara ações para você revisar antes de aprovar." },
  { name: "Site", detail: "Páginas e protótipos", prompt: "“Crie um site para a minha cafeteria.”", response: "Descreva o que precisa e receba um projeto web para continuar desenvolvendo." },
  { name: "Voz", detail: "Fale e escute", prompt: "“Vamos pensar em voz alta sobre o lançamento.”", response: "Fale, ouça a resposta narrada e releia tudo no histórico." },
];

export class LandingPage {
  constructor(root, { onStart } = {}) {
    this.root = root;
    this.onStart = onStart;
    this.root.className = "landing-root";
    this.selectedMode = 0;
    this.previewAnimationToken = 0;
    this.autoplayDelay = 6500;
    this.autoplayTimer = null;
    this.pointerInside = false;
    this.focusInside = false;
    this.handlePointerEnter = () => {
      this.pointerInside = true;
      this.clearAutoplay();
    };
    this.handlePointerLeave = () => {
      this.pointerInside = false;
      this.scheduleAutoplay();
    };
    this.handleFocusIn = () => {
      this.focusInside = true;
      this.clearAutoplay();
    };
    this.handleFocusOut = (event) => {
      if (this.root.contains?.(event.relatedTarget)) return;
      this.focusInside = false;
      this.scheduleAutoplay();
    };
    this.handleVisibilityChange = () => this.scheduleAutoplay();
    this.handleClick = (event) => {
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
    this.root.addEventListener("pointerenter", this.handlePointerEnter);
    this.root.addEventListener("pointerleave", this.handlePointerLeave);
    this.root.addEventListener("focusin", this.handleFocusIn);
    this.root.addEventListener("focusout", this.handleFocusOut);
    globalThis.document?.addEventListener?.("visibilitychange", this.handleVisibilityChange);
    this.render();
  }

  show() {
    this.root.hidden = false;
    globalThis.document?.body?.classList?.add("landing-active");
    this.scheduleAutoplay();
  }

  hide() {
    this.root.hidden = true;
    globalThis.document?.body?.classList?.remove("landing-active");
    this.clearAutoplay();
  }

  canAutoplay() {
    return this.root.hidden === false && !this.pointerInside && !this.focusInside && !globalThis.document?.hidden;
  }

  clearAutoplay() {
    if (this.autoplayTimer !== null) globalThis.clearTimeout?.(this.autoplayTimer);
    this.autoplayTimer = null;
  }

  scheduleAutoplay() {
    this.clearAutoplay();
    if (!this.canAutoplay()) return;
    this.autoplayTimer = globalThis.setTimeout(() => {
      this.autoplayTimer = null;
      if (!this.canAutoplay()) return;
      this.pickMode((this.selectedMode + 1) % modeExamples.length);
    }, this.autoplayDelay);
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

    const example = modeExamples[selected];
    const modeLabel = this.root.querySelector?.(".landing-console-mode");
    const prompt = this.root.querySelector?.(".ask");
    const response = this.root.querySelector?.(".answer");
    const panel = this.root.querySelector?.("#landing-example-panel");
    if (panel) {
      panel.setAttribute("aria-labelledby", `landing-tab-${example.name.toLowerCase()}`);
      const token = ++this.previewAnimationToken;
      panel.classList?.add("is-changing");
      const updatePreview = () => {
        if (token !== this.previewAnimationToken) return;
        if (modeLabel) modeLabel.textContent = example.name;
        if (prompt) prompt.textContent = example.prompt;
        if (response) response.textContent = example.response;
        if (globalThis.requestAnimationFrame) {
          globalThis.requestAnimationFrame(() => {
            if (token === this.previewAnimationToken) panel.classList?.remove("is-changing");
          });
        } else {
          panel.classList?.remove("is-changing");
        }
      };
      if (globalThis.requestAnimationFrame) globalThis.requestAnimationFrame(updatePreview);
      else updatePreview();
      this.scheduleAutoplay();
      return;
    }
    if (modeLabel) modeLabel.textContent = example.name;
    if (prompt) prompt.textContent = example.prompt;
    if (response) response.textContent = example.response;
    this.scheduleAutoplay();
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
            </div>
          </section>
          <section class="landing-workspace" aria-labelledby="landing-modes-title">
            <div class="landing-capabilities-heading">
              <h2 id="landing-modes-title">Por onde quer começar?</h2>
            </div>
            <div class="tabs" role="tablist" aria-label="Modos da Bloudia">
              ${modeExamples.map((mode, index) => `
                <button type="button" id="landing-tab-${mode.name.toLowerCase()}" role="tab" aria-controls="landing-example-panel" aria-selected="${index === 0}" tabindex="${index === 0 ? 0 : -1}" data-landing-mode="${index}">
                  <span class="landing-mode-name">${mode.name}</span><span class="landing-mode-detail">${mode.detail}</span>
                </button>`).join("")}
            </div>
            <aside class="landing-console" id="landing-example-panel" role="tabpanel" aria-live="polite" aria-labelledby="landing-tab-chat">
              <p class="landing-console-heading">Exemplo em <strong class="landing-console-mode">Chat</strong></p>
              <p class="ask">“Me ajuda a organizar a ideia do meu app.”</p>
              <div class="landing-console-rule" aria-hidden="true"></div>
              <p class="answer">Tire dúvidas, organize o pensamento e desenvolva ideias conversando.</p>
            </aside>
          </section>
        </main>
        <footer class="pad landing-footer"><p>Os exemplos são ilustrativos.</p></footer>
      </div>`;
    this.pickMode(0);
  }
}
