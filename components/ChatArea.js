import { escapeHtml, icon } from "../utils/dom.js";
import { renderMarkdown } from "../utils/markdown.js";

const FIGURE = `<svg viewBox="0 0 120 120" fill="none" aria-hidden="true" focusable="false">
  <defs>
    <linearGradient id="figure-fill" x1="60" y1="16" x2="60" y2="104" gradientUnits="userSpaceOnUse">
      <stop offset="0" stop-color="#5c8cff" />
      <stop offset="1" stop-color="#2459e0" />
    </linearGradient>
  </defs>
  <ellipse class="fig-ground" cx="60" cy="108" rx="19" ry="3.4" fill="rgb(47 107 255 / 18%)" />
  <g class="fig-bob" stroke="url(#figure-fill)" stroke-width="9" stroke-linecap="round">
    <g class="fig-leg fig-leg-left"><path d="M56 68 L52 96" /></g>
    <g class="fig-leg fig-leg-right"><path d="M64 68 L68 96" /></g>
    <path class="fig-torso" d="M60 48 L60 68" />
    <g class="fig-arm fig-arm-left"><path d="M54 52 L43 66" /></g>
    <g class="fig-arm fig-arm-right"><path d="M66 52 L77 66" /></g>
    <g class="fig-head">
      <circle cx="60" cy="31" r="13" fill="url(#figure-fill)" stroke="none" />
      <circle cx="55.6" cy="30.2" r="1.9" fill="#fff" stroke="none" />
      <circle cx="64.4" cy="30.2" r="1.9" fill="#fff" stroke="none" />
      <path d="M56.2 35.2 Q60 38.6 63.8 35.2" stroke="#fff" stroke-width="2.2" opacity=".8" />
    </g>
  </g>
</svg>`;

const SUGGESTIONS = [
  { label: "Explique um assunto", text: "Explique um assunto difícil em palavras simples." },
  { label: "Revise um texto", text: "Revise este texto e deixe-o mais claro." },
  { label: "Planeje minha semana", text: "Ajude-me a planejar uma semana mais leve." },
  { label: "Crie ideias", text: "Me dê ideias criativas para…" },
];

function formatStatus(message) {
  if (message.status === "streaming") return `<span class="message-status">${icon("clock", 13)} Gerando</span>`;
  if (message.status === "stopped") return `<span class="message-status">${icon("stop", 13)} Interrompida</span>`;
  if (message.status === "error") return `<span class="message-status">${icon("info", 13)} Erro</span>`;
  return "";
}

function renderAttachments(attachments = []) {
  if (!attachments.length) return "";
  return `<div class="user-attachments">${attachments.map((attachment) => `
    <span class="user-attachment">${icon("file", 13)}<span>${escapeHtml(attachment?.name ?? attachment)}</span></span>
  `).join("")}</div>`;
}

function renderUserMessage(message) {
  const content = message.displayContent ?? message.content;
  return `
    <article class="message message-user" data-message-id="${escapeHtml(message.id)}">
      <div class="message-head"><span>Você</span><span class="message-avatar">${icon("chat", 13)}</span></div>
      <div class="user-bubble">${renderMarkdown(content)}</div>
      ${renderAttachments(message.attachments)}
    </article>
  `;
}

