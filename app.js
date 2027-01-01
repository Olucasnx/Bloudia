import { AuthScreen } from "./components/AuthScreen.js";
import { LandingPage } from "./components/LandingPage.js";
import { Sidebar } from "./components/Sidebar.js";
import { ChatArea } from "./components/ChatArea.js";
import { BlouPet } from "./components/BlouPet.js";
import { Composer } from "./components/Composer.js";
import { VoiceConversation } from "./components/VoiceConversation.js";
import { SettingsModal } from "./components/SettingsModal.js";
import { ConnectorsModal } from "./components/ConnectorsModal.js";
import { ProfileModal } from "./components/ProfileModal.js";
import { StaticProjectWorkspace } from "./components/StaticProjectWorkspace.js";
import { MediaStudio } from "./components/MediaStudio.js";
import { requestApiChat } from "./services/aiProvider.js";
import { VoiceChat } from "./services/voiceChat.js";
import { SupabaseClient } from "./services/supabaseClient.js";
import { canAttemptChat, isAssistantConfigured, normalizeDailyQuota } from "./services/assistantStatus.js";
import { DEFAULT_GROQ_MODEL_ID } from "./services/modelUsage.js";
import { AUTO_MODEL_ID, getAvailableModelOptions, getModelOption, normalizeModelId } from "./services/modelCatalog.js";
import { normalizeDeviceMode, resolveDeviceLayout } from "./services/deviceMode.js";
import {
  clearLegacyRegistry,
  loadChats,
  loadSettings,
  loadStaticProjects,
  loadUiState,
  saveChats,
  saveSettings,
  saveStaticProjects,
  saveUiState,
} from "./services/storage.js";
import { icon, makeId } from "./utils/dom.js";
import { normalizeSources } from "./utils/sourceLinks.js";
import { normalizeStaticProjectProposal, normalizeStaticProjectRecord } from "./utils/staticProject.js";
import {
  MAX_SITE_IMAGE_REFERENCES,
  MAX_SITE_IMAGE_REFERENCE_CHARS,
  MAX_SITE_IMAGE_REFERENCE_FILE_CHARS,
} from "./utils/siteImageReference.js";

const DEFAULT_RESPONSE_STYLE_INSTRUCTION = "Responda primeiro ao que foi perguntado, com clareza, concisão e precisão. Aprofunde quando pedirem detalhes. Não invente fatos, estatísticas, referências ou URLs e explicite incertezas relevantes.";
const VOICE_RESPONSE_STYLE_INSTRUCTION = "Para esta conversa por voz, responda normalmente em uma a três frases curtas. Aprofunde quando a pergunta pedir detalhes e evite introduções ou listas desnecessárias.";
const BLOUD_PERSONA_PROMPT = "Você é Bloud, o mascote virtual do Bloudia. Converse em português brasileiro de forma cordial, leve e objetiva. Você é um companheiro digital, não uma pessoa; não alegue consciência, sentimentos humanos ou acesso ao dispositivo. Use somente o contexto que o usuário compartilhar nesta conversa. Não afirme que aprendeu algo permanente sem que a aprendizagem esteja ativada. Preserve limites e privacidade.";
const MAX_AGENT_MESSAGES = 24;
const MAX_AGENT_MESSAGE_CHARS = 20_000;
const MAX_AGENT_CONTEXT_CHARS = 70_000;
const MAX_AGENT_REQUEST_BYTES = 650_000;
// Deixa espaço no corpo de 700 KB para instruções e outros campos, mesmo com escapes JSON.
const MAX_CHAT_CONTEXT_BYTES = 625_000;
const SITE_IMAGE_MIME_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);
const DEMO_CHAT_PROVIDERS = Object.freeze(["nvidia", "groq", "gemini", "claude"]);

function getPublicChatPickerOptions(catalog = {}) {
  const entries = Array.isArray(catalog.chatModels) ? catalog.chatModels : [];
  return getAvailableModelOptions(entries).filter((option) => option.id !== AUTO_MODEL_ID);
}

function getMediaPickerOptions(catalog = {}) {
  return [
    ...(Array.isArray(catalog.imageModels) ? catalog.imageModels.map((model) => ({ ...model, mediaType: "image" })) : []),
    ...(Array.isArray(catalog.videoModels) ? catalog.videoModels.map((model) => ({ ...model, mediaType: "video" })) : []),
  ].filter((model) => typeof model.id === "string" && model.id)
    .map((model) => ({
      id: `beatapi-media:${model.mediaType}:${model.id}`,
      label: model.name || model.id,
      provider: model.providerName || "Empresa do modelo",
      description: `${model.mediaType === "video" ? "Vídeo" : "Imagem"} · ${Array.isArray(model.inputModes) && model.inputModes.length ? model.inputModes.join(" · ") : "parâmetros do modelo"}`,
      mediaType: model.mediaType,
      mediaModelId: model.id,
    }));
}

function normalizeSiteImageReferences(attachments) {
  const images = (Array.isArray(attachments) ? attachments : []).filter((attachment) => (
    attachment?.kind === "image" || typeof attachment?.mimeType === "string"
  ));
  if (images.length > MAX_SITE_IMAGE_REFERENCES) return null;
  let totalChars = 0;
  const references = [];
  for (const image of images) {
    const mimeType = typeof image.mimeType === "string" ? image.mimeType : typeof image.type === "string" ? image.type : "";
    const data = typeof image.data === "string" ? image.data : "";
    if (!SITE_IMAGE_MIME_TYPES.has(mimeType) || data.length === 0
      || data.length > MAX_SITE_IMAGE_REFERENCE_FILE_CHARS || data.length % 4 !== 0
      || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(data)) return null;
    totalChars += data.length;
    if (totalChars > MAX_SITE_IMAGE_REFERENCE_CHARS) return null;
    references.push({ mimeType, data });
  }
  return references;
}

function prepareHistory(history, { agent = false, projectContext = null, imageReferences = [] } = {}) {
  const projectChars = projectContext ? JSON.stringify(projectContext).length + 100 : 0;
  const maxChars = agent ? Math.max(0, MAX_AGENT_CONTEXT_CHARS - projectChars) : 550_000;
  const maxMessageChars = agent ? MAX_AGENT_MESSAGE_CHARS : 500_000;
  const maxMessages = agent ? MAX_AGENT_MESSAGES : 80;
  const candidates = (Array.isArray(history) ? history : []).filter((message) => (
    (message?.role === "user" || message?.role === "assistant")
    && typeof message.content === "string" && message.content.trim()
    && (message.role !== "assistant" || !message.status || message.status === "complete")
  ));
  const encoder = new TextEncoder();
  const messages = [];
  let chars = 0;
  let bytes = 2;
  let omitted = false;
  const maxAgentMessagesBytes = MAX_AGENT_REQUEST_BYTES - 50_000;
  for (let index = candidates.length - 1; index >= 0; index -= 1) {
    const { role, content } = candidates[index];
    const currentImages = agent && role === "user" && index === candidates.length - 1 && Array.isArray(imageReferences)
      ? imageReferences
      : [];
    const item = { role, content, ...(currentImages.length ? { images: currentImages } : {}) };
    const itemBytes = encoder.encode(JSON.stringify(item)).length + 1;
    if (messages.length >= maxMessages || content.length > maxMessageChars
      || chars + content.length > maxChars
      || (!agent && bytes + itemBytes > MAX_CHAT_CONTEXT_BYTES)
      || (agent && bytes + itemBytes > maxAgentMessagesBytes)) {
      if (messages.length === 0) {
        throw new Error(agent
          ? "A mensagem e os anexos são grandes demais para este modo. Reduza o conteúdo ou use o Chat."
          : "A mensagem e os anexos são grandes demais para enviar juntos. Reduza o conteúdo e tente novamente.");
      }
      omitted = true;
      break;
    }
    messages.unshift(item);
    chars += content.length;
    bytes += itemBytes;
  }
  while (messages[0]?.role === "assistant") {
    messages.shift();
    omitted = true;
  }
  return { messages, omitted };
}

