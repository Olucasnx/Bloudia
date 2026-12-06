import { PROVIDER_DEFINITIONS } from "../services/modelRegistry.js";
import { escapeHtml, icon } from "../utils/dom.js";
import { renderMarkdown } from "../utils/markdown.js";

const SUGGESTIONS = [
  { icon: "spark", text: "Explique um conceito difícil com clareza" },
  { icon: "edit", text: "Escreva ou refine um texto" },
  { icon: "clock", text: "Crie um plano passo a passo" },
  { icon: "file", text: "Ajude-me a depurar um código" },
];

function providerLabel(provider) {
  return PROVIDER_DEFINITIONS[provider]?.label ?? provider;
}

function modelOptions(models, selectedId) {
  if (!models.length) return `<option value="">Nenhuma API Gemini ou Groq conectada</option>`;
  return models.map((model) => `
    <option value="${escapeHtml(model.id)}"${model.id === selectedId ? " selected" : ""}>
      ${escapeHtml(model.name)} · ${escapeHtml(providerLabel(model.provider))}
    </option>
  `).join("");
}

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

function renderWelcome(model, keyConfigured, demoMode, proxyStatusReady) {
  const provider = model ? providerLabel(model.provider) : "modelo de IA";
  const demoNotice = demoMode
    ? `<div class="demo-notice">${icon("info", 16)}<span>Modo de demonstração local. As respostas são exemplos; nenhuma mensagem é enviada a um provedor. <button type="button" data-action="exit-demo">Criar conta ou entrar</button></span></div>`
    : !model
      ? `<div class="demo-notice" role="status">${icon("info", 16)}<span>Nenhuma API Gemini ou Groq configurada foi detectada. Verifique os secrets da Edge Function e teste a conexão em <button type="button" data-action="open-settings">Configurações</button>; depois atualize a página.</span></div>`
      : !keyConfigured && !proxyStatusReady
        ? `<div class="demo-notice" role="status">${icon("info", 16)}<span>Verificando as APIs configuradas no servidor…</span></div>`
        : model && !keyConfigured
          ? `<div class="demo-notice">${icon("info", 16)}<span>O proxy ou secret do servidor para ${escapeHtml(provider)} ainda não está disponível. Confira em <button type="button" data-action="open-settings">Configurações</button> ou use uma demonstração local.</span><button class="button button-small demo-mode-button" type="button" data-action="enter-demo">Usar demo</button></div>`
          : "";

  return `
    <section class="welcome-panel" aria-label="Boas-vindas">
      ${demoNotice}
      <p class="welcome-eyebrow"><span class="welcome-eyebrow-mark">${icon("spark", 16)}</span>Um espaço para pensar</p>
      <h1 class="welcome-title">Em que posso ajudar?</h1>
      <p class="welcome-copy">Escreva uma pergunta, explore uma ideia ou escolha um ponto de partida. Você pode trocar de modelo a qualquer momento.</p>
      <div class="suggestion-grid">
        ${SUGGESTIONS.map((suggestion) => `
          <button class="suggestion-card" type="button" data-action="suggestion" data-prompt="${escapeHtml(suggestion.text)}">
            <span class="suggestion-icon">${icon(suggestion.icon, 16)}</span><span class="suggestion-text">${escapeHtml(suggestion.text)}</span>
          </button>
        `).join("")}
      </div>
    </section>
  `;
}

export class ChatArea {
  constructor({ headerRoot, chatRoot, onToggleDrawer, onNewChat, onSelectModel, onSuggestion, onCopyMessage, onCopyCode, onRegenerate, onStop, onOpenSettings, onEnterDemo, onExitDemo }) {
    this.headerRoot = headerRoot;
    this.chatRoot = chatRoot;
    this.handlers = { onToggleDrawer, onNewChat, onSelectModel, onSuggestion, onCopyMessage, onCopyCode, onRegenerate, onStop, onOpenSettings, onEnterDemo, onExitDemo };

    this.headerRoot.addEventListener("click", (event) => this.handleHeaderClick(event));
    this.headerRoot.addEventListener("change", (event) => this.handleModelChange(event));
    this.chatRoot.addEventListener("click", (event) => this.handleChatClick(event));
  }

  renderHeader({ models, modelId, model }) {
    const enabledModels = models.filter((candidate) => candidate.enabled);
    const options = modelOptions(enabledModels, modelId);
    this.headerRoot.innerHTML = `
      <div class="topbar">
        <button class="icon-button topbar-menu" type="button" data-action="toggle-drawer" aria-label="Abrir conversas">${icon("menu", 20)}</button>
        <label class="model-picker">
          <span class="model-picker-icon">${icon("spark", 16)}</span>
          <span class="model-picker-copy"><span class="model-picker-label">Modelo ativo</span>
            <select aria-label="Selecionar modelo de IA" data-model-select="header"${enabledModels.length < 2 ? " disabled" : ""}>${options}</select>
          </span>
          <span class="model-picker-badge">${escapeHtml(model?.badge || "IA")}</span>
          <span class="model-picker-chevron">${icon("chevron", 16)}</span>
        </label>
        <span class="topbar-spacer"></span>
        <button class="button topbar-new-chat" type="button" data-action="new-chat" aria-label="Iniciar novo chat" title="Novo chat">${icon("plus", 17)}<span class="topbar-new-label">Novo chat</span></button>
      </div>
    `;
  }

  renderMessages({ chat, model, keyConfigured, proxyStatusReady = false, demoMode = false }) {
    const scroll = this.chatRoot.querySelector(".message-scroll");
    const wasNearBottom = !scroll || scroll.scrollHeight - scroll.scrollTop - scroll.clientHeight < 150;
    const messages = chat?.messages ?? [];
    const isWelcome = messages.length === 0;
    const body = isWelcome
      ? renderWelcome(model, keyConfigured, demoMode, proxyStatusReady)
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
  }

  handleModelChange(event) {
    const select = event.target.closest("[data-model-select]");
    if (select?.value) this.handlers.onSelectModel?.(select.value);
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
