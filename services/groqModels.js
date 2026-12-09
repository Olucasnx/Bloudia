export const GROQ_MODELS = Object.freeze([
  Object.freeze({
    id: "openai/gpt-oss-20b",
    provider: "groq",
    label: "GPT-OSS 20B",
    description: "Modelo rápido para conversas do dia a dia.",
    quotaCostMinutes: 15,
  }),
]);

// Temporarily hidden while the Muse/OpenRouter response issue is investigated.
export const OPENROUTER_MODELS = Object.freeze([]);

export const GEMINI_MODELS = Object.freeze([
  Object.freeze({
    id: "gemini-3.5-flash-lite",
    provider: "gemini",
    label: "Gemini 3.5 Flash-Lite",
    description: "Modelo rápido e versátil do Google.",
    quotaCostMinutes: 15,
  }),
]);

export const DEEPSEEK_MODELS = Object.freeze([
  Object.freeze({
    id: "deepseek-flash",
    provider: "deepseek",
    label: "DeepSeek Flash",
    description: "Modelo conversacional da DeepSeek.",
    quotaCostMinutes: 15,
  }),
]);

export const MODEL_PROVIDERS = Object.freeze([
  Object.freeze({
    id: "gemini",
    label: "Gemini",
    logo: "./assets/provider-logos/gemini.svg",
    models: GEMINI_MODELS,
  }),
  Object.freeze({
    id: "groq",
    label: "Groq",
    logo: "./assets/provider-logos/groq.svg",
    models: GROQ_MODELS,
  }),
  Object.freeze({
    id: "deepseek",
    label: "DeepSeek",
    logo: "./assets/provider-logos/deepseek.svg",
    models: DEEPSEEK_MODELS,
  }),
  Object.freeze({
    id: "openrouter",
    label: "OpenRouter",
    logo: "./assets/provider-logos/openrouter.svg",
    models: OPENROUTER_MODELS,
  }),
]);

export const LOCAL_MODELS = Object.freeze(MODEL_PROVIDERS.flatMap(({ models }) => models));
export const DEFAULT_GROQ_MODEL_ID = "openai/gpt-oss-20b";
export const DEFAULT_GEMINI_MODEL_ID = "gemini-3.5-flash-lite";
export const DEFAULT_MODEL_ID = DEFAULT_GEMINI_MODEL_ID;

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

export function isGeminiModelId(modelId) {
  return MODELS_BY_ID.get(modelId)?.provider === "gemini";
}

export function isDeepSeekModelId(modelId) {
  return MODELS_BY_ID.get(modelId)?.provider === "deepseek";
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
