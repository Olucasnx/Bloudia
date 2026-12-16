import { escapeHtml, icon } from "../utils/dom.js";
import { renderMarkdown } from "../utils/markdown.js";
import { normalizeSources } from "../utils/sourceLinks.js";
import { brandMarkMarkup } from "./BrandMark.js";

const CHAT_PROVIDER_LABELS = Object.freeze({ nvidia: "NVIDIA NIM", groq: "Groq", gemini: "Gemini" });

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
    <span class="user-attachment" title="${attachment?.kind === "image" ? "Referência visual anexada" : "Arquivo anexado"}">${icon("file", 13)}<span>${attachment?.kind === "image" ? "Imagem · " : ""}${escapeHtml(attachment?.name ?? attachment)}</span></span>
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

function renderPendingAgentAction(action, chatId, messageId) {
  const preview = action?.preview && typeof action.preview === "object" ? action.preview : {};
  const status = ["pending", "executing", "rejecting", "checking", "executed", "rejected", "failed", "expired", "uncertain", "unavailable"].includes(action?.status)
    ? action.status
    : "unavailable";
  const labels = {
    gmail_send_email: "Enviar e-mail",
    github_create_issue: "Criar issue no GitHub",
    github_add_issue_comment: "Comentar na issue",
  };
  const title = labels[action?.actionType] ?? "Ação externa";
  const details = [
    ["Para", preview.to],
    ["Assunto", preview.subject],
    ["Repositório", preview.repository],
    ["Issue", preview.issue],
    ["Título", preview.title],
  ].filter(([, value]) => typeof value === "string" && value);
  const body = typeof preview.body === "string" ? preview.body.slice(0, 10_000) : "";
  const statusMessages = {
    pending: "Nada será enviado ou alterado até você aprovar.",
    executing: "A ação foi aprovada; verificando o resultado…",
    rejecting: "Cancelando solicitação…",
    checking: "Consultando o status da ação…",
    executed: "Aprovada e concluída.",
    rejected: "Recusada. Nada foi enviado ou alterado.",
    failed: "A ação não pôde ser concluída.",
    expired: "Esta solicitação expirou. Peça ao agente para prepará-la novamente.",
    uncertain: "Não foi possível confirmar o resultado. Verifique o status antes de tentar novamente.",
    unavailable: "Esta solicitação já não está disponível.",
  };
  const buttons = status === "pending"
    ? `<div class="agent-approval-actions">
         <button class="agent-approval-button is-approve" type="button" data-action="approve-agent-action" data-chat-id="${escapeHtml(chatId)}" data-message-id="${escapeHtml(messageId)}" data-id="${escapeHtml(action.id)}">${icon("check", 15)}<span>Aprovar e executar</span></button>
         <button class="agent-approval-button is-reject" type="button" data-action="reject-agent-action" data-chat-id="${escapeHtml(chatId)}" data-message-id="${escapeHtml(messageId)}" data-id="${escapeHtml(action.id)}">${icon("close", 15)}<span>Recusar</span></button>
       </div>`
    : ["executing", "checking", "uncertain"].includes(status)
      ? `<button class="agent-approval-button" type="button" data-action="check-agent-action" data-chat-id="${escapeHtml(chatId)}" data-message-id="${escapeHtml(messageId)}" data-id="${escapeHtml(action.id)}">Atualizar status</button>`
      : "";
  return `
    <section class="agent-approval-card is-${status}" aria-label="Ação aguardando aprovação">
      <div class="agent-approval-heading">${icon("shield", 17)}<strong>${escapeHtml(title)}</strong></div>
      <dl class="agent-approval-details">${details.map(([label, value]) => `<div><dt>${escapeHtml(label)}</dt><dd>${escapeHtml(value)}</dd></div>`).join("")}</dl>
      ${body ? `<div class="agent-approval-body-label">Conteúdo</div><pre class="agent-approval-body">${escapeHtml(body)}</pre>` : ""}
      <p class="agent-approval-status" role="status">${escapeHtml(statusMessages[status])}</p>
      ${buttons}
    </section>
  `;
}

