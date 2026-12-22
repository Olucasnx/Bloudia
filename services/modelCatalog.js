const MODEL_OPTIONS = Object.freeze([
  Object.freeze({
    id: "nvidia/nemotron-3-ultra-550b-a55b",
    providerId: "nvidia",
    label: "Nemotron 3 Ultra",
    provider: "NVIDIA NIM",
    description: "Raciocínio amplo e tarefas complexas",
  }),
  Object.freeze({
    id: "groq/llama-3.3-70b-versatile",
    providerId: "groq",
    label: "Llama 3.3 70B",
    provider: "Groq",
    description: "Respostas rápidas e versáteis",
  }),
  Object.freeze({
    id: "gemini/gemini-3.5-flash-lite",
    providerId: "gemini",
    label: "Gemini 3.5 Flash-Lite",
    provider: "Google Gemini",
    description: "Agilidade para conversas do dia a dia",
  }),
  Object.freeze({
    id: "anthropic/claude-sonnet-4-5",
    providerId: "claude",
    label: "Claude Sonnet 4.5",
    provider: "Anthropic",
    description: "Escrita e análise aprofundadas",
  }),
]);

export const AUTO_MODEL_ID = "auto";
export const AUTO_MODEL_OPTION = Object.freeze({
  id: AUTO_MODEL_ID,
  providerId: "",
  label: "Automático",
  provider: "Bloudia",
  description: "Escolhe um modelo disponível e tenta outra opção se preciso",
});

const MODELS_BY_ID = new Map(MODEL_OPTIONS.map((model) => [model.id, model]));

export function isSelectableModelId(modelId) {
  return modelId === AUTO_MODEL_ID || MODELS_BY_ID.has(modelId);
}

export function normalizeModelId(modelId) {
  return isSelectableModelId(modelId) ? modelId : AUTO_MODEL_ID;
}

export function getModelOption(modelId) {
  return modelId === AUTO_MODEL_ID ? AUTO_MODEL_OPTION : MODELS_BY_ID.get(modelId) ?? null;
}

export function modelIdForProvider(providerId) {
  return MODEL_OPTIONS.find((model) => model.providerId === providerId)?.id ?? "";
}

export function getAvailableModelOptions(providerData = []) {
  const providers = new Set();
  if (Array.isArray(providerData)) {
    for (const entry of providerData) {
      if (typeof entry === "string") providers.add(entry);
      else if (entry && typeof entry === "object") {
        const model = typeof entry.id === "string" ? MODELS_BY_ID.get(entry.id) : null;
        const providerId = typeof entry.providerId === "string" ? entry.providerId : model?.providerId;
        if (providerId) providers.add(providerId);
      }
    }
  }
  return [AUTO_MODEL_OPTION, ...MODEL_OPTIONS.filter((model) => providers.has(model.providerId))];
}