export class BloudiaApp {
  constructor() {
    clearLegacyRegistry();
    this.settings = loadSettings();
    this.selectedModelId = normalizeModelId(this.settings.modelId);
    this.availableModelOptions = getAvailableModelOptions([]);
    this.publicChatModelOptions = [];
    this.mediaModelOptions = [];
    this.chats = loadChats();
    this.staticProjects = loadStaticProjects();
    this.supabaseClient = new SupabaseClient();
    this.authSession = null;
    this.assistantStatus = null;
    this.generations = new Map();
    this.pendingStreamUpdates = new Map();
    this.searchSuggestionsByMessage = new Map();
    this.streamRenderScheduled = false;
    this.toastTimers = new Set();
    this.integrationReturnNotice = this.readIntegrationReturnNotice();
    this.voiceConversation = {
      active: false,
      chatId: null,
      state: "idle",
      userText: "",
      error: "",
      listenTimer: null,
    };
    this.voiceChat = new VoiceChat({
      synthesizeSpeech: (text, signal) => this.supabaseClient.synthesizeSpeech(text, signal),
      onState: (state) => this.handleVoiceRecognitionState(state),
      onDraft: (text) => this.handleVoiceDraft(text),
      onSubmit: () => this.handleVoiceRecognitionSubmit(),
      onError: (error) => this.handleVoiceError(error),
      onPlaybackState: (state) => this.handleVoicePlaybackState(state),
    });

    const uiState = loadUiState();
    this.activeChatId = this.chats.some((chat) => chat.id === uiState.activeChatId) ? uiState.activeChatId : null;

    this.applyTheme(this.settings.theme);
    this.systemThemeQuery = window.matchMedia?.("(prefers-color-scheme: dark)");
    this.systemThemeQuery?.addEventListener?.("change", () => {
      if (this.settings.theme === "system") this.applyTheme("system");
    });
    this.applyDeviceMode(this.settings.deviceMode, { syncDrawer: false });
    this.blouPet = new BlouPet(document.getElementById("blou-root"), {
      supabaseClient: this.supabaseClient,
      onToast: (message, type) => this.showToast(message, type),
    });
    this.sidebar = new Sidebar(document.getElementById("drawer-root"), {
      onNewChat: () => this.createNewChat(),
      onSelectChat: (id) => this.selectChat(id),
      onOpenSettings: () => this.openSettings(),
      onOpenConnectors: () => this.openConnectors(),
      onOpenMedia: () => this.openMediaStudio(),
      onRenameChat: (id, title) => this.renameChat(id, title),
      onTogglePin: (id) => this.togglePin(id),
      onDeleteChat: (id) => this.deleteChat(id),
      onCloseDrawer: () => this.setDrawerOpen(false),
      onEditProfile: () => this.openProfileEditor(),
      onSignOut: () => this.signOut(),
      onLoadModelUsage: () => this.loadDailyModelUsage(),
      onRefreshQuota: () => this.refreshDailyQuota(),
    });

    this.chatArea = new ChatArea({
      headerRoot: document.getElementById("header-root"),
      chatRoot: document.getElementById("chat-root"),
      onToggleDrawer: () => this.setDrawerOpen(!this.drawerOpen),
      onNewChat: () => this.createNewChat(),
      onCopyMessage: (id) => this.copyMessage(id),
      onCopyCode: (code, button) => this.copyCode(code, button),
      onRegenerate: (chatId, messageId) => this.regenerateResponse(chatId, messageId),
      onStop: (chatId) => this.stopGeneration(chatId),
      onAgentAction: (chatId, messageId, actionId, action) => this.handleAgentAction(chatId, messageId, actionId, action),
      onOpenStaticProject: (chatId, messageId) => this.openStaticProject(chatId, messageId),
      onOpenStaticProjects: () => this.openStaticProjectLibrary(),
      onOpenSettings: () => this.openSettings(),
      onOpenBlouAnalytics: () => {
        this.blouPet?.setConversationStats(this.getBlouPerformanceStats());
        this.blouPet?.setAnalyticsOpen(true);
      },
      onOpenBlouChat: () => this.openBlouChat(),
      onBackToChat: () => this.leaveBlouRoute(),
      onExitDemo: () => this.exitDemoMode(),
    });

    this.staticProjectWorkspace = new StaticProjectWorkspace(document.getElementById("static-project-root"), {
      onSave: (project) => this.saveStaticProject(project),
      onToast: (message, type) => this.showToast(message, type),
    });
    this.staticProjectWorkspace.setProjects(this.staticProjects);
    this.mediaStudio = new MediaStudio(document.getElementById("media-root"), {
      client: this.supabaseClient,
      onBackToChat: () => this.leaveMediaStudio(),
    });

    this.composer = new Composer(document.getElementById("composer-root"), {
      onSubmit: (text, attachments, mode) => this.submitMessage(text, attachments, mode),
      onStop: () => this.stopGeneration(this.activeChatId),
      onFileError: (message) => this.showToast(message, "error"),
      onRefreshQuota: () => this.refreshDailyQuota(),
      onToggleVoiceMode: () => this.toggleVoiceMode(),
      onVoiceInput: () => this.toggleVoiceInput(),
      onSelectModel: (modelId) => this.selectModel(modelId),
      onOpenMediaModel: (model) => this.openMediaStudio(model),
    });
    this.composer.setVoiceCapabilities({
      recognition: this.voiceChat.supportsInput,
      speech: this.voiceChat.supportsOutput,
    });
    if (this.settings.voiceMode && !this.voiceChat.supportsOutput) {
      this.settings = saveSettings({ ...this.settings, voiceMode: false });
    }
    this.composer.setVoiceMode(this.settings.voiceMode);
    this.handleVisibilityChange = () => {
      if (document.visibilityState !== "visible"
        || !this.chatArea?.chatRoot?.classList?.contains?.("is-blou-mode")) return;
      this.chatArea.refreshVisibleState?.();
      this.composer?.updateAssistantStatus?.();
    };
    document.addEventListener("visibilitychange", this.handleVisibilityChange);
    this.voiceConversationView = new VoiceConversation(document.getElementById("voice-root"), {
      onEnd: () => this.endVoiceConversation(),
      onRetry: () => this.retryVoiceConversation(),
    });
    this.blouChatId = null;
    window.addEventListener("popstate", () => this.syncScreenRoute());

    this.settingsModal = new SettingsModal(document.getElementById("settings-root"), {
      onSave: ({ settings }) => this.saveConfiguration(settings),
      onClose: ({ saved } = {}) => this.onSettingsModalClose(saved),
      onPreviewTheme: (theme) => this.applyTheme(theme),
      onPreviewDeviceMode: (mode) => this.applyDeviceMode(mode),
      onClearHistory: () => this.clearHistory(),
      onOpenConnectors: () => this.openConnectors(),
      onOpenProfile: () => this.openProfileEditor(),
      onLoadIntegrations: () => this.loadIntegrations(),
      onConnectIntegration: (provider) => this.connectIntegration(provider),
      onDisconnectIntegration: (provider) => this.disconnectIntegration(provider),
      onLoadMemory: () => this.loadMemory(),
      onToggleMemory: (enabled) => this.toggleMemory(enabled),
      onAddMemory: (memory) => this.addMemory(memory),
      onDeleteMemory: (memoryId) => this.deleteMemory(memoryId),
      onClearMemory: () => this.clearMemory(),
      onLoadApiKeys: () => this.loadApiKeys(),
      onLoadApiUsage: () => this.loadApiUsage(),
      onLoadApiKeyFeatures: () => this.loadApiKeyFeatures(),
      onCreateApiKey: (label) => this.createApiKey(label),
      onRevokeApiKey: (keyId) => this.revokeApiKey(keyId),
      onDeleteApiKey: (keyId) => this.deleteApiKey(keyId),
    });
    this.connectorsModal = new ConnectorsModal(document.getElementById("connectors-root"), {
      onClose: () => this.onConnectorsModalClose(),
      onLoadIntegrations: () => this.loadIntegrations(),
      onConnectIntegration: (provider) => this.connectIntegration(provider),
      onDisconnectIntegration: (provider) => this.disconnectIntegration(provider),
    });

    this.profileModal = new ProfileModal(document.getElementById("profile-root"), {
      onSave: (profile) => this.saveProfile(profile),
    });

    this.landingPage = new LandingPage(document.getElementById("landing-root"), {
      onStart: (mode) => this.openAuthentication(mode),
    });
    this.authScreen = new AuthScreen(document.getElementById("auth-root"), {
      onAuthenticate: (request) => this.authenticate(request),
      onAuthenticated: (session) => this.handleAuthScreenSession(session),
      onGoogleSignIn: () => this.supabaseClient.signInWithGoogle(),
      onBack: () => this.returnToLanding(),
      onModeChange: (mode) => this.setScreenRoute(mode === "signup" ? "cadastro" : "entrar"),
    });

    this.handleScreenRoute = () => this.syncScreenRoute();
    window.addEventListener("hashchange", this.handleScreenRoute);
    window.addEventListener("popstate", this.handleScreenRoute);

    this.bindGestures();
    this.bindViewport();
    this.setDrawerOpen(this.drawerOpen);
    this.renderAll();
    this.persist();
    this.registerServiceWorker();
    this.landingPage.show();
    this.syncScreenRoute();
    this.initializeAuthentication();
    void this.loadPublicMediaCatalog();
  }

  async loadPublicMediaCatalog() {
    try {
      const catalog = await this.supabaseClient.requestPublicModelCatalog();
      this.publicChatModelOptions = getPublicChatPickerOptions(catalog);
      this.mediaModelOptions = getMediaPickerOptions(catalog);
    } catch {
      this.mediaModelOptions = [];
    }
    this.renderAll();
  }

  setScreenRoute(screen, { replace = false } = {}) {
    const browser = globalThis.window;
    if (!browser?.location || !browser?.history) return;
    const safeScreen = ["entrar", "cadastro", "auth", "chat", "media"].includes(screen) ? screen : "";
    const current = `${browser.location.pathname}${browser.location.search}${safeScreen ? `#${safeScreen}` : ""}`;
    const method = replace ? "replaceState" : "pushState";
    browser.history[method]?.(browser.history.state, "", current);
  }

  openAuthentication(mode = "signin") {
    const signup = mode === "signup";
    this.setScreenRoute(signup ? "cadastro" : "entrar");
    this.landingPage.hide();
    this.authScreen.show(signup ? "signup" : "signin");
  }

  returnToLanding() {
    this.setScreenRoute("", { replace: true });
    this.authScreen.hide();
    this.landingPage.show();
  }

  openMediaStudio(model = null) {
    if (!this.authSession || this.authSession.demo) {
      this.openAuthentication("signin");
      return;
    }
    if (this.voiceConversation?.active) this.endVoiceConversation();
    this.setScreenRoute("media");
    this.setChatScreenVisible(false);
    this.landingPage.hide();
    this.authScreen.hide();
    if (model?.mediaModelId && ["image", "video"].includes(model.mediaType)) {
      this.mediaStudio?.selectCatalogModel(model.mediaType, model.mediaModelId);
    }
    this.mediaStudio?.show();
  }

  leaveMediaStudio() {
    this.mediaStudio?.hide();
    this.setScreenRoute("chat");
    this.setChatScreenVisible(true);
    this.landingPage.hide();
    this.authScreen.hide();
  }

  setChatScreenVisible(visible) {
    const chatRoot = globalThis.document?.getElementById?.("chat");
    if (!chatRoot) return;
    chatRoot.classList.toggle("is-active", Boolean(visible));
    chatRoot.setAttribute("aria-hidden", String(!visible));
  }

  syncScreenRoute() {
    let route = String(window.location.hash ?? "").slice(1);
    if (route === "bloud") {
      route = this.authSession ? "chat" : "";
      this.setScreenRoute(route, { replace: true });
    }
    if (route !== "media") this.mediaStudio?.hide();
    if (["entrar", "cadastro", "auth"].includes(route)) {
      this.setChatScreenVisible(false);
      this.landingPage.hide();
      this.authScreen.show(route === "cadastro" ? "signup" : "signin");
      return;
    }
    if (route === "media") {
      if (!this.authSession || this.authSession.demo) {
        this.setChatScreenVisible(false);
        this.setScreenRoute("entrar", { replace: true });
        this.landingPage.hide();
        this.authScreen.show("signin");
        return;
      }
      this.setChatScreenVisible(false);
      this.landingPage.hide();
      this.authScreen.hide();
      this.mediaStudio?.show();
      return;
    }
    if (route === "chat") {
      // Browser Back from the dedicated Bloud route changes the URL to #chat,
      // but the active conversation still points at Bloud. Restore the prior
      // regular conversation here, just like the in-app "Voltar ao chat" action.
      if (this.authSession && this.blouChatId && this.activeChatId === this.blouChatId) {
        this.leaveBlouRoute();
        return;
      }
      if (!this.authSession) {
        this.setChatScreenVisible(false);
        this.setScreenRoute("entrar", { replace: true });
        this.landingPage.hide();
        this.authScreen.show("signin");
        return;
      }
      this.setChatScreenVisible(true);
      this.landingPage.hide();
      this.authScreen.hide();
      return;
    }
    if (this.authSession) {
      this.setChatScreenVisible(true);
      this.landingPage.hide();
      this.authScreen.hide();
    } else {
      this.setChatScreenVisible(false);
      this.authScreen.hide();
      this.landingPage.show();
    }
  }

  getActiveChat() {
    return this.chats.find((chat) => chat.id === this.activeChatId) ?? null;
  }

  getBlouPerformanceStats() {
    const chat = this.chats.find((item) => item.id === this.blouChatId);
    const messages = Array.isArray(chat?.messages) ? chat.messages : [];
    const responseTimes = messages
      .filter((message) => message.role === "assistant" && message.status === "complete")
      .map((message) => {
        const startedAt = Number(message.startedAt ?? message.createdAt);
        const completedAt = Number(message.completedAt);
        return Number.isFinite(startedAt) && Number.isFinite(completedAt) && completedAt >= startedAt
          ? completedAt - startedAt
          : null;
      })
      .filter((duration) => duration !== null);
    return {
      userMessages: messages.filter((message) => message.role === "user").length,
      completedResponses: messages.filter((message) => message.role === "assistant" && message.status === "complete").length,
      averageResponseMs: responseTimes.length
        ? responseTimes.reduce((total, duration) => total + duration, 0) / responseTimes.length
        : null,
    };
  }

