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

export class Sidebar {
  constructor(root, { onNewChat, onSelectChat, onOpenSettings, onRenameChat, onTogglePin, onDeleteChat, onCloseDrawer, onSignOut }) {
    this.root = root;
    this.handlers = { onNewChat, onSelectChat, onOpenSettings, onRenameChat, onTogglePin, onDeleteChat, onCloseDrawer, onSignOut };
    this.query = "";
    this.appShell = document.getElementById("app-shell");

    this.root.innerHTML = `
      <div class="drawer-backdrop" data-action="close-drawer" aria-hidden="true"></div>
      <aside class="sidebar" aria-label="Navegação e histórico de conversas">
        <div class="sidebar-header">
          <a class="brand-lockup" href="./" aria-label="Bloudia, início" data-action="home">
            <span class="brand-mark"><img src="./assets/app-icon.svg" alt="" width="36" height="36" /></span>
            <span><span class="brand-name">Bloudia</span><span class="brand-caption">SEU ASSISTENTE</span></span>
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
        <footer class="sidebar-footer">
          <button class="sidebar-settings" type="button" data-action="open-settings">
            ${icon("settings", 18)}<span class="sidebar-settings-label">Configurações</span>${icon("chevron", 16)}
          </button>
          <div class="local-note"><span class="local-note-dot"></span><span>Histórico salvo neste dispositivo</span></div>
          <div class="sidebar-account" id="sidebar-account" hidden>
            <span class="sidebar-account-email" id="sidebar-account-email"></span>
            <button class="sidebar-signout" type="button" data-action="sign-out" aria-label="Sair da conta">Sair</button>
          </div>
        </footer>
      </aside>
    `;

    this.list = this.root.querySelector("#conversation-list");
    this.search = this.root.querySelector("#conversation-search");
    this.search.addEventListener("input", () => {
      this.query = this.search.value.trim().toLocaleLowerCase("pt-BR");
      this.renderChats(this.chats ?? [], this.activeChatId ?? null);
    });

    this.root.addEventListener("click", (event) => this.handleClick(event));
  }

  setOpen(open) {
    this.appShell.classList.toggle("drawer-open", Boolean(open));
    this.appShell.classList.toggle("sidebar-collapsed", !open && window.matchMedia("(min-width: 761px)").matches);
  }

  setAccount(email) {
    const account = this.root.querySelector("#sidebar-account");
    const label = this.root.querySelector("#sidebar-account-email");
    if (!account || !label) return;
    account.hidden = !email;
    label.textContent = String(email ?? "");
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

  handleClick(event) {
    const actionTarget = event.target.closest("[data-action]");
    if (!actionTarget) return;
    const { action, id } = actionTarget.dataset;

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
    if (action === "open-settings") {
      this.setOpen(false);
      this.handlers.onOpenSettings?.();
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
