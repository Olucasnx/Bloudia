import { renderDailyQuotaMarkup } from "./DailyQuota.js";
import { brandMarkMarkup } from "./BrandMark.js";
import { normalizeDailyModelUsage, normalizeDailyQuota } from "../services/assistantStatus.js";
import { getModel } from "../services/modelUsage.js";
import { escapeHtml, icon } from "../utils/dom.js";

function dayGroup(timestamp) {
  const date = new Date(timestamp);
  const today = new Date();
  const yesterday = new Date();
  yesterday.setDate(today.getDate() - 1);
  if (date.toDateString() === today.toDateString()) return "Hoje";
  if (date.toDateString() === yesterday.toDateString()) return "Ontem";
  return "Anteriores";
}

function formatElapsedDuration(totalDurationMs) {
  const totalSeconds = Math.floor(totalDurationMs / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  const parts = [];
  if (hours) parts.push(`${hours} h`);
  if (minutes) parts.push(`${minutes} min`);
  if (seconds || parts.length === 0) parts.push(`${seconds} s`);
  return parts.join(" ");
}

function formatResponseDuration(durationMs) {
  if (durationMs < 1000) return `${Math.round(durationMs)} ms`;
  if (durationMs < 60000) {
    return `${new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 2 }).format(durationMs / 1000)} s`;
  }
  return formatElapsedDuration(Math.round(durationMs));
}

function formatDailyModelUsage(value) {
  const modelUsage = normalizeDailyModelUsage(value);
  if (!modelUsage) return "Não foi possível carregar os tempos de resposta por modelo.";
  if (modelUsage.length === 0) return "Ainda não há respostas concluídas registradas hoje (UTC).";

  const totals = modelUsage.map(({ modelId, responseCount, totalDurationMs }) => {
    const responseLabel = responseCount === 1 ? "resposta" : "respostas";
    const averageDurationMs = Math.round(totalDurationMs / responseCount);
    return `${getModel(modelId).label}: média de ${formatResponseDuration(averageDurationMs)} por resposta; ${formatResponseDuration(totalDurationMs)} acumulados em ${responseCount} ${responseLabel}`;
  });
  return `Latência média observada hoje (UTC) por modelo: ${totals.join("; ")}. Medida do início da chamada ao fim do fluxo, incluindo latência de rede; não representa somente o processamento interno do modelo.`;
}

function renderDailyQuotaUnavailableMarkup({ loading, canRetry }) {
  const message = loading ? "Verificando saldo diário…" : "Não foi possível carregar o saldo diário.";
  const retry = !loading && canRetry
    ? '<button class="daily-quota-retry" type="button" data-action="refresh-quota">Tentar novamente</button>'
    : "";
  return `
    <div class="daily-quota daily-quota-unavailable" role="status">
      <div class="daily-quota-header"><span class="daily-quota-title">Uso diário do Agente e Sites</span></div>
      <p class="daily-quota-unavailable-message">${message}</p>
      ${retry}
    </div>
  `;
}

export class Sidebar {
  constructor(root, { onNewChat, onSelectChat, onOpenSettings, onOpenConnectors, onRenameChat, onTogglePin, onDeleteChat, onCloseDrawer, onEditProfile, onSignOut, onLoadModelUsage, onRefreshQuota }) {
    this.root = root;
    this.handlers = { onNewChat, onSelectChat, onOpenSettings, onOpenConnectors, onRenameChat, onTogglePin, onDeleteChat, onCloseDrawer, onEditProfile, onSignOut, onLoadModelUsage, onRefreshQuota };
    this.query = "";
    this.quotaDetailRequestId = 0;
    this.dailyQuota = null;
    this.quotaLoading = false;
    this.hasAuthenticatedAccount = false;
    this.appShell = document.getElementById("app-shell");

    this.root.innerHTML = `
      <div class="drawer-backdrop" data-action="close-drawer" aria-hidden="true"></div>
      <aside class="sidebar" aria-label="Navegação e histórico de conversas">
        <div class="sidebar-header">
          <a class="brand-lockup" href="./" aria-label="Bloudia, início" data-action="home">
            ${brandMarkMarkup({ className: "brand-mark", decorative: true })}
            <span class="brand-copy"><span class="brand-name">Bloudia</span><span class="brand-sub">Agente</span></span>
          </a>
          <button class="icon-button sidebar-close" type="button" data-action="close-drawer" aria-label="Fechar conversas">${icon("close", 19)}</button>
        </div>
        <div class="sidebar-primary">
          <button class="button button-primary" type="button" data-action="new-chat">${icon("plus", 18)}<span>Novo chat</span></button>
        </div>
        <label class="sidebar-search">
          ${icon("search", 18)}
          <span class="visually-hidden">Buscar conversas</span>
          <input type="search" id="conversation-search" placeholder="Buscar conversas" autocomplete="off" aria-label="Buscar conversas" />
        </label>
        <div class="conversation-list" id="conversation-list" role="navigation" aria-label="Conversas recentes"></div>
        <section class="sidebar-quota" id="sidebar-quota" hidden aria-label="Cota diária do Agente e dos Sites">
          <div class="daily-quota" id="sidebar-quota-content" aria-live="polite" aria-atomic="true"></div>
        </section>
        <footer class="sidebar-footer">
          <button class="sidebar-settings sidebar-connectors" type="button" data-action="open-connectors" aria-label="Abrir conectores do Gmail e GitHub" title="Conectar contas do Gmail ou GitHub">
            ${icon("link", 18)}
            <span class="sidebar-connector-copy">
              <span class="sidebar-settings-label">Conectores</span>
              <span class="sidebar-connector-providers">Gmail · GitHub</span>
            </span>
            ${icon("chevron", 16)}
          </button>
          <button class="sidebar-settings" type="button" data-action="open-settings">
            ${icon("settings", 18)}<span class="sidebar-settings-label">Configurações</span>${icon("chevron", 16)}
          </button>
          <div class="local-note"><span class="local-note-dot"></span><span>Salvo neste dispositivo</span></div>
          <div class="sidebar-account" id="sidebar-account" hidden>
            <div class="sidebar-account-identity">
              <span class="sidebar-account-avatar" aria-hidden="true">
                <img id="sidebar-account-avatar-image" alt="" hidden />
                <span id="sidebar-account-avatar-fallback"></span>
              </span>
              <span class="sidebar-account-copy">
                <span class="sidebar-account-name" id="sidebar-account-name"></span>
                <span class="sidebar-account-email" id="sidebar-account-email"></span>
              </span>
            </div>
            <button class="sidebar-profile-edit" type="button" data-action="edit-profile" aria-label="Editar perfil" title="Editar perfil">${icon("edit", 15)}</button>
            <button class="sidebar-signout" type="button" data-action="sign-out" aria-label="Sair da conta">Sair</button>
          </div>
        </footer>
      </aside>
    `;

    this.list = this.root.querySelector("#conversation-list");
    this.search = this.root.querySelector("#conversation-search");
    this.quotaRoot = this.root.querySelector("#sidebar-quota");
    this.quotaContentRoot = this.root.querySelector("#sidebar-quota-content");
    this.search.addEventListener("input", () => {
      this.query = this.search.value.trim().toLocaleLowerCase("pt-BR");
      this.renderChats(this.chats ?? [], this.activeChatId ?? null);
    });

    this.root.addEventListener("click", (event) => this.handleClick(event));
  }

  setOpen(open) {
    const desktopLayout = document.documentElement.dataset.layoutMode === "desktop";
    this.appShell.classList.toggle("drawer-open", Boolean(open));
    this.appShell.classList.toggle("sidebar-collapsed", !open && desktopLayout);
  }

  setDailyQuota(value) {
    this.dailyQuota = normalizeDailyQuota(value);
    this.quotaDetailRequestId = (Number.isSafeInteger(this.quotaDetailRequestId) ? this.quotaDetailRequestId : 0) + 1;
    this.renderDailyQuota();
  }

  setQuotaPending(pending) {
    this.quotaLoading = Boolean(pending);
    this.renderDailyQuota();
  }

  renderDailyQuota() {
    if (!this.quotaRoot || !this.quotaContentRoot) return;
    const markup = renderDailyQuotaMarkup(this.dailyQuota);
    if (markup) {
      this.quotaContentRoot.innerHTML = markup;
      this.quotaRoot.hidden = false;
      return;
    }
    if (!this.hasAuthenticatedAccount) {
      this.quotaContentRoot.innerHTML = "";
      this.quotaRoot.hidden = true;
      return;
    }

    this.quotaContentRoot.innerHTML = renderDailyQuotaUnavailableMarkup({
      loading: this.quotaLoading,
      canRetry: typeof this.handlers?.onRefreshQuota === "function",
    });
    this.quotaRoot.hidden = false;
  }

  async refreshDailyQuota() {
    const refreshQuota = this.handlers?.onRefreshQuota;
    if (this.quotaLoading || typeof refreshQuota !== "function") return;

    this.setQuotaPending(true);
    try {
      await refreshQuota();
    } catch {
      // Keep the visible retry state when the status request fails.
    } finally {
      this.setQuotaPending(false);
    }
  }

  setAccount(session) {
    this.hasAuthenticatedAccount = Boolean(session && !session.demo);
    const account = this.root.querySelector("#sidebar-account");
    const name = this.root.querySelector("#sidebar-account-name");
    const email = this.root.querySelector("#sidebar-account-email");
    const image = this.root.querySelector("#sidebar-account-avatar-image");
    const fallback = this.root.querySelector("#sidebar-account-avatar-fallback");
    const editButton = this.root.querySelector("[data-action='edit-profile']");
    if (!account || !name || !email || !image || !fallback) return;

    const user = session?.user ?? {};
    const metadata = user.user_metadata ?? {};
    const displayName = String(metadata.display_name ?? metadata.full_name ?? metadata.name ?? "").trim();
    const accountEmail = session?.demo ? "" : String(user.email ?? "");
    const fallbackLabel = session?.demo ? "Demonstração local" : (accountEmail || "Conta autenticada");
    const avatarUrl = session?.demo ? "" : String(metadata.avatar_url ?? metadata.picture ?? "");
    account.hidden = !session;
    name.textContent = displayName || fallbackLabel;
    name.hidden = !displayName && !session?.demo;
    email.textContent = accountEmail;
    email.hidden = !accountEmail;
    if (editButton) editButton.hidden = !session || Boolean(session.demo);

    const initials = (displayName || fallbackLabel)
      .trim()
      .split(/\s+/)
      .slice(0, 2)
      .map((part) => Array.from(part)[0] ?? "")
      .join("")
      .toLocaleUpperCase("pt-BR");
    fallback.textContent = initials || "B";
    image.hidden = true;
    image.removeAttribute("src");
    image.onerror = () => {
      image.hidden = true;
      fallback.hidden = false;
    };
    fallback.hidden = Boolean(avatarUrl);
    if (avatarUrl) {
      image.src = avatarUrl;
      image.hidden = false;
    }
    this.renderDailyQuota();
  }

  renderChats(chats, activeChatId) {
    this.chats = Array.isArray(chats) ? chats : [];
    this.activeChatId = activeChatId;
    const sorted = [...this.chats]
      .filter((chat) => !this.query || chat.title.toLocaleLowerCase("pt-BR").includes(this.query))
      .sort((a, b) => Number(b.updatedAt) - Number(a.updatedAt));

    if (sorted.length === 0) {
      this.list.innerHTML = `<div class="sidebar-empty">${this.query ? "Nenhuma conversa corresponde à busca." : "Suas conversas aparecerão aqui depois da primeira mensagem."}</div>`;
      return;
    }

    const pinned = sorted.filter((chat) => chat.pinned);
    const regular = sorted.filter((chat) => !chat.pinned);
    const groups = [];
    if (pinned.length) groups.push({ title: "Fixadas", items: pinned });

    for (const title of ["Hoje", "Ontem", "Anteriores"]) {
      const items = regular.filter((chat) => dayGroup(chat.updatedAt) === title);
      if (items.length) groups.push({ title, items });
    }

    this.list.innerHTML = groups.map((group) => `
      <section class="conversation-group" aria-label="${escapeHtml(group.title)}">
        <h2 class="conversation-group-title">${escapeHtml(group.title)}</h2>
        ${group.items.map((chat) => this.renderChatItem(chat)).join("")}
      </section>
    `).join("");
  }

  renderChatItem(chat) {
    const id = escapeHtml(chat.id);
    const active = chat.id === this.activeChatId;
    return `
      <div class="conversation-item${active ? " is-active" : ""}" data-chat-row="${id}">
        <button class="conversation-open" type="button" data-action="select-chat" data-id="${id}" aria-current="${active ? "page" : "false"}" aria-label="Abrir conversa: ${escapeHtml(chat.title)}">
          ${chat.pinned ? `<span class="conversation-pin" aria-label="Fixada">${icon("pin", 13)}</span>` : ""}
          <span class="conversation-title">${escapeHtml(chat.title || "Nova conversa")}</span>
        </button>
        <div class="conversation-actions">
          <button class="conversation-action" type="button" data-action="rename-chat" data-id="${id}" aria-label="Renomear conversa" title="Renomear">${icon("edit", 15)}</button>
          <button class="conversation-action" type="button" data-action="pin-chat" data-id="${id}" aria-label="${chat.pinned ? "Desafixar" : "Fixar"} conversa" title="${chat.pinned ? "Desafixar" : "Fixar"}">${icon("pin", 15)}</button>
          <button class="conversation-action" type="button" data-action="delete-chat" data-id="${id}" aria-label="Excluir conversa" title="Excluir">${icon("trash", 15)}</button>
        </div>
      </div>
    `;
  }

  toggleQuotaDetail(actionTarget) {
    const detailRoot = this.quotaContentRoot?.querySelector("[data-quota-details]");
    const buttons = this.quotaContentRoot?.querySelectorAll("[data-action='quota-detail']");
    if (!detailRoot || !buttons) return;

    const isOpen = actionTarget.getAttribute("aria-expanded") === "true";
    this.quotaDetailRequestId = (Number.isSafeInteger(this.quotaDetailRequestId) ? this.quotaDetailRequestId : 0) + 1;
    const requestId = this.quotaDetailRequestId;
    buttons.forEach((button) => {
      button.setAttribute("aria-expanded", String(!isOpen && button === actionTarget));
    });
    detailRoot.hidden = isOpen;
    if (isOpen) {
      detailRoot.textContent = "";
      return;
    }

    const loadModelUsage = this.handlers?.onLoadModelUsage;
    if (typeof loadModelUsage !== "function") {
      detailRoot.textContent = "A latência por modelo não está disponível neste modo.";
      return;
    }
    detailRoot.textContent = "Carregando latência por modelo…";
    Promise.resolve()
      .then(() => loadModelUsage())
      .then((usage) => {
        if (this.quotaDetailRequestId !== requestId || detailRoot.hidden) return;
        detailRoot.textContent = formatDailyModelUsage(usage);
      })
      .catch(() => {
        if (this.quotaDetailRequestId !== requestId || detailRoot.hidden) return;
        detailRoot.textContent = "Não foi possível carregar os tempos de resposta agora. Tente novamente.";
      });
  }

  handleClick(event) {
    const actionTarget = event.target.closest("[data-action]");
    if (!actionTarget) return;
    const { action, id } = actionTarget.dataset;

    if (action === "refresh-quota") {
      void this.refreshDailyQuota();
      return;
    }
    if (action === "quota-detail") {
      this.toggleQuotaDetail(actionTarget);
      return;
    }
    if (action === "close-drawer") {
      this.setOpen(false);
      this.handlers.onCloseDrawer?.();
      return;
    }
    if (action === "home") {
      event.preventDefault();
      this.handlers.onNewChat?.();
      return;
    }
    if (action === "new-chat") {
      this.handlers.onNewChat?.();
      return;
    }
    if (action === "open-connectors") {
      this.handlers.onCloseDrawer?.();
      this.handlers.onOpenConnectors?.();
      return;
    }
    if (action === "open-settings") {
      this.handlers.onCloseDrawer?.();
      this.handlers.onOpenSettings?.();
      return;
    }
    if (action === "edit-profile") {
      this.handlers.onCloseDrawer?.();
      this.handlers.onEditProfile?.();
      return;
    }
    if (action === "sign-out") {
      this.handlers.onSignOut?.();
      return;
    }
    if (action === "select-chat") {
      this.handlers.onSelectChat?.(id);
      return;
    }
    if (action === "rename-chat") {
      const chat = this.chats.find((item) => item.id === id);
      const title = window.prompt("Novo nome para esta conversa", chat?.title ?? "");
      if (title?.trim()) this.handlers.onRenameChat?.(id, title.trim());
      return;
    }
    if (action === "pin-chat") {
      this.handlers.onTogglePin?.(id);
      return;
    }
    if (action === "delete-chat") {
      const chat = this.chats.find((item) => item.id === id);
      const confirmed = window.confirm(`Excluir “${chat?.title ?? "esta conversa"}”? Esta ação não pode ser desfeita.`);
      if (confirmed) this.handlers.onDeleteChat?.(id);
    }
  }
}
