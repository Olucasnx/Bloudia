import { AuthScreen } from "./components/AuthScreen.js";
import { Sidebar } from "./components/Sidebar.js";
import { ChatArea } from "./components/ChatArea.js";
import { Composer } from "./components/Composer.js";
import { SettingsModal } from "./components/SettingsModal.js";
import { streamChat } from "./services/aiProvider.js";
import { SupabaseClient } from "./services/supabaseClient.js";
import { isAssistantConfigured } from "./services/assistantStatus.js";
import { getActiveProfile, getAvailableProfiles } from "./services/modelProfiles.js";
import { getModelById, normalizeModelCatalog } from "./services/modelCatalog.js";
import {
  clearLegacyRegistry,
  loadChats,
  loadSettings,
  loadUiState,
  saveChats,
  saveSettings,
  saveUiState,
} from "./services/storage.js";
import { icon, makeId } from "./utils/dom.js";

class BloudiaApp {
  constructor() {
    clearLegacyRegistry();
    this.settings = loadSettings();
    this.chats = loadChats();
    this.supabaseClient = new SupabaseClient();
    this.authSession = null;
    this.proxyStatus = null;
    this.generations = new Map();
    this.pendingStreamUpdates = new Map();
    this.streamRenderScheduled = false;
    this.toastTimers = new Set();

    const uiState = loadUiState();
    this.activeChatId = this.chats.some((chat) => chat.id === uiState.activeChatId) ? uiState.activeChatId : null;
    this.drawerOpen = window.matchMedia("(min-width: 761px)").matches;

    this.applyTheme(this.settings.theme);
    this.sidebar = new Sidebar(document.getElementById("drawer-root"), {
      onNewChat: () => this.createNewChat(),
      onSelectChat: (id) => this.selectChat(id),
      onOpenSettings: () => this.openSettings(),
      onRenameChat: (id, title) => this.renameChat(id, title),
      onTogglePin: (id) => this.togglePin(id),
      onDeleteChat: (id) => this.deleteChat(id),
      onCloseDrawer: () => this.setDrawerOpen(false),
      onSignOut: () => this.signOut(),
    });

    this.chatArea = new ChatArea({
      headerRoot: document.getElementById("header-root"),
      chatRoot: document.getElementById("chat-root"),
      onToggleDrawer: () => this.setDrawerOpen(!this.drawerOpen),
      onNewChat: () => this.createNewChat(),
      onSuggestion: (prompt) => this.composer?.setDraft(prompt),
      onSelectProfile: (profileId) => this.selectProfile(profileId),
      onCopyMessage: (id) => this.copyMessage(id),
      onCopyCode: (code, button) => this.copyCode(code, button),
      onRegenerate: (chatId, messageId) => this.regenerateResponse(chatId, messageId),
      onStop: (chatId) => this.stopGeneration(chatId),
      onOpenSettings: () => this.openSettings(),
      onEnterDemo: () => this.enterDemoMode(),
      onExitDemo: () => this.exitDemoMode(),
    });

    this.composer = new Composer(document.getElementById("composer-root"), {
      onSubmit: (text, attachments) => this.submitMessage(text, attachments),
      onPrompt: (prompt) => this.composer?.setDraft(prompt),
      onStop: () => this.stopGeneration(this.activeChatId),
      onFileError: (message) => this.showToast(message, "error"),
    });

    this.settingsModal = new SettingsModal(document.getElementById("settings-root"), {
      onSave: ({ settings }) => this.saveConfiguration(settings),
      onPreviewTheme: (theme) => this.applyTheme(theme),
    });

    this.authScreen = new AuthScreen(document.getElementById("auth-root"), {
      onAuthenticate: (request) => this.authenticate(request),
      onAuthenticated: (session) => this.onAuthenticated(session),
    });

    this.bindGestures();
    this.bindViewport();
    this.setDrawerOpen(this.drawerOpen);
    this.renderAll();
    this.persist();
    this.registerServiceWorker();
    this.authScreen.show();
    this.initializeAuthentication();
  }