function renderAssistantMessage(message, chatId) {
  const isStreaming = message.status === "streaming";
  const body = message.content
    ? renderMarkdown(message.content)
    : (isStreaming ? `<div class="typing-indicator" role="status">Pensando<span class="typing-dots" aria-hidden="true"><span></span><span></span><span></span></span></div>` : "");
  const error = message.error ? `<div class="message-error">${escapeHtml(message.error)}</div>` : "";
  const streamingIndicator = isStreaming && message.content
    ? `<div class="typing-indicator" role="status">Gerando resposta<span class="typing-dots" aria-hidden="true"><span></span><span></span><span></span></span></div>`
    : "";
  const actions = isStreaming
    ? `<button class="message-action" type="button" data-action="stop-generation" data-chat-id="${escapeHtml(chatId)}">${icon("stop", 15)}<span>Parar geração</span></button>`
    : `<button class="message-action" type="button" data-action="copy-message" data-id="${escapeHtml(message.id)}" aria-label="Copiar resposta">${icon("copy", 15)}<span>Copiar</span></button>
       <button class="message-action" type="button" data-action="regenerate-message" data-id="${escapeHtml(message.id)}" data-chat-id="${escapeHtml(chatId)}">${icon("refresh", 15)}<span>Regenerar</span></button>`;

  return `
    <article class="message message-assistant" data-message-id="${escapeHtml(message.id)}">
      <div class="message-head">
        <span class="message-avatar">${icon("chat", 13)}</span><span>Bloudia</span>${formatStatus(message)}
      </div>
      <div class="assistant-message-body">${body}${streamingIndicator}${error}</div>
      <div class="message-actions">${actions}</div>
    </article>
  `;
}

function renderWelcome(assistantConfigured, statusReady, canAttemptChat, demoMode) {
  const notice = demoMode
    ? `<div class="demo-notice"><span>Demonstração local · respostas de exemplo.</span><button type="button" data-action="exit-demo">Entrar</button></div>`
    : !canAttemptChat
      ? `<div class="demo-notice" role="status">Entre para começar uma conversa.</div>`
      : !statusReady
        ? `<div class="demo-notice" role="status">Verificando disponibilidade. Você já pode enviar uma mensagem.</div>`
        : !assistantConfigured
          ? `<div class="demo-notice" role="status">Não foi possível confirmar a disponibilidade. Você ainda pode tentar enviar.</div>`
          : "";

  const hour = new Date().getHours();
  const greeting = hour < 12 ? "Bom dia" : hour < 18 ? "Boa tarde" : "Boa noite";

  return `
    <section class="welcome-panel" aria-label="Boas-vindas">
      <span class="welcome-figure">${FIGURE}</span>
      <h1 class="welcome-title">${greeting}</h1>
      <p class="welcome-copy">Como posso ajudar você hoje?</p>
      ${notice}
      <div class="suggestion-grid">
        ${SUGGESTIONS.map((suggestion) => `
          <button class="suggestion-card" type="button" data-action="suggestion" data-prompt="${escapeHtml(suggestion.text)}" aria-label="${escapeHtml(suggestion.text)}">
            <span class="suggestion-label">${escapeHtml(suggestion.label)}</span>
            <span class="suggestion-arrow" aria-hidden="true">${icon("arrow", 12)}</span>
          </button>
        `).join("")}
      </div>
    </section>
  `;
}

export class ChatArea {
  constructor({ headerRoot, chatRoot, onToggleDrawer, onNewChat, onSuggestion, onCopyMessage, onCopyCode, onRegenerate, onStop, onOpenSettings, onExitDemo }) {
    this.headerRoot = headerRoot;
    this.chatRoot = chatRoot;
    this.handlers = { onToggleDrawer, onNewChat, onSuggestion, onCopyMessage, onCopyCode, onRegenerate, onStop, onOpenSettings, onExitDemo };

    this.headerRoot.addEventListener("click", (event) => this.handleHeaderClick(event));
    this.chatRoot.addEventListener("click", (event) => this.handleChatClick(event));
  }

  renderHeader({ demoMode }) {
    const plan = demoMode ? "Demonstração" : "Plano gratuito";
    this.headerRoot.innerHTML = `
      <div class="topbar">
        <button class="icon-button topbar-menu" type="button" data-action="toggle-drawer" aria-label="Abrir conversas">${icon("menu", 20)}</button>
        <span class="topbar-plan">${escapeHtml(plan)}</span>
        <span class="topbar-spacer"></span>
        <button class="icon-button topbar-new-chat" type="button" data-action="new-chat" aria-label="Iniciar novo chat" title="Novo chat">${icon("edit", 18)}</button>
        <button class="icon-button topbar-settings" type="button" data-action="open-settings" aria-label="Configurações" title="Configurações">${icon("settings", 18)}</button>
      </div>
    `;
  }

