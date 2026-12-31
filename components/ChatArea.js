import { escapeHtml, icon } from "../utils/dom.js";
import { renderMarkdown } from "../utils/markdown.js";
import { normalizeSources } from "../utils/sourceLinks.js";
import { getModelOption } from "../services/modelCatalog.js";
import { brandMarkMarkup } from "./BrandMark.js";
import { mountBloudOrb } from "./BloudOrb.js";

const CHAT_PROVIDER_LABELS = Object.freeze({ nvidia: "NVIDIA NIM", groq: "Groq", gemini: "Gemini", claude: "Anthropic", nightrouter: "NightRouter" });
const GENERATION_MARK = brandMarkMarkup({ className: "generation-brand-mark", decorative: true });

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

function renderAssistantMessage(message, chatId, searchSuggestionsHtml = "", blouMode = false) {
  const isStreaming = message.status === "streaming";
  const body = message.content
    ? renderMarkdown(message.content)
    : (isStreaming ? `<div class="typing-indicator" role="status"><span class="generation-indicator" aria-hidden="true">${GENERATION_MARK}</span><span>Preparando resposta</span><span class="typing-dots" aria-hidden="true"><span></span><span></span><span></span></span></div>` : "");
  const error = message.error ? `<div class="message-error">${escapeHtml(message.error)}</div>` : "";
  const streamingIndicator = isStreaming && message.content
    ? `<div class="typing-indicator" role="status"><span class="generation-indicator" aria-hidden="true">${GENERATION_MARK}</span><span>Preparando resposta</span><span class="typing-dots" aria-hidden="true"><span></span><span></span><span></span></span></div>`
    : "";
  const actions = isStreaming
    ? `<button class="message-action" type="button" data-action="stop-generation" data-chat-id="${escapeHtml(chatId)}">${icon("stop", 15)}<span>Parar resposta</span></button>`
    : `<button class="message-action" type="button" data-action="copy-message" data-id="${escapeHtml(message.id)}" aria-label="Copiar resposta">${icon("copy", 15)}<span>Copiar</span></button>
       ${message.agentMode ? "" : `<button class="message-action" type="button" data-action="regenerate-message" data-id="${escapeHtml(message.id)}" data-chat-id="${escapeHtml(chatId)}">${icon("refresh", 15)}<span>Tentar outra resposta</span></button>`}`;
  const selectedModel = getModelOption(message.modelId);
  const modelLabel = selectedModel && selectedModel.id !== "auto" ? selectedModel.label : "";
  const providerLabel = !message.agentMode && !message.siteMode
    ? modelLabel || (Object.hasOwn(CHAT_PROVIDER_LABELS, message.providerUsed) ? CHAT_PROVIDER_LABELS[message.providerUsed] : "")
    : "";
  const providerBadge = providerLabel
    ? `<span class="message-provider" title="Modelo que gerou a resposta">${modelLabel ? "Modelo" : "via"} ${escapeHtml(providerLabel)}</span>`
    : "";

  return `
    <article class="message message-assistant" data-message-id="${escapeHtml(message.id)}">
      <div class="message-head">
        <span class="message-avatar">${icon(blouMode ? "chat" : message.siteMode ? "file" : message.agentMode ? "search" : "chat", 13)}</span><span>${blouMode ? "Bloud" : message.siteMode ? "Bloudia · criador de sites" : message.agentMode ? "Bloudia · agente" : "Bloudia"}</span>${providerBadge}${formatStatus(message)}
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

function renderBlouFaceMarkup(extraClass = "", { interactive = true, showMouth = true } = {}) {
  const eyeShape = ["0011100", "0111110", "1111111", "1111111", "0111110", "0011100", "0001000"];
  const mouthShape = ["10000000001", "01000000010", "00100000100", "00011111000"];
  const renderEye = () => `
    <span class="blou-particle-eye">
      <span class="blou-eye-dot-grid">${eyeShape.map((row) => [...row].map((bit) => `<i class="${bit === "1" ? "is-lit" : ""}"></i>`).join("")).join("")}</span>
      <span class="blou-eye-pupil">${Array.from({ length: 9 }, () => "<i></i>").join("")}</span>
    </span>`;
  const mouth = `<span class="blou-particle-mouth" aria-hidden="true">${mouthShape.map((row) => [...row].map((bit) => `<i class="${bit === "1" ? "is-lit" : ""}"></i>`).join("")).join("")}</span>`;
  const tag = interactive ? "button" : "span";
  const attributes = interactive
    ? 'type="button" data-action="blou-blink" aria-label="Fazer o Bloud piscar"'
    : 'aria-hidden="true"';
  return `
    <${tag} class="blou-face-control ${extraClass}" ${attributes}>
      <span class="blou-face-eyes">${renderEye()}${renderEye()}</span>
      ${showMouth ? mouth : ""}
    </${tag}>`;
}

function renderBloudOrbMarkup(extraClass = "") {
  return `<div class="bloud-orb-stage ${extraClass}"><canvas data-blou-orb role="img" aria-label="Bloud, um companheiro de partículas azuis. Toque ou clique para interagir; ele permanece centralizado."></canvas></div>`;
}

function renderBlouPresence(isSpeaking = false) {
  return `
    <section class="blou-presence ${isSpeaking ? "is-speaking" : ""}" aria-label="Bloud">
      ${renderBloudOrbMarkup("blou-presence-orb")}
      <div class="blou-presence-caption"><strong>Bloud</strong><span>${isSpeaking ? "Estou falando com você" : "Estou aqui com você"}</span></div>
    </section>
  `;
}

function renderBlouWelcome(canAttemptChat, demoMode) {
  const notice = demoMode
    ? `<div class="blou-welcome-notice" role="status"><span>Prévia local. As mensagens não são enviadas nem recebem respostas inventadas.</span><button type="button" data-action="exit-demo">Entrar para conversar</button></div>`
    : canAttemptChat
      ? ""
      : `<div class="blou-welcome-notice" role="status">Entre na sua conta para começar a conversar comigo.</div>`;
  return `
    <section class="blou-welcome-panel" aria-label="Conversa com Bloud">
      ${renderBloudOrbMarkup("blou-hero-orb")}
      <h1>Oi, eu sou o Bloud.</h1>
      <p>Um espaço tranquilo para pensar em voz alta.</p>
      ${notice}
    </section>
  `;
}

function renderWelcome(assistantConfigured, statusReady, canAttemptChat, demoMode) {
  const notice = demoMode
    ? `<div class="demo-notice"><span>Prévia local · as mensagens não são enviadas nem recebem respostas inventadas.</span><button type="button" data-action="exit-demo">Entrar para conversar</button></div>`
    : !canAttemptChat
      ? `<div class="demo-notice" role="status">Entre para começar uma conversa.</div>`
      : !statusReady
        ? `<div class="demo-notice" role="status">Verificando disponibilidade. Você já pode enviar uma mensagem.</div>`
        : !assistantConfigured
          ? `<div class="demo-notice" role="status">Não foi possível confirmar a disponibilidade. Você ainda pode tentar enviar.</div>`
          : "";
  return `
    <section class="welcome-panel" aria-label="Boas-vindas">
      ${brandMarkMarkup({ className: "welcome-mark", decorative: true })}
      <h1 class="welcome-title">O que você está tentando resolver?</h1>
      ${notice}
      <p class="welcome-copy">Comece com uma pergunta, um rascunho ou uma ideia. Organize o próximo passo no seu ritmo.</p>
    </section>
  `;
}

export class ChatArea {
  constructor({ headerRoot, chatRoot, onToggleDrawer, onNewChat, onCopyMessage, onCopyCode, onRegenerate, onStop, onAgentAction, onOpenSettings, onExitDemo, onOpenStaticProject, onOpenStaticProjects, onOpenBlouAnalytics, onOpenBlouChat, onBackToChat }) {
    this.headerRoot = headerRoot;
    this.chatRoot = chatRoot;
    this.blouOrbCleanup = [];
    this.handlers = { onToggleDrawer, onNewChat, onCopyMessage, onCopyCode, onRegenerate, onStop, onAgentAction, onOpenSettings, onExitDemo, onOpenStaticProject, onOpenStaticProjects, onOpenBlouAnalytics, onOpenBlouChat, onBackToChat };

    this.headerRoot.addEventListener("click", (event) => this.handleHeaderClick(event));
    this.chatRoot.addEventListener("click", (event) => this.handleChatClick(event));
    this.handleScroll = (event) => {
      const scroll = event.currentTarget?.classList?.contains?.("message-scroll")
        ? event.currentTarget
        : event.target?.closest?.(".message-scroll");
      if (!scroll || !this.chatRoot.classList?.contains?.("is-blou-mode")) return;
      scroll.classList?.toggle?.("is-scrolled", scroll.scrollTop > 64);
    };
  }

  refreshVisibleState() {
    const scroll = this.chatRoot.querySelector?.(".message-scroll");
    if (scroll && this.chatRoot.classList?.contains?.("is-blou-mode")) {
      scroll.classList?.toggle?.("is-scrolled", scroll.scrollTop > 64);
    }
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

  renderHeader({ demoMode, blouMode = false }) {
    const plan = demoMode ? "Demonstração" : "Plano gratuito";
    this.headerRoot.innerHTML = `
      <div class="topbar ${blouMode ? "blou-topbar" : ""}">
        <button class="icon-button topbar-menu" type="button" id="topbar-menu-button" data-action="toggle-drawer" aria-label="Abrir conversas">${icon("menu", 20)}</button>
        ${blouMode ? `<button class="blou-topbar-brand" type="button" data-action="blou-return-to-avatar" aria-label="Voltar ao avatar do Bloud no início da conversa">${renderBlouFaceMarkup("blou-mini-face", { interactive: false, showMouth: false })}<strong>Bloud</strong></button><button class="blou-return-chat" type="button" data-action="back-to-chat">${icon("arrowLeft", 15)}<span>Voltar ao chat</span></button>` : `<span class="topbar-plan">${escapeHtml(plan)}</span><button class="topbar-blou" type="button" data-action="open-blou-chat" aria-label="Conversar com Bloud" title="Conversar com Bloud">${renderBlouFaceMarkup("blou-mini-face", { interactive: false, showMouth: false })}<span class="topbar-blou-label">Bloud</span></button>`}
        <span class="topbar-spacer"></span>
        ${blouMode && this.handlers.onOpenBlouAnalytics ? `<button class="blou-analysis-trigger" type="button" data-action="open-blou-analytics" aria-label="Abrir estatísticas do Bloud" title="Estatísticas do Bloud">${icon("gauge", 16)}<span>Estatísticas</span></button>` : ""}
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
    blouMode = false,
  }) {
    const scroll = this.chatRoot.querySelector(".message-scroll");
    const previousScrollTop = scroll?.scrollTop ?? 0;
    const wasNearBottom = !scroll || scroll.scrollHeight - scroll.scrollTop - scroll.clientHeight < 150;
    const messages = chat?.messages ?? [];
    const isWelcome = messages.length === 0;
    this.chatRoot.classList.toggle("is-welcome", isWelcome);
    this.chatRoot.classList.toggle("is-blou-mode", blouMode);
    if (this.chatRoot.dataset) this.chatRoot.dataset.blouMode = blouMode ? "true" : "false";
    globalThis.document?.getElementById?.("chat")?.classList.toggle("is-blou-mode", blouMode);
    const blouIsSpeaking = Boolean(blouMode && messages.some((message) => message.role === "assistant" && message.status === "streaming"));
    const body = isWelcome
      ? (blouMode ? renderBlouWelcome(canAttemptChat, demoMode) : renderWelcome(assistantConfigured, statusReady, canAttemptChat, demoMode))
      : `${blouMode ? renderBlouPresence(blouIsSpeaking) : ""}${messages.map((message) => message.role === "user"
        ? renderUserMessage(message)
        : renderAssistantMessage(message, chat.id, searchSuggestionsByMessage.get(message.id), blouMode)).join("")}`;

    this.blouOrbCleanup.forEach((cleanup) => cleanup());
    this.blouOrbCleanup = [];
    this.chatRoot.innerHTML = `
      <div class="message-scroll" id="message-scroll" role="log" aria-label="Mensagens da conversa" aria-live="off">
        <div class="message-column${isWelcome ? " is-welcome" : ""}">${body}</div>
      </div>
    `;
    this.chatRoot.querySelector(".message-scroll")?.addEventListener?.("scroll", this.handleScroll, { passive: true });
    if (blouMode) {
      const orbCanvases = this.chatRoot.querySelectorAll?.("[data-blou-orb]") ?? [];
      this.blouOrbCleanup = [...orbCanvases].map((canvas) => (
        mountBloudOrb(canvas, { speaking: canvas.closest?.(".blou-presence")?.classList.contains("is-speaking") === true })
      ));
    }
    this.mountSearchSuggestions(this.chatRoot);
    requestAnimationFrame(() => {
      const nextScroll = this.chatRoot.querySelector(".message-scroll");
      if (!nextScroll) return;
      if (forceScrollToBottom || wasNearBottom || isWelcome) nextScroll.scrollTop = isWelcome ? 0 : nextScroll.scrollHeight;
      else nextScroll.scrollTop = previousScrollTop;
      this.refreshVisibleState();
    });
  }

  render(state) {
    this.state = state;
    this.renderHeader(state);
    this.renderMessages(state);
  }

  updateStreamingMessage(messageId, content, sources, searchSuggestionsHtml = "") {
    this.chatRoot.querySelector(".blou-presence")?.classList.add("is-speaking");
    const article = [...this.chatRoot.querySelectorAll("[data-message-id]")]
      .find((item) => item.dataset.messageId === messageId);
    const body = article?.querySelector(".assistant-message-body");
    if (!body) return;
    const scroll = this.chatRoot.querySelector(".message-scroll");
    const wasNearBottom = !scroll || scroll.scrollHeight - scroll.scrollTop - scroll.clientHeight < 150;
    const typing = `<div class="typing-indicator" role="status"><span class="generation-indicator" aria-hidden="true">${GENERATION_MARK}</span><span>Preparando resposta</span><span class="typing-dots" aria-hidden="true"><span></span><span></span><span></span></span></div>`;
    body.innerHTML = content ? `${renderMarkdown(content)}${typing}` : `<div class="typing-indicator" role="status">Preparando resposta<span class="typing-dots" aria-hidden="true"><span></span><span></span><span></span></span></div>`;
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
    if (target.dataset.action === "blou-blink") {
      target.classList.remove("is-blinking");
      void target.offsetWidth;
      target.classList.add("is-blinking");
      window.setTimeout(() => target.classList.remove("is-blinking"), 620);
      return;
    }
    if (target.dataset.action === "toggle-drawer") this.handlers.onToggleDrawer?.();
    if (target.dataset.action === "new-chat") this.handlers.onNewChat?.();
    if (target.dataset.action === "open-blou-chat") this.handlers.onOpenBlouChat?.();
    if (target.dataset.action === "blou-return-to-avatar") {
      const scroll = this.chatRoot.querySelector?.(".message-scroll");
      scroll?.scrollTo?.({ top: 0, behavior: globalThis.matchMedia?.("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
      if (scroll && !scroll.scrollTo) scroll.scrollTop = 0;
    }
    if (target.dataset.action === "open-blou-analytics") this.handlers.onOpenBlouAnalytics?.();
    if (target.dataset.action === "back-to-chat") this.handlers.onBackToChat?.();
    if (target.dataset.action === "open-static-projects") this.handlers.onOpenStaticProjects?.();
    if (target.dataset.action === "open-settings") this.handlers.onOpenSettings?.();
  }

  handleChatClick(event) {
    const blinkButton = event.target.closest('[data-action="blou-blink"]');
    if (blinkButton) {
      const eyes = blinkButton;
      eyes.classList.remove("is-blinking");
      void eyes.offsetWidth;
      eyes.classList.add("is-blinking");
      window.setTimeout(() => eyes.classList.remove("is-blinking"), 620);
      return;
    }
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
    if (action === "open-settings") this.handlers.onOpenSettings?.();
    if (action === "exit-demo") this.handlers.onExitDemo?.();
    if (action === "copy-message") this.handlers.onCopyMessage?.(id);
    if (action === "regenerate-message") this.handlers.onRegenerate?.(chatId, id);
    if (action === "stop-generation") this.handlers.onStop?.(chatId);
  }
}