  getActiveChat() {
    return this.chats.find((chat) => chat.id === this.activeChatId) ?? null;
  }

  async initializeAuthentication() {
    try {
      const session = await this.supabaseClient.restoreSession();
      if (session) this.onAuthenticated(session);
    } catch (error) {
      console.warn("Não foi possível restaurar a sessão do Supabase.", error);
    }
  }

  async authenticate({ email, password, mode }) {
    if (mode === "signup") return this.supabaseClient.signUp(email, password);
    return this.supabaseClient.signIn(email, password);
  }

  onAuthenticated(session) {
    this.authSession = session;
    this.proxyStatus = null;
    this.sidebar.setAccount(session?.demo ? "Demonstração local" : (session?.user?.email ?? "Conta autenticada"));
    this.authScreen.hide();
    this.renderAll();
    if (!session?.demo) void this.refreshProxyStatus();
  }

  async refreshProxyStatus() {
    try {
      const response = await this.supabaseClient.invokeFunction({ action: "status" });
      if (!response.ok) {
        this.proxyStatus = {};
      } else {
        const payload = await response.json();
        const configured = payload?.configured && typeof payload.configured === "object" ? payload.configured : {};
        const modelCatalogSupported = Array.isArray(payload?.models);
        this.proxyStatus = {
          ...configured,
          modelCatalogSupported,
          ...(modelCatalogSupported ? { models: payload.models } : {}),
        };
      }
    } catch {
      this.proxyStatus = {};
    }
    if (this.authSession && !this.authSession.demo) this.renderAll();
  }

  enterDemoMode() {
    for (const chatId of this.generations.keys()) this.stopGeneration(chatId);
    this.onAuthenticated({ demo: true, user: { email: "Demonstração local" } });
  }

  async exitDemoMode() {
    const session = await this.supabaseClient.restoreSession();
    if (session) {
      this.onAuthenticated(session);
      return;
    }
    this.authSession = null;
    this.proxyStatus = null;
    this.sidebar.setAccount("");
    this.renderAll();
    this.authScreen.show();
  }

  async signOut() {
    for (const chatId of this.generations.keys()) this.stopGeneration(chatId);
    await this.supabaseClient.signOut();
    this.authSession = null;
    this.proxyStatus = null;
    this.sidebar.setAccount("");
    this.renderAll();
    this.authScreen.show("signin");
  }

  hasConfiguredAssistant() {
    return isAssistantConfigured(this.proxyStatus);
  }

  getModelCatalog() {
    if (this.proxyStatus?.modelCatalogSupported === false) {
      return normalizeModelCatalog([{
        id: "auto",
        name: "Bloudia Auto",
        provider: "Bloudia",
        modelId: "auto",
        endpointId: "bloudia-api",
        endpointLabel: "Gateway próprio",
        configured: this.hasConfiguredAssistant(),
      }], this.proxyStatus);
    }
    return normalizeModelCatalog(this.proxyStatus?.models, this.proxyStatus ?? {});
  }

  getProfileCatalog() {
    return getAvailableProfiles(this.settings.profiles, this.getModelCatalog());
  }

  renderAll() {
    const chat = this.getActiveChat();
    const modelCatalog = this.getModelCatalog();
    const profiles = getAvailableProfiles(this.settings.profiles, modelCatalog);
    const selectedProfile = profiles.find((profile) => profile.id === this.settings.selectedProfileId)
      ?? profiles.find((profile) => profile.id === "profile-auto");
    const state = {
      assistantConfigured: this.hasConfiguredAssistant(),
      proxyStatusReady: this.proxyStatus !== null,
      demoMode: Boolean(this.authSession?.demo),
      modelCatalog,
      profiles,
      selectedProfile,
    };

    this.sidebar.setOpen(this.drawerOpen);
    this.sidebar.renderChats(this.chats, this.activeChatId);
    this.chatArea.render({ chat, ...state });
    this.composer.setAssistantStatus(state);
    this.composer.setGenerating(Boolean(chat && this.generations.has(chat.id)));
    this.persistUiState();
  }

