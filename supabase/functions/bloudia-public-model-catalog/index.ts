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
  return {
    id,
    name: typeof model.name === "string" && model.name.trim() ? model.name.trim().slice(0, 120) : id,
    mediaType: expectedType,
    inputModes,
    requiresTopup: model.requires_topup === true,
    availability,
    inputSchema: schema,
    required: Array.isArray(schema?.required) ? schema.required.filter((field: unknown) => typeof field === "string").slice(0, 40) : [],
  };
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

async function loadCatalog(apiKey: string): Promise<Record<string, unknown>> {
  const [image, video] = await Promise.allSettled([
    fetchMediaModels(apiKey, "image"),
    fetchMediaModels(apiKey, "video"),
  ]);
  return {
    imageModels: image.status === "fulfilled" ? image.value : [],
    videoModels: video.status === "fulfilled" ? video.value : [],
    catalogStatus: {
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

  const apiKey = Deno.env.get("BEAT_API_KEY")?.trim() || Deno.env.get("BEATAPI_API_KEY")?.trim() || "";
  if (!/^[\x21-\x7E]{1,4096}$/.test(apiKey)) {
    return jsonResponse({ error: { code: "BEATAPI_CONFIGURATION_MISSING", message: "O catálogo não está configurado neste ambiente." } }, 503);
  }

  if (catalogCache && catalogCache.expiresAt > Date.now()) return jsonResponse(catalogCache.payload);
  if (!pendingCatalog) pendingCatalog = loadCatalog(apiKey).finally(() => { pendingCatalog = null; });
  try {
    const payload = await pendingCatalog;
    catalogCache = { payload, expiresAt: Date.now() + CACHE_TTL_MS };
    return jsonResponse(payload);
  } catch {
    return jsonResponse({ error: { code: "BEATAPI_CATALOG_UNAVAILABLE", message: "Não foi possível carregar os catálogos da BeatAPI." } }, 502);
  }
});
