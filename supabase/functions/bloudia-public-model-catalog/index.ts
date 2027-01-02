const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  "Access-Control-Max-Age": "86400",
  "Cache-Control": "public, max-age=300, stale-while-revalidate=300",
};
const CACHE_TTL_MS = 5 * 60_000;
const MODEL_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,159}$/;
let catalogCache: { payload: Record<string, unknown>; expiresAt: number } | null = null;
let pendingCatalog: Promise<Record<string, unknown>> | null = null;

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { ...CORS_HEADERS, "Content-Type": "application/json; charset=utf-8" },
  });
}

function sanitizeSchema(value: unknown, depth = 0): unknown {
  if (depth > 10) return undefined;
  if (value === null || typeof value === "boolean" || (typeof value === "number" && Number.isFinite(value))) return value;
  if (typeof value === "string") return value.slice(0, 1200);
  if (Array.isArray(value)) return value.slice(0, 80).map((entry) => sanitizeSchema(entry, depth + 1)).filter((entry) => entry !== undefined);
  if (!value || typeof value !== "object") return undefined;
  const result: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(value).slice(0, 120)) {
    if (!/^[A-Za-z0-9_.-]{1,80}$/.test(key)) continue;
    const normalized = sanitizeSchema(entry, depth + 1);
    if (normalized !== undefined) result[key] = normalized;
  }
  return result;
}

function normalizeMediaModel(model: any, expectedType: "image" | "video") {
  const id = typeof model?.id === "string" ? model.id.trim() : "";
  if (!MODEL_ID_PATTERN.test(id) || String(model?.media_type ?? "").toLowerCase() !== expectedType) return null;
  const inputSchema = model.input_schema && typeof model.input_schema === "object" && !Array.isArray(model.input_schema)
    ? sanitizeSchema(model.input_schema) as Record<string, any>
    : null;
  const schema = inputSchema && JSON.stringify(inputSchema).length <= 80_000 ? inputSchema : null;
  const inputModes = Array.isArray(model.input_modes)
    ? [...new Set(model.input_modes.filter((mode: unknown) => ["text", "image", "frames", "reference"].includes(String(mode))))].slice(0, 8)
    : [];
  const availability = typeof model.availability === "string" ? model.availability.slice(0, 80)
    : typeof model.availability?.status === "string" ? model.availability.status.slice(0, 80) : "available";
  const providerValue = model.provider ?? model.provider_name ?? model.owned_by;
  const providerName = typeof providerValue === "string" && providerValue.trim() ? providerValue.trim().slice(0, 80) : "Empresa do modelo";
  return {
    id,
    name: typeof model.name === "string" && model.name.trim() ? model.name.trim().slice(0, 120) : id,
    providerName,
    mediaType: expectedType,
    inputModes,
    requiresTopup: model.requires_topup === true,
    availability,
    inputSchema: schema,
    required: Array.isArray(schema?.required) ? schema.required.filter((field: unknown) => typeof field === "string").slice(0, 40) : [],
  };
}

async function fetchChatModels(apiKey: string, providerId: "nightrouter" | "beatapi"): Promise<unknown[]> {
  const url = providerId === "nightrouter"
    ? "https://api.nightrouter.ai/v1/models"
    : "https://direct.beatapi.io/v1/models";
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 20_000);
  try {
    const response = await fetch(url, {
      method: "GET",
      headers: { Authorization: `Bearer ${apiKey}`, Accept: "application/json" },
      signal: controller.signal,
    });
    if (!response.ok) throw new Error(`${providerId}_upstream_unavailable`);
    const text = await response.text();
    if (text.length > 2_000_000) throw new Error(`${providerId}_response_too_large`);
    let payload: any;
    try { payload = JSON.parse(text); } catch { throw new Error(`${providerId}_invalid_response`); }
    const rawModels = Array.isArray(payload?.data) ? payload.data : [];
    const unique = new Map<string, Record<string, unknown>>();
    for (const raw of rawModels) {
      const id = typeof raw?.id === "string" ? raw.id.trim() : "";
      if (!MODEL_ID_PATTERN.test(id) || unique.has(id)) continue;
      if (providerId === "nightrouter" && Array.isArray(raw.endpoints)
        && !raw.endpoints.some((endpoint: unknown) => typeof endpoint === "string"
          && (endpoint === "/v1/chat/completions" || endpoint.endsWith("/chat/completions")))) continue;
      const displayName = typeof raw.name === "string" && raw.name.trim() ? raw.name.trim().slice(0, 160) : id;
      const rawOwner = providerId === "nightrouter" ? raw.owned_by : raw.provider;
      const owner = typeof rawOwner === "string" && rawOwner.trim() ? rawOwner.trim().slice(0, 80) : "";
      unique.set(id, {
        id,
        displayName,
        providerId,
        providerName: owner || "Empresa do modelo",
        description: typeof raw.description === "string" && raw.description.trim()
          ? raw.description.trim().slice(0, 180)
          : "Modelo de conversa e criação disponível",
      });
      if (unique.size >= 500) break;
    }
    if (!unique.size) throw new Error(`${providerId}_catalog_empty`);
    return [...unique.values()];
  } finally {
    clearTimeout(timer);
  }
}