  renderMessages({ chat, assistantConfigured = false, statusReady = false, canAttemptChat = false, demoMode = false }) {
    const scroll = this.chatRoot.querySelector(".message-scroll");
    const wasNearBottom = !scroll || scroll.scrollHeight - scroll.scrollTop - scroll.clientHeight < 150;
    const messages = chat?.messages ?? [];
    const isWelcome = messages.length === 0;
    const body = isWelcome
      ? renderWelcome(assistantConfigured, statusReady, canAttemptChat, demoMode)
      : messages.map((message) => message.role === "user" ? renderUserMessage(message) : renderAssistantMessage(message, chat.id)).join("");

    this.chatRoot.innerHTML = `
      <div class="message-scroll" id="message-scroll" role="log" aria-label="Mensagens da conversa" aria-live="off">
        <div class="message-column${isWelcome ? " is-welcome" : ""}">${body}</div>
      </div>
    `;
    if (wasNearBottom || isWelcome) {
      requestAnimationFrame(() => {
        const nextScroll = this.chatRoot.querySelector(".message-scroll");
        if (nextScroll) nextScroll.scrollTop = isWelcome ? 0 : nextScroll.scrollHeight;
      });
    }
  }

  render(state) {
    this.state = state;
    this.renderHeader(state);
    this.renderMessages(state);
  }

  updateStreamingMessage(messageId, content) {
    const article = [...this.chatRoot.querySelectorAll("[data-message-id]")]
      .find((item) => item.dataset.messageId === messageId);
    const body = article?.querySelector(".assistant-message-body");
    if (!body) return;
    const scroll = this.chatRoot.querySelector(".message-scroll");
    const wasNearBottom = !scroll || scroll.scrollHeight - scroll.scrollTop - scroll.clientHeight < 150;
    const typing = `<div class="typing-indicator" role="status">Gerando resposta<span class="typing-dots" aria-hidden="true"><span></span><span></span><span></span></span></div>`;
    body.innerHTML = content ? `${renderMarkdown(content)}${typing}` : `<div class="typing-indicator" role="status">Pensando<span class="typing-dots" aria-hidden="true"><span></span><span></span><span></span></span></div>`;
    if (wasNearBottom && scroll) scroll.scrollTop = scroll.scrollHeight;
  }

  renderChatOnly(state) {
    this.state = { ...this.state, ...state };
    this.renderMessages(this.state);
  }

  handleHeaderClick(event) {
    const target = event.target.closest("[data-action]");
    if (!target) return;
    if (target.dataset.action === "toggle-drawer") this.handlers.onToggleDrawer?.();
    if (target.dataset.action === "new-chat") this.handlers.onNewChat?.();
    if (target.dataset.action === "open-settings") this.handlers.onOpenSettings?.();
  }

  handleChatClick(event) {
    const codeButton = event.target.closest('[data-action="copy-code"]');
    if (codeButton) {
      const code = codeButton.closest(".code-block")?.querySelector("pre code")?.textContent ?? "";
      this.handlers.onCopyCode?.(code, codeButton);
      return;
    }

    const target = event.target.closest("[data-action]");
    if (!target) return;
    const { action, id, chatId } = target.dataset;
    if (action === "suggestion") this.handlers.onSuggestion?.(target.dataset.prompt ?? "");
    if (action === "open-settings") this.handlers.onOpenSettings?.();
    if (action === "exit-demo") this.handlers.onExitDemo?.();
    if (action === "copy-message") this.handlers.onCopyMessage?.(id);
    if (action === "regenerate-message") this.handlers.onRegenerate?.(chatId, id);
    if (action === "stop-generation") this.handlers.onStop?.(chatId);
  }
}
