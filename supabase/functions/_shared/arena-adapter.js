export const ARENA_BASE_URL = "https://api.arena.ai/v1";
export const ARENA_MODELS_URL = `${ARENA_BASE_URL}/models`;
export const ARENA_CHAT_COMPLETIONS_URL = `${ARENA_BASE_URL}/chat/completions`;
export const ARENA_ROUTER_MODEL_ID = "arena-auto";
export const ARENA_ROUTER_RESPONSE_MODEL_ID = "arena-router";
export const ARENA_DEFAULT_MAX_OUTPUT_TOKENS = 1024;
export const ARENA_REQUEST_TIMEOUT_MS = 15_000;
export const ARENA_STREAM_IDLE_TIMEOUT_MS = 30_000;
export const ARENA_MODEL_CATALOG_CACHE_TTL_MS = 60_000;

let arenaModelCatalogCache = null;
const MODEL_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,159}$/;

export function isArenaChatCompletionModel(model) {
  if (!model || typeof model !== "object" || Array.isArray(model)
    || typeof model.id !== "string" || !MODEL_ID_PATTERN.test(model.id)
    || model.id === ARENA_ROUTER_MODEL_ID || model.id === ARENA_ROUTER_RESPONSE_MODEL_ID) return false;

  const declaredEndpoints = Array.isArray(model.endpoints) ? model.endpoints
    : Array.isArray(model.supported_endpoints) ? model.supported_endpoints
      : null;
  if (declaredEndpoints && !declaredEndpoints.some((endpoint) => typeof endpoint === "string"
    && (endpoint.includes("chat/completions") || endpoint === "chat" || endpoint === "text-generation"))) return false;

  const taskText = [model.type, model.task, model.architecture?.modality, model.architecture?.input_modalities]
    .flatMap((value) => Array.isArray(value) ? value : [value])
    .filter((value) => typeof value === "string")
    .join(" ").toLowerCase();
  if (/\b(?:embedding|rerank|moderation|image-generation|audio-generation|speech-to-text|text-to-speech|video-generation)\b/.test(taskText)) return false;

  const outputModalities = model.output_modalities ?? model.architecture?.output_modalities;
  if (Array.isArray(outputModalities) && outputModalities.length > 0
    && !outputModalities.some((modality) => typeof modality === "string" && modality.toLowerCase() === "text")) return false;
  return true;
}

export class ArenaApiError extends Error {
  constructor({ status = 502, code = "arena_upstream_unavailable", retryAfter = null, traceId = null, name = "ArenaApiError" } = {}) {
    super(code);
    this.name = name;
    this.status = status;
    this.code = code;
    this.retryAfter = retryAfter;
    this.traceId = traceId;
  }
}

export function normalizeRetryAfter(value, nowMs = Date.now()) {
  if (typeof value !== "string" || !value.trim()) return null;
  const raw = value.trim();
  if (/^\d{1,6}$/.test(raw)) return String(Math.min(86_400, Number(raw)));
  const timestamp = Date.parse(raw);
  if (!Number.isFinite(timestamp)) return null;
  return String(Math.min(86_400, Math.max(0, Math.ceil((timestamp - nowMs) / 1000))));
}

export function classifyArenaErrorStatus(status) {
  if (status === 400 || status === 422) return "arena_request_rejected";
  if (status === 401) return "arena_authentication_failed";
  if (status === 402) return "arena_payment_required";
  if (status === 403) return "arena_access_denied";
  if (status === 404 || status === 410) return "arena_model_not_found";
  if (status === 429) return "arena_rate_limited";
  if (status === 504) return "arena_timeout";
  if (status >= 500) return "arena_upstream_unavailable";
  return "arena_request_failed";
}

function requireApiKey(apiKey) {
  if (typeof apiKey !== "string" || !/^[\x21-\x7E]{1,4096}$/.test(apiKey)) {
    throw new ArenaApiError({ status: 503, code: "arena_configuration_missing", name: "ArenaConfigurationError" });
  }
}

function withRequestTimeout(signal, timeoutMs) {
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 120_000) {
    throw new TypeError("timeoutMs must be an integer from 1 to 120000");
  }
  const controller = new AbortController();
  let timedOut = false;
  const abortFromRequest = () => controller.abort(signal?.reason);
  if (signal?.aborted) abortFromRequest();
  else signal?.addEventListener("abort", abortFromRequest, { once: true });
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort(new DOMException("Arena request timed out", "TimeoutError"));
  }, timeoutMs);
  return {
    signal: controller.signal,
    timedOut: () => timedOut,
    dispose() {
      clearTimeout(timer);
      signal?.removeEventListener("abort", abortFromRequest);
    },
  };
}

function responseError(response) {
  const trace = response.headers.get("x-arena-trace-id") ?? "";
  return new ArenaApiError({
    status: response.status,
    code: classifyArenaErrorStatus(response.status),
    retryAfter: normalizeRetryAfter(response.headers.get("retry-after")),
    traceId: /^[A-Za-z0-9_-]{1,100}$/.test(trace) ? trace : null,
  });
}