  async initializeAuthentication() {
    try {
      const session = await this.supabaseClient.restoreSession();
      if (session) this.onAuthenticated(session);
    } catch (error) {
      console.warn("Não foi possível restaurar a sessão do Supabase.", error);
      this.authScreen.setError(error?.message ?? "Não foi possível concluir o login. Tente novamente.");
    }
  }

  async authenticate({ email, password, mode }) {
    if (mode === "signup") return this.supabaseClient.signUp(email, password);
    return this.supabaseClient.signIn(email, password);
  }

  onAuthenticated(session) {
    this.authSession = session;
    void this.blouPet?.setAccount(session?.demo ? null : session?.user?.id);
    this.blouChatId = null;
    this.setScreenRoute("chat", { replace: true });
    this.setChatScreenVisible(true);
    this.landingPage?.hide();
    this.assistantStatus = { configured: false, checked: false, dailyQuota: null };
    this.availableModelOptions = getAvailableModelOptions([]);
    this.setDailyQuota(null);
    this.sidebar.setAccount(session);
    this.authScreen.hide();
    this.renderAll();
    if (this.integrationReturnNotice) {
      const notice = this.integrationReturnNotice;
      this.integrationReturnNotice = null;
      const provider = notice.provider === "gmail" ? "Gmail" : "GitHub";
      if (notice.result === "connected") {
        this.showToast(`${provider} conectado ao Bloudia.`);
        // Reopen the connector list after OAuth returns so its status is fetched
        // from the server and the newly linked account is immediately visible.
        this.openConnectors();
      } else {
        const message = notice.reason === "permissions_insufficient"
          ? notice.provider === "github"
            ? "O GitHub App precisa das permissões solicitadas para conectar."
            : "O Bloudia precisa de permissão de leitura e envio do Gmail para conectar."
          : notice.reason === "refresh_token_missing"
            ? "O Google não retornou autorização para manter a conexão. Tente conectar novamente."
            : "A conexão foi cancelada ou não pôde ser concluída.";
        this.showToast(message, "error");
      }
    }
    if (!session?.demo) {
      void this.refreshAssistantStatus();
      void this.refreshDailyQuota().catch(() => {});
      void this.refreshPendingAgentActionStatuses(this.activeChatId);
    }
  }

  async refreshAssistantStatus() {
    const authenticatedSession = this.authSession;
    if (!authenticatedSession || authenticatedSession.demo) return;

    try {
      const accessToken = await this.supabaseClient.getAccessToken();
      if (this.authSession !== authenticatedSession) return;
      const response = await fetch("/api/agent", {
        method: "GET",
        headers: { Accept: "application/json", Authorization: `Bearer ${accessToken}` },
      });
      const payload = response.ok ? await response.json() : null;
      if (this.authSession !== authenticatedSession) return;

      this.availableModelOptions = getAvailableModelOptions(response.ok ? (payload?.availableModels ?? payload?.providers) : []);
      this.assistantStatus = {
        configured: Boolean(response.ok && payload?.configured === true),
        checked: true,
        dailyQuota: this.composer.dailyQuota ?? null,
      };
    } catch {
      if (this.authSession !== authenticatedSession) return;
      this.availableModelOptions = getAvailableModelOptions([]);
      this.assistantStatus = {
        configured: false,
        checked: true,
        dailyQuota: this.composer.dailyQuota ?? null,
      };
    }

    if (this.authSession === authenticatedSession) this.renderAll();
  }

  async refreshDailyQuota() {
    const authenticatedSession = this.authSession;
    if (!authenticatedSession || authenticatedSession.demo) return null;
    this.sidebar.setQuotaPending(true);

    try {
      const response = await this.supabaseClient.getDailyQuota();
      let payload = null;
      try { payload = await response.json(); } catch { /* resposta sem JSON */ }
      const requestId = response.headers?.get("sb-request-id") ?? response.headers?.get("x-request-id") ?? "";

      if (this.authSession !== authenticatedSession) return null;
      if (!response.ok) {
        const error = new Error("daily_quota_unavailable");
        error.code = `QUOTA_STATUS_HTTP_${response.status}`;
        error.requestId = requestId;
        throw error;
      }

      const row = Array.isArray(payload) && payload.length === 1 ? payload[0] : payload;
      const dailyQuota = normalizeDailyQuota(row);
      if (!dailyQuota) {
        const error = new Error("daily_quota_invalid_response");
        error.code = "QUOTA_STATUS_INVALID_RESPONSE";
        error.requestId = requestId;
        throw error;
      }

      this.updateDailyQuota(dailyQuota);
      return dailyQuota;
    } catch (error) {
      console.warn("[Bloudia] Não foi possível atualizar o saldo de uso.", {
        code: typeof error?.code === "string" ? error.code : "QUOTA_STATUS_REQUEST_FAILED",
        requestId: typeof error?.requestId === "string" ? error.requestId : "",
      });
      throw error;
    } finally {
      if (this.authSession === authenticatedSession) this.sidebar.setQuotaPending(false);
    }
  }

  async loadDailyModelUsage() {
    const authenticatedSession = this.authSession;
    if (!authenticatedSession || authenticatedSession.demo) return [];

    const response = await this.supabaseClient.invokeFunction({ action: "usage" });
    if (this.authSession !== authenticatedSession) return null;
    if (!response.ok) throw new Error("model_usage_unavailable");
    const payload = await response.json();
    if (!Array.isArray(payload?.modelUsage)) throw new Error("model_usage_invalid_response");
    return payload.modelUsage;
  }

  async exitDemoMode() {
    this.clearAllGroundingData();
    this.endVoiceConversation();
    this.voiceChat?.dispose();
    const session = await this.supabaseClient.restoreSession();
    if (session) {
      this.onAuthenticated(session);
      return;
    }
    this.authSession = null;
    this.blouPet?.setVisible(false);
    void this.blouPet?.setAccount(null);
    this.blouChatId = null;
    this.assistantStatus = null;
    this.availableModelOptions = getAvailableModelOptions([]);
    this.setDailyQuota(null);
    this.sidebar.setAccount(null);
    this.renderAll();
    this.openAuthentication("signin");
  }

  async signOut() {
    this.clearAllGroundingData();
    for (const chatId of this.generations.keys()) this.stopGeneration(chatId);
    this.endVoiceConversation();
    this.voiceChat?.dispose();
    await this.supabaseClient.signOut();
    this.authSession = null;
    this.blouPet?.setVisible(false);
    void this.blouPet?.setAccount(null);
    this.assistantStatus = null;
    this.availableModelOptions = getAvailableModelOptions([]);
    this.setDailyQuota(null);
    this.sidebar.setAccount(null);
    this.renderAll();
    this.setScreenRoute("", { replace: true });
    this.authScreen.hide();
    this.landingPage.show();
  }

  hasConfiguredAssistant() {
    return isAssistantConfigured(this.assistantStatus);
  }

  toggleVoiceMode() {
    if (!this.voiceChat?.supportsOutput) {
      this.showToast("A leitura em voz alta não é compatível com este navegador.", "error");
      return false;
    }
    const voiceMode = !this.settings.voiceMode;
    this.settings = saveSettings({ ...this.settings, voiceMode });
    this.composer?.setVoiceMode(voiceMode);
    if (voiceMode) {
      this.showToast("Modo voz ativado: as respostas usam voz natural do Gemini. O texto é enviado ao Gemini para síntese; o áudio não fica salvo no Bloudia.");
    } else {
      if (this.voiceConversation?.active) this.endVoiceConversation();
      else {
        this.voiceChat?.cancelListening();
        this.voiceChat?.cancelSpeech();
      }
      this.showToast("Modo voz desativado.");
    }
    return true;
  }

  toggleVoiceInput() {
    if (this.voiceConversation?.active) return this.endVoiceConversation();
    if (!canAttemptChat(this.authSession)) {
      this.openAuthentication("signin");
      return false;
    }
    if (this.authSession?.demo) {
      this.showToast("A conversa por voz exige uma conta conectada. Entre na sua conta para usar o microfone.", "error");
      return false;
    }
    if (!this.voiceChat?.supportsInput) {
      this.handleVoiceError("unsupported");
      return false;
    }
    if (!this.voiceChat?.supportsOutput) {
      this.showToast("A reprodução de voz não é compatível com este navegador. Experimente Chrome ou Safari.", "error");
      return false;
    }
    return this.startVoiceConversation();
  }

  startVoiceConversation() {
    if (this.voiceConversation?.active) return false;
    if (!canAttemptChat(this.authSession)) {
      this.openAuthentication("signin");
      return false;
    }
    if (!this.voiceChat?.supportsInput || !this.voiceChat?.supportsOutput) return false;
    this.voiceChat.preparePlayback?.();

    if (!this.getActiveChat()) this.createChat();
    if (this.generations.has(this.activeChatId)) return false;

    const initialText = this.composer?.textarea?.value ?? "";
    this.clearVoiceConversationListenTimer();
    this.voiceConversation = {
      active: true,
      chatId: this.activeChatId,
      state: "listening",
      userText: String(initialText).trim(),
      error: "",
      listenTimer: null,
    };
    this.composer?.setVoiceConversationActive(true);
    this.voiceConversationView?.show({ state: "listening" });

    const started = this.voiceChat.startListening({ initialText, autoSubmit: true });
    if (!started && this.voiceConversation.active && this.voiceConversation.state !== "error") {
      this.setVoiceConversationState("error", { error: "Não foi possível iniciar o microfone. Verifique a permissão do navegador." });
    }
    return started;
  }

  retryVoiceConversation() {
    if (!this.voiceConversation?.active) return this.startVoiceConversation();
    this.clearVoiceConversationListenTimer();
    this.setVoiceConversationState("listening", { error: "" });
    if (this.voiceChat?.isListening) return true;
    const started = this.voiceChat?.startListening({
      initialText: this.composer?.textarea?.value ?? "",
      autoSubmit: true,
    }) ?? false;
    if (!started && this.voiceConversation.active && this.voiceConversation.state !== "error") {
      this.setVoiceConversationState("error", { error: "Não foi possível reiniciar o microfone. Confira a permissão e tente novamente." });
    }
    return started;
  }

  endVoiceConversation() {
    if (!this.voiceConversation?.active) {
      this.voiceConversationView?.close();
      return false;
    }
    this.voiceConversation.active = false;
    this.clearVoiceConversationListenTimer();
    this.composer?.setVoiceConversationActive(false);
    this.composer?.setVoiceListening(false);
    this.voiceChat?.cancelListening();
    this.voiceChat?.cancelSpeech();
    this.voiceConversationView?.close();
    this.voiceConversation.state = "idle";
    this.voiceConversation.chatId = null;
    this.voiceConversation.error = "";
    return true;
  }

  isVoiceConversationActiveFor(chatId) {
    const voiceConversation = this.voiceConversation;
    return Boolean(voiceConversation?.active
      && (chatId === undefined || voiceConversation.chatId === chatId)
      && this.activeChatId === voiceConversation.chatId);
  }

  clearVoiceConversationListenTimer() {
    const timer = this.voiceConversation?.listenTimer;
    if (timer) clearTimeout(timer);
    if (this.voiceConversation) this.voiceConversation.listenTimer = null;
  }

