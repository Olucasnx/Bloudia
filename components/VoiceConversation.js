import { brandMarkMarkup } from "./BrandMark.js";
import { escapeHtml, icon } from "../utils/dom.js";

const VOICE_STATES = {
  listening: {
    title: "Ouvindo você",
    description: "Fale naturalmente. Quando terminar, a Bloudia responde em voz e texto.",
    orbLabel: "Animação de voz ouvindo",
  },
  thinking: {
    title: "Preparando resposta",
    description: "Sua fala foi enviada. Já estou preparando a resposta.",
    orbLabel: "Animação de voz preparando uma resposta",
  },
  speaking: {
    title: "Falando agora",
    description: "A resposta também fica no histórico do chat.",
    orbLabel: "Animação de voz falando",
  },
  error: {
    title: "Microfone pausado",
    description: "Confira a permissão do microfone e tente novamente.",
    orbLabel: "Microfone pausado",
  },
};

const WAVE_BARS = [16, 27, 39, 23, 50, 33, 19, 42, 25, 54, 31, 18, 44, 26, 36, 20, 49, 29, 17];

function transcriptMarkup(label, text, className) {
  if (!text) return "";
  return `
    <article class="voice-transcript-line ${className}">
      <span class="voice-transcript-speaker">${escapeHtml(label)}</span>
      <p>${escapeHtml(text)}</p>
    </article>
  `;
}

export class VoiceConversation {
  constructor(root, { onEnd = () => {}, onRetry = () => {} } = {}) {
    this.root = root;
    this.handlers = { onEnd, onRetry };
    this.state = "listening";
    this.userText = "";
    this.responseText = "";
    this.error = "";

    this.root.hidden = true;
    this.root.addEventListener("click", (event) => this.handleClick(event));
    this.root.addEventListener("keydown", (event) => this.handleKeydown(event));
  }

  show({ state = "listening", userText = "", responseText = "", error = "" } = {}) {
    this.state = state;
    this.userText = String(userText ?? "");
    this.responseText = String(responseText ?? "");
    this.error = String(error ?? "");
    this.root.hidden = false;
    this.render();
    requestAnimationFrame(() => this.root.querySelector("[data-action='end']")?.focus({ preventScroll: true }));
  }

  update({ state, userText, responseText, error } = {}) {
    if (state !== undefined) this.state = state;
    if (userText !== undefined) this.userText = String(userText ?? "");
    if (responseText !== undefined) this.responseText = String(responseText ?? "");
    if (error !== undefined) this.error = String(error ?? "");
    if (!this.root.hidden) this.updateContent();
  }

  render() {
    this.root.innerHTML = `
      <section class="voice-conversation" role="dialog" aria-modal="true" aria-labelledby="voice-conversation-title" aria-describedby="voice-conversation-description" data-state="${escapeHtml(this.state)}">
        <header class="voice-conversation-header">
          <div class="voice-conversation-brand">
            ${brandMarkMarkup({ className: "voice-conversation-brandmark", decorative: true })}
            <span class="voice-conversation-brand-name">Bloudia</span>
            <span class="voice-conversation-header-divider" aria-hidden="true"></span>
            <span class="voice-conversation-header-context"><span class="voice-conversation-live-dot" aria-hidden="true"></span>Conversa por voz</span>
          </div>
          <button class="icon-button voice-conversation-close" type="button" data-action="end" aria-label="Voltar ao chat" title="Voltar ao chat">${icon("close", 20)}</button>
        </header>

        <main class="voice-conversation-main">
          <div class="voice-conversation-stage" role="img" aria-label="Animação de voz">
            <div class="voice-conversation-orb"><span class="voice-conversation-orb-core"></span></div>
            <div class="voice-conversation-wave" aria-hidden="true">
              ${WAVE_BARS.map((height, index) => `<span class="voice-conversation-wave-bar" style="--wave-height:${height}px;--wave-delay:${(index % 9) * -0.105}s"></span>`).join("")}
            </div>
          </div>

          <div class="voice-conversation-copy">
            <h1 class="voice-conversation-status" id="voice-conversation-title" role="status" aria-live="polite"></h1>
            <p class="voice-conversation-description" id="voice-conversation-description"></p>
          </div>

          <section class="voice-conversation-transcript" aria-label="Transcrição recente">
            <header class="voice-transcript-header">
              <span>Transcrição recente</span>
              <span class="voice-transcript-saved">Salva no chat</span>
            </header>
            <div class="voice-transcript-lines" aria-live="polite" aria-relevant="text"></div>
            <p class="voice-transcript-empty">Fale para iniciar. Suas falas e respostas aparecem nesta conversa.</p>
            <p class="voice-conversation-error" role="alert" hidden></p>
          </section>
        </main>

        <footer class="voice-conversation-footer">
          <button class="button button-primary voice-conversation-end" type="button" data-action="end">${icon("chat", 17)}<span>Voltar ao chat</span></button>
          <button class="voice-conversation-retry" type="button" data-action="retry" hidden>${icon("refresh", 16)}<span>Tentar novamente</span></button>
          <p class="voice-conversation-footer-note">A conversa completa fica no histórico escrito.</p>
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
    panel.querySelector(".voice-conversation-description").textContent = normalizedState === "error" && this.error
      ? this.error
      : copy.description;
    panel.querySelector(".voice-conversation-stage").setAttribute("aria-label", copy.orbLabel);

    const lines = [
      transcriptMarkup("Você", this.userText, "is-user"),
      transcriptMarkup("Bloudia", this.responseText, "is-assistant"),
    ].filter(Boolean);
    panel.querySelector(".voice-transcript-lines").innerHTML = lines.join("");
    panel.querySelector(".voice-transcript-empty").hidden = lines.length > 0 || normalizedState === "error";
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
