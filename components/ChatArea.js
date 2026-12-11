import { escapeHtml, icon } from "../utils/dom.js";
import { renderMarkdown } from "../utils/markdown.js";
import { normalizeSources } from "../utils/sourceLinks.js";
import { brandMarkMarkup } from "./BrandMark.js";

const SUGGESTIONS = [
  { label: "Explique um assunto", text: "Explique um assunto difícil em palavras simples." },
  { label: "Revise um texto", text: "Revise este texto e deixe-o mais claro." },
  { label: "Planeje minha semana", text: "Ajude-me a planejar uma semana mais leve." },
  { label: "Crie ideias", text: "Me dê ideias criativas para…" },
];

export function formatGenerationElapsed(milliseconds) {
  const totalSeconds = Math.max(0, Math.floor((Number(milliseconds) || 0) / 1000));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  return [hours, minutes, seconds].map((part) => String(part).padStart(2, "0")).join(":");
}

function formatStatus(message) {
  if (message.status === "streaming") {
    const startedAt = Number(message.startedAt);
    const elapsed = formatGenerationElapsed(Date.now() - (Number.isFinite(startedAt) ? startedAt : Date.now()));
    return `<span class="message-status" aria-label="Gerando há ${elapsed}">${icon("clock", 13)} Gerando <span class="generation-timer" data-generation-timer role="timer" aria-live="off">${elapsed}</span></span>`;
  }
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

function renderSources(sources) {
  const normalized = normalizeSources(sources);
  if (normalized.length === 0) return "";
  return `
    <section class="message-sources" aria-label="Fontes consultadas">
      <span class="message-sources-label">Fontes</span>
      <ul>${normalized.map((source) => `
        <li><a href="${escapeHtml(source.url)}" target="_blank" rel="noopener noreferrer" referrerpolicy="no-referrer">${escapeHtml(source.title)}</a></li>
      `).join("")}</ul>
    </section>
  `;
}

function renderSearchSuggestions(html) {
  if (typeof html !== "string" || !html || html.length > 30_000) return "";
  return `
    <section
      class="google-search-suggestions"
      aria-label="Sugestões de pesquisa do Google"
      data-search-suggestions-html="${escapeHtml(html)}"
    ></section>
  `;
}

function renderAssistantMessage(message, chatId, searchSuggestionsHtml = "") {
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
      ${renderSources(message.sources)}
      ${renderSearchSuggestions(searchSuggestionsHtml)}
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
      <div class="welcome-mark">${brandMarkMarkup({ decorative: true })}</div>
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

  mountSearchSuggestions(root = this.chatRoot) {
    const placeholders = root?.querySelectorAll?.(".google-search-suggestions[data-search-suggestions-html]") ?? [];
    for (const placeholder of placeholders) {
      const html = placeholder.getAttribute("data-search-suggestions-html");
      placeholder.removeAttribute("data-search-suggestions-html");
      if (!html || typeof placeholder.attachShadow !== "function") continue;
      try {
        const shadowRoot = placeholder.attachShadow({ mode: "closed" });
        // Google supplies this snippet for direct display. Keep it isolated without framing or restyling it.
        shadowRoot.innerHTML = html;
      } catch (error) {
        console.warn("Não foi possível exibir as sugestões de pesquisa do Google.", error);
      }
    }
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

  renderMessages({
    chat,
    assistantConfigured = false,
    statusReady = false,
    canAttemptChat = false,
    demoMode = false,
    forceScrollToBottom = false,
    searchSuggestionsByMessage = new Map(),
  }) {
    const scroll = this.chatRoot.querySelector(".message-scroll");
    const wasNearBottom = !scroll || scroll.scrollHeight - scroll.scrollTop - scroll.clientHeight < 150;
    const messages = chat?.messages ?? [];
    const isWelcome = messages.length === 0;
    this.chatRoot.classList.toggle("is-welcome", isWelcome);
    const body = isWelcome
      ? renderWelcome(assistantConfigured, statusReady, canAttemptChat, demoMode)
      : messages.map((message) => message.role === "user"
        ? renderUserMessage(message)
        : renderAssistantMessage(message, chat.id, searchSuggestionsByMessage.get(message.id))).join("");

    this.chatRoot.innerHTML = `
      <div class="message-scroll" id="message-scroll" role="log" aria-label="Mensagens da conversa" aria-live="off">
        <div class="message-column${isWelcome ? " is-welcome" : ""}">${body}</div>
      </div>
    `;
    this.mountSearchSuggestions(this.chatRoot);
    if (forceScrollToBottom || wasNearBottom || isWelcome) {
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

  updateStreamingMessage(messageId, content, sources, searchSuggestionsHtml = "") {
    const article = [...this.chatRoot.querySelectorAll("[data-message-id]")]
      .find((item) => item.dataset.messageId === messageId);
    const body = article?.querySelector(".assistant-message-body");
    if (!body) return;
    const scroll = this.chatRoot.querySelector(".message-scroll");
    const wasNearBottom = !scroll || scroll.scrollHeight - scroll.scrollTop - scroll.clientHeight < 150;
    const typing = `<div class="typing-indicator" role="status">Gerando resposta<span class="typing-dots" aria-hidden="true"><span></span><span></span><span></span></span></div>`;
    body.innerHTML = content ? `${renderMarkdown(content)}${typing}` : `<div class="typing-indicator" role="status">Pensando<span class="typing-dots" aria-hidden="true"><span></span><span></span><span></span></span></div>`;
    const existingSources = article.querySelector(".message-sources");
    const nextSources = normalizeSources(sources);
    if (nextSources.length) {
      if (existingSources) existingSources.outerHTML = renderSources(nextSources);
      else body.insertAdjacentHTML("afterend", renderSources(nextSources));
    } else {
      existingSources?.remove();
    }

    const existingSuggestions = article.querySelector(".google-search-suggestions");
    const nextSuggestions = renderSearchSuggestions(searchSuggestionsHtml);
    if (nextSuggestions) {
      if (existingSuggestions) existingSuggestions.outerHTML = nextSuggestions;
      else {
        const anchor = article.querySelector(".message-sources") ?? body;
        anchor.insertAdjacentHTML("afterend", nextSuggestions);
      }
    } else {
      existingSuggestions?.remove();
    }
    this.mountSearchSuggestions(article);
    if (wasNearBottom && scroll) scroll.scrollTop = scroll.scrollHeight;
  }

  updateGenerationTimer(messageId, startedAt) {
    const article = [...this.chatRoot.querySelectorAll("[data-message-id]")]
      .find((item) => item.dataset.messageId === messageId);
    const timer = article?.querySelector("[data-generation-timer]");
    if (!timer) return;
    const elapsed = formatGenerationElapsed(Date.now() - Number(startedAt));
    timer.textContent = elapsed;
    timer.closest(".message-status")?.setAttribute("aria-label", `Gerando há ${elapsed}`);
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
