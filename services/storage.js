import { DEFAULT_MODEL_ID, isSupportedModelId } from "./modelCatalog.js";
import { normalizeStaticProjectMessage, normalizeStaticProjectRecord } from "../utils/staticProject.js";

const STORAGE_KEYS = Object.freeze({
  legacyRegistry: "bloudia:registry:v1",
  settings: "bloudia:settings:v1",
  modelSelectionMigration: "bloudia:model-selection-migration",
  chats: "bloudia:chats:v1",
  staticProjects: "bloudia:static-projects:v1",
  ui: "bloudia:ui:v1",
});

const CHAT_PROVIDERS = new Set(["nvidia", "groq", "gemini"]);

const DEFAULT_SETTINGS = Object.freeze({
  theme: "dark",
  systemPrompt: "",
  temperature: 0.7,
  modelId: DEFAULT_MODEL_ID,
  deviceMode: "auto",
  voiceMode: false,
});

function readJson(key, fallback) {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw);
  } catch (error) {
    console.warn(`Não foi possível ler ${key} do armazenamento local.`, error);
    return fallback;
  }
}

function writeJson(key, value) {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch (error) {
    console.warn(`Não foi possível salvar ${key} no armazenamento local.`, error);
    return false;
  }
}

function clampNumber(value, minimum, maximum, fallback) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(maximum, Math.max(minimum, parsed));
}

function normalizeSettings(candidate = {}) {
  const settings = candidate && typeof candidate === "object" ? candidate : {};
  return {
    theme: settings.theme === "light" || settings.theme === "dark" ? settings.theme : DEFAULT_SETTINGS.theme,
    systemPrompt: String(settings.systemPrompt ?? DEFAULT_SETTINGS.systemPrompt).slice(0, 10000),
    temperature: Math.round(clampNumber(settings.temperature, 0, 2, DEFAULT_SETTINGS.temperature) * 10) / 10,
    modelId: isSupportedModelId(settings.modelId) ? settings.modelId : DEFAULT_SETTINGS.modelId,
    deviceMode: settings.deviceMode === "mobile" ? "mobile" : DEFAULT_SETTINGS.deviceMode,
    voiceMode: settings.voiceMode === true,
  };
}

export function clearLegacyRegistry() {
  try {
    window.localStorage.removeItem(STORAGE_KEYS.legacyRegistry);
    return true;
  } catch (error) {
    console.warn("Não foi possível limpar as preferências antigas.", error);
    return false;
  }
}

export function loadSettings() {
  const stored = readJson(STORAGE_KEYS.settings, {});
  const settings = normalizeSettings(stored);
  const allowedKeys = new Set(["theme", "systemPrompt", "temperature", "modelId", "deviceMode", "voiceMode"]);
  const storedModelId = stored && typeof stored === "object" ? stored.modelId : undefined;
  const storedDeviceMode = stored && typeof stored === "object" ? stored.deviceMode : undefined;
  let shouldPersist = Boolean(stored && typeof stored === "object"
    && (Object.keys(stored).some((key) => !allowedKeys.has(key))
      || (typeof storedModelId === "string" && storedModelId !== settings.modelId)
      || (typeof storedDeviceMode === "string" && storedDeviceMode !== settings.deviceMode)));

  try {
    const migrationVersion = window.localStorage.getItem(STORAGE_KEYS.modelSelectionMigration);
    if (migrationVersion !== "ollama-glm-5-3-flash-v1") {
      // Move every previously selected cloud provider to the single Ollama chat model.
      if (typeof storedModelId === "string" && storedModelId !== settings.modelId) shouldPersist = true;
      window.localStorage.setItem(STORAGE_KEYS.modelSelectionMigration, "ollama-glm-5-3-flash-v1");
    }
  } catch (error) {
    console.warn("Não foi possível migrar o modelo padrão salvo.", error);
  }

  if (shouldPersist) writeJson(STORAGE_KEYS.settings, settings);
  return settings;
}

export function saveSettings(settings) {
  const normalized = normalizeSettings(settings);
  writeJson(STORAGE_KEYS.settings, normalized);
  return normalized;
}

function normalizePendingAgentAction(action) {
  if (!action || typeof action !== "object" || Array.isArray(action)) return null;
  const id = String(action.id ?? "");
  const provider = action.provider === "gmail" || action.provider === "github" ? action.provider : "";
  const actionType = ["gmail_send_email", "github_create_issue", "github_add_issue_comment"].includes(action.actionType)
    ? action.actionType
    : "";
  const status = ["pending", "executing", "rejecting", "checking", "executed", "rejected", "failed", "expired", "uncertain", "unavailable"].includes(action.status)
    ? action.status
    : "pending";
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id)
    || !provider || !actionType
    || (actionType.startsWith("gmail_") ? provider !== "gmail" : provider !== "github")) return null;
  const source = action.preview && typeof action.preview === "object" && !Array.isArray(action.preview) ? action.preview : {};
  const allowedFields = new Set(["to", "subject", "body", "repository", "issue", "title"]);
  const preview = {};
  let totalLength = 0;
  for (const [key, value] of Object.entries(source)) {
    if (!allowedFields.has(key) || typeof value !== "string") continue;
    const text = value.slice(0, key === "body" ? 10_000 : 500);
    totalLength += text.length;
    if (totalLength <= 12_000) preview[key] = text;
  }
  return { id, provider, actionType, status, preview };
}

