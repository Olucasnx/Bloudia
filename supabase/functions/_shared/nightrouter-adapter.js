export const NIGHTROUTER_BASE_URL = "https://api.nightrouter.ai/v1";
export const NIGHTROUTER_MODELS_URL = `${NIGHTROUTER_BASE_URL}/models`;
export const NIGHTROUTER_CHAT_COMPLETIONS_URL = `${NIGHTROUTER_BASE_URL}/chat/completions`;
export const NIGHTROUTER_REQUEST_TIMEOUT_MS = 15_000;
export const NIGHTROUTER_MODEL_CATALOG_CACHE_TTL_MS = 60_000;
const MODEL_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,159}$/;
let modelCatalogCache = null;

export class NightRouterApiError extends Error {
  constructor({ status = 502, code = "nightrouter_upstream_unavailable", retryAfter = null } = {}) {
    super(code);
    this.name = "NightRouterApiError";
    this.status = status;
    this.code = code;
    this.retryAfter = retryAfter;
  }
}

function validateApiKey(apiKey) {
  if (typeof apiKey !== "string" || !/^[\x21-\x7E]{1,4096}$/.test(apiKey)) {
    throw new NightRouterApiError({ status: 503, code: "nightrouter_configuration_missing" });
  }
}

function normalizeRetryAfter(value) {
  if (typeof value !== "string" || !/^\d{1,6}$/.test(value.trim())) return null;
  return String(Math.min(86_400, Number(value.trim())));
}

function classifyStatus(status) {
  if (status === 400 || status === 422) return "nightrouter_request_rejected";
  if (status === 401 || status === 403) return "nightrouter_authentication_failed";
  if (status === 402) return "nightrouter_payment_required";
  if (status === 404 || status === 410) return "nightrouter_model_not_found";
  if (status === 429) return "nightrouter_rate_limited";
  if (status === 504) return "nightrouter_timeout";
  if (status >= 500) return "nightrouter_upstream_unavailable";
  return "nightrouter_request_failed";
}

function timedSignal(signal, timeoutMs) {
  const controller = new AbortController();
  let timedOut = false;
  const abort = () => controller.abort(signal?.reason);
  if (signal?.aborted) abort();
  else signal?.addEventListener("abort", abort, { once: true });
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort(new DOMException("NightRouter request timed out", "TimeoutError"));
  }, timeoutMs);
  return {
    signal: controller.signal,
    timedOut: () => timedOut,
    dispose() {
      clearTimeout(timer);
      signal?.removeEventListener("abort", abort);
    },
  };
}

async function request(apiKey, url, { method = "GET", body, signal, timeoutMs = NIGHTROUTER_REQUEST_TIMEOUT_MS, fetchImpl = globalThis.fetch } = {}) {
  validateApiKey(apiKey);
  const timeout = timedSignal(signal, timeoutMs);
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
      const retryAfter = normalizeRetryAfter(response.headers.get("retry-after"));
      try { void response.body?.cancel().catch(() => {}); } catch { /* discard provider error body */ }
      throw new NightRouterApiError({ status: response.status, code: classifyStatus(response.status), retryAfter });
    }
    return response;
  } catch (error) {
    if (error instanceof NightRouterApiError) throw error;
    if (signal?.aborted) throw new DOMException("Request cancelled", "AbortError");
    if (timeout.timedOut()) throw new NightRouterApiError({ status: 504, code: "nightrouter_timeout" });
    throw new NightRouterApiError({ status: 502, code: "nightrouter_upstream_unavailable" });
  } finally {
    timeout.dispose();
  }
}

