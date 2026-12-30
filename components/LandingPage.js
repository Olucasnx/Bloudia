import { brandMarkMarkup } from "./BrandMark.js";

const modeExamples = [
  ["“Me ajuda a organizar a ideia do meu app.”", "Tire dúvidas, organize o pensamento e desenvolva ideias conversando."],
  ["“Pesquise o que existe de parecido e compare.”", "O Agente pesquisa na web. Com seus apps conectados, prepara e-mails e issues, e só envia depois que você aprova."],
  ["“Crie um site para a minha cafeteria.”", "Descreva o que precisa e receba um projeto web para continuar desenvolvendo."],
  ["“Vamos pensar em voz alta sobre o lançamento.”", "Fale, ouça a resposta narrada e releia tudo no histórico."],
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
    clearInterval(this.typingTimer);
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

  render() {
    this.root.innerHTML = `
      <div class="landing-page">
        <header class="pad landing-nav-header"><div class="landing-brand-lockup">${brandMarkMarkup({ className: "landing-brand-symbol", decorative: true })}<b>Bloudia</b></div><nav aria-label="Acesso"><a href="#entrar" data-landing-start="signin">Entrar</a></nav></header>
        <main>
          <div class="hero">
            <div class="landing-hero-mark" aria-hidden="true">${brandMarkMarkup({ className: "landing-hero-symbol", decorative: true })}</div>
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
  }
}
