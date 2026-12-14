export const OLLAMA_MODEL_ID = "glm-5.3-flash";
export const DEFAULT_MODEL_ID = OLLAMA_MODEL_ID;

// These IDs remain readable for previously saved response-usage summaries and
// for the separate Agent route; normal chat no longer exposes these providers.
export const DEFAULT_GROQ_MODEL_ID = "openai/gpt-oss-20b";
export const DEFAULT_GEMINI_MODEL_ID = "gemini-3.5-flash-lite";
export const GEMMA_MODEL_ID = "gemma-4-31b-it";

export const OLLAMA_MODELS = Object.freeze([
  Object.freeze({
    id: OLLAMA_MODEL_ID,
    provider: "ollama",
    label: "GLM 5.3 Flash",
    description: "Modelo rápido de Ollama Cloud.",
  }),
]);

export const MODEL_PROVIDERS = Object.freeze([
  Object.freeze({
    id: "ollama",
    label: "Ollama",
    logo: "./assets/provider-logos/ollama.svg",
    models: OLLAMA_MODELS,
  }),
]);

export const MODEL_CATALOG = Object.freeze(MODEL_PROVIDERS.flatMap(({ models }) => models));

const LEGACY_MODELS = Object.freeze([
  Object.freeze({ id: DEFAULT_GROQ_MODEL_ID, provider: "groq", label: "GPT-OSS 20B" }),
  Object.freeze({ id: DEFAULT_GEMINI_MODEL_ID, provider: "gemini", label: "Gemini 3.5 Flash-Lite" }),
  Object.freeze({ id: GEMMA_MODEL_ID, provider: "gemini", label: "Gemma 4 31B IT" }),
]);
const MODELS_BY_ID = new Map([...MODEL_CATALOG, ...LEGACY_MODELS].map((model) => [model.id, model]));

export function isSupportedModelId(modelId) {
  return typeof modelId === "string" && OLLAMA_MODELS.some((model) => model.id === modelId);
}

export function isKnownModelId(modelId) {
  return typeof modelId === "string" && MODELS_BY_ID.has(modelId);
}

export function isOllamaModelId(modelId) {
  return isSupportedModelId(modelId);
}

export function normalizeModelId(modelId) {
  return isSupportedModelId(modelId) ? modelId : DEFAULT_MODEL_ID;
}

export function getModel(modelId) {
  return MODELS_BY_ID.get(modelId) ?? MODELS_BY_ID.get(DEFAULT_MODEL_ID);
}

export function getProvider(providerId) {
  return MODEL_PROVIDERS.find(({ id }) => id === providerId) ?? MODEL_PROVIDERS[0];
}

export function getSelectableModels(modelIds) {
  if (!Array.isArray(modelIds)) return [...MODEL_CATALOG];
  const availableIds = new Set(modelIds.filter(isSupportedModelId));
  return MODEL_CATALOG.filter(({ id }) => availableIds.has(id));
}

export function groupModelsByProvider(models = MODEL_CATALOG) {
  const availableIds = new Set((Array.isArray(models) ? models : []).map(({ id }) => id));
  return MODEL_PROVIDERS
    .map((provider) => ({
      ...provider,
      models: provider.models.filter(({ id }) => availableIds.has(id)),
    }))
    .filter(({ models: providerModels }) => providerModels.length > 0);
}