function normalizeMessage(message) {
  if (!message || typeof message !== "object") return null;
  if (message.role !== "user" && message.role !== "assistant") return null;
  const status = ["streaming", "stopped", "error", "complete"].includes(message.status)
    ? message.status
    : undefined;
  return {
    id: String(message.id ?? ""),
    role: message.role,
    content: String(message.content ?? ""),
    ...(message.displayContent !== undefined ? { displayContent: String(message.displayContent) } : {}),
    ...(Array.isArray(message.attachments)
      ? { attachments: message.attachments.map((item) => String(item?.name ?? item)).filter(Boolean).slice(0, 12) }
      : {}),
    ...(CHAT_PROVIDERS.has(message.providerUsed) ? { providerUsed: message.providerUsed } : {}),
    createdAt: Number(message.createdAt) || Date.now(),
    ...(status ? { status: status === "streaming" ? "stopped" : status } : {}),
    ...(message.error ? { error: String(message.error) } : {}),
    ...(message.agentMode === true ? { agentMode: true } : {}),
    ...(message.siteMode === true ? { siteMode: true } : {}),
    ...(message.staticProject ? { staticProject: normalizeStaticProjectMessage(message.staticProject) } : {}),
    ...(Array.isArray(message.pendingActions)
      ? { pendingActions: message.pendingActions.map(normalizePendingAgentAction).filter(Boolean).slice(0, 5) }
      : {}),
  };
}

function normalizeChat(chat) {
  if (!chat || typeof chat !== "object") return null;
  const id = String(chat.id ?? "");
  if (!id) return null;
  const messages = Array.isArray(chat.messages)
    ? chat.messages.map(normalizeMessage).filter(Boolean)
    : [];
  // Um app fechado durante a geração não deve deixar um indicador infinito preso.
  for (const message of messages) {
    if (message.status === "stopped" && !message.error) {
      message.error = "A geração foi interrompida quando o aplicativo foi fechado.";
    }
  }
  return {
    id,
    title: String(chat.title ?? "Nova conversa"),
    createdAt: Number(chat.createdAt) || Date.now(),
    updatedAt: Number(chat.updatedAt) || Number(chat.createdAt) || Date.now(),
    pinned: Boolean(chat.pinned),
    messages,
  };
}

export function loadChats() {
  const stored = readJson(STORAGE_KEYS.chats, []);
  if (!Array.isArray(stored)) return [];
  const chats = stored.map(normalizeChat).filter(Boolean);
  const containsGroundingMetadata = stored.some((chat) => Array.isArray(chat?.messages)
    && chat.messages.some((message) => message && typeof message === "object"
      && (Object.hasOwn(message, "sources") || Object.hasOwn(message, "searchSuggestionsHtml"))));
  if (containsGroundingMetadata) writeJson(STORAGE_KEYS.chats, chats);
  return chats;
}

export function saveChats(chats) {
  const normalized = Array.isArray(chats) ? chats.map(normalizeChat).filter(Boolean) : [];
  return writeJson(STORAGE_KEYS.chats, normalized);
}

export function loadStaticProjects() {
  const stored = readJson(STORAGE_KEYS.staticProjects, []);
  if (!Array.isArray(stored)) return [];
  const seen = new Set();
  return stored
    .map(normalizeStaticProjectRecord)
    .filter((project) => project && !seen.has(project.id) && seen.add(project.id))
    .sort((left, right) => right.updatedAt - left.updatedAt)
    .slice(0, 30);
}

export function saveStaticProjects(projects) {
  const seen = new Set();
  const normalized = (Array.isArray(projects) ? projects : [])
    .map(normalizeStaticProjectRecord)
    .filter((project) => project && !seen.has(project.id) && seen.add(project.id))
    .sort((left, right) => right.updatedAt - left.updatedAt)
    .slice(0, 30);
  return writeJson(STORAGE_KEYS.staticProjects, normalized);
}

export function loadUiState() {
  const stored = readJson(STORAGE_KEYS.ui, {});
  const state = stored && typeof stored === "object" ? stored : {};
  return {
    activeChatId: state.activeChatId ? String(state.activeChatId) : null,
  };
}

export function saveUiState(state) {
  return writeJson(STORAGE_KEYS.ui, {
    activeChatId: state?.activeChatId ? String(state.activeChatId) : null,
  });
}
