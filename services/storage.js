import { CHAT_PROVIDER_IDS, getInitialRegistry, GROQ_KEY_REFS, PROVIDER_DEFINITIONS } from "./modelRegistry.js";

const STORAGE_KEYS = Object.freeze({
  registry: "bloudia:registry:v1",
  settings: "bloudia:settings:v1",
  chats: "bloudia:chats:v1",
  ui: "bloudia:ui:v1",
});

const DEFAULT_SETTINGS = Object.freeze({
  theme: "dark",
  systemPrompt: "",
  temperature: 0.7,
  useGlobalTemperature: false,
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

function normalizeModel(model) {
  if (!model || typeof model !== "object") return null;
  const provider = Object.prototype.hasOwnProperty.call(PROVIDER_DEFINITIONS, model.provider) ? model.provider : null;
  if (!provider) return null;

  const id = String(model.id ?? "").trim();
  const name = String(model.name ?? "").trim();
  const modelId = String(model.modelId ?? "").trim();
  const endpoint = String(model.endpoint ?? "").trim();
  const apiKeyRef = String(model.apiKeyRef ?? "").trim();
  if (!id || !name || !modelId || !endpoint || !apiKeyRef) return null;

  return {
    id,
    name,
    provider,
    modelId,
    endpoint,
    apiKeyRef,
    badge: String(model.badge ?? "").trim(),
    systemPrompt: String(model.systemPrompt ?? ""),
    temperature: clampNumber(model.temperature, 0, 2, 0.7),
    maxTokens: Math.round(clampNumber(model.maxTokens, 1, 32000, 4096)),
    supportsStream: Boolean(model.supportsStream),
    enabled: model.enabled !== false,
  };
}

function normalizeRegistry(registry) {
  const defaults = getInitialRegistry();
  const candidate = registry && typeof registry === "object" ? registry : {};
  const suppliedKeys = candidate.providerKeys && typeof candidate.providerKeys === "object"
    ? candidate.providerKeys
    : {};
  // Provider secrets nunca são carregados nem persistidos no navegador.
  const providerKeys = {
    key_openai: "",
    key_gemini: "",
    key_anthropic: "",
    key_openrouter: "",
    ...Object.fromEntries(GROQ_KEY_REFS.map((keyRef) => [keyRef, ""])),
  };

  const models = Array.isArray(candidate.models)
    ? candidate.models.map(normalizeModel).filter(Boolean)
    : defaults.models.map(normalizeModel).filter(Boolean);
  const hasGroqKeySlot = Object.prototype.hasOwnProperty.call(suppliedKeys, GROQ_KEY_REFS[0]);
  if (Array.isArray(candidate.models) && !hasGroqKeySlot && !models.some((model) => model.provider === "groq")) {
    const initialGroqModel = defaults.models.find((model) => model.provider === "groq");
    if (initialGroqModel) models.push(normalizeModel(initialGroqModel));
  }
  const safeModels = models.length > 0 ? models : defaults.models.map(normalizeModel).filter(Boolean);
  const requestedDefault = String(candidate.defaultModelId ?? defaults.defaultModelId);
  const isChatModel = (model) => model.enabled && CHAT_PROVIDER_IDS.includes(model.provider);
  const defaultModel = safeModels.find((model) => model.id === requestedDefault && isChatModel(model))
    ?? safeModels.find(isChatModel)
    ?? safeModels.find((model) => model.enabled)
    ?? safeModels[0];

  // A configuração persistida tem somente os três campos definidos pelo contrato.
  return {
    providerKeys,
    defaultModelId: defaultModel.id,
    models: safeModels,
  };
}

export function loadRegistry() {
  const stored = readJson(STORAGE_KEYS.registry, null);
  const normalized = normalizeRegistry(stored ?? getInitialRegistry());
  if (stored === null || JSON.stringify(stored) !== JSON.stringify(normalized)) {
    writeJson(STORAGE_KEYS.registry, normalized);
  }
  return normalized;
}

export function saveRegistry(registry) {
  const normalized = normalizeRegistry(registry);
  writeJson(STORAGE_KEYS.registry, normalized);
  return normalized;
}

export function loadSettings() {
  const stored = readJson(STORAGE_KEYS.settings, {});
  const settings = stored && typeof stored === "object" ? stored : {};
  return {
    theme: settings.theme === "light" ? "light" : "dark",
    systemPrompt: String(settings.systemPrompt ?? DEFAULT_SETTINGS.systemPrompt),
    temperature: clampNumber(settings.temperature, 0, 2, DEFAULT_SETTINGS.temperature),
    useGlobalTemperature: Boolean(settings.useGlobalTemperature),
  };
}

export function saveSettings(settings) {
  const candidate = settings && typeof settings === "object" ? settings : {};
  const normalized = {
    theme: candidate.theme === "light" ? "light" : "dark",
    systemPrompt: String(candidate.systemPrompt ?? ""),
    temperature: clampNumber(candidate.temperature, 0, 2, DEFAULT_SETTINGS.temperature),
    useGlobalTemperature: Boolean(candidate.useGlobalTemperature),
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
    modelId: String(chat.modelId ?? ""),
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
    activeModelId: state.activeModelId ? String(state.activeModelId) : null,
  };
}

export function saveUiState(state) {
  return writeJson(STORAGE_KEYS.ui, {
    activeChatId: state?.activeChatId ? String(state.activeChatId) : null,
    activeModelId: state?.activeModelId ? String(state.activeModelId) : null,
  });
}
