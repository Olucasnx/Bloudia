import { brandMarkMarkup } from "./BrandMark.js";
import { escapeHtml, icon } from "../utils/dom.js";

const VOICE_STATES = {
  listening: {
    title: "Ouvindo você",
    description: "Pode falar naturalmente.",
    badge: "Ouvindo",
    orbLabel: "Bloudia está ouvindo",
  },
  thinking: {
    title: "Preparando resposta",
    description: "Só um instante.",
    badge: "Pensando",
    orbLabel: "Bloudia está preparando uma resposta",
  },
  "preparing-audio": {
    title: "Gerando áudio",
    description: "",
    badge: "Preparando",
    orbLabel: "Bloudia está preparando o áudio da resposta",
  },
  "preparing-browser-audio": {
    title: "Tentando voz do aparelho",
    description: "",
    badge: "Alternativa",
    orbLabel: "Bloudia está tentando a voz do aparelho",
  },
  speaking: {
    title: "Reprodução iniciada",
    description: "",
    badge: "Reproduzindo",
    orbLabel: "Bloudia iniciou a reprodução de áudio",
  },
  error: {
    title: "Voz pausada",
    description: "",
    badge: "Pausada",
    orbLabel: "Conversa por voz pausada",
  },
};

const WAVE_BARS = [18, 30, 42, 24, 50, 32, 43, 25, 37, 18, 28];

export class VoiceConversation {
  constructor(root, { onEnd = () => {}, onRetry = () => {} } = {}) {
    this.root = root;
    this.handlers = { onEnd, onRetry };
    this.state = "listening";
    this.error = "";

    this.root.hidden = true;
    this.root.addEventListener("click", (event) => this.handleClick(event));
    this.root.addEventListener("keydown", (event) => this.handleKeydown(event));
  }

  show({ state = "listening", error = "" } = {}) {
    this.state = state;
    this.error = String(error ?? "");
    this.root.hidden = false;
    this.render();
    requestAnimationFrame(() => this.root.querySelector("[data-action='end']")?.focus({ preventScroll: true }));
  }

  update({ state, error } = {}) {
    if (state !== undefined) this.state = state;
    if (error !== undefined) this.error = String(error ?? "");
    if (!this.root.hidden) this.updateContent();
  }

  render() {
    this.root.innerHTML = `
      <section class="voice-conversation" role="dialog" aria-modal="true" aria-labelledby="voice-conversation-title" data-state="${escapeHtml(this.state)}">
        <header class="voice-conversation-header">
          <div class="voice-conversation-brand">
            ${brandMarkMarkup({ className: "voice-conversation-brandmark", decorative: true })}
            <span class="voice-conversation-brand-name">Bloudia</span>
          </div>
          <div class="voice-conversation-indicator" aria-label="Status da conversa por voz">
            <span class="voice-conversation-live-dot" aria-hidden="true"></span>
            <span class="voice-conversation-indicator-label"></span>
          </div>
        </header>

        <main class="voice-conversation-main">
          <div class="voice-conversation-visualizer" role="img" aria-label="Animação de voz">
            <span class="voice-visualizer-ring voice-visualizer-ring--outer" aria-hidden="true"></span>
            <span class="voice-visualizer-ring voice-visualizer-ring--middle" aria-hidden="true"></span>
            <span class="voice-visualizer-ring voice-visualizer-ring--inner" aria-hidden="true"></span>
            <div class="voice-visualizer-orb" aria-hidden="true">
              <span class="voice-visualizer-core"></span>
              <span class="voice-conversation-wave">
                ${WAVE_BARS.map((height, index) => `<span class="voice-conversation-wave-bar" style="--wave-height:${height}px;--wave-delay:${(index % 7) * -0.11}s"></span>`).join("")}
              </span>
            </div>
          </div>

          <div class="voice-conversation-copy">
            <h1 class="voice-conversation-status" id="voice-conversation-title" role="status" aria-live="polite"></h1>
            <p class="voice-conversation-description" id="voice-conversation-description"></p>
            <p class="voice-conversation-error" role="alert" hidden></p>
          </div>
        </main>

        <footer class="voice-conversation-footer">
          <button class="button button-primary voice-conversation-end" type="button" data-action="end">${icon("chat", 17)}<span>Voltar ao chat</span></button>
          <button class="voice-conversation-retry" type="button" data-action="retry" hidden>${icon("refresh", 16)}<span>Tentar novamente</span></button>
        </footer>
      </section>
    `;
    this.updateContent();
  }

  updateContent() {
    const panel = this.root.querySelector(".voice-conversation");
    if (!panel) return;
    const normalizedState = Object.hasOwn(VOICE_STATES, this.state) ? this.state : "listening";
    const copy = VOICE_STATES[normalizedState];
    panel.dataset.state = normalizedState;
    panel.querySelector(".voice-conversation-status").textContent = copy.title;
    const description = panel.querySelector(".voice-conversation-description");
    description.textContent = copy.description;
    description.hidden = !copy.description;
    panel.querySelector(".voice-conversation-visualizer").setAttribute("aria-label", copy.orbLabel);
    panel.querySelector(".voice-conversation-indicator-label").textContent = copy.badge;
    const error = panel.querySelector(".voice-conversation-error");
    error.textContent = this.error;
    error.hidden = normalizedState !== "error" || !this.error;
    panel.querySelector(".voice-conversation-retry").hidden = normalizedState !== "error";
  }

  close() {
    this.root.hidden = true;
    this.root.innerHTML = "";
  }

  handleClick(event) {
    const target = event.target.closest("[data-action]");
    if (!target) return;
    if (target.dataset.action === "end") this.handlers.onEnd?.();
    if (target.dataset.action === "retry") this.handlers.onRetry?.();
  }

  handleKeydown(event) {
    if (event.key !== "Escape" || this.root.hidden) return;
    event.preventDefault();
    this.handlers.onEnd?.();
  }
}