  selectProfile(profileId) {
    const profile = this.getProfileCatalog().find((item) => item.id === profileId);
    if (!profile || !profile.available) {
      this.showToast("Esse perfil depende de uma rota que ainda não está configurada no servidor.", "error");
      this.renderAll();
      return;
    }
    this.settings.selectedProfileId = profile.id;
    this.settings = saveSettings(this.settings);
    this.renderAll();
    this.showToast(`Perfil ${profile.name} selecionado.`);
  }

  scheduleStreamRender(chat, assistantMessage) {
    this.pendingStreamUpdates.set(chat.id, { chat, assistantMessage });
    if (this.streamRenderScheduled) return;
    this.streamRenderScheduled = true;
    requestAnimationFrame(() => {
      this.streamRenderScheduled = false;
      const updates = [...this.pendingStreamUpdates.values()];
      this.pendingStreamUpdates.clear();
      for (const update of updates) {
        if (this.activeChatId === update.chat.id) {
          this.chatArea.updateStreamingMessage(update.assistantMessage.id, update.assistantMessage.content);
        }
      }
    });
  }

  persist() {
    const saved = saveChats(this.chats);
    if (!saved) this.showToast("Não foi possível salvar as conversas neste dispositivo. Verifique o espaço disponível.", "error");
    this.persistUiState();
  }

  persistUiState() {
    saveUiState({ activeChatId: this.activeChatId });
  }

  setDrawerOpen(open) {
    this.drawerOpen = Boolean(open);
    this.sidebar?.setOpen(this.drawerOpen);
  }

  createChat() {
    const chat = {
      id: makeId("chat"),
      title: "Nova conversa",
      createdAt: Date.now(),
      updatedAt: Date.now(),
      pinned: false,
      messages: [],
    };
    this.chats.unshift(chat);
    this.activeChatId = chat.id;
    this.setDrawerOpen(false);
    this.persist();
    this.renderAll();
    requestAnimationFrame(() => this.composer.textarea.focus({ preventScroll: true }));
    return chat;
  }

  createNewChat() {
    this.createChat();
  }

  selectChat(id) {
    const chat = this.chats.find((item) => item.id === id);
    if (!chat) return;
    this.activeChatId = id;
    this.setDrawerOpen(false);
    this.persist();
    this.renderAll();
  }

  renameChat(id, title) {
    const chat = this.chats.find((item) => item.id === id);
    if (!chat) return;
    chat.title = String(title).trim().slice(0, 80) || "Nova conversa";
    chat.updatedAt = Date.now();
    this.persist();
    this.renderAll();
  }

  togglePin(id) {
    const chat = this.chats.find((item) => item.id === id);
    if (!chat) return;
    chat.pinned = !chat.pinned;
    chat.updatedAt = Date.now();
    this.persist();
    this.renderAll();
  }

  deleteChat(id) {
    this.stopGeneration(id);
    this.chats = this.chats.filter((chat) => chat.id !== id);
    if (this.activeChatId === id) this.activeChatId = this.chats[0]?.id ?? null;
    this.persist();
    this.renderAll();
  }