function renderStaticProjectCard(project, chatId, messageId) {
  if (!project || !Array.isArray(project.files) || project.files.length !== 3) return "";
  const approved = project.status === "approved";
  const fileNames = project.files.map((file) => escapeHtml(file.path)).join(" · ");
  return `
    <section class="static-project-message-card" aria-label="Projeto de site estático">
      <div class="static-project-message-copy">
        <span class="static-project-message-mark">${icon("file", 16)}</span>
        <div><strong>${escapeHtml(project.title)}</strong><p>${approved ? "Aprovado e salvo neste dispositivo" : "Proposta pronta para revisar e aprovar"}</p><small>${fileNames}</small></div>
      </div>
      <button class="static-project-message-open" type="button" data-action="open-static-project" data-chat-id="${escapeHtml(chatId)}" data-id="${escapeHtml(messageId)}">${approved ? "Abrir site" : "Revisar projeto"}</button>
    </section>
  `;
}

function renderAssistantMessage(message, chatId, searchSuggestionsHtml = "") {
  const isStreaming = message.status === "streaming";
  const body = message.content
    ? renderMarkdown(message.content)
    : (isStreaming ? `<div class="typing-indicator" role="status"><span class="generation-spark" aria-hidden="true">${icon("spark", 17)}</span><span>Pensando</span><span class="typing-dots" aria-hidden="true"><span></span><span></span><span></span></span></div>` : "");
  const error = message.error ? `<div class="message-error">${escapeHtml(message.error)}</div>` : "";
  const streamingIndicator = isStreaming && message.content
    ? `<div class="typing-indicator" role="status"><span class="generation-spark" aria-hidden="true">${icon("spark", 17)}</span><span>Gerando resposta</span><span class="typing-dots" aria-hidden="true"><span></span><span></span><span></span></span></div>`
    : "";
  const actions = isStreaming
    ? `<button class="message-action" type="button" data-action="stop-generation" data-chat-id="${escapeHtml(chatId)}">${icon("stop", 15)}<span>Parar geração</span></button>`
    : `<button class="message-action" type="button" data-action="copy-message" data-id="${escapeHtml(message.id)}" aria-label="Copiar resposta">${icon("copy", 15)}<span>Copiar</span></button>
       ${message.agentMode ? "" : `<button class="message-action" type="button" data-action="regenerate-message" data-id="${escapeHtml(message.id)}" data-chat-id="${escapeHtml(chatId)}">${icon("refresh", 15)}<span>Regenerar</span></button>`}`;
  const providerLabel = !message.agentMode && !message.siteMode && Object.hasOwn(CHAT_PROVIDER_LABELS, message.providerUsed)
    ? CHAT_PROVIDER_LABELS[message.providerUsed]
    : "";
  const providerBadge = providerLabel
    ? `<span class="message-provider" title="Provedor que gerou a resposta">via ${escapeHtml(providerLabel)}</span>`
    : "";

  return `
    <article class="message message-assistant" data-message-id="${escapeHtml(message.id)}">
      <div class="message-head">
        <span class="message-avatar">${icon(message.siteMode ? "file" : message.agentMode ? "spark" : "chat", 13)}</span><span>${message.siteMode ? "Bloudia · criador de sites" : message.agentMode ? "Bloudia · agente" : "Bloudia"}</span>${providerBadge}${formatStatus(message)}
      </div>
      <div class="assistant-message-body">${body}${streamingIndicator}${error}</div>
      ${(Array.isArray(message.pendingActions) ? message.pendingActions : []).map((action) => renderPendingAgentAction(action, chatId, message.id)).join("")}
      ${renderSources(message.sources)}
      ${renderSearchSuggestions(searchSuggestionsHtml)}
      ${renderStaticProjectCard(message.staticProject, chatId, message.id)}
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
      <div class="welcome-art" aria-hidden="true">
        <svg viewBox="0 0 240 170" role="presentation">
          <defs>
            <linearGradient id="bloudia-ribbon" x1="25" y1="15" x2="205" y2="150" gradientUnits="userSpaceOnUse">
              <stop offset="0" stop-color="#c9ddff"/>
              <stop offset=".22" stop-color="#75aaff"/>
              <stop offset=".56" stop-color="#347cff"/>
              <stop offset=".82" stop-color="#1749a8"/>
              <stop offset="1" stop-color="#0b2454"/>
            </linearGradient>
            <linearGradient id="bloudia-highlight" x1="35" y1="20" x2="150" y2="100" gradientUnits="userSpaceOnUse">
              <stop stop-color="#fff" stop-opacity=".9"/>
              <stop offset=".45" stop-color="#d7e7ff" stop-opacity=".35"/>
              <stop offset="1" stop-color="#fff" stop-opacity="0"/>
            </linearGradient>
            <filter id="bloudia-depth" x="-30%" y="-40%" width="160%" height="190%">
              <feGaussianBlur in="SourceAlpha" stdDeviation="7" result="blur"/>
              <feOffset dy="10" result="offset"/>
              <feComponentTransfer><feFuncA type="linear" slope=".32"/></feComponentTransfer>
              <feMerge><feMergeNode/><feMergeNode in="SourceGraphic"/></feMerge>
            </filter>
          </defs>
          <path d="M43 102C20 75 34 38 68 31c29-6 50 15 47 40-3 22-25 31-18 49 8 22 44 25 63 9 19-16 14-43-6-51-17-7-36 4-36 20" fill="none" stroke="#071a3c" stroke-opacity=".6" stroke-width="31" stroke-linecap="round" stroke-linejoin="round" transform="translate(5 7)" filter="url(#bloudia-depth)"/>
          <path d="M43 102C20 75 34 38 68 31c29-6 50 15 47 40-3 22-25 31-18 49 8 22 44 25 63 9 19-16 14-43-6-51-17-7-36 4-36 20" fill="none" stroke="url(#bloudia-ribbon)" stroke-width="28" stroke-linecap="round" stroke-linejoin="round"/>
          <path d="M43 102C20 75 34 38 68 31c29-6 50 15 47 40" fill="none" stroke="url(#bloudia-highlight)" stroke-width="5" stroke-linecap="round"/>
          <path d="M145 83c18-11 37-4 39 13" fill="none" stroke="#b9d3ff" stroke-opacity=".55" stroke-width="4" stroke-linecap="round"/>
        </svg>
      </div>
      <div class="welcome-eyebrow">BLOUDIA <span> / </span> INTELIGÊNCIA CRIATIVA</div>
      <h1 class="welcome-title">${greeting}</h1>
      <p class="welcome-copy">O que vamos criar hoje?</p>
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
  constructor({ headerRoot, chatRoot, onToggleDrawer, onNewChat, onSuggestion, onCopyMessage, onCopyCode, onRegenerate, onStop, onAgentAction, onOpenSettings, onExitDemo, onOpenStaticProject, onOpenStaticProjects }) {
    this.headerRoot = headerRoot;
    this.chatRoot = chatRoot;
    this.handlers = { onToggleDrawer, onNewChat, onSuggestion, onCopyMessage, onCopyCode, onRegenerate, onStop, onAgentAction, onOpenSettings, onExitDemo, onOpenStaticProject, onOpenStaticProjects };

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
        <button class="icon-button topbar-menu" type="button" id="topbar-menu-button" data-action="toggle-drawer" aria-label="Abrir conversas">${icon("menu", 20)}</button>
        <span class="topbar-plan">${escapeHtml(plan)}</span>
        <span class="topbar-spacer"></span>
        <button class="icon-button topbar-new-chat" type="button" data-action="new-chat" aria-label="Iniciar novo chat" title="Novo chat">${icon("edit", 18)}</button>
        <button class="icon-button topbar-projects" type="button" data-action="open-static-projects" aria-label="Sites salvos" title="Abrir sites salvos">${icon("folder", 18)}</button>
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
    const typing = `<div class="typing-indicator" role="status"><span class="generation-spark" aria-hidden="true">${icon("spark", 17)}</span><span>Gerando resposta</span><span class="typing-dots" aria-hidden="true"><span></span><span></span><span></span></span></div>`;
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
    if (target.dataset.action === "open-static-projects") this.handlers.onOpenStaticProjects?.();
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
    const { action, id, chatId, messageId } = target.dataset;
    if (action === "approve-agent-action") this.handlers.onAgentAction?.(chatId, messageId, id, "approve");
    if (action === "reject-agent-action") this.handlers.onAgentAction?.(chatId, messageId, id, "reject");
    if (action === "check-agent-action") this.handlers.onAgentAction?.(chatId, messageId, id, "check");
    if (action === "open-static-project") this.handlers.onOpenStaticProject?.(chatId, id);
    if (action === "suggestion") this.handlers.onSuggestion?.(target.dataset.prompt ?? "");
    if (action === "open-settings") this.handlers.onOpenSettings?.();
    if (action === "exit-demo") this.handlers.onExitDemo?.();
    if (action === "copy-message") this.handlers.onCopyMessage?.(id);
    if (action === "regenerate-message") this.handlers.onRegenerate?.(chatId, id);
    if (action === "stop-generation") this.handlers.onStop?.(chatId);
  }
}
