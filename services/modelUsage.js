// These identifiers are retained only to render historical Agent/Site latency totals.
export const DEFAULT_GROQ_MODEL_ID = "openai/gpt-oss-20b";
export const DEFAULT_GEMINI_MODEL_ID = "gemini-3.5-flash-lite";
export const GEMMA_MODEL_ID = "gemma-4-31b-it";
export const LEGACY_CHAT_MODEL_ID = "glm-5.3-flash";

const MODEL_USAGE_LABELS = new Map([
  [DEFAULT_GROQ_MODEL_ID, "GPT-OSS 20B"],
  [DEFAULT_GEMINI_MODEL_ID, "Gemini 3.5 Flash-Lite"],
  [GEMMA_MODEL_ID, "Gemma 4 31B IT"],
  [LEGACY_CHAT_MODEL_ID, "Modelo anterior"],
]);

export function isKnownModelId(modelId) {
  return typeof modelId === "string" && MODEL_USAGE_LABELS.has(modelId);
}

export function getModel(modelId) {
  return { id: modelId, label: MODEL_USAGE_LABELS.get(modelId) ?? "Modelo não identificado" };
}
