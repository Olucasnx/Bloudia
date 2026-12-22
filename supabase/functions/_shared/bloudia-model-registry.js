/**
 * Static source-of-truth for model integrations that exist in this checkout.
 * `registered` means an adapter is implemented in code, not that credentials are
 * configured, upstream is healthy, or the model has passed a Bloudia benchmark.
 */
import { fetchArenaModels } from "./arena-adapter.js";

export const BLOUDIA_EXTERNAL_PROVIDERS = Object.freeze([
  Object.freeze({
    providerId: "arena",
    providerName: "Arena AI",
    credentialName: "ARENA_API_KEY",
    endpoint: "https://api.arena.ai/v1",
    category: "connect",
    status: "registered",
    capabilities: Object.freeze(["chat_completions", "streaming", "model_discovery"]),
  }),
]);

export const BLOUDIA_EXTERNAL_MODELS = Object.freeze([
  Object.freeze({
    id: "nvidia/nemotron-3-ultra-550b-a55b",
    providerId: "nvidia",
    displayName: "Nemotron 3 Ultra",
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
    displayName: "Llama 3.3 70B",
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
    displayName: "Gemini 3.5 Flash-Lite",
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
    id: "anthropic/claude-sonnet-4-5",
    providerId: "claude",
    displayName: "Claude Sonnet 4.5",
    providerName: "Anthropic Claude",
    credentialName: "CLAUDE_API_KEY",
    endpoint: "https://api.anthropic.com/v1/messages",
    upstreamModelId: "claude-sonnet-4-5",
    family: "Claude",
    category: "connect",
    status: "registered",
    capabilities: Object.freeze(["chat_completions", "streaming"]),
    protocol: "anthropic-messages",
  }),
]);

/** Discover provider models through the shared registry abstraction. */
export async function discoverExternalModels(providerId, apiKey, options = {}) {
  if (providerId !== "arena") throw new TypeError("External model discovery is not implemented for this provider");
  return await fetchArenaModels(apiKey, options);
}

/** The sole public alias exposed by the current v1 Chat Completions contract. */
export const BLOUDIA_PUBLIC_MODEL_IDS = Object.freeze(["bloudia"]);

export function isPublicModelId(modelId) {
  return typeof modelId === "string" && BLOUDIA_PUBLIC_MODEL_IDS.includes(modelId);
}

export function getRegisteredModel(modelId) {
  return BLOUDIA_EXTERNAL_MODELS.find((model) => model.id === modelId) ?? null;
}
