export const CHAT_PROVIDER_IDS = Object.freeze(["gemini", "groq"]);
export const GROQ_KEY_REFS = Object.freeze(Array.from({ length: 10 }, (_item, index) => `key_groq_${index + 1}`));

export function getAvailableChatModels(models, configuredProviders = null) {
  return (Array.isArray(models) ? models : [])
    .filter((model) => model?.enabled && CHAT_PROVIDER_IDS.includes(model.provider))
    .filter((model) => {
      if (configuredProviders === null || configuredProviders === undefined) return true;
      if (model.provider === "groq") {
        const groqStatus = configuredProviders.groq;
        return typeof groqStatus === "object" && groqStatus !== null
          ? Object.values(groqStatus).some(Boolean)
          : Boolean(groqStatus);
      }
      return Boolean(configuredProviders[model.provider]);
    });
}

export const PROVIDER_DEFINITIONS = Object.freeze({
  openai: { label: "OpenAI", keyRef: "key_openai", keyRefs: ["key_openai"], mark: "OAI" },
  gemini: { label: "Google Gemini", keyRef: "key_gemini", keyRefs: ["key_gemini"], mark: "G" },
  anthropic: { label: "Anthropic", keyRef: "key_anthropic", keyRefs: ["key_anthropic"], mark: "A" },
  openrouter: { label: "OpenRouter", keyRef: "key_openrouter", keyRefs: ["key_openrouter"], mark: "OR" },
  groq: { label: "Groq", keyRef: GROQ_KEY_REFS[0], keyRefs: GROQ_KEY_REFS, mark: "GQ" },
});

// Catálogo inicial solicitado. Os identificadores e endpoints podem ser
// ajustados no painel de modelos conforme a disponibilidade da sua conta.
export const INITIAL_REGISTRY = {
  providerKeys: {
    key_openai: "",
    key_gemini: "",
    key_anthropic: "",
    key_openrouter: "",
    key_groq_1: "",
    key_groq_2: "",
    key_groq_3: "",
    key_groq_4: "",
    key_groq_5: "",
    key_groq_6: "",
    key_groq_7: "",
    key_groq_8: "",
    key_groq_9: "",
    key_groq_10: "",
  },
  defaultModelId: "gemini-4-carbon",
  models: [
    {
      id: "openai-gpt62-sol",
      name: "GPT-6.2 Sol",
      provider: "openai",
      modelId: "gpt-6.2-sol",
      endpoint: "https://api.openai.com/v1/chat/completions",
      apiKeyRef: "key_openai",
      badge: "Equilibrado",
      systemPrompt: "Você é um assistente direto, claro e organizado.",
      temperature: 0.7,
      maxTokens: 4096,
      supportsStream: true,
      enabled: true,
    },
    {
      id: "gemini-4-carbon",
      name: "Gemini 4 Carbon",
      provider: "gemini",
      modelId: "gemini-4-carbon",
      endpoint: "https://generativelanguage.googleapis.com/v1beta/models/gemini-4-carbon:streamGenerateContent?alt=sse",
      apiKeyRef: "key_gemini",
      badge: "Raciocínio",
      systemPrompt: "Responda com precisão técnica e boa estrutura.",
      temperature: 0.7,
      maxTokens: 8192,
      supportsStream: true,
      enabled: true,
    },
    {
      id: "anthropic-claude-main",
      name: "Claude (Anthropic)",
      provider: "anthropic",
      modelId: "claude-sonnet-4-5",
      endpoint: "https://api.anthropic.com/v1/messages",
      apiKeyRef: "key_anthropic",
      badge: "Editorial",
      systemPrompt: "Seja objetivo, didático e bem estruturado.",
      temperature: 0.7,
      maxTokens: 4096,
      supportsStream: true,
      enabled: true,
    },
    {
      id: "openrouter-multi",
      name: "OpenRouter Hub",
      provider: "openrouter",
      modelId: "openrouter/auto",
      endpoint: "https://openrouter.ai/api/v1/chat/completions",
      apiKeyRef: "key_openrouter",
      badge: "Multi-API",
      systemPrompt: "Responda de forma clara e útil.",
      temperature: 0.7,
      maxTokens: 4096,
      supportsStream: true,
      enabled: true,
    },
    {
      id: "groq-llama-3-3",
      name: "Llama 3.3 70B (Groq)",
      provider: "groq",
      modelId: "llama-3.3-70b-versatile",
      endpoint: "https://api.groq.com/openai/v1/chat/completions",
      apiKeyRef: "key_groq_1",
      badge: "Rápido",
      systemPrompt: "Responda de forma clara, direta e bem estruturada.",
      temperature: 0.7,
      maxTokens: 4096,
      supportsStream: true,
      enabled: true,
    },
  ],
};

export function getInitialRegistry() {
  return JSON.parse(JSON.stringify(INITIAL_REGISTRY));
}

export function getProviderKeyRef(provider) {
  return PROVIDER_DEFINITIONS[provider]?.keyRef ?? null;
}