  submitMessage(text, attachments = []) {
    if (!this.authSession) {
      this.authScreen.show("signin");
      return false;
    }
    if (!this.authSession.demo && (this.proxyStatus === null || !this.hasConfiguredAssistant())) {
      this.showToast(this.proxyStatus === null
        ? "Preparando seu assistente. Tente novamente em instantes."
        : "O assistente está indisponível no momento. Tente novamente mais tarde.", "error");
      return false;
    }
    const selectedProfile = getActiveProfile(this.settings);
    if (!this.authSession.demo && !getModelById(this.getModelCatalog(), selectedProfile.routeId)?.configured) {
      this.showToast("A rota deste perfil ainda não está configurada. Escolha outro perfil ou configure a rota no servidor.", "error");
      return false;
    }
    let chat = this.getActiveChat();
    if (!chat) chat = this.createChat();
    if (this.generations.has(chat.id)) {
      this.showToast("Esta conversa ainda está gerando uma resposta. Aguarde ou interrompa a geração.", "error");
      return false;
    }

    const cleanText = String(text ?? "").trim();
    const safeAttachments = Array.isArray(attachments) ? attachments.slice(0, 5) : [];
    if (!cleanText && safeAttachments.length === 0) return false;

    const displayContent = cleanText || "Analise o conteúdo dos arquivos anexados.";
    const fileContext = safeAttachments.map((attachment) => `Conteúdo do arquivo “${attachment.name}”:\n${attachment.text}`).join("\n\n");
    const content = [cleanText, fileContext].filter(Boolean).join("\n\n");
    const userMessage = {
      id: makeId("message"),
      role: "user",
      content,
      displayContent,
      attachments: safeAttachments.map(({ name }) => ({ name })),
      createdAt: Date.now(),
    };
    const isFirstMessage = chat.messages.length === 0;
    chat.messages.push(userMessage);
    if (isFirstMessage) chat.title = this.makeConversationTitle(cleanText || safeAttachments[0].name);
    chat.updatedAt = Date.now();

    return this.beginGeneration(chat, chat.messages.map(({ role, content: messageContent }) => ({ role, content: messageContent })));
  }

  makeConversationTitle(text) {
    const title = String(text ?? "Nova conversa").replace(/\s+/g, " ").trim();
    if (!title) return "Nova conversa";
    return title.length > 43 ? `${title.slice(0, 40).trimEnd()}…` : title;
  }

  beginGeneration(chat, history) {
    if (this.generations.has(chat.id)) return false;
    if (!this.authSession || (!this.authSession.demo && !this.hasConfiguredAssistant())) {
      this.showToast("O assistente está indisponível no momento. Tente novamente mais tarde.", "error");
      return false;
    }
    const selectedProfile = getActiveProfile(this.settings);
    if (!this.authSession.demo && !getModelById(this.getModelCatalog(), selectedProfile.routeId)?.configured) {
      this.showToast("A rota deste perfil ainda não está configurada. Escolha outro perfil ou configure a rota no servidor.", "error");
      return false;
    }
    const controller = new AbortController();
    const assistantMessage = {
      id: makeId("message"),
      role: "assistant",
      content: "",
      createdAt: Date.now(),
      status: "streaming",
    };
    chat.messages.push(assistantMessage);
    chat.updatedAt = Date.now();
    this.generations.set(chat.id, { controller, messageId: assistantMessage.id });
    this.persist();
    this.renderAll();
    this.runGeneration(chat, history, assistantMessage, controller);
    return true;
  }