async function readJson(response, maxBytes = 2_000_000, signal, timeoutMs = NIGHTROUTER_REQUEST_TIMEOUT_MS) {
  if (!response.body) throw new NightRouterApiError({ status: 502, code: "nightrouter_invalid_response" });
  if (signal?.aborted) throw new DOMException("Request cancelled", "AbortError");
  const reader = response.body.getReader();
  const chunks = [];
  const deadline = Date.now() + timeoutMs;
  let total = 0;
  let abortListener;
  const abortPromise = signal ? new Promise((_, reject) => {
    abortListener = () => reject(new DOMException("Request cancelled", "AbortError"));
    signal.addEventListener("abort", abortListener, { once: true });
  }) : null;
  try {
    while (true) {
      const remainingMs = deadline - Date.now();
      if (remainingMs <= 0) {
        void reader.cancel().catch(() => {});
        throw new NightRouterApiError({ status: 504, code: "nightrouter_timeout" });
      }
      let timer;
      let item;
      try {
        const reads = [
          reader.read(),
          new Promise((_, reject) => { timer = setTimeout(() => reject(new DOMException("NightRouter response timed out", "TimeoutError")), remainingMs); }),
        ];
        if (abortPromise) reads.push(abortPromise);
        item = await Promise.race(reads);
      } catch (error) {
        void reader.cancel().catch(() => {});
        if (error?.name === "TimeoutError") throw new NightRouterApiError({ status: 504, code: "nightrouter_timeout" });
        if (error?.name === "AbortError") throw error;
        throw new NightRouterApiError({ status: 502, code: "nightrouter_upstream_unavailable" });
      } finally { clearTimeout(timer); }
      if (item.done) break;
      total += item.value.byteLength;
      if (total > maxBytes) {
        try { await reader.cancel(); } catch { /* oversized provider response */ }
        throw new NightRouterApiError({ status: 502, code: "nightrouter_invalid_response" });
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
  catch { throw new NightRouterApiError({ status: 502, code: "nightrouter_invalid_response" }); }
}

async function apiKeyFingerprint(apiKey) {
  try {
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(apiKey));
    return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
  } catch { return null; }
}

export async function fetchNightRouterModels(apiKey, options = {}) {
  const { cache = true, cacheTtlMs = NIGHTROUTER_MODEL_CATALOG_CACHE_TTL_MS, ...requestOptions } = options;
  if (typeof cache !== "boolean") throw new TypeError("cache must be boolean");
  if (!Number.isSafeInteger(cacheTtlMs) || cacheTtlMs < 0 || cacheTtlMs > 3_600_000) throw new TypeError("cacheTtlMs must be between 0 and 3600000");
  validateApiKey(apiKey);
  if (requestOptions.signal?.aborted) throw new DOMException("Request cancelled", "AbortError");
  const fingerprint = cache && cacheTtlMs > 0 ? await apiKeyFingerprint(apiKey) : null;
  if (fingerprint && modelCatalogCache?.fingerprint === fingerprint && modelCatalogCache.expiresAt > Date.now()) {
    return modelCatalogCache.models.map((model) => ({ ...model }));
  }
  const response = await request(apiKey, NIGHTROUTER_MODELS_URL, requestOptions);
  const payload = await readJson(response, 2_000_000, requestOptions.signal, requestOptions.timeoutMs ?? NIGHTROUTER_REQUEST_TIMEOUT_MS);
  if (!payload || typeof payload !== "object" || Array.isArray(payload) || !Array.isArray(payload.data)) {
    throw new NightRouterApiError({ status: 502, code: "nightrouter_invalid_response" });
  }
  const ids = new Set();
  const models = [];
  for (const item of payload.data) {
    if (!item || typeof item !== "object" || Array.isArray(item)
      || typeof item.id !== "string" || !MODEL_ID_PATTERN.test(item.id) || ids.has(item.id)) continue;
    if (Array.isArray(item.endpoints) && !item.endpoints.some((endpoint) =>
      typeof endpoint === "string" && (endpoint === "/v1/chat/completions" || endpoint.endsWith("/chat/completions"))
    )) continue;
    ids.add(item.id);
    const label = typeof item.name === "string" && item.name.trim()
      ? item.name.trim().slice(0, 160)
      : item.id;
    const owner = typeof item.owned_by === "string" && item.owned_by.trim()
      ? item.owned_by.trim().slice(0, 80)
      : "";
    models.push({
      id: item.id,
      displayName: label,
      providerId: "nightrouter",
      providerName: owner ? `NightRouter · ${owner}` : "NightRouter",
      description: typeof item.description === "string" && item.description.trim()
        ? item.description.trim().slice(0, 180)
        : `Disponível via NightRouter${owner ? ` · ${owner}` : ""}`,
    });
    if (models.length >= 500) break;
  }
  if (models.length === 0) throw new NightRouterApiError({ status: 502, code: "nightrouter_invalid_response" });
  if (fingerprint) modelCatalogCache = { fingerprint, models: models.map((model) => ({ ...model })), expiresAt: Date.now() + cacheTtlMs };
  return models;
}

export async function fetchNightRouterChatCompletion({
  apiKey,
  model,
  messages,
  temperature,
  maxOutputTokens,
  signal,
  timeoutMs = NIGHTROUTER_REQUEST_TIMEOUT_MS,
  fetchImpl = globalThis.fetch,
} = {}) {
  if (typeof model !== "string" || !MODEL_ID_PATTERN.test(model)) {
    throw new NightRouterApiError({ status: 400, code: "nightrouter_model_id_invalid" });
  }
  if (!Array.isArray(messages) || messages.length === 0 || messages.length > 80
    || messages.some((message) => !message || typeof message !== "object"
      || !["system", "user", "assistant"].includes(message.role) || typeof message.content !== "string")) {
    throw new NightRouterApiError({ status: 400, code: "nightrouter_messages_invalid" });
  }
  const body = { model, messages, stream: true };
  if (temperature !== undefined) body.temperature = temperature;
  if (maxOutputTokens !== undefined) body.max_tokens = maxOutputTokens;
  const response = await request(apiKey, NIGHTROUTER_CHAT_COMPLETIONS_URL, {
    method: "POST", body, signal, timeoutMs, fetchImpl,
  });
  const contentType = response.headers.get("content-type")?.toLowerCase() ?? "";
  if (!response.body || (!contentType.includes("text/event-stream") && !contentType.includes("application/json"))) {
    try { void response.body?.cancel().catch(() => {}); } catch { /* discard malformed response */ }
    throw new NightRouterApiError({ status: 502, code: "nightrouter_invalid_response" });
  }
  const jsonPayload = contentType.includes("application/json") ? await readJson(response, 2_000_000, signal, timeoutMs) : null;
  if (jsonPayload && (!Array.isArray(jsonPayload.choices) || jsonPayload.choices.length === 0)) {
    throw new NightRouterApiError({ status: 502, code: "nightrouter_invalid_response" });
  }
  return { response, jsonPayload };
}
