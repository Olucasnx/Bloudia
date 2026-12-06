import { AuthScreen } from "./components/AuthScreen.js";
import { Sidebar } from "./components/Sidebar.js";
import { ChatArea } from "./components/ChatArea.js";
import { Composer } from "./components/Composer.js";
import { SettingsModal } from "./components/SettingsModal.js";
import { streamChat, testConnection } from "./services/aiProvider.js";
import { SupabaseClient } from "./services/supabaseClient.js";
import { getAvailableChatModels, getInitialRegistry } from "./services/modelRegistry.js";
import {
  loadChats,
  loadRegistry,
  loadSettings,
  loadUiState,
  saveChats,
  saveRegistry,
  saveSettings,
  saveUiState,
} from "./services/storage.js";
import { icon, makeId } from "./utils/dom.js";

class BloudiaApp {
  constructor() {
    this.registry = loadRegistry();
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
    const activeChat = this.getActiveChat();
    this.activeModelId = this.resolveEnabledModelId(activeChat?.modelId ?? uiState.activeModelId ?? this.registry.defaultModelId);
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
      onSelectModel: (id) => this.selectModel(id),
      onSuggestion: (prompt) => this.composer?.setDraft(prompt),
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
      onStop: () => this.stopGeneration(this.activeChatId),
      onSelectModel: (id) => this.selectModel(id),
      onFileError: (message) => this.showToast(message, "error"),
    });

    this.settingsModal = new SettingsModal(document.getElementById("settings-root"), {
      onSave: ({ registry, settings }) => this.saveConfiguration(registry, settings),
      onTestConnection: (request) => this.handleConnectionTest(request),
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
        this.proxyStatus = payload?.configured && typeof payload.configured === "object" ? payload.configured : {};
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
    this.sidebar.setAccount("");
    this.authScreen.show();
  }

  async signOut() {
    for (const chatId of this.generations.keys()) this.stopGeneration(chatId);
    await this.supabaseClient.signOut();
    this.authSession = null;
    this.sidebar.setAccount("");
    this.authScreen.show("signin");
  }

  getChatModels() {
    return getAvailableChatModels(this.registry.models, this.proxyStatus);
  }

  resolveEnabledModelId(requestedId) {
    const chatModels = this.getChatModels();
    const requested = chatModels.find((model) => model.id === requestedId);
    if (requested) return requested.id;
    const defaultModel = chatModels.find((model) => model.id === this.registry.defaultModelId);
    return (defaultModel ?? chatModels[0])?.id ?? null;
  }

  getActiveModel() {
    const selectedId = this.resolveEnabledModelId(this.activeModelId);
    return this.getChatModels().find((model) => model.id === selectedId) ?? null;
  }

  getModelForChat(chat) {
    const modelId = this.resolveEnabledModelId(chat?.modelId ?? this.activeModelId);
    return this.getChatModels().find((model) => model.id === modelId) ?? this.getActiveModel();
  }

  hasApiKeyForModel(model) {
    if (!this.authSession || this.authSession.demo || !model || !this.proxyStatus) return false;
    if (model.provider === "groq") return Object.values(this.proxyStatus.groq ?? {}).some(Boolean);
    return Boolean(this.proxyStatus[model.provider]);
  }

  renderAll() {
    const models = this.getChatModels();
    this.activeModelId = this.resolveEnabledModelId(this.activeModelId);
    const chat = this.getActiveChat();
    const model = chat ? this.getModelForChat(chat) : this.getActiveModel();
    this.activeModelId = model?.id ?? null;
    if (chat && model && chat.modelId !== model.id) chat.modelId = model.id;

    this.sidebar.setOpen(this.drawerOpen);
    this.sidebar.renderChats(this.chats, this.activeChatId);
    this.chatArea.render({
      chat,
      models,
      modelId: model?.id ?? "",
      model,
      keyConfigured: this.hasApiKeyForModel(model),
      proxyStatusReady: this.proxyStatus !== null,
      demoMode: Boolean(this.authSession?.demo),
    });
    this.composer.setModels(models, model?.id ?? "");
    this.composer.setGenerating(Boolean(chat && this.generations.has(chat.id)));
    this.persistUiState();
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
    saveUiState({ activeChatId: this.activeChatId, activeModelId: this.activeModelId });
  }

  setDrawerOpen(open) {
    this.drawerOpen = Boolean(open);
    this.sidebar?.setOpen(this.drawerOpen);
  }

  createChat(modelId = this.activeModelId) {
    const resolvedModelId = this.resolveEnabledModelId(modelId);
    if (!resolvedModelId) {
      this.showToast("Nenhum modelo Gemini ou Groq com API configurada está disponível.", "error");
      return null;
    }
    const chat = {
      id: makeId("chat"),
      title: "Nova conversa",
      createdAt: Date.now(),
      updatedAt: Date.now(),
      pinned: false,
      modelId: resolvedModelId,
      messages: [],
    };
    this.chats.unshift(chat);
    this.activeChatId = chat.id;
    this.activeModelId = chat.modelId;
    this.setDrawerOpen(false);
    this.persist();
    this.renderAll();
    requestAnimationFrame(() => this.composer.textarea.focus({ preventScroll: true }));
    return chat;
  }

  createNewChat() {
    this.createChat(this.activeModelId);
  }

  selectChat(id) {
    const chat = this.chats.find((item) => item.id === id);
    if (!chat) return;
    this.activeChatId = id;
    this.activeModelId = this.resolveEnabledModelId(chat.modelId || this.activeModelId);
    chat.modelId = this.activeModelId;
    this.setDrawerOpen(false);
    this.persist();
    this.renderAll();
  }

  selectModel(id) {
    const model = this.getChatModels().find((item) => item.id === id);
    if (!model) return;
    this.activeModelId = model.id;
    const chat = this.getActiveChat();
    if (chat) {
      chat.modelId = model.id;
      chat.updatedAt = Date.now();
    }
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
    if (this.activeChatId === id) {
      this.activeChatId = this.chats[0]?.id ?? null;
      const active = this.getActiveChat();
      this.activeModelId = this.resolveEnabledModelId(active?.modelId ?? this.registry.defaultModelId);
    }
    this.persist();
    this.renderAll();
  }

  submitMessage(text, attachments = []) {
    if (!this.authSession) {
      this.authScreen.show("signin");
      return false;
    }
    if (!this.getChatModels().length) {
      this.showToast("Não há nenhum modelo Gemini ou Groq com API configurada no servidor.", "error");
      return false;
    }
    let chat = this.getActiveChat();
    if (!chat) chat = this.createChat(this.activeModelId);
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
    chat.modelId = this.resolveEnabledModelId(chat.modelId || this.activeModelId);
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
    const model = this.getModelForChat(chat);
    if (!model) {
      this.showToast("Nenhum modelo ativo. Ative um modelo em Configurações.", "error");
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
    this.runGeneration(chat, model, history, assistantMessage, controller);
    return true;
  }

  async runGeneration(chat, model, history, assistantMessage, controller) {
    let lastPersistAt = Date.now();
    const systemPrompt = [this.settings.systemPrompt.trim(), model.systemPrompt.trim()].filter(Boolean).join("\n\n");
    const temperature = this.settings.useGlobalTemperature ? this.settings.temperature : model.temperature;

    try {
      const result = await streamChat({
        model,
        supabaseClient: this.authSession?.demo ? null : this.supabaseClient,
        demoMode: Boolean(this.authSession?.demo),
        messages: history,
        systemPrompt,
        temperature,
        maxTokens: model.maxTokens,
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
        assistantMessage.error = "O provedor respondeu sem conteúdo. Verifique o modelo e tente novamente.";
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
    this.activeModelId = this.resolveEnabledModelId(chat.modelId);
    this.beginGeneration(chat, history);
  }

  openSettings() {
    this.setDrawerOpen(false);
    this.settingsModal.open({ registry: this.registry, settings: this.settings });
  }

  saveConfiguration(registry, settings) {
    this.registry = saveRegistry(registry);
    this.settings = saveSettings(settings);
    this.activeModelId = this.resolveEnabledModelId(this.activeModelId ?? this.registry.defaultModelId);
    const activeChat = this.getActiveChat();
    if (activeChat && !this.getChatModels().some((model) => model.id === activeChat.modelId)) {
      activeChat.modelId = this.resolveEnabledModelId(this.registry.defaultModelId);
      this.activeModelId = activeChat.modelId;
    }
    this.applyTheme(this.settings.theme);
    this.persist();
    this.renderAll();
    this.showToast("Configurações salvas neste dispositivo.");
  }

  async handleConnectionTest({ provider, model }) {
    if (!this.authSession || this.authSession.demo) throw new Error("Crie uma conta ou entre para testar um secret do servidor.");
    const fallbackModel = getInitialRegistry().models.find((item) => item.provider === provider);
    const selectedModel = model ?? fallbackModel;
    if (!selectedModel) throw new Error("Cadastre um modelo para este provedor antes de testar.");
    await testConnection({ model: selectedModel, supabaseClient: this.supabaseClient });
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
    if (themeColor) themeColor.content = selectedTheme === "light" ? "#f6f6f4" : "#0b0d0e";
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