  setVoiceConversationState(state, updates = {}) {
    if (!this.voiceConversation) return;
    Object.assign(this.voiceConversation, updates, { state });
    this.voiceConversationView?.update({
      state: this.voiceConversation.state,
      error: this.voiceConversation.error,
    });
  }

  handleVoicePlaybackState(state) {
    if (!this.voiceConversation?.active || state !== "started") return;
    this.setVoiceConversationState("speaking", { error: "" });
  }

  handleVoiceRecognitionState(state) {
    this.composer?.setVoiceListening(state === "listening");
    if (!this.voiceConversation?.active) return;

    if (state === "listening") {
      this.clearVoiceConversationListenTimer();
      this.setVoiceConversationState("listening", { error: "" });
      return;
    }
    if (state === "idle" && this.voiceConversation.state !== "error") {
      this.scheduleVoiceConversationListening(350);
    }
  }

  handleVoiceDraft(text) {
    this.composer?.setDraft(text, { focus: false });
    if (!this.voiceConversation?.active) return;
    this.voiceConversation.userText = String(text ?? "");
  }

  handleVoiceRecognitionSubmit() {
    if (!this.voiceConversation?.active) {
      this.composer?.submit();
      return;
    }
    const userText = this.composer?.textarea?.value?.trim() ?? this.voiceConversation.userText;
    this.clearVoiceConversationListenTimer();
    this.setVoiceConversationState("thinking", { userText, error: "" });
    this.composer?.submit();
    if (this.voiceConversation.active && !this.generations.has(this.voiceConversation.chatId)) {
      this.scheduleVoiceConversationListening(450);
    }
  }

  scheduleVoiceConversationListening(delay = 350) {
    if (!this.isVoiceConversationActiveFor()) return;
    const chatId = this.voiceConversation.chatId;
    if (this.generations.has(chatId) || this.voiceChat?.isListening) return;
    this.clearVoiceConversationListenTimer();
    this.voiceConversation.listenTimer = setTimeout(() => {
      if (this.voiceConversation) this.voiceConversation.listenTimer = null;
      if (!this.isVoiceConversationActiveFor(chatId) || this.generations.has(chatId) || this.voiceChat?.isListening) return;
      this.setVoiceConversationState("listening", { error: "" });
      const started = this.voiceChat?.startListening({
        initialText: this.composer?.textarea?.value ?? "",
        autoSubmit: true,
      }) ?? false;
      if (!started && this.voiceConversation?.active && this.voiceConversation.state !== "error") {
        this.setVoiceConversationState("error", { error: "Não foi possível reabrir o microfone. Toque em tentar novamente." });
      }
    }, Math.max(0, Number(delay) || 0));
  }

  handleVoiceError(code) {
    if (code === "ai-speech-fallback") {
      if (this.voiceConversation?.active) {
        this.setVoiceConversationState("preparing-browser-audio", { error: "" });
      } else {
        this.showToast("A voz do Gemini está indisponível; tentando a voz do navegador.", "error");
      }
      return;
    }
    const messages = {
      unsupported: "O reconhecimento de voz não é compatível com este navegador. Experimente Chrome ou Safari.",
      "not-allowed": "Permita o acesso ao microfone nas configurações do navegador para falar com a Bloudia.",
      "service-not-allowed": "O navegador bloqueou o reconhecimento de voz.",
      "no-speech": "Não ouvi nenhuma fala. Toque no microfone e tente novamente.",
      "audio-capture": "Não encontrei um microfone disponível neste dispositivo.",
      network: "O reconhecimento de voz está indisponível. Verifique sua conexão e tente novamente.",
      "already-started": "O microfone já está ativo.",
      "start-failed": "Não foi possível iniciar o microfone. Verifique a permissão do navegador.",
      "ai-speech-interrupted": "A resposta falada parou antes de terminar. O texto completo continua no chat.",
      "ai-speech-failed": "Não consegui iniciar o áudio desta resposta. O texto completo está no chat; confira o volume e tente novamente.",
      "browser-speech-failed": "A voz não foi reproduzida neste aparelho. Confira o volume e tente novamente.",
    };
    const message = messages[code] ?? "Não foi possível reconhecer sua fala. Tente novamente.";
    if (this.voiceConversation?.active && code === "no-speech") return;
    if (this.voiceConversation?.active) {
      this.clearVoiceConversationListenTimer();
      this.setVoiceConversationState("error", { error: message });
      this.voiceChat?.cancelListening?.();
      return;
    }
    this.showToast(message, "error");
  }

  selectModel(modelId) {
    const normalized = normalizeModelId(modelId);
    if (!this.availableModelOptions.some((option) => option.id === normalized)) return false;
    this.selectedModelId = normalized;
    this.settings = saveSettings({ ...this.settings, modelId: normalized });
    const chat = this.getActiveChat();
    if (chat && !this.generations.has(chat.id)) {
      chat.modelId = normalized;
      chat.updatedAt = Date.now();
    }
    this.persist();
    this.renderAll();
    return true;
  }

  setDailyQuota(value) {
    const dailyQuota = normalizeDailyQuota(value);
    this.composer.setDailyQuota(dailyQuota);
    this.sidebar.setDailyQuota(dailyQuota);
  }

  updateDailyQuota(value) {
    if (!this.authSession || this.authSession.demo) return;
    const dailyQuota = normalizeDailyQuota(value);
    if (!dailyQuota) return;
    this.assistantStatus = {
      ...(this.assistantStatus ?? { configured: false, checked: false }),
      dailyQuota,
    };
    this.setDailyQuota(dailyQuota);
  }

