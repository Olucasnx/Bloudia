import { escapeHtml, icon } from "../utils/dom.js";
import { renderMarkdown } from "../utils/markdown.js";

const SUGGESTIONS = [
  { icon: "spark", label: "Aprender", text: "Explique um tema difícil de um jeito simples" },
  { icon: "edit", label: "Escrever", text: "Ajude-me a começar ou revisar um texto" },
  { icon: "clock", label: "Planejar", text: "Monte um plano prático para esta semana" },
  { icon: "file", label: "Resolver", text: "Ajude-me a entender este código" },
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

function renderWelcome(assistantConfigured, proxyStatusReady, demoMode) {
  const demoNotice = demoMode
    ? `<div class="demo-notice">${icon("info", 16)}<span>Você está no modo de demonstração. As respostas são exemplos e não chamam a IA. <button type="button" data-action="exit-demo">Entrar na conta</button></span></div>`
    : !proxyStatusReady
      ? `<div class="demo-notice" role="status">${icon("info", 16)}<span>Preparando seu assistente…</span></div>`
      : !assistantConfigured
        ? `<div class="demo-notice" role="status">${icon("info", 16)}<span>O assistente está temporariamente indisponível. Tente novamente mais tarde.</span></div>`
        : "";

  return `
    <section class="welcome-panel" aria-label="Boas-vindas">
      ${demoNotice}
      <div class="welcome-brand-chip"><span class="welcome-eyebrow-mark">${icon("spark", 16)}</span><span>SEU ESPAÇO DE IDEIAS</span></div>
      <h1 class="welcome-title">O que vamos criar hoje?</h1>
      <p class="welcome-copy">Converse com o Bloudia. Escreva o que precisa e deixe o assistente cuidar do resto.</p>
      <div class="welcome-suggestions-heading"><span>Comece por aqui</span><span>ou escreva sua própria ideia</span></div>
      <div class="suggestion-grid">
        ${SUGGESTIONS.map((suggestion) => `
          <button class="suggestion-card" type="button" data-action="suggestion" data-prompt="${escapeHtml(suggestion.text)}">
            <span class="suggestion-icon">${icon(suggestion.icon, 16)}</span>
            <span class="suggestion-copy"><span class="suggestion-label">${escapeHtml(suggestion.label)}</span><span class="suggestion-text">${escapeHtml(suggestion.text)}</span></span>
            <span class="suggestion-arrow" aria-hidden="true">${icon("arrow", 14)}</span>
          </button>
        `).join("")}
      </div>
    </section>
  `;
}

export class ChatArea {
  constructor({ headerRoot, chatRoot, onToggleDrawer, onNewChat, onSuggestion, onSelectProfile, onCopyMessage, onCopyCode, onRegenerate, onStop, onOpenSettings, onEnterDemo, onExitDemo }) {
    this.headerRoot = headerRoot;
    this.chatRoot = chatRoot;
    this.handlers = { onToggleDrawer, onNewChat, onSuggestion, onSelectProfile, onCopyMessage, onCopyCode, onRegenerate, onStop, onOpenSettings, onEnterDemo, onExitDemo };

    this.headerRoot.addEventListener("click", (event) => this.handleHeaderClick(event));
    this.headerRoot.addEventListener("change", (event) => this.handleHeaderChange(event));
    this.chatRoot.addEventListener("click", (event) => this.handleChatClick(event));
  }

  renderHeader({ assistantConfigured, proxyStatusReady, demoMode, profiles = [], selectedProfile }) {
    const status = demoMode
      ? "Demonstração"
      : !proxyStatusReady
        ? "Conectando"
        : assistantConfigured
          ? "Assistente configurado"
          : "Indisponível";
    const statusClass = assistantConfigured && proxyStatusReady ? " is-configured" : "";
    const activeProfileId = selectedProfile?.id ?? "profile-auto";
    const profileOptions = profiles.map((profile) => {
      const modelName = profile.model?.id === "auto"
        ? (profile.model.endpointLabel ?? "Gateway próprio")
        : (profile.model?.name ?? "Gateway Bloudia");
      const selected = profile.id === activeProfileId;
      const disabled = !profile.available && !selected;
      return `<option value="${escapeHtml(profile.id)}"${selected ? " selected" : ""}${disabled ? " disabled" : ""}>${escapeHtml(profile.name)} · ${escapeHtml(modelName)}${profile.available ? "" : " · indisponível"}</option>`;
    }).join("");
    this.headerRoot.innerHTML = `
      <div class="topbar">
        <button class="icon-button topbar-menu" type="button" data-action="toggle-drawer" aria-label="Abrir conversas">${icon("menu", 20)}</button>
        <div class="topbar-brand" aria-label="Bloudia">
          <img class="topbar-brand-mark" src="./assets/app-icon.svg" alt="" width="38" height="38" />
          <span class="topbar-brand-copy"><strong>Bloudia</strong><small>Seu espaço de ideias</small></span>
        </div>
        <label class="topbar-model-picker" aria-label="Perfil e modelo ativo">
          ${icon("spark", 15)}
          <span class="visually-hidden">Perfil e modelo</span>
          <select data-action="select-profile" aria-label="Selecionar perfil de modelo">${profileOptions}</select>
          ${icon("chevron", 14)}
        </label>
        <button class="icon-button topbar-settings" type="button" data-action="open-settings" aria-label="Configurar modelos e endpoints" title="Configurações do gateway">${icon("settings", 18)}</button>
        <span class="topbar-status${statusClass}" role="status" aria-label="${escapeHtml(status)}"><span class="topbar-status-dot"></span><span>${status}</span></span>
        <span class="topbar-spacer"></span>
        <button class="button topbar-new-chat" type="button" data-action="new-chat" aria-label="Iniciar novo chat" title="Novo chat">${icon("plus", 17)}<span class="topbar-new-label">Nova conversa</span></button>
      </div>
    `;
  }

  renderMessages({ chat, assistantConfigured = false, proxyStatusReady = false, demoMode = false }) {
    const scroll = this.chatRoot.querySelector(".message-scroll");
    const wasNearBottom = !scroll || scroll.scrollHeight - scroll.scrollTop - scroll.clientHeight < 150;
    const messages = chat?.messages ?? [];
    const isWelcome = messages.length === 0;
    const body = isWelcome
      ? renderWelcome(assistantConfigured, proxyStatusReady, demoMode)
      : messages.map((message) => message.role === "user" ? renderUserMessage(message) : renderAssistantMessage(message, chat.id)).join("");

    this.chatRoot.innerHTML = `
      <div class="message-scroll" id="message-scroll" role="log" aria-label="Mensagens da conversa" aria-live="off">
        <div class="message-column${isWelcome ? " is-welcome" : ""}">${body}</div>
      </div>
    `;
    if (wasNearBottom || isWelcome) {
      requestAnimationFrame(() => {
        const nextScroll = this.chatRoot.querySelector(".message-scroll");
        if (nextScroll) nextScroll.scrollTop = nextScroll.scrollHeight;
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

  handleHeaderChange(event) {
    if (event.target.dataset.action === "select-profile") {
      this.handlers.onSelectProfile?.(event.target.value);
    }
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
    if (action === "enter-demo") this.handlers.onEnterDemo?.();
    if (action === "exit-demo") this.handlers.onExitDemo?.();
    if (action === "copy-message") this.handlers.onCopyMessage?.(id);
    if (action === "regenerate-message") this.handlers.onRegenerate?.(chatId, id);
    if (action === "stop-generation") this.handlers.onStop?.(chatId);
  }
}