async function arenaFetch(url, apiKey, { method = "GET", body, signal, timeoutMs = ARENA_REQUEST_TIMEOUT_MS, fetchImpl = globalThis.fetch } = {}) {
  requireApiKey(apiKey);
  const timeout = withRequestTimeout(signal, timeoutMs);
  try {
    const response = await fetchImpl(url, {
      method,
      headers: {
        Authorization: `Bearer ${apiKey}`,
        Accept: method === "GET" ? "application/json" : "text/event-stream, application/json",
        ...(body === undefined ? {} : { "Content-Type": "application/json" }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal: timeout.signal,
    });
    if (!response.ok) {
      try { void response.body?.cancel().catch(() => {}); } catch { /* discard upstream error body */ }
      throw responseError(response);
    }
    return response;
  } catch (error) {
    if (error instanceof ArenaApiError) throw error;
    if (signal?.aborted) throw new DOMException("Request cancelled", "AbortError");
    if (timeout.timedOut()) throw new ArenaApiError({ status: 504, code: "arena_timeout" });
    throw new ArenaApiError({ status: 502, code: "arena_upstream_unavailable" });
  } finally {
    timeout.dispose();
  }
}

async function readJsonBody(response, maxBytes = 2_000_000, timeoutMs = ARENA_REQUEST_TIMEOUT_MS, signal) {
  if (!response.body) throw new ArenaApiError({ status: 502, code: "arena_invalid_response" });
  if (signal?.aborted) throw new DOMException("Request cancelled", "AbortError");
  const reader = response.body.getReader();
  const chunks = [];
  const deadline = Date.now() + timeoutMs;
  let abortListener;
  const abortPromise = signal ? new Promise((_, reject) => {
    abortListener = () => reject(new DOMException("Request cancelled", "AbortError"));
    signal.addEventListener("abort", abortListener, { once: true });
  }) : null;
  let total = 0;
  try {
    while (true) {
      const remainingMs = deadline - Date.now();
      if (remainingMs <= 0) {
        void reader.cancel().catch(() => {});
        throw new ArenaApiError({ status: 504, code: "arena_timeout" });
      }
      let timer;
      let item;
      try {
        const reads = [
          reader.read(),
          new Promise((_, reject) => { timer = setTimeout(() => reject(new DOMException("Arena response timed out", "TimeoutError")), remainingMs); }),
        ];
        if (abortPromise) reads.push(abortPromise);
        item = await Promise.race(reads);
      } catch (error) {
        void reader.cancel().catch(() => {});
        if (error?.name === "TimeoutError") throw new ArenaApiError({ status: 504, code: "arena_timeout" });
        if (error?.name === "AbortError") throw error;
        throw new ArenaApiError({ status: 502, code: "arena_upstream_unavailable" });
      } finally { clearTimeout(timer); }
      if (item.done) break;
      total += item.value.byteLength;
      if (total > maxBytes) {
        try { await reader.cancel(); } catch { /* oversized upstream response */ }
        throw new ArenaApiError({ status: 502, code: "arena_invalid_response" });
      }
      chunks.push(item.value);
    }
  } finally {
    if (abortListener) signal.removeEventListener("abort", abortListener);
    try { reader.releaseLock(); } catch { /* an aborted read can remain pending until fetch closes */ }
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  try { return JSON.parse(new TextDecoder().decode(bytes)); }
  catch { throw new ArenaApiError({ status: 502, code: "arena_invalid_response" }); }
}

async function apiKeyFingerprint(apiKey) {
  try {
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(apiKey));
    return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
  } catch { return null; }
}

export async function fetchArenaModels(apiKey, options = {}) {
  const { cache = true, cacheTtlMs = ARENA_MODEL_CATALOG_CACHE_TTL_MS, ...requestOptions } = options;
  if (typeof cache !== "boolean") throw new TypeError("cache must be boolean");
  if (!Number.isSafeInteger(cacheTtlMs) || cacheTtlMs < 0 || cacheTtlMs > 3_600_000) throw new TypeError("cacheTtlMs must be between 0 and 3600000");
  requireApiKey(apiKey);
  if (requestOptions.signal?.aborted) throw new DOMException("Request cancelled", "AbortError");
  const fingerprint = cache && cacheTtlMs > 0 ? await apiKeyFingerprint(apiKey) : null;
  if (fingerprint && arenaModelCatalogCache?.fingerprint === fingerprint && arenaModelCatalogCache.expiresAt > Date.now()) {
    return JSON.parse(JSON.stringify(arenaModelCatalogCache.payload));
  }
  const response = await arenaFetch(ARENA_MODELS_URL, apiKey, requestOptions);
  const payload = await readJsonBody(response, 2_000_000, requestOptions.timeoutMs ?? ARENA_REQUEST_TIMEOUT_MS, requestOptions.signal);
  if (!payload || typeof payload !== "object" || Array.isArray(payload) || !Array.isArray(payload.data)) {
    throw new ArenaApiError({ status: 502, code: "arena_invalid_response" });
  }
  const ids = new Set();
  for (const model of payload.data) {
    if (!model || typeof model !== "object" || Array.isArray(model)
      || typeof model.id !== "string" || !MODEL_ID_PATTERN.test(model.id) || ids.has(model.id)) {
      throw new ArenaApiError({ status: 502, code: "arena_invalid_response" });
    }
    ids.add(model.id);
  }
  if (fingerprint) arenaModelCatalogCache = { fingerprint, payload: JSON.parse(JSON.stringify(payload)), expiresAt: Date.now() + cacheTtlMs };
  return payload;
}

/**
 * @param {{
 *   apiKey: string,
 *   model: string,
 *   messages: Array<{ role: string, content: string }>,
 *   temperature?: number,
 *   topP?: number,
 *   maxOutputTokens?: number,
 *   stop?: string | string[],
 *   signal?: AbortSignal,
 *   timeoutMs?: number,
 *   fetchImpl?: typeof fetch
 * }} options
 */
export async function fetchArenaChatCompletion({
  apiKey,
  model,
  messages,
  temperature,
  topP,
  maxOutputTokens,
  stop,
  signal,
  timeoutMs = ARENA_REQUEST_TIMEOUT_MS,
  fetchImpl = globalThis.fetch,
} = {}) {
  if (typeof model !== "string" || !MODEL_ID_PATTERN.test(model) || model === ARENA_ROUTER_RESPONSE_MODEL_ID) {
    throw new ArenaApiError({ status: 400, code: "arena_model_id_invalid", name: "ArenaRequestError" });
  }
  if (!Array.isArray(messages) || messages.length === 0 || messages.length > 80
    || messages.some((message) => !message || typeof message !== "object"
      || !["system", "user", "assistant"].includes(message.role)
      || typeof message.content !== "string")) {
    throw new ArenaApiError({ status: 400, code: "arena_messages_invalid", name: "ArenaRequestError" });
  }
  const tokenLimit = maxOutputTokens ?? ARENA_DEFAULT_MAX_OUTPUT_TOKENS;
  if (!Number.isSafeInteger(tokenLimit) || tokenLimit < 1 || tokenLimit > 16_384) {
    throw new ArenaApiError({ status: 400, code: "arena_max_output_tokens_invalid", name: "ArenaRequestError" });
  }
  if (temperature !== undefined && (typeof temperature !== "number" || !Number.isFinite(temperature) || temperature < 0 || temperature > 2)) {
    throw new ArenaApiError({ status: 400, code: "arena_temperature_invalid", name: "ArenaRequestError" });
  }
  if (topP !== undefined && (typeof topP !== "number" || !Number.isFinite(topP) || topP < 0 || topP > 1)) {
    throw new ArenaApiError({ status: 400, code: "arena_top_p_invalid", name: "ArenaRequestError" });
  }
  const stopSequences = stop === undefined ? undefined : Array.isArray(stop) ? stop : [stop];
  if (stopSequences && (stopSequences.length === 0 || stopSequences.length > 8
    || stopSequences.some((item) => typeof item !== "string" || item.length > 128))) {
    throw new ArenaApiError({ status: 400, code: "arena_stop_invalid", name: "ArenaRequestError" });
  }
  const requestBody = {
    model,
    messages,
    stream: true,
    max_tokens: tokenLimit,
    ...(temperature === undefined ? {} : { temperature }),
    ...(topP === undefined ? {} : { top_p: topP }),
    ...(stopSequences === undefined ? {} : { stop: stopSequences }),
  };
  const response = await arenaFetch(ARENA_CHAT_COMPLETIONS_URL, apiKey, {
    method: "POST",
    body: requestBody,
    signal,
    timeoutMs,
    fetchImpl,
  });
  const contentType = response.headers.get("content-type")?.toLowerCase() ?? "";
  if (!response.body || (!contentType.includes("text/event-stream") && !contentType.includes("application/json"))) {
    try { void response.body?.cancel().catch(() => {}); } catch { /* discard malformed body */ }
    throw new ArenaApiError({ status: 502, code: "arena_invalid_response" });
  }
  let jsonPayload = null;
  if (contentType.includes("application/json")) {
    jsonPayload = await readJsonBody(response, 2_000_000, timeoutMs, signal);
    if (!jsonPayload || typeof jsonPayload !== "object" || Array.isArray(jsonPayload) || !Array.isArray(jsonPayload.choices)) {
      throw new ArenaApiError({ status: 502, code: "arena_invalid_response" });
    }
  }
  const upstreamRoutingMode = response.headers.get("x-arena-routing-mode");
  const upstreamModel = jsonPayload && typeof jsonPayload.model === "string" ? jsonPayload.model : "";
  const routingMode = upstreamRoutingMode === "router" || model === ARENA_ROUTER_MODEL_ID || upstreamModel === ARENA_ROUTER_RESPONSE_MODEL_ID ? "router" : "direct";
  return { response, jsonPayload, requestedModel: model, routingMode };
}
