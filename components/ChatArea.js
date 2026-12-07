import { escapeHtml, icon } from "../utils/dom.js";
import { renderMarkdown } from "../utils/markdown.js";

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
        <span class="message-avatar">${icon("spark", 13)}</span><span>Bloudia</span>${formatStatus(message)}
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

  const tickerWords = ["Pensar", "Escrever", "Revisar", "Programar", "Resumir", "Planejar"];

  return `
    <section class="welcome-panel" aria-label="Boas-vindas">
      <div class="welcome-hero">
        <div class="welcome-hero-top">
          <span class="welcome-kicker"><span class="welcome-pulse" aria-hidden="true"></span>Agente Bloudia</span>
          <span class="welcome-edition">Ed. 01 — Studio</span>
        </div>
        <h1 class="welcome-title">O que vamos<br /><em>criar</em> hoje?</h1>
        <p class="welcome-copy">Diga o que precisa. O Bloudia pensa junto, escreve, revisa e programa — do rascunho à entrega.</p>
        ${notice}
        <div class="welcome-meta">
          <span class="welcome-meta-item"><strong>Texto</strong> · Código · Arquivos</span>
          <span class="welcome-meta-sep" aria-hidden="true"></span>
          <span class="welcome-meta-item">resposta em tempo real</span>
        </div>
      </div>
      <div class="welcome-board">
        <div class="welcome-suggestions-heading"><span>Comece por aqui</span><span class="welcome-suggestions-rule" aria-hidden="true"></span></div>
        <div class="suggestion-grid">
          ${SUGGESTIONS.map((suggestion, index) => `
            <button class="suggestion-card" type="button" data-action="suggestion" data-prompt="${escapeHtml(suggestion.text)}" aria-label="${escapeHtml(suggestion.text)}">
              <span class="suggestion-index">${String(index + 1).padStart(2, "0")}</span>
              <span class="suggestion-label">${escapeHtml(suggestion.label)}</span>
              <span class="suggestion-arrow" aria-hidden="true">${icon("arrow", 13)}</span>
            </button>
          `).join("")}
        </div>
        <div class="welcome-ticker" aria-hidden="true">
          <div class="welcome-ticker-track">
            ${[...tickerWords, ...tickerWords].map((word) => `<span>${word}</span>`).join("")}
          </div>
        </div>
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

  renderHeader({ assistantConfigured, statusReady, canAttemptChat, demoMode }) {
    const status = demoMode
      ? "Demo"
      : !canAttemptChat
        ? "Entrar"
        : !statusReady
          ? "Verificando"
          : assistantConfigured
            ? "Pronto"
            : "Tentar";
    const statusClass = assistantConfigured && statusReady ? " is-configured" : "";
    this.headerRoot.innerHTML = `
      <div class="topbar">
        <button class="icon-button topbar-menu" type="button" data-action="toggle-drawer" aria-label="Abrir conversas">${icon("menu", 20)}</button>
        <div class="topbar-brand" aria-label="Bloudia">
          <span class="topbar-brand-mark" aria-hidden="true"></span>
          <span class="topbar-brand-copy"><strong>Bloudia</strong></span>
        </div>
        <button class="icon-button topbar-settings" type="button" data-action="open-settings" aria-label="Configurações" title="Configurações">${icon("settings", 18)}</button>
        <span class="topbar-status${statusClass}" role="status" aria-label="${escapeHtml(status)}"><span class="topbar-status-dot"></span><span>${escapeHtml(status)}</span></span>
        <span class="topbar-spacer"></span>
        <button class="button topbar-new-chat" type="button" data-action="new-chat" aria-label="Iniciar novo chat" title="Novo chat">${icon("plus", 17)}<span class="topbar-new-label">Nova conversa</span></button>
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
