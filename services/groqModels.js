export const GROQ_MODELS = Object.freeze([
  Object.freeze({
    id: "openai/gpt-oss-120b",
    label: "GPT-OSS 120B",
    description: "Mais capacidade para tarefas complexas.",
  }),
  Object.freeze({
    id: "openai/gpt-oss-20b",
    label: "GPT-OSS 20B",
    description: "Mais rápido para conversas do dia a dia.",
  }),
  Object.freeze({
    id: "qwen/qwen3.8-27b",
    label: "Qwen 3.8 27B",
    description: "Modelo multimodal em prévia.",
    preview: true,
  }),
]);

export const DEFAULT_GROQ_MODEL_ID = "openai/gpt-oss-120b";

const GROQ_MODEL_IDS = new Set(GROQ_MODELS.map(({ id }) => id));

export function isGroqModelId(modelId) {
  return typeof modelId === "string" && GROQ_MODEL_IDS.has(modelId);
}

export function normalizeGroqModelId(modelId) {
  return isGroqModelId(modelId) ? modelId : DEFAULT_GROQ_MODEL_ID;
}

export function getGroqModel(modelId) {
  return GROQ_MODELS.find((model) => model.id === modelId) ?? GROQ_MODELS[0];
}