async function fetchMediaModels(apiKey: string, mediaType: "image" | "video"): Promise<unknown[]> {
  const url = new URL("https://api.beatapi.io/v1/media/models");
  url.searchParams.set("media_type", mediaType);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 20_000);
  try {
    const response = await fetch(url, {
      method: "GET",
      headers: { Authorization: `Bearer ${apiKey}`, Accept: "application/json" },
      signal: controller.signal,
    });
    if (!response.ok) throw new Error(response.status === 401 || response.status === 403 ? "beatapi_auth_failed" : "beatapi_upstream_unavailable");
    const text = await response.text();
    if (text.length > 4_000_000) throw new Error("beatapi_response_too_large");
    let payload: any;
    try { payload = JSON.parse(text); } catch { throw new Error("beatapi_invalid_response"); }
    const rawModels = Array.isArray(payload?.data?.data) ? payload.data.data : Array.isArray(payload?.data) ? payload.data : [];
    const unique = new Map<string, NonNullable<ReturnType<typeof normalizeMediaModel>>>();
    for (const raw of rawModels) {
      const model = normalizeMediaModel(raw, mediaType);
      if (model && !unique.has(model.id)) unique.set(model.id, model);
      if (unique.size >= 250) break;
    }
    return [...unique.values()];
  } finally {
    clearTimeout(timer);
  }
}

function errorCode(error: unknown): string {
  const code = error instanceof Error ? error.message : "";
  return /^[a-z0-9_]{3,64}$/.test(code) ? code : "catalog_unavailable";
}

async function loadCatalog(keys: { beatApi: string; nightRouter: string }): Promise<Record<string, unknown>> {
  const [image, video, nightRouterChat, beatApiChat] = await Promise.allSettled([
    keys.beatApi ? fetchMediaModels(keys.beatApi, "image") : Promise.reject(new Error("not_configured")),
    keys.beatApi ? fetchMediaModels(keys.beatApi, "video") : Promise.reject(new Error("not_configured")),
    keys.nightRouter ? fetchChatModels(keys.nightRouter, "nightrouter") : Promise.reject(new Error("not_configured")),
    keys.beatApi ? fetchChatModels(keys.beatApi, "beatapi") : Promise.reject(new Error("not_configured")),
  ]);
  const chatModels = [
    ...(nightRouterChat.status === "fulfilled" ? nightRouterChat.value : []),
    ...(beatApiChat.status === "fulfilled" ? beatApiChat.value : []),
  ];
  return {
    chatModels,
    imageModels: image.status === "fulfilled" ? image.value : [],
    videoModels: video.status === "fulfilled" ? video.value : [],
    catalogStatus: {
      chat: {
        nightrouter: nightRouterChat.status === "fulfilled" ? "available" : errorCode(nightRouterChat.reason),
        beatapi: beatApiChat.status === "fulfilled" ? "available" : errorCode(beatApiChat.reason),
      },
      image: image.status === "fulfilled" ? "available" : errorCode(image.reason),
      video: video.status === "fulfilled" ? "available" : errorCode(video.reason),
    },
    fetchedAt: new Date().toISOString(),
  };
}

Deno.serve(async (request: Request): Promise<Response> => {
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS_HEADERS });
  if (request.method !== "GET") {
    return jsonResponse({ error: { code: "METHOD_NOT_ALLOWED", message: "Use GET." } }, 405);
  }

  const beatApiKey = Deno.env.get("BEAT_API_KEY")?.trim() || Deno.env.get("BEATAPI_API_KEY")?.trim() || "";
  const nightRouterKey = Deno.env.get("BLOUDIA_API_KEY")?.trim() || "";
  const validKey = (value: string) => /^[\x21-\x7E]{1,4096}$/.test(value);
  const keys = {
    beatApi: validKey(beatApiKey) ? beatApiKey : "",
    nightRouter: validKey(nightRouterKey) ? nightRouterKey : "",
  };
  if (!keys.beatApi && !keys.nightRouter) {
    return jsonResponse({ error: { code: "MODEL_CATALOG_CONFIGURATION_MISSING", message: "Os catálogos de modelos não estão configurados neste ambiente." } }, 503);
  }

  if (catalogCache && catalogCache.expiresAt > Date.now()) return jsonResponse(catalogCache.payload);
  if (!pendingCatalog) pendingCatalog = loadCatalog(keys).finally(() => { pendingCatalog = null; });
  try {
    const payload = await pendingCatalog;
    catalogCache = { payload, expiresAt: Date.now() + CACHE_TTL_MS };
    return jsonResponse(payload);
  } catch {
    return jsonResponse({ error: { code: "MODEL_CATALOG_UNAVAILABLE", message: "Não foi possível carregar os catálogos de modelos." } }, 502);
  }
});