  renderAll({ forceScrollToBottom = false } = {}) {
    const chat = this.getActiveChat();
    const state = {
      assistantConfigured: this.hasConfiguredAssistant(),
      statusReady: this.assistantStatus?.checked === true,
      canAttemptChat: canAttemptChat(this.authSession),
      demoMode: Boolean(this.authSession?.demo),
      blouMode: Boolean(chat && this.blouChatId && chat.id === this.blouChatId),
    };
    const preferredModelId = state.demoMode ? AUTO_MODEL_ID : normalizeModelId(chat?.modelId ?? this.settings.modelId);
    const modelAvailable = this.availableModelOptions.some((option) => option.id === preferredModelId);
    const selectedModelId = state.statusReady && !state.demoMode && !modelAvailable
      ? AUTO_MODEL_ID
      : preferredModelId;
    const modelOptions = state.demoMode
      ? [...getAvailableModelOptions(DEMO_CHAT_PROVIDERS), ...this.publicChatModelOptions.filter((option) => option.id !== AUTO_MODEL_ID)]
      : !state.statusReady && selectedModelId !== AUTO_MODEL_ID
        ? [...this.availableModelOptions, getModelOption(selectedModelId)].filter(Boolean)
        : this.availableModelOptions;
    this.selectedModelId = selectedModelId;
    this.composer.setModelSelection({ options: modelOptions, selectedModelId, mediaOptions: this.mediaModelOptions });

    this.sidebar.setOpen(this.drawerOpen);
    this.sidebar.renderChats(this.chats, this.activeChatId);
    this.chatArea.render({
      chat,
      ...state,
      forceScrollToBottom,
      searchSuggestionsByMessage: this.searchSuggestionsByMessage,
    });
    this.composer.setAssistantStatus(state);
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
          this.chatArea.updateStreamingMessage(
            update.assistantMessage.id,
            update.assistantMessage.content,
            update.assistantMessage.sources,
            this.searchSuggestionsByMessage.get(update.assistantMessage.id) ?? "",
          );
        }
      }
    });
  }

  persist() {
    const saved = saveChats(this.chats);
    if (!saved) this.showToast("Não foi possível salvar as conversas neste dispositivo. Verifique o espaço disponível.", "error");
    this.persistUiState();
  }

  openStaticProjectLibrary() {
    this.staticProjectWorkspace?.openLibrary(this.staticProjects);
  }

  getCurrentStaticProject(chatId) {
    const chat = this.chats.find((item) => item.id === chatId);
    const latestProposal = [...(chat?.messages ?? [])].reverse()
      .find((message) => message.staticProject?.status === "proposed");
    if (latestProposal?.staticProject) {
      const proposal = normalizeStaticProjectProposal(latestProposal.staticProject);
      if (proposal) return {
        id: latestProposal.staticProject.projectId,
        chatId,
        ...proposal,
      };
    }
    return this.staticProjects?.find((project) => project.chatId === chatId) ?? null;
  }

  openStaticProject(chatId, messageId) {
    const chat = this.chats.find((item) => item.id === chatId);
    const message = chat?.messages.find((item) => item.id === messageId);
    const proposal = message?.staticProject;
    if (!chat || !proposal) return;
    const savedProject = this.staticProjects.find((project) => project.id === proposal.projectId) ?? null;
    if (proposal.status === "approved" && savedProject) {
      this.staticProjectWorkspace?.setProjects(this.staticProjects);
      this.staticProjectWorkspace?.openSaved(savedProject);
      return;
    }
    this.staticProjectWorkspace?.openProposal(proposal, {
      projectId: proposal.projectId,
      chatId,
      baseProject: savedProject,
      projects: this.staticProjects,
    });
  }

  saveStaticProject(project) {
    const normalized = normalizeStaticProjectRecord(project);
    if (!normalized) {
      this.showToast("Não foi possível aprovar: o projeto está incompleto ou excede o limite permitido.", "error");
      return false;
    }
    const nextProjects = [normalized, ...this.staticProjects.filter((item) => item.id !== normalized.id)];
    if (!saveStaticProjects(nextProjects)) {
      this.showToast("Não foi possível salvar o projeto neste dispositivo. Verifique o espaço disponível.", "error");
      return false;
    }
    this.staticProjects = nextProjects.slice(0, 30);
    this.staticProjectWorkspace?.setProjects(this.staticProjects);
    const chat = this.chats.find((item) => item.id === normalized.chatId);
    const message = chat?.messages.find((item) => item.staticProject?.projectId === normalized.id);
    if (message) {
      const proposal = normalizeStaticProjectProposal(normalized);
      message.staticProject = { ...proposal, projectId: normalized.id, status: "approved" };
      chat.updatedAt = Date.now();
      this.persist();
      if (this.activeChatId === chat.id) this.renderAll();
      else this.sidebar.renderChats(this.chats, this.activeChatId);
    }
    return normalized;
  }

  clearGroundingData(chatId) {
    const chat = this.chats.find((item) => item.id === chatId);
    for (const message of chat?.messages ?? []) {
      delete message.sources;
      this.searchSuggestionsByMessage?.delete(message.id);
    }
  }

  clearAllGroundingData() {
    for (const chat of this.chats) this.clearGroundingData(chat.id);
    this.searchSuggestionsByMessage?.clear();
  }

  persistUiState() {
    saveUiState({ activeChatId: this.activeChatId });
  }

  setDrawerOpen(open) {
    this.drawerOpen = Boolean(open);
    this.sidebar?.setOpen(this.drawerOpen);
  }

  closeDrawerOnMobile() {
    if (this.layoutMode !== "desktop") this.setDrawerOpen(false);
  }

  createChat() {
    this.clearGroundingData(this.activeChatId);
    if (this.voiceConversation?.active) this.endVoiceConversation();
    else {
      this.voiceChat?.cancelListening();
      this.voiceChat?.cancelSpeech();
    }
    const chat = {
      id: makeId("chat"),
      title: "Nova conversa",
      createdAt: Date.now(),
      updatedAt: Date.now(),
      pinned: false,
      modelId: normalizeModelId(this.selectedModelId ?? this.settings?.modelId),
      messages: [],
    };
    this.chats.unshift(chat);
    this.activeChatId = chat.id;
    this.closeDrawerOnMobile();
    this.persist();
    this.renderAll();
    requestAnimationFrame(() => this.composer.textarea.focus({ preventScroll: true }));
    return chat;
  }

  createNewChat() {
    if (window.location.hash === "#bloud" || this.activeChatId === this.blouChatId) {
      window.history.replaceState({ bloudiaRoute: "chat" }, "", window.location.pathname + window.location.search + "#chat");
      document.getElementById("chat")?.setAttribute("data-route", "chat");
    }
    this.createChat();
    this.composer.setConversationMode(this.settings.defaultMode, { force: true });
  }

  selectChat(id) {
    const chat = this.chats.find((item) => item.id === id);
    if (!chat) return;
    if (id !== this.blouChatId && window.location.hash === "#bloud") {
      window.history.replaceState({ bloudiaRoute: "chat" }, "", window.location.pathname + window.location.search + "#chat");
      document.getElementById("chat")?.setAttribute("data-route", "chat");
    }
    if (id !== this.activeChatId) {
      this.clearGroundingData(this.activeChatId);
      if (this.voiceConversation?.active) this.endVoiceConversation();
      else {
        this.voiceChat?.cancelListening();
        this.voiceChat?.cancelSpeech();
      }
    }
    this.activeChatId = id;
    this.closeDrawerOnMobile();
    this.persist();
    this.renderAll();
    void this.refreshPendingAgentActionStatuses(id);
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
    const deletedChat = this.chats.find((chat) => chat.id === id);
    for (const message of deletedChat?.messages ?? []) this.searchSuggestionsByMessage?.delete(message.id);
    if (this.activeChatId === id) {
      if (this.voiceConversation?.active) this.endVoiceConversation();
      else {
        this.voiceChat?.cancelListening();
        this.voiceChat?.cancelSpeech();
      }
    }
    this.chats = this.chats.filter((chat) => chat.id !== id);
    if (this.activeChatId === id) this.activeChatId = this.chats[0]?.id ?? null;
    this.persist();
    this.renderAll();
  }

  clearHistory() {
    for (const chatId of [...this.generations.keys()]) this.stopGeneration(chatId);
    this.endVoiceConversation();
    this.voiceChat?.dispose();
    this.chats = [];
    this.activeChatId = null;
    this.pendingStreamUpdates.clear();
    this.searchSuggestionsByMessage?.clear();
    this.persist();
    this.renderAll();
    this.showToast("Histórico apagado.");
  }

  handleAuthScreenSession(session) {
    if (session?.demo) return this.startDemoMode();
    return this.onAuthenticated(session);
  }

  startDemoMode() {
    this.onAuthenticated({ demo: true, user: { email: "Demonstração local" } });
  }

  openBlouPreview() {
    if (!this.authSession) this.startDemoMode();
    else this.openBlouChat();
  }

  openBlouChat({ updateHistory = true } = {}) {
    // O Bloud tem uma rota própria dentro do Bloudia, mantendo a conversa isolada.
    this.blouPet?.record("chat_open");
    if (updateHistory && window.location.hash !== "#bloud") {
      window.history.pushState({ bloudiaRoute: "bloud" }, "", "#bloud");
    }
    document.getElementById("chat")?.setAttribute("data-route", "bloud");
    const accountId = this.authSession?.user?.id ?? null;
    const accountChatKey = accountId
      ? "bloudia:blou-chat-id:" + accountId
      : "bloudia:blou-chat-id:guest";
    let chatId = this.blouChatId;
    if (!chatId || !this.chats.some((chat) => chat.id === chatId)) {
      try {
        const savedId = window.localStorage.getItem(accountChatKey);
        chatId = this.chats.some((chat) => chat.id === savedId) ? savedId : null;
      } catch { chatId = null; }
    }
    if (this.activeChatId && this.activeChatId !== chatId) this.lastNonBlouChatId = this.activeChatId;
    if (!chatId || !this.chats.some((chat) => chat.id === chatId)) {
      const chat = this.createChat();
      chat.title = "Bloud";
      chatId = chat.id;
      this.blouChatId = chatId;
      try { window.localStorage.setItem(accountChatKey, chatId); } catch { /* armazenamento opcional */ }
    } else {
      this.blouChatId = chatId;
      this.selectChat(chatId);
    }
    this.closeDrawerOnMobile();
    this.renderAll();
  }

  leaveBlouRoute() {
    if (window.location.hash === "#bloud") {
      window.history.replaceState({ bloudiaRoute: "chat" }, "", window.location.pathname + window.location.search + "#chat");
    }
    document.getElementById("chat")?.setAttribute("data-route", "chat");
    if (this.activeChatId === this.blouChatId) {
      const fallback = this.chats.find((chat) => chat.id === this.lastNonBlouChatId && chat.id !== this.blouChatId)
        ?? this.chats.find((chat) => chat.id !== this.blouChatId);
      if (fallback) {
        this.activeChatId = fallback.id;
        this.renderAll();
        return;
      }
      this.activeChatId = null;
      this.createNewChat();
      return;
    }
    this.renderAll();
  }

  sendBlouMessage(text, personaPrompt = "") {
    const demoMode = Boolean(this.authSession?.demo);
    if (demoMode) {
      this.showToast("Esta prévia não gera respostas fictícias. Entre na sua conta para conversar com um modelo conectado.", "error");
      return false;
    }
    if (!canAttemptChat(this.authSession) || !this.authSession?.user?.id) {
      this.openAuthentication("signin");
      return false;
    }
    const accountChatKey = demoMode
      ? "bloudia:blou-chat-id:guest"
      : "bloudia:blou-chat-id:" + this.authSession.user.id;
    if (!this.blouChatId) {
      try {
        const savedId = window.localStorage.getItem(accountChatKey);
        this.blouChatId = this.chats.some((chat) => chat.id === savedId) ? savedId : null;
      } catch { this.blouChatId = null; }
    }
    if (!this.blouChatId || !this.chats.some((chat) => chat.id === this.blouChatId)) {
      const chat = this.createChat();
      this.blouChatId = chat.id;
      try { window.localStorage.setItem(accountChatKey, chat.id); } catch { /* armazenamento opcional */ }
    } else if (this.activeChatId !== this.blouChatId) {
      this.selectChat(this.blouChatId);
    }
    return this.submitMessage(text, [], "chat", { personaPrompt });
  }

  submitMessage(text, attachments = [], mode = "chat", options = {}) {
    if (!canAttemptChat(this.authSession)) {
      this.openAuthentication("signin");
      return false;
    }
    if (this.authSession?.demo) {
      this.showToast("Esta prévia não gera respostas fictícias. Entre na sua conta para conversar com um modelo conectado.", "error");
      return false;
    }
    let chat = this.getActiveChat();
    if (chat && this.generations.has(chat.id)) {
      this.showToast("Esta conversa ainda está gerando uma resposta. Aguarde ou interrompa a geração.", "error");
      return false;
    }

    const cleanText = String(text ?? "").trim();
    const safeAttachments = Array.isArray(attachments) ? attachments.slice(0, 5) : [];
    if (!cleanText && safeAttachments.length === 0) return false;
    const selectedMode = (mode === "agent" || mode === "site") && !this.authSession?.demo ? mode : "chat";
    const imageAttachments = safeAttachments.filter((attachment) => (
      attachment?.kind === "image" || typeof attachment?.mimeType === "string"
    ));
    const imageReferences = normalizeSiteImageReferences(imageAttachments);
    if (imageReferences === null) {
      this.showToast("Uma imagem de referência não está em formato válido. Remova-a e anexe um JPEG, PNG ou WebP.", "error");
      return false;
    }
    if (imageReferences.length && selectedMode !== "site") {
      this.showToast("As referências visuais são usadas no modo Site. Selecione esse modo para continuar.", "error");
      return false;
    }
    this.voiceChat?.cancelSpeech();

    const textAttachments = safeAttachments.filter((attachment) => !imageAttachments.includes(attachment));
    const fileContext = textAttachments.map((attachment) => (
      `Conteúdo do arquivo “${String(attachment?.name ?? "arquivo").slice(0, 240)}”:\n${String(attachment?.text ?? "")}`
    )).join("\n\n");
    const imageContext = imageAttachments.length
      ? `Referências visuais anexadas: ${imageAttachments.map((attachment, index) => `${index + 1}. “${String(attachment?.name ?? "imagem").slice(0, 240)}”`).join("; ")}. Use-as para orientar a direção visual.`
      : "";
    const requestContent = [cleanText, fileContext, imageContext].filter(Boolean).join("\n\n");
    const imageHistoryNote = imageAttachments.length
      ? "Observação de contexto: a referência visual foi usada nesta geração, mas a imagem não é retida no histórico local; reanexe-a se for necessária em outra revisão."
      : "";
    const storedContent = [cleanText, fileContext, imageHistoryNote].filter(Boolean).join("\n\n");
    const displayContent = cleanText || (imageAttachments.length
      ? "Crie o site com base nas referências visuais anexadas."
      : "Analise o conteúdo dos arquivos anexados.");
    const projectContext = selectedMode === "site" && chat
      ? normalizeStaticProjectProposal(this.getCurrentStaticProject(chat.id)) : null;
    let prepared;
    try {
      prepared = prepareHistory([...(chat?.messages ?? []), { role: "user", content: requestContent }], {
        agent: selectedMode !== "chat", projectContext, imageReferences,
      });
    } catch (error) {
      this.showToast(error.message, "error");
      return false;
    }
    if (!chat) chat = this.createChat();
    const userMessage = {
      id: makeId("message"),
      role: "user",
      content: storedContent,
      displayContent,
      attachments: safeAttachments.map((attachment) => ({
        name: String(attachment?.name ?? "arquivo").slice(0, 240),
        ...(imageAttachments.includes(attachment) ? { kind: "image" } : {}),
      })),
      createdAt: Date.now(),
    };
    const isBlouConversation = chat.id === this.blouChatId;
    const isFirstMessage = chat.messages.length === 0;
    const customPersonaPrompt = typeof options?.personaPrompt === "string" ? options.personaPrompt.trim() : "";
    chat.messages.push(userMessage);
    if (isBlouConversation) this.blouPet?.record("message_sent", cleanText);
    if (isFirstMessage) chat.title = isBlouConversation ? "Blou" : this.makeConversationTitle(cleanText || safeAttachments[0].name);
    chat.updatedAt = Date.now();

    if (prepared.omitted) this.showToast("Para continuar, usei apenas as mensagens recentes desta conversa.");
    return this.beginGeneration(chat, prepared.messages, {
      forceScrollToBottom: true,
      mode: selectedMode,
      personaPrompt: customPersonaPrompt ? customPersonaPrompt.slice(0, 2200) : (isBlouConversation ? this.blouPet?.getPersonaPrompt?.() ?? BLOUD_PERSONA_PROMPT : ""),
    });
  }

  makeConversationTitle(text) {
    const title = String(text ?? "Nova conversa").replace(/\s+/g, " ").trim();
    if (!title) return "Nova conversa";
    return title.length > 43 ? `${title.slice(0, 40).trimEnd()}…` : title;
  }

  beginGeneration(chat, history, { forceScrollToBottom = false, mode = "chat", personaPrompt = "" } = {}) {
    if (this.generations.has(chat.id)) return false;
    if (this.authSession?.demo) {
      this.showToast("Esta prévia não gera respostas fictícias. Entre na sua conta para conversar com um modelo conectado.", "error");
      return false;
    }
    if (!canAttemptChat(this.authSession)) {
      this.openAuthentication("signin");
      return false;
    }
    const controller = new AbortController();
    const startedAt = Date.now();
    const assistantMessage = {
      id: makeId("message"),
      role: "assistant",
      content: "",
      createdAt: startedAt,
      startedAt,
      status: "streaming",
      ...(mode === "chat" && normalizeModelId(this.selectedModelId ?? this.settings?.modelId) !== AUTO_MODEL_ID
        ? { modelId: normalizeModelId(this.selectedModelId ?? this.settings?.modelId) }
        : {}),
      ...(mode === "agent" || mode === "site" ? { agentMode: true } : {}),
      ...(mode === "site" ? { siteMode: true } : {}),
    };
    chat.messages.push(assistantMessage);
    chat.updatedAt = startedAt;
    const timerId = setInterval(() => {
      if (this.activeChatId === chat.id) this.chatArea.updateGenerationTimer(assistantMessage.id, startedAt);
    }, 1000);
    this.generations.set(chat.id, { controller, messageId: assistantMessage.id, startedAt, timerId });
    this.persist();
    this.renderAll({ forceScrollToBottom });
    this.runGeneration(chat, history, assistantMessage, controller, mode === "agent" || mode === "site" ? mode : "chat", personaPrompt);
    return true;
  }

  async runGeneration(chat, history, assistantMessage, controller, mode = "chat", personaPrompt = "") {
    const voiceTurnActive = this.isVoiceConversationActiveFor(chat.id);
    const buildSystemPrompt = () => {
      const responseStyleInstructions = [
        DEFAULT_RESPONSE_STYLE_INSTRUCTION,
        ...(voiceTurnActive ? [VOICE_RESPONSE_STYLE_INSTRUCTION] : []),
      ];
      const additionalSystemPrompt = responseStyleInstructions.join("\n\n");
      const promptSeparatorLength = this.settings.systemPrompt.trim() ? 2 : 0;
      const availablePromptLength = Math.max(0, 10_000 - additionalSystemPrompt.length - promptSeparatorLength);
      const configuredSystemPrompt = this.settings.systemPrompt.trim().slice(0, availablePromptLength);
      return [configuredSystemPrompt, ...responseStyleInstructions, personaPrompt].filter(Boolean).join("\n\n").slice(0, 10000);
    };
    let lastPersistAt = Date.now();
    const onDelta = (delta) => {
      assistantMessage.content += delta;
      chat.updatedAt = Date.now();
      this.scheduleStreamRender(chat, assistantMessage);
      if (Date.now() - lastPersistAt > 900) {
        saveChats(this.chats);
        lastPersistAt = Date.now();
      }
    };
    try {
      let result;
      if (mode === "agent" || mode === "site") {
        const staticSiteMode = mode === "site";
        const currentProject = staticSiteMode ? this.getCurrentStaticProject(chat.id) : null;
        let agentResult;
        try {
          agentResult = await this.requestAgent(history, controller.signal, {
            staticSiteMode,
            currentProject,
          });
        } catch (error) {
          const proposal = error?.code === "MODEL_FALLBACK_CONFIRMATION_REQUIRED"
            ? error.fallbackProposal
            : null;
          const alternative = proposal?.alternative;
          if (
            proposal?.status !== "confirmation_required" ||
            !["gemini", "groq"].includes(alternative?.provider)
          ) throw error;

          const providerLabel = alternative.provider === "groq" ? "Groq" : "Gemini";
          const accepted = typeof window !== "undefined" &&
            typeof window.confirm === "function" &&
            window.confirm(
              `O modelo principal não conseguiu concluir esta tarefa. Deseja tentar novamente usando ${providerLabel} (${alternative.displayName})? A solicitação será enviada a esse provedor somente se você confirmar.`,
            );
          if (!accepted) {
            throw new Error("A troca de modelo foi cancelada. Sua solicitação não foi enviada a outro provedor.");
          }

          agentResult = await this.requestAgent(history, controller.signal, {
            staticSiteMode,
            currentProject,
            fallbackApprovalToken: proposal.approvalToken,
          });
        }
        result = agentResult.text;
        if (agentResult.modelId === DEFAULT_GROQ_MODEL_ID) {
          this.showToast("Tarefa executada pelo modelo Groq.");
        }
        if (agentResult.pendingActions.length) assistantMessage.pendingActions = agentResult.pendingActions;
        else delete assistantMessage.pendingActions;
        if (agentResult.sources.length) assistantMessage.sources = agentResult.sources;
        else delete assistantMessage.sources;
        if (staticSiteMode && agentResult.staticProject) {
          const normalizedProject = normalizeStaticProjectProposal(agentResult.staticProject);
          if (!normalizedProject) throw new Error("O agente retornou arquivos de site inválidos. Tente novamente com um pedido menor.");
          assistantMessage.staticProject = {
            ...normalizedProject,
            projectId: currentProject?.id ?? makeId("site"),
            status: "proposed",
          };
        } else {
          delete assistantMessage.staticProject;
        }
        void this.refreshDailyQuota().catch(() => null);
      } else {
        const apiResult = await requestApiChat({
          supabaseClient: this.supabaseClient,
          messages: history,
          systemPrompt: buildSystemPrompt(),
          temperature: this.settings.temperature,
          modelId: assistantMessage.modelId ?? AUTO_MODEL_ID,
          signal: controller.signal,
          onDelta,
        });
        result = apiResult.reply;
        if (apiResult.providerUsed) assistantMessage.providerUsed = apiResult.providerUsed;
        if (apiResult.modelId) assistantMessage.modelId = apiResult.modelId;
      }
      if (!assistantMessage.content && result) assistantMessage.content = result;
      if (!assistantMessage.content) {
        assistantMessage.status = "error";
        assistantMessage.error = "O assistente não retornou uma resposta. Tente novamente.";
      } else {
        assistantMessage.status = "complete";
        assistantMessage.completedAt = Date.now();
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
      if (assistantMessage.status !== "complete") {
        delete assistantMessage.sources;
        this.searchSuggestionsByMessage?.delete(assistantMessage.id);
      }
      if (current?.controller === controller) {
        clearInterval(current.timerId);
        this.generations.delete(chat.id);
      }
      chat.updatedAt = Date.now();
      saveChats(this.chats);
      if (this.activeChatId === chat.id) this.renderAll();
      else this.sidebar.renderChats(this.chats, this.activeChatId);
      const activeVoiceConversation = this.isVoiceConversationActiveFor(chat.id);
      const shouldSpeak = assistantMessage.status === "complete"
        && this.activeChatId === chat.id
        && !personaPrompt
        && (this.settings.voiceMode || activeVoiceConversation);
      if (shouldSpeak && activeVoiceConversation) {
        this.setVoiceConversationState("preparing-audio", { error: "" });
        try {
          const played = await this.voiceChat?.speak(assistantMessage.content, { waitForEnd: true });
          if (played === false && this.isVoiceConversationActiveFor(chat.id) && this.voiceConversation.state !== "error") {
            this.handleVoiceError("ai-speech-failed");
          }
        } catch {
          if (this.isVoiceConversationActiveFor(chat.id)) this.handleVoiceError("ai-speech-failed");
        }
      } else if (shouldSpeak) {
        void this.voiceChat?.speak(assistantMessage.content);
      }
      if (assistantMessage.status === "complete" && personaPrompt && this.blouPet?.voiceEnabled) {
        this.blouPet.speak(assistantMessage.content);
      }
      if (this.isVoiceConversationActiveFor(chat.id) && this.voiceConversation.state !== "error") {
        this.scheduleVoiceConversationListening(420);
      }
    }
  }

  normalizePendingAgentActions(value) {
    if (!Array.isArray(value)) return [];
    const titles = {
      gmail_send_email: "Enviar e-mail",
      github_create_issue: "Criar issue no GitHub",
      github_add_issue_comment: "Comentar na issue",
    };
    const allowedFields = new Set(["to", "subject", "body", "repository", "issue", "title"]);
    return value.slice(0, 5).flatMap((item) => {
      if (!item || typeof item !== "object" || Array.isArray(item)) return [];
      const id = typeof item.id === "string" ? item.id : "";
      const provider = item.provider === "gmail" || item.provider === "github" ? item.provider : "";
      const actionType = typeof item.actionType === "string" && titles[item.actionType] ? item.actionType : "";
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id)
        || !provider || !actionType
        || (actionType.startsWith("gmail_") ? provider !== "gmail" : provider !== "github")) return [];
      const rawPreview = item.preview && typeof item.preview === "object" && !Array.isArray(item.preview) ? item.preview : {};
      const preview = {};
      let totalLength = 0;
      for (const [key, rawValue] of Object.entries(rawPreview)) {
        if (!allowedFields.has(key) || typeof rawValue !== "string") continue;
        const text = rawValue.slice(0, key === "body" ? 10_000 : 500);
        totalLength += text.length;
        if (totalLength <= 12_000) preview[key] = text;
      }
      return [{ id, provider, actionType, title: titles[actionType], preview, status: "pending" }];
    });
  }

  async requestAgent(history, signal, {
    staticSiteMode = false,
    currentProject = null,
    fallbackApprovalToken = null,
  } = {}) {
    if (!this.authSession || this.authSession.demo) throw new Error("O agente exige uma conta conectada ao Bloudia.");
    const normalizedProjectContext = staticSiteMode ? normalizeStaticProjectProposal(currentProject) : null;
    const projectContext = normalizedProjectContext
      ? { title: normalizedProjectContext.title, files: normalizedProjectContext.files }
      : null;
    const latestUserMessage = staticSiteMode
      ? [...(Array.isArray(history) ? history : [])].reverse().find((message) => message?.role === "user")
      : null;
    const latestUserWithImages = Array.isArray(latestUserMessage?.images) ? latestUserMessage : null;
    const imageReferences = latestUserWithImages ? normalizeSiteImageReferences(latestUserWithImages.images) : [];
    if (imageReferences === null) throw new Error("Uma imagem de referência está inválida. Remova-a e anexe um JPEG, PNG ou WebP.");
    const { messages } = prepareHistory(history, { agent: true, projectContext, imageReferences });
    if (!messages.some((message) => message.role === "user")) {
      throw new Error("Não encontrei uma mensagem recente para enviar ao agente.");
    }
    const requestPayload = {
      action: "run",
      messages,
      systemPrompt: this.settings.systemPrompt,
      ...(staticSiteMode ? {
        mode: "static-site",
        ...(projectContext ? { projectContext } : {}),
      } : {}),
      ...(fallbackApprovalToken ? { fallbackApprovalToken } : {}),
    };
    const requestBytes = new TextEncoder().encode(JSON.stringify(requestPayload)).length;
    if (requestBytes > MAX_AGENT_REQUEST_BYTES) {
      throw new Error(imageReferences.length
        ? "As referências visuais e o contexto ficaram grandes demais. Remova uma imagem ou reduza os arquivos do projeto."
        : "O contexto do projeto ficou grande demais para enviar. Reduza os arquivos e tente novamente.");
    }
    let response;
    try {
      response = await this.supabaseClient.invokeAgentFunction(requestPayload, signal);
    } catch (cause) {
      if (signal?.aborted || cause?.name === "AbortError") throw cause;
      const error = new Error("Não foi possível conectar ao agente agora. Tente novamente.");
      error.code = cause?.code ?? "AGENT_REQUEST_FAILED";
      throw error;
    }

    let payload = null;
    try { payload = await response.json(); } catch { /* handled below */ }
    if (!response.ok) {
      const code = typeof payload?.error?.code === "string" ? payload.error.code : "";
      const messages = {
        AUTH_REQUIRED: "Entre na sua conta do Bloudia para usar o agente.",
        DAILY_QUOTA_EXCEEDED: "Sua cota diária está insuficiente para iniciar o agente.",
        AGENT_NOT_CONFIGURED: "O modo Agente ainda está sendo configurado.",
        AGENT_STORAGE_UNAVAILABLE: "O serviço do agente está indisponível. Tente novamente.",
        MODEL_RATE_LIMITED: "O provedor de IA atingiu um limite de uso. Aguarde um pouco e tente novamente.",
        AGENT_TIMEOUT: "A tarefa demorou mais do que o esperado. Tente um pedido menor.",
        AGENT_PROVIDERS_UNAVAILABLE: "Os provedores de IA não conseguiram concluir a tarefa. Tente novamente em instantes.",
        MODEL_FALLBACK_UNAVAILABLE: "O modelo alternativo aprovado não está disponível para esta tarefa.",
        MODEL_FALLBACK_APPROVAL_INVALID: "A confirmação para trocar de modelo expirou ou já foi usada. Envie a solicitação novamente.",
        AGENT_RESPONSE_TRUNCATED: "A resposta foi cortada pelo limite de saída do modelo. Divida o pedido em partes menores e tente novamente.",
        AGENT_UNAVAILABLE: "O serviço de IA não conseguiu concluir a tarefa. Tente novamente em instantes.",
        STATIC_PROJECT_INVALID: "Não consegui estruturar os arquivos do site nesta resposta. Tente novamente com um pedido menor.",
        STATIC_PROJECT_QUALITY_FAILED: "Não consegui concluir um site que passasse pela revisão de qualidade. Detalhe o pedido ou tente novamente com uma referência visual mais clara.",
        STATIC_SITE_REFERENCE_UNAVAILABLE: "O Gemini não conseguiu analisar a referência visual; ela não foi ignorada. Tente novamente mais tarde.",
        REQUEST_TOO_LARGE: "Os arquivos e as referências visuais excedem o limite. Remova uma imagem ou reduza o contexto do projeto.",
        INVALID_STATIC_PROJECT_CONTEXT: "O projeto salvo não pôde ser preparado para revisão. Abra uma cópia local ou tente novamente.",
      };
      const hasFriendlyMessage = Object.hasOwn(messages, code);
      let message = (response.status === 401 || response.status === 403)
        ? "Sua sessão não foi autorizada. Entre novamente no Bloudia."
        : (hasFriendlyMessage ? messages[code] : "Não foi possível concluir a tarefa. Tente novamente.");
      if (response.status !== 401 && response.status !== 403 && !hasFriendlyMessage) {
        const safeCode = /^[A-Z_]{3,64}$/.test(code) ? code : "UNKNOWN_CODE";
        const proxySeen = response.headers.get("x-bloudia-proxy") === "bloudia-ai-proxy";
        const agentSeen = response.headers.get("x-bloudia-handler") === "bloudia-agent";
        const storeValue = response.headers.get("x-bloudia-diagnostic-store") ?? "";
        const diagnosticStore = /^(?:stored|not_configured|network_error|timeout|http_[1-5]\d\d)$/.test(storeValue)
          ? storeValue
          : "no-data";
        message += ` (ref: HTTP ${response.status}; code ${safeCode}; proxy ${proxySeen ? "yes" : "no"}; Agent ${agentSeen ? "yes" : "no"}; diagnostic ${diagnosticStore})`;
      }
      const error = new Error(message);
      error.code = code || "AGENT_REQUEST_FAILED";
      if (
        code === "MODEL_FALLBACK_CONFIRMATION_REQUIRED" &&
        payload?.error?.fallbackProposal &&
        typeof payload.error.fallbackProposal === "object"
      ) {
        error.fallbackProposal = payload.error.fallbackProposal;
      }
      throw error;
    }
    if (typeof payload?.text !== "string") throw new Error("O agente retornou uma resposta inválida. Tente novamente.");
    const staticProject = staticSiteMode ? normalizeStaticProjectProposal(payload.staticProject) : null;
    if (staticSiteMode && !staticProject) throw new Error("O agente não retornou um conjunto válido de arquivos para o site. Tente novamente.");
    return {
      text: payload.text.trim().slice(0, 30_000),
      modelId: typeof payload.modelId === "string" ? payload.modelId : "",
      pendingActions: this.normalizePendingAgentActions(payload.pendingActions),
      sources: normalizeSources(payload.sources),
      ...(staticSiteMode ? { staticProject } : {}),
    };
  }

  async refreshPendingAgentActionStatuses(chatId) {
    if (!chatId || !this.authSession || this.authSession.demo) return;
    const session = this.authSession;
    const chat = this.chats.find((item) => item.id === chatId);
    if (!chat) return;
    const actions = chat.messages.flatMap((message) => Array.isArray(message.pendingActions)
      ? message.pendingActions.map((action) => ({ message, action }))
      : []).filter(({ action }) => ["pending", "executing", "checking", "uncertain"].includes(action.status)).slice(0, 10);
    if (!actions.length) return;
    let changed = false;
    await Promise.all(actions.map(async ({ action }) => {
      try {
        const response = await this.supabaseClient.invokeAgentFunction({ action: "status", actionId: action.id });
        let payload = null;
        try { payload = await response.json(); } catch { /* ignored */ }
        let status = "";
        if (response.ok) {
          const allowed = new Set(["pending", "executing", "executed", "rejected", "failed", "expired"]);
          if (allowed.has(payload?.status)) status = payload.status;
        } else if (response.status === 404) {
          status = "unavailable";
        }
        if (status && status !== action.status) {
          action.status = status;
          changed = true;
        }
      } catch { /* o card mantém o estado salvo e pode ser conferido manualmente */ }
    }));
    if (!changed || this.authSession !== session) return;
    this.persist();
    if (this.activeChatId === chatId) this.renderAll();
    else this.sidebar.renderChats(this.chats, this.activeChatId);
  }

  async handleAgentAction(chatId, messageId, actionId, action) {
    const chat = this.chats.find((item) => item.id === chatId);
    const message = chat?.messages.find((item) => item.id === messageId && item.role === "assistant");
    const pendingAction = message?.pendingActions?.find((item) => item.id === actionId);
    if (!pendingAction || this.authSession?.demo) return;
    if (action !== "approve" && action !== "reject" && action !== "check") return;
    const checkableStatuses = new Set(["executing", "checking", "uncertain"]);
    if (action === "check" ? !checkableStatuses.has(pendingAction.status) : pendingAction.status !== "pending") return;

    if (action === "approve") {
      const preview = pendingAction.preview ?? {};
      const lines = [
        `Ação: ${pendingAction.title}`,
        preview.to ? `Para: ${preview.to}` : "",
        preview.repository ? `Repositório: ${preview.repository}` : "",
        preview.issue ? `Issue: ${preview.issue}` : "",
        preview.subject ? `Assunto: ${preview.subject}` : "",
        preview.title ? `Título: ${preview.title}` : "",
        preview.body ? `Conteúdo:\n${preview.body.slice(0, 1200)}${preview.body.length > 1200 ? "…" : ""}` : "",
        "\nEsta ação será executada agora e não pode ser desfeita pelo Bloudia.",
      ].filter(Boolean).join("\n");
      if (typeof window.confirm !== "function" || !window.confirm(`Revisar e confirmar?\n\n${lines}`)) return;
    }

    pendingAction.status = action === "approve" ? "executing" : action === "reject" ? "rejecting" : "checking";
    this.persist();
    if (this.activeChatId === chat.id) this.renderAll();
    else this.sidebar.renderChats(this.chats, this.activeChatId);

    try {
      const response = await this.supabaseClient.invokeAgentFunction({
        action: action === "check" ? "status" : action,
        actionId,
      });
      let payload = null;
      try { payload = await response.json(); } catch { /* handled below */ }
      if (!response.ok) {
        if (response.status === 409 || payload?.error?.code === "ACTION_NOT_PENDING") {
          pendingAction.status = payload?.status === "expired" ? "expired" : "unavailable";
          this.showToast(payload?.error?.message ?? "Esta solicitação já não está disponível.", "error");
        } else {
          pendingAction.status = action === "approve" ? "uncertain" : "pending";
          this.showToast(action === "approve"
            ? "Não foi possível confirmar o resultado. Atualize o status antes de tentar novamente."
            : "Não foi possível concluir esta solicitação. Tente novamente.", "error");
        }
      } else if (action === "reject") {
        pendingAction.status = "rejected";
        this.showToast("Ação recusada; nada foi enviado ou alterado.");
      } else if (action === "check") {
        const allowedStatuses = new Set(["pending", "executing", "executed", "rejected", "failed", "expired"]);
        pendingAction.status = allowedStatuses.has(payload?.status) ? payload.status : "unavailable";
        if (pendingAction.status === "pending") this.showToast("A ação continua aguardando sua aprovação.");
        else if (pendingAction.status === "executed") this.showToast("A ação foi concluída.");
        else if (pendingAction.status === "failed") this.showToast("A ação não foi concluída.", "error");
      } else {
        pendingAction.status = "executed";
        const result = payload?.result ?? {};
        if (result.url && typeof result.url === "string") pendingAction.resultUrl = result.url.slice(0, 500);
        this.showToast("Ação aprovada e concluída.");
        void this.refreshDailyQuota().catch(() => null);
      }
    } catch {
      pendingAction.status = action === "approve" ? "uncertain" : "pending";
      this.showToast(action === "approve"
        ? "Não foi possível confirmar o resultado. Atualize o status antes de tentar novamente."
        : "Não foi possível concluir esta solicitação. Tente novamente.", "error");
    }
    this.persist();
    if (this.activeChatId === chat.id) this.renderAll();
    else this.sidebar.renderChats(this.chats, this.activeChatId);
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
    let prepared;
    try {
      prepared = prepareHistory(chat.messages.slice(0, index));
    } catch (error) {
      this.showToast(error.message, "error");
      return;
    }
    const { messages: history } = prepared;
    if (!history.some((message) => message.role === "user")) {
      this.showToast("Não há uma mensagem anterior para regenerar.", "error");
      return;
    }
    chat.messages = chat.messages.slice(0, index);
    chat.updatedAt = Date.now();
    this.activeChatId = chat.id;
    if (prepared.omitted) this.showToast("Para continuar, usei apenas as mensagens recentes desta conversa.");
    this.beginGeneration(chat, history);
  }

  readIntegrationReturnNotice() {
    if (typeof window === "undefined" || typeof window.location?.href !== "string") return null;
    const url = new URL(window.location.href);
    const result = url.searchParams.get("connections");
    if (result !== "connected" && result !== "error") return null;
    const provider = url.searchParams.get("provider");
    if (provider !== "gmail" && provider !== "github") return null;
    const notice = { result, provider, reason: url.searchParams.get("reason") ?? "" };
    for (const key of ["connections", "provider", "reason"]) url.searchParams.delete(key);
    try {
      window.history.replaceState(window.history.state, "", `${url.pathname}${url.search}${url.hash}`);
    } catch {
      // A conexão pode terminar mesmo quando o navegador não permite limpar a URL.
    }
    return notice;
  }

  async integrationRequest(payload) {
    const response = await this.supabaseClient.invokeIntegrationFunction(payload);
    let result = null;
    try { result = await response.json(); } catch { /* resposta sem JSON */ }
    if (!response.ok) {
      const code = typeof result?.error?.code === "string" ? result.error.code : "";
      const message = code === "AUTH_REQUIRED" || response.status === 401
        ? "Entre na sua conta do Bloudia para conectar apps."
        : code === "PROVIDER_NOT_CONFIGURED"
          ? "A conexão ainda está sendo preparada. Tente novamente mais tarde."
          : code === "UNTRUSTED_RETURN_ORIGIN"
            ? "Este endereço de teste ainda não foi autorizado para conectar apps."
            : "Não foi possível concluir a solicitação. Tente novamente.";
      const error = new Error(message);
      error.code = code || "INTEGRATION_REQUEST_FAILED";
      throw error;
    }
    return result ?? {};
  }

  async loadIntegrations() {
    return this.integrationRequest({ action: "status" });
  }

  async memoryRequest(payload) {
    if (!this.authSession || this.authSession.demo) {
      throw new Error("Entre na sua conta do Bloudia para gerenciar a memória.");
    }
    return this.supabaseClient.manageMemory(payload);
  }

  async loadMemory() {
    return this.memoryRequest({ action: "memory_status" });
  }

  async toggleMemory(enabled) {
    const result = await this.memoryRequest({ action: enabled ? "memory_enable" : "memory_disable" });
    this.showToast(enabled
      ? "Memória ativada. Você escolhe o que salvar."
      : "Memória desativada e informações salvas apagadas.");
    return result;
  }

  async addMemory({ content, category }) {
    const result = await this.memoryRequest({ action: "memory_add", content, category });
    this.showToast("Informação salva na memória.");
    return result;
  }

  async deleteMemory(memoryId) {
    const result = await this.memoryRequest({ action: "memory_delete", memoryId });
    this.showToast("Informação excluída da memória.");
    return result;
  }

  async clearMemory() {
    const result = await this.memoryRequest({ action: "memory_clear" });
    this.showToast("Memória apagada.");
    return result;
  }

  async connectIntegration(provider) {
    if (provider !== "gmail" && provider !== "github") throw new Error("App inválido.");
    const result = await this.integrationRequest({
      action: "connect",
      provider,
      returnOrigin: window.location.origin,
    });
    const authorizationUrl = typeof result.authorizationUrl === "string" ? result.authorizationUrl : "";
    let url;
    try { url = new URL(authorizationUrl); } catch { throw new Error("Não foi possível iniciar a autorização do app."); }
    const trustedUrl = provider === "gmail"
      ? url.protocol === "https:" && url.hostname === "accounts.google.com"
      : url.protocol === "https:" && url.hostname === "github.com" && url.pathname.startsWith("/apps/");
    if (!trustedUrl) throw new Error("O endereço de autorização não é válido.");
    window.location.assign(url.toString());
  }

  async disconnectIntegration(provider) {
    if (provider !== "gmail" && provider !== "github") throw new Error("App inválido.");
    await this.integrationRequest({ action: "disconnect", provider });
    const result = await this.loadIntegrations();
    this.showToast(`${provider === "gmail" ? "Gmail" : "GitHub"} desconectado do Bloudia.`);
    return result;
  }

  async loadApiKeys() {
    if (!this.authSession || this.authSession.demo) throw new Error("Entre na sua conta do Bloudia para gerenciar chaves.");
    return this.supabaseClient.manageApiKeys({ method: "GET" });
  }

  async loadApiUsage() {
    if (!this.authSession || this.authSession.demo) throw new Error("Entre na sua conta do Bloudia para consultar o uso.");
    return this.supabaseClient.manageApiKeys({ method: "GET", view: "usage" });
  }

  async loadApiKeyFeatures() {
    if (!this.authSession || this.authSession.demo) throw new Error("Entre na sua conta do Bloudia para consultar os recursos da API.");
    return this.supabaseClient.manageApiKeys({ method: "GET", view: "features" });
  }

  async createApiKey(label) {
    if (!this.authSession || this.authSession.demo) throw new Error("Entre na sua conta do Bloudia para criar uma chave.");
    const result = await this.supabaseClient.manageApiKeys({ method: "POST", label });
    this.showToast("Chave de API criada. Copie o segredo agora.");
    return result;
  }

  async revokeApiKey(keyId) {
    if (!this.authSession || this.authSession.demo) throw new Error("Entre na sua conta do Bloudia para revogar uma chave.");
    const result = await this.supabaseClient.manageApiKeys({ method: "DELETE", id: keyId });
    this.showToast("Chave de API revogada.");
    return result;
  }

  async deleteApiKey(keyId) {
    if (!this.authSession || this.authSession.demo) throw new Error("Entre na sua conta do Bloudia para excluir uma chave.");
    const result = await this.supabaseClient.manageApiKeys({ method: "DELETE", id: keyId, permanent: true });
    this.showToast("Chave de API excluída permanentemente.");
    return result;
  }

  openSettings() {
    this.closeDrawerOnMobile();
    this.drawerOpenBeforeSettings = this.drawerOpen;
    this.settingsModal.open({ settings: this.settings, hasAccount: Boolean(this.authSession && !this.authSession.demo), profile: this.authSession, voiceAvailable: Boolean(this.voiceChat?.supportsOutput) });
  }

  onSettingsModalClose(saved) {
    if (!saved && typeof this.drawerOpenBeforeSettings === "boolean") {
      this.setDrawerOpen(this.drawerOpenBeforeSettings);
    }
    this.drawerOpenBeforeSettings = null;
  }

  openConnectors() {
    this.closeDrawerOnMobile();
    this.drawerOpenBeforeConnectors = this.drawerOpen;
    this.connectorsModal.open({
      canManageIntegrations: Boolean(this.authSession && !this.authSession.demo),
    });
  }

  onConnectorsModalClose() {
    if (typeof this.drawerOpenBeforeConnectors === "boolean") {
      this.setDrawerOpen(this.drawerOpenBeforeConnectors);
    }
    this.drawerOpenBeforeConnectors = null;
  }

  openProfileEditor() {
    if (!this.authSession || this.authSession.demo) return;
    if (this.layoutMode === "mobile") this.setDrawerOpen(false);
    this.profileModal.open({ session: this.authSession });
  }

  async saveProfile(profile) {
    const result = await this.supabaseClient.updateProfile(profile);
    this.authSession = result.session;
    this.sidebar.setAccount(this.authSession);
    this.renderAll();
    this.showToast(result.emailChangePending
      ? "Perfil atualizado. Confirme o novo e-mail pelo link enviado para concluir a troca."
      : "Perfil atualizado.");
    return result;
  }

  saveConfiguration(settings) {
    this.settings = saveSettings({ ...this.settings, ...settings, modelId: this.selectedModelId });
    this.applyTheme(this.settings.theme);
    this.applyDeviceMode(this.settings.deviceMode);
    this.composer?.setVoiceMode(this.settings.voiceMode);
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
    const composer = document.querySelector(".composer-card");
    if (composer) {
      const viewportHeight = window.visualViewport?.height ?? window.innerHeight;
      const composerTop = composer.getBoundingClientRect().top;
      root.style.bottom = `${Math.max(0, viewportHeight - composerTop + 12)}px`;
    }
    const timer = window.setTimeout(() => {
      toast.remove();
      this.toastTimers.delete(timer);
      if (!root.childElementCount) root.style.removeProperty("bottom");
    }, type === "error" ? 5200 : 3000);
    this.toastTimers.add(timer);
  }

  applyTheme(theme) {
    const preference = ["light", "dark", "system"].includes(theme) ? theme : "system";
    const systemDark = window.matchMedia?.("(prefers-color-scheme: dark)").matches ?? true;
    const resolved = preference === "system" ? (systemDark ? "dark" : "light") : preference;
    document.documentElement.dataset.theme = resolved;
    document.documentElement.dataset.themePreference = preference;
    try { localStorage.setItem("bloudia-theme-preference", preference); } catch {}
    const themeColor = document.querySelector('meta[name="theme-color"]');
    if (themeColor) themeColor.content = resolved === "light" ? "#FFFFFF" : "#121212";
  }

  resolveLayoutMode(deviceMode = this.settings.deviceMode) {
    return resolveDeviceLayout({
      mode: deviceMode,
      viewportWidth: window.innerWidth,
      coarsePointer: window.matchMedia("(pointer: coarse)").matches,
      noHover: window.matchMedia("(hover: none)").matches,
    });
  }

  applyDeviceMode(deviceMode = this.settings.deviceMode, { syncDrawer = true } = {}) {
    const normalizedMode = normalizeDeviceMode(deviceMode);
    this.activeDeviceModePreference = normalizedMode;
    this.layoutMode = this.resolveLayoutMode(normalizedMode);
    document.documentElement.dataset.deviceMode = normalizedMode;
    document.documentElement.dataset.layoutMode = this.layoutMode;
    this.lastDesktopMode = this.layoutMode === "desktop";

    if (syncDrawer && this.sidebar) this.setDrawerOpen(this.lastDesktopMode);
    else this.drawerOpen = this.lastDesktopMode;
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
      const preference = this.activeDeviceModePreference ?? this.settings.deviceMode;
      const nextLayout = this.resolveLayoutMode(preference);
      if (nextLayout !== this.layoutMode) this.applyDeviceMode(preference);
      this.updateViewportHeight();
    }, { passive: true });
  }

  bindViewport() {
    this.lastDesktopMode = this.layoutMode === "desktop";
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

    let reloadPending = false;
    navigator.serviceWorker.addEventListener("controllerchange", () => {
      if (reloadPending) return;
      reloadPending = true;
      window.location.reload();
    });

    window.addEventListener("load", () => {
      navigator.serviceWorker.register("./service-worker.js", { updateViaCache: "none" }).catch((error) => {
        console.info("O cache do aplicativo não está disponível nesta origem.", error);
      });
    }, { once: true });
  }
}

function startBloudiaApp() {
  // Preserva interações estáveis em WebViews com teclado virtual que redimensiona o viewport.
  window.bloudia = new BloudiaApp();
}

if (typeof document !== "undefined" && typeof window !== "undefined") {
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", startBloudiaApp, { once: true });
  } else {
    startBloudiaApp();
  }
}