  async runGeneration(chat, history, assistantMessage, controller) {
    let lastPersistAt = Date.now();
    const profile = getActiveProfile(this.settings);
    const systemPrompt = profile.id === "profile-auto"
      ? this.settings.systemPrompt.trim()
      : (profile.systemPrompt.trim() || this.settings.systemPrompt.trim());
    const temperature = profile.id === "profile-auto" ? this.settings.temperature : profile.temperature;

    try {
      const result = await streamChat({
        supabaseClient: this.authSession?.demo ? null : this.supabaseClient,
        demoMode: Boolean(this.authSession?.demo),
        messages: history,
        routeId: profile.routeId,
        systemPrompt,
        temperature,
        maxTokens: profile.id === "profile-auto" ? this.settings.maxTokens : profile.maxTokens,
        signal: controller.signal,
        onDelta: (delta) => {
          assistantMessage.content += delta;
          chat.updatedAt = Date.now();
          this.scheduleStreamRender(chat, assistantMessage);
          if (Date.now() - lastPersistAt > 900) {
            saveChats(this.chats);
            lastPersistAt = Date.now();
          }
        },
      });
      if (!assistantMessage.content && result) assistantMessage.content = result;
      if (!assistantMessage.content) {
        assistantMessage.status = "error";
        assistantMessage.error = "O assistente não retornou uma resposta. Tente novamente.";
      } else {
        assistantMessage.status = "complete";
      }
    } catch (error) {
      if (controller.signal.aborted || error?.name === "AbortError") {
        assistantMessage.status = "stopped";
      } else {
        assistantMessage.status = "error";
        assistantMessage.error = error?.message ?? "Ocorreu um erro inesperado ao gerar a resposta.";
        this.showToast(assistantMessage.error, "error");
      }
    } finally {
      const current = this.generations.get(chat.id);
      if (current?.controller === controller) this.generations.delete(chat.id);
      chat.updatedAt = Date.now();
      saveChats(this.chats);
      if (this.activeChatId === chat.id) this.renderAll();
      else this.sidebar.renderChats(this.chats, this.activeChatId);
    }
  }

  stopGeneration(chatId) {
    if (!chatId) return;
    const generation = this.generations.get(chatId);
    if (!generation) return;
    generation.controller.abort();
  }

  regenerateResponse(chatId, messageId) {
    const chat = this.chats.find((item) => item.id === chatId);
    if (!chat || this.generations.has(chatId)) return;
    const index = chat.messages.findIndex((message) => message.id === messageId && message.role === "assistant");
    if (index < 0) return;
    const history = chat.messages.slice(0, index).map(({ role, content }) => ({ role, content }));
    if (!history.some((message) => message.role === "user")) {
      this.showToast("Não há uma mensagem anterior para regenerar.", "error");
      return;
    }
    chat.messages = chat.messages.slice(0, index);
    chat.updatedAt = Date.now();
    this.activeChatId = chat.id;
    this.beginGeneration(chat, history);
  }

  openSettings() {
    this.setDrawerOpen(false);
    this.settingsModal.open({
      settings: this.settings,
      modelCatalog: this.getModelCatalog(),
      modelCatalogSupported: this.proxyStatus?.modelCatalogSupported !== false,
    });
  }

  saveConfiguration(settings) {
    this.settings = saveSettings(settings);
    this.applyTheme(this.settings.theme);
    this.persist();
    this.renderAll();
    this.showToast("Preferências salvas neste dispositivo.");
  }

