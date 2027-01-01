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
const SAFE_MODEL_ID = /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,159}$/;
const isSafeModelId = (modelId) => typeof modelId === "string" && SAFE_MODEL_ID.test(modelId) && !modelId.includes("://");

export function isSelectableModelId(modelId) {
  return modelId === AUTO_MODEL_ID || (typeof modelId === "string" && (MODELS_BY_ID.has(modelId) || isSafeModelId(modelId)));
}

export function normalizeModelId(modelId) {
  return isSelectableModelId(modelId) ? modelId : AUTO_MODEL_ID;
}

export function getModelOption(modelId) {
  if (modelId === AUTO_MODEL_ID) return AUTO_MODEL_OPTION;
  const registered = MODELS_BY_ID.get(modelId);
  if (registered) return registered;
  if (!isSelectableModelId(modelId)) return null;
  return Object.freeze({
    id: modelId,
    providerId: "nightrouter",
    label: modelId,
    provider: "NightRouter",
    description: "Modelo disponível pela API NightRouter",
  });
}

export function modelIdForProvider(providerId) {
  return MODEL_OPTIONS.find((model) => model.providerId === providerId)?.id ?? "";
}

export function getAvailableModelOptions(providerData = []) {
  const providers = new Set();
  const registeredMetadata = new Map();
  const dynamicModels = new Map();
  if (Array.isArray(providerData)) {
    for (const entry of providerData) {
      if (typeof entry === "string") {
        providers.add(entry);
        continue;
      }
      if (!entry || typeof entry !== "object") continue;
      const id = typeof entry.id === "string" ? entry.id : "";
      const registeredModel = MODELS_BY_ID.get(id);
      const providerId = typeof entry.providerId === "string" ? entry.providerId : registeredModel?.providerId;
      if (registeredModel && providerId === registeredModel.providerId) {
        providers.add(providerId);
        registeredMetadata.set(id, {
          label: typeof entry.displayName === "string" && entry.displayName.trim() ? entry.displayName.trim().slice(0, 96) : registeredModel.label,
          provider: typeof entry.providerName === "string" && entry.providerName.trim() ? entry.providerName.trim().slice(0, 96) : registeredModel.provider,
          description: typeof entry.description === "string" && entry.description.trim() ? entry.description.trim().slice(0, 180) : registeredModel.description,
        });
      }
      if (!["nightrouter", "beatapi"].includes(providerId) || !isSafeModelId(id) || MODELS_BY_ID.has(id)) continue;
      if (!dynamicModels.has(id)) {
        dynamicModels.set(id, Object.freeze({
          id,
          providerId,
          label: typeof entry.displayName === "string" && entry.displayName.trim() ? entry.displayName.trim().slice(0, 160) : id,
          provider: typeof entry.providerName === "string" && entry.providerName.trim() ? entry.providerName.trim().slice(0, 96) : (providerId === "beatapi" ? "BeatAPI" : "NightRouter"),
          description: typeof entry.description === "string" && entry.description.trim() ? entry.description.trim().slice(0, 180) : `Modelo disponível pela API ${providerId === "beatapi" ? "BeatAPI" : "NightRouter"}`,
        }));
      }
    }
  }
  const registeredModels = MODEL_OPTIONS
    .filter((model) => providers.has(model.providerId))
    .map((model) => {
      const metadata = registeredMetadata.get(model.id);
      return metadata ? Object.freeze({ ...model, ...metadata }) : model;
    });
  return [AUTO_MODEL_OPTION, ...registeredModels, ...dynamicModels.values()];
}
