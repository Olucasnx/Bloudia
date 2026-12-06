export function isAssistantConfigured(configuredProviders) {
  if (!configuredProviders || typeof configuredProviders !== "object") return false;
  const groq = configuredProviders.groq;
  const groqAvailable = groq && typeof groq === "object"
    ? Object.values(groq).some(Boolean)
    : Boolean(groq);
  return Boolean(configuredProviders.gemini) || groqAvailable;
}
