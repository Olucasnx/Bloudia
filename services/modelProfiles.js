export const DEFAULT_PROFILE_ID = "profile-auto";

export const DEFAULT_PROFILE = Object.freeze({
  id: DEFAULT_PROFILE_ID,
  name: "Bloudia Auto",
  routeId: "auto",
  systemPrompt: "",
  temperature: 0.7,
  maxTokens: 4096,
  builtIn: true,
});

function clampNumber(value, minimum, maximum, fallback) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(maximum, Math.max(minimum, parsed));
}

function safeId(value) {
  const id = String(value ?? "");
  return /^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$/.test(id) ? id : "";
}

function normalizeCustomProfile(profile, defaults) {
  if (!profile || typeof profile !== "object") return null;
  const id = safeId(profile.id);
  const name = String(profile.name ?? "").trim().slice(0, 48);
  const routeId = String(profile.routeId ?? "");
  if (!id || id === DEFAULT_PROFILE_ID || !name || !/^[a-z0-9][a-z0-9_-]{0,47}$/.test(routeId)) return null;

  return {
    id,
    name,
    routeId,
    systemPrompt: String(profile.systemPrompt ?? "").slice(0, 10000),
    temperature: clampNumber(profile.temperature, 0, 2, defaults.temperature),
    maxTokens: Math.round(clampNumber(profile.maxTokens, 128, 8192, defaults.maxTokens)),
    builtIn: false,
  };
}

export function normalizeProfiles(value, defaults = {}) {
  const base = {
    temperature: clampNumber(defaults.temperature, 0, 2, DEFAULT_PROFILE.temperature),
    maxTokens: Math.round(clampNumber(defaults.maxTokens, 128, 8192, DEFAULT_PROFILE.maxTokens)),
  };
  const seen = new Set([DEFAULT_PROFILE_ID]);
  const customProfiles = [];
  for (const profile of Array.isArray(value) ? value : []) {
    const normalized = normalizeCustomProfile(profile, base);
    if (!normalized || seen.has(normalized.id)) continue;
    seen.add(normalized.id);
    customProfiles.push(normalized);
    if (customProfiles.length >= 12) break;
  }
  return [
    { ...DEFAULT_PROFILE, temperature: base.temperature, maxTokens: base.maxTokens },
    ...customProfiles,
  ];
}

export function getActiveProfile(settings) {
  const profiles = Array.isArray(settings?.profiles) ? settings.profiles : [];
  return profiles.find((profile) => profile.id === settings?.selectedProfileId)
    ?? profiles.find((profile) => profile.id === DEFAULT_PROFILE_ID)
    ?? { ...DEFAULT_PROFILE };
}

export function getAvailableProfiles(profiles, catalog) {
  const modelMap = new Map((Array.isArray(catalog) ? catalog : []).map((model) => [model.id, model]));
  return (Array.isArray(profiles) ? profiles : []).map((profile) => {
    const model = modelMap.get(profile.routeId);
    return { ...profile, model, available: Boolean(model?.configured) };
  });
}
