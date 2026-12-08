export const GROQ_MODELS = Object.freeze([
  Object.freeze({
    id: "openai/gpt-oss-120b",
    provider: "groq",
    label: "GPT-OSS 120B",
    description: "Mais capacidade para tarefas complexas.",
    quotaCostMinutes: 60,
  }),
  Object.freeze({
    id: "openai/gpt-oss-20b",
    provider: "groq",
    label: "GPT-OSS 20B",
    description: "Mais rápido para conversas do dia a dia.",
    quotaCostMinutes: 15,
  }),
  Object.freeze({
    id: "qwen/qwen3.8-27b",
    provider: "groq",
    label: "Qwen 3.8 27B",
    description: "Modelo multimodal em prévia.",
    quotaCostMinutes: 30,
    preview: true,
  }),
]);

export const OPENROUTER_MODELS = Object.freeze([
  Object.freeze({
    id: "meta/muse-ember-1.1:free",
    provider: "openrouter",
    label: "Muse Ember 1.1 · Free",
    description: "Modelo gratuito selecionado do catálogo OpenRouter.",
    quotaCostMinutes: 15,
  }),
]);

// Gemini stays empty until the authenticated Edge Function has a matching route
// and server-side credential; the browser never infers backend support from a key name.
export const GEMINI_MODELS = Object.freeze([]);

export const MODEL_PROVIDERS = Object.freeze([
  Object.freeze({
    id: "groq",
    label: "Groq",
    logo: "./assets/provider-logos/groq.svg",
    models: GROQ_MODELS,
  }),
  Object.freeze({
    id: "openrouter",
    label: "OpenRouter",
    logo: "./assets/provider-logos/openrouter.svg",
    models: OPENROUTER_MODELS,
  }),
  Object.freeze({
    id: "gemini",
    label: "Gemini",
    logo: "./assets/provider-logos/gemini.svg",
    models: GEMINI_MODELS,
  }),
]);

export const LOCAL_MODELS = Object.freeze(MODEL_PROVIDERS.flatMap(({ models }) => models));
export const DEFAULT_GROQ_MODEL_ID = "openai/gpt-oss-120b";
export const DEFAULT_MODEL_ID = DEFAULT_GROQ_MODEL_ID;

const MODELS_BY_ID = new Map(LOCAL_MODELS.map((model) => [model.id, model]));

export function isSupportedModelId(modelId) {
  return typeof modelId === "string" && MODELS_BY_ID.has(modelId);
}

export function isGroqModelId(modelId) {
  return MODELS_BY_ID.get(modelId)?.provider === "groq";
}

export function isOpenRouterModelId(modelId) {
  return MODELS_BY_ID.get(modelId)?.provider === "openrouter";
}

export function normalizeModelId(modelId) {
  return isSupportedModelId(modelId) ? modelId : DEFAULT_MODEL_ID;
}

export function normalizeGroqModelId(modelId) {
  return isGroqModelId(modelId) ? modelId : DEFAULT_GROQ_MODEL_ID;
}

export function getModel(modelId) {
  return MODELS_BY_ID.get(modelId) ?? MODELS_BY_ID.get(DEFAULT_MODEL_ID);
}

export function getProvider(providerId) {
  return MODEL_PROVIDERS.find(({ id }) => id === providerId) ?? MODEL_PROVIDERS[0];
}

export function getGroqModel(modelId) {
  return GROQ_MODELS.find((model) => model.id === modelId) ?? GROQ_MODELS[0];
}

export function getSelectableModels(modelIds) {
  if (!Array.isArray(modelIds)) return [...LOCAL_MODELS];
  const availableIds = new Set(modelIds.filter(isSupportedModelId));
  return LOCAL_MODELS.filter(({ id }) => availableIds.has(id));
}

export function groupModelsByProvider(models = LOCAL_MODELS) {
  const availableIds = new Set((Array.isArray(models) ? models : []).map(({ id }) => id));
  return MODEL_PROVIDERS
    .map((provider) => ({
      ...provider,
      models: provider.models.filter(({ id }) => availableIds.has(id)),
    }))
    .filter(({ models: providerModels }) => providerModels.length > 0);
}
