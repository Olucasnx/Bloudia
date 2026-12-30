import { brandMarkMarkup } from "./BrandMark.js";

const modeExamples = [
  { name: "Chat", prompt: "“Me ajuda a organizar a ideia do meu app.”", response: "Tire dúvidas, organize o pensamento e desenvolva ideias conversando.", note: "Pensar em conjunto" },
  { name: "Agente", prompt: "“Pesquise o que existe de parecido e compare.”", response: "O Agente pesquisa na web e, com seus apps conectados, prepara ações para você revisar antes de aprovar.", note: "Pesquisar e agir com você" },
  { name: "Site", prompt: "“Crie um site para a minha cafeteria.”", response: "Descreva o que precisa e receba um projeto web para continuar desenvolvendo.", note: "Transformar ideia em página" },
  { name: "Voz", prompt: "“Vamos pensar em voz alta sobre o lançamento.”", response: "Fale, ouça a resposta narrada e releia tudo no histórico.", note: "Conversar sem as mãos" },
];

export class LandingPage {
  constructor(root, { onStart } = {}) {
    this.root = root;
    this.onStart = onStart;
    this.root.className = "landing-root";
    this.selectedMode = 0;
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
    const note = this.root.querySelector?.(".landing-console-note");
    const indexLabel = this.root.querySelector?.(".landing-console-index");
    const panel = this.root.querySelector?.("#landing-example-panel");
    if (panel) panel.setAttribute("aria-labelledby", `landing-tab-${example.name.toLowerCase()}`);
    if (modeLabel) modeLabel.textContent = example.name;
    if (prompt) prompt.textContent = example.prompt;
    if (response) response.textContent = example.response;
    if (note) note.textContent = example.note;
    if (indexLabel) indexLabel.textContent = `${String(selected + 1).padStart(2, "0")} / 04`;
  }

  render() {
    this.root.innerHTML = `
      <div class="landing-page">
        <header class="pad landing-nav-header">
          <a class="landing-brand-lockup" href="./" aria-label="Bloudia, início">
            ${brandMarkMarkup({ className: "landing-hero-symbol", decorative: true })}<b>Bloudia</b>
          </a>
          <nav aria-label="Acesso"><a href="#entrar" data-landing-start="signin">Entrar <span aria-hidden="true">↗</span></a></nav>
        </header>
        <main class="landing-editorial">
          <section class="hero" aria-labelledby="landing-title">
            <div class="landing-hero-copy">
              <p class="landing-kicker"><span></span> CONVERSA · PESQUISA · CRIAÇÃO</p>
              <h1 id="landing-title">Do primeiro rascunho ao <em>próximo passo.</em></h1>
              <p class="intro-copy">Um espaço para pensar com clareza, explorar possibilidades e transformar ideias em algo concreto.</p>
              <div class="landing-hero-actions">
                <a class="go" href="#cadastro" data-landing-start="signup">Começar a explorar <span aria-hidden="true">↗</span></a>
                <span class="landing-action-note">Chat, Agente, Site e Voz — no seu ritmo.</span>
              </div>
            </div>
            <aside class="landing-console" id="landing-example-panel" role="tabpanel" aria-live="polite" aria-labelledby="landing-tab-chat" aria-label="Exemplo interativo do Bloudia">
              <div class="landing-console-head">
                <span class="landing-console-overline">UM COMEÇO POSSÍVEL</span>
                <span class="landing-console-index">01 / 04</span>
              </div>
              <p class="landing-console-context">MODO <strong class="landing-console-mode">Chat</strong></p>
              <p class="ask">“Me ajuda a organizar a ideia do meu app.”</p>
              <div class="landing-console-rule" aria-hidden="true"><span></span></div>
              <p class="answer">Tire dúvidas, organize o pensamento e desenvolva ideias conversando.</p>
              <p class="landing-console-note">Pensar em conjunto</p>
            </aside>
          </section>
          <section class="landing-capabilities" aria-labelledby="landing-modes-title">
            <div class="landing-capabilities-heading">
              <div><p class="landing-kicker">UMA INTERFACE, QUATRO CAMINHOS</p><h2 id="landing-modes-title">Escolha por onde começar.</h2></div>
              <span class="landing-capabilities-aside">Explore os modos</span>
            </div>
            <div class="tabs" role="tablist" aria-label="Modos da Bloudia">
              ${modeExamples.map((mode, index) => `
                <button type="button" id="landing-tab-${mode.name.toLowerCase()}" role="tab" aria-controls="landing-example-panel" aria-selected="${index === 0}" tabindex="${index === 0 ? 0 : -1}" data-landing-mode="${index}">
                  <span class="landing-mode-number">0${index + 1}</span><span class="landing-mode-name">${mode.name}</span><span class="landing-mode-arrow" aria-hidden="true">↗</span>
                </button>`).join("")}
            </div>
          </section>
        </main>
        <footer class="pad landing-footer"><span class="landing-footer-brand">BLOUDIA<span>.</span></span><p>Os exemplos são ilustrativos. O que você cria é seu.</p><span class="landing-footer-signoff">Pense. Explore. Faça.</span></footer>
      </div>`;
    this.pickMode(0);
  }
}
