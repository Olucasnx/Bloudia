export function isAssistantConfigured(configuredProviders) {
  if (!configuredProviders || typeof configuredProviders !== "object") return false;
  const groq = configuredProviders.groq;
  const groqAvailable = groq && typeof groq === "object"
    ? Object.values(groq).some(Boolean)
    : Boolean(groq);
  const custom = configuredProviders.custom;
  const customAvailable = custom && typeof custom === "object"
    ? Object.values(custom).some(Boolean)
    : Boolean(custom);
  return Boolean(configuredProviders.gemini) || groqAvailable || customAvailable;
}
