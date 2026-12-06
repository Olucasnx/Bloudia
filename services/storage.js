import { DEFAULT_PROFILE_ID, normalizeProfiles } from "./modelProfiles.js";

const STORAGE_KEYS = Object.freeze({
  legacyRegistry: "bloudia:registry:v1",
  settings: "bloudia:settings:v1",
  chats: "bloudia:chats:v1",
  ui: "bloudia:ui:v1",
});

const DEFAULT_SETTINGS = Object.freeze({
  theme: "dark",
  systemPrompt: "",
  temperature: 0.7,
  maxTokens: 4096,
  selectedProfileId: DEFAULT_PROFILE_ID,
  profiles: [],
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

export function clearLegacyRegistry() {
  try {
    window.localStorage.removeItem(STORAGE_KEYS.legacyRegistry);
    return true;
  } catch (error) {
    console.warn("Não foi possível remover a configuração local antiga de provedores.", error);
    return false;
  }
}

export function loadSettings() {
  const stored = readJson(STORAGE_KEYS.settings, {});
  const settings = stored && typeof stored === "object" ? stored : {};
  const temperature = clampNumber(settings.temperature, 0, 2, DEFAULT_SETTINGS.temperature);
  const maxTokens = Math.round(clampNumber(settings.maxTokens, 128, 8192, DEFAULT_SETTINGS.maxTokens));
  const profiles = normalizeProfiles(settings.profiles, { temperature, maxTokens });
  const selectedProfileId = profiles.some((profile) => profile.id === settings.selectedProfileId)
    ? settings.selectedProfileId
    : DEFAULT_PROFILE_ID;
  return {
    theme: settings.theme === "light" ? "light" : "dark",
    systemPrompt: String(settings.systemPrompt ?? DEFAULT_SETTINGS.systemPrompt).slice(0, 10000),
    temperature,
    maxTokens,
    selectedProfileId,
    profiles,
  };
}

export function saveSettings(settings) {
  const candidate = settings && typeof settings === "object" ? settings : {};
  const temperature = clampNumber(candidate.temperature, 0, 2, DEFAULT_SETTINGS.temperature);
  const maxTokens = Math.round(clampNumber(candidate.maxTokens, 128, 8192, DEFAULT_SETTINGS.maxTokens));
  const profiles = normalizeProfiles(candidate.profiles, { temperature, maxTokens });
  const normalized = {
    theme: candidate.theme === "light" ? "light" : "dark",
    systemPrompt: String(candidate.systemPrompt ?? "").slice(0, 10000),
    temperature,
    maxTokens,
    selectedProfileId: profiles.some((profile) => profile.id === candidate.selectedProfileId)
      ? candidate.selectedProfileId
      : DEFAULT_PROFILE_ID,
    profiles,
  };
  writeJson(STORAGE_KEYS.settings, normalized);
  return normalized;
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
    createdAt: Number(message.createdAt) || Date.now(),
    ...(status ? { status: status === "streaming" ? "stopped" : status } : {}),
    ...(message.error ? { error: String(message.error) } : {}),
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
  return stored.map(normalizeChat).filter(Boolean);
}

export function saveChats(chats) {
  const normalized = Array.isArray(chats) ? chats.map(normalizeChat).filter(Boolean) : [];
  return writeJson(STORAGE_KEYS.chats, normalized);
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
