/**
 * Static source-of-truth for model integrations that exist in this checkout.
 * `registered` means an adapter is implemented in code, not that credentials are
 * configured, upstream is healthy, or the model has passed a Bloudia benchmark.
 */
export const BLOUDIA_EXTERNAL_MODELS = Object.freeze([
  Object.freeze({
    id: "nvidia/nemotron-3-ultra-550b-a55b",
    providerId: "nvidia",
    providerName: "NVIDIA NIM",
    credentialName: "NVIDIA_API_KEY",
    endpoint: "https://integrate.api.nvidia.com/v1/chat/completions",
    upstreamModelId: "nvidia/nemotron-3-ultra-550b-a55b",
    family: "Nemotron",
    category: "connect",
    status: "registered",
    capabilities: Object.freeze(["chat_completions", "streaming"]),
  }),
  Object.freeze({
    id: "groq/llama-3.3-70b-versatile",
    providerId: "groq",
    providerName: "Groq",
    credentialName: "GROQ_API_KEY",
    endpoint: "https://api.groq.com/openai/v1/chat/completions",
    upstreamModelId: "llama-3.3-70b-versatile",
    family: "Llama",
    category: "connect",
    status: "registered",
    capabilities: Object.freeze(["chat_completions", "streaming"]),
  }),
  Object.freeze({
    id: "gemini/gemini-3.5-flash-lite",
    providerId: "gemini",
    providerName: "Google Gemini",
    credentialName: "GEMINI_API_KEY",
    endpoint: "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions",
    upstreamModelId: "gemini-3.5-flash-lite",
    family: "Gemini",
    category: "connect",
    status: "registered",
    capabilities: Object.freeze(["chat_completions", "streaming"]),
  }),
  Object.freeze({
    id: "kimi/kimi-k3.1-pro",
    providerId: "kimi",
    providerName: "Kimi (Moonshot AI)",
    credentialName: "KIMI_API_KEY",
    endpoint: "https://api.moonshot.ai/v1/chat/completions",
    upstreamModelId: "kimi-k3.1-pro",
    family: "Kimi K3.1",
    category: "connect",
    status: "registered",
    capabilities: Object.freeze(["chat_completions", "streaming"]),
  }),
  Object.freeze({
    id: "claude/claude-sonnet-5-5",
    providerId: "claude",
    providerName: "Anthropic Claude",
    credentialName: "ANTHROPIC_API_KEY",
    endpoint: "https://api.anthropic.com/v1/messages",
    upstreamModelId: "claude-sonnet-5-5",
    family: "Claude Sonnet 5.5",
    category: "connect",
    status: "registered",
    capabilities: Object.freeze(["chat_completions", "streaming"]),
  }),
]);

/** The sole public alias exposed by the current v1 Chat Completions contract. */
export const BLOUDIA_PUBLIC_MODEL_IDS = Object.freeze(["bloudia"]);

export function isPublicModelId(modelId) {
  return typeof modelId === "string" && BLOUDIA_PUBLIC_MODEL_IDS.includes(modelId);
}

export function getRegisteredModel(modelId) {
  return BLOUDIA_EXTERNAL_MODELS.find((model) => model.id === modelId) ?? null;
}