  async copyText(text) {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(String(text));
        return true;
      }
    } catch {
      // Tenta o mecanismo compatível com WebViews mais antigos.
    }
    try {
      const temporary = document.createElement("textarea");
      temporary.value = String(text);
      temporary.setAttribute("readonly", "");
      temporary.style.position = "fixed";
      temporary.style.opacity = "0";
      document.body.append(temporary);
      temporary.select();
      const copied = document.execCommand("copy");
      temporary.remove();
      return copied;
    } catch {
      return false;
    }
  }

  async copyMessage(id) {
    const message = this.chats.flatMap((chat) => chat.messages).find((item) => item.id === id);
    if (!message) return;
    const copied = await this.copyText(message.content);
    this.showToast(copied ? "Resposta copiada." : "Não foi possível copiar a resposta.", copied ? "success" : "error");
  }

  async copyCode(code, button) {
    const copied = await this.copyText(code);
    if (!copied) {
      this.showToast("Não foi possível copiar o código.", "error");
      return;
    }
    if (button?.isConnected) {
      const original = button.innerHTML;
      button.innerHTML = `${icon("check", 14)}<span>Copiado</span>`;
      window.setTimeout(() => {
        if (button.isConnected) button.innerHTML = original;
      }, 1300);
    }
    this.showToast("Código copiado.");
  }

  showToast(message, type = "success") {
    const root = document.getElementById("toast-root");
    if (!root) return;
    const toast = document.createElement("div");
    toast.className = `toast${type === "error" ? " is-error" : ""}`;
    toast.innerHTML = `${icon(type === "error" ? "info" : "check", 16)}<span></span>`;
    toast.querySelector("span").textContent = String(message);
    root.append(toast);
    const timer = window.setTimeout(() => {
      toast.remove();
      this.toastTimers.delete(timer);
    }, type === "error" ? 5200 : 2600);
    this.toastTimers.add(timer);
  }

  applyTheme(theme) {
    const selectedTheme = theme === "light" ? "light" : "dark";
    document.documentElement.dataset.theme = selectedTheme;
    const themeColor = document.querySelector('meta[name="theme-color"]');
    if (themeColor) themeColor.content = selectedTheme === "light" ? "#f4f6ed" : "#080a07";
  }

  bindGestures() {
    let start = null;
    const ignoredSelector = "pre, .code-block, textarea, input, select, [contenteditable='true']";

    document.addEventListener("touchstart", (event) => {
      const settingsOverlay = this.settingsModal?.root.querySelector(".settings-overlay");
      const authOverlay = this.authScreen?.root.querySelector(".auth-overlay");
      if ((settingsOverlay && !settingsOverlay.hidden) || (authOverlay && !authOverlay.hidden)) {
        start = null;
        return;
      }
      const touch = event.changedTouches[0];
      if (!touch || event.target.closest(ignoredSelector)) {
        start = null;
        return;
      }
      start = { x: touch.clientX, y: touch.clientY, target: event.target };
    }, { passive: true });

    document.addEventListener("touchend", (event) => {
      if (!start) return;
      const touch = event.changedTouches[0];
      const end = { x: touch?.clientX ?? start.x, y: touch?.clientY ?? start.y };
      const deltaX = end.x - start.x;
      const deltaY = end.y - start.y;
      const isHorizontal = Math.abs(deltaX) > 72 && Math.abs(deltaX) > Math.abs(deltaY) * 1.35;
      const startedInSidebar = Boolean(start.target.closest(".sidebar"));
      const startedOnEdge = start.x <= 26;
      start = null;
      if (!isHorizontal) return;

      if (!this.drawerOpen && startedOnEdge && deltaX > 0) this.setDrawerOpen(true);
      else if (this.drawerOpen && startedInSidebar && deltaX < 0) this.setDrawerOpen(false);
    }, { passive: true });

    window.addEventListener("resize", () => {
      const desktop = window.matchMedia("(min-width: 761px)").matches;
      if (desktop !== this.lastDesktopMode) {
        this.lastDesktopMode = desktop;
        this.setDrawerOpen(desktop);
      }
      this.updateViewportHeight();
    }, { passive: true });
  }

  bindViewport() {
    this.lastDesktopMode = window.matchMedia("(min-width: 761px)").matches;
    this.updateViewportHeight();
    window.visualViewport?.addEventListener("resize", () => this.updateViewportHeight(), { passive: true });
    window.visualViewport?.addEventListener("scroll", () => this.updateViewportHeight(), { passive: true });
  }

  updateViewportHeight() {
    const viewportHeight = window.visualViewport?.height ?? window.innerHeight;
    if (viewportHeight > 0) document.documentElement.style.setProperty("--app-height", `${Math.round(viewportHeight)}px`);
  }

  registerServiceWorker() {
    if (!("serviceWorker" in navigator) || !/^https?:$/.test(window.location.protocol)) return;
    window.addEventListener("load", () => {
      navigator.serviceWorker.register("./service-worker.js").catch((error) => {
        console.info("O modo offline não está disponível nesta origem.", error);
      });
    }, { once: true });
  }
}

window.addEventListener("DOMContentLoaded", () => {
  // Preserva interações estáveis em WebViews com teclado virtual que redimensiona o viewport.
  window.bloudia = new BloudiaApp();
});
