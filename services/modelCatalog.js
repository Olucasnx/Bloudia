const FALLBACK_CATALOG = [
  {
    id: "auto",
    name: "Bloudia Auto",
    provider: "Bloudia",
    modelId: "auto",
    endpointId: "bloudia-api",
    endpointLabel: "Gateway próprio",
    configured: false,
  },
  {
    id: "gemini",
    name: "Gemini 3.5 Flash-Lite",
    provider: "Google Gemini",
    modelId: "gemini-3.5-flash-lite",
    endpointId: "bloudia-api",
    endpointLabel: "Bloudia API",
    configured: false,
  },
  {
    id: "groq",
    name: "GPT-OSS 120B",
    provider: "Groq",
    modelId: "openai/gpt-oss-120b",
    endpointId: "bloudia-api",
    endpointLabel: "Bloudia API",
    configured: false,
  },
];

function isValidId(value) {
  return typeof value === "string" && /^[a-z0-9][a-z0-9_-]{0,47}$/.test(value);
}

function normalizeEntry(entry) {
  if (!entry || typeof entry !== "object" || !isValidId(entry.id)) return null;
  const name = String(entry.name ?? "").trim().slice(0, 80);
  if (!name) return null;
  return {
    id: entry.id,
    name,
    provider: String(entry.provider ?? "").trim().slice(0, 60),
    modelId: String(entry.modelId ?? "").trim().slice(0, 160),
    endpointId: String(entry.endpointId ?? "bloudia-api").trim().slice(0, 48),
    endpointLabel: String(entry.endpointLabel ?? "Bloudia API").trim().slice(0, 80),
    configured: Boolean(entry.configured),
  };
}

export function normalizeModelCatalog(entries, configuredProviders = {}) {
  const customProviders = configuredProviders.custom && typeof configuredProviders.custom === "object"
    ? configuredProviders.custom
    : {};
  const availableEntries = Array.isArray(entries) && entries.length > 0
    ? entries.map(normalizeEntry).filter(Boolean)
    : FALLBACK_CATALOG.map((entry) => ({
      ...entry,
      configured: entry.id === "auto"
        ? Boolean(configuredProviders.gemini || configuredProviders.groq || Object.values(customProviders).some(Boolean))
        : (entry.id in customProviders
          ? Boolean(customProviders[entry.id])
          : Boolean(configuredProviders[entry.id])),
    }));

  const deduplicated = new Map();
  for (const entry of availableEntries) deduplicated.set(entry.id, entry);

  const auto = deduplicated.get("auto") ?? {
    ...FALLBACK_CATALOG[0],
    configured: [...deduplicated.values()].some((entry) => entry.id !== "auto" && entry.configured),
  };
  auto.configured = auto.configured || [...deduplicated.values()].some((entry) => entry.id !== "auto" && entry.configured);
  return [auto, ...[...deduplicated.values()].filter((entry) => entry.id !== "auto")];
}

export function getModelById(catalog, id) {
  return (Array.isArray(catalog) ? catalog : []).find((entry) => entry.id === id) ?? null;
}

export function isModelAvailable(catalog, id) {
  return Boolean(getModelById(catalog, id)?.configured);
}
