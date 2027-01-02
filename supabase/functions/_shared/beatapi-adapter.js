const BEAT_TEXT_MODELS_URL = "https://direct.beatapi.io/v1/models";
const BEAT_TEXT_CHAT_URL = "https://direct.beatapi.io/v1/chat/completions";
const BEAT_MEDIA_MODELS_URL = "https://api.beatapi.io/v1/media/models";
const BEAT_TASKS_URL = "https://api.beatapi.io";
const MODEL_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,159}$/;
const TASK_ID_PATTERN = /^task_[A-Za-z0-9_-]{8,120}$/;
const MEDIA_TYPES = new Set(["image", "video"]);
const REQUEST_TIMEOUT_MS = 20_000;

export class BeatApiError extends Error {
  constructor({ status = 502, code = "beatapi_upstream_unavailable", retryAfter = "" } = {}) {
    super(code);
    this.name = "BeatApiError";
    this.status = status;
    this.code = code;
    this.retryAfter = retryAfter;
  }
}

function safeRetryAfter(value) {
  const candidate = String(value ?? "").trim();
  if (/^\d{1,4}$/.test(candidate) && Number(candidate) > 0) return candidate;
  const date = Date.parse(candidate);
  const seconds = Math.ceil((date - Date.now()) / 1000);
  return Number.isInteger(seconds) && seconds > 0 && seconds <= 3600 ? String(seconds) : "";
}

function createTimeoutSignal(signal, timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const abort = () => controller.abort(signal?.reason);
  if (signal?.aborted) abort();
  else signal?.addEventListener("abort", abort, { once: true });
  return {
    signal: controller.signal,
    cleanup() {
      clearTimeout(timer);
      signal?.removeEventListener("abort", abort);
    },
  };
}

async function request(apiKey, url, init = {}, { signal, timeoutMs = REQUEST_TIMEOUT_MS, fetchImpl = globalThis.fetch } = {}) {
  if (typeof apiKey !== "string" || !/^[\x21-\x7E]{1,4096}$/.test(apiKey)) {
    throw new BeatApiError({ status: 503, code: "beatapi_configuration_missing" });
  }
  const timeout = createTimeoutSignal(signal, timeoutMs);
  try {
    const response = await fetchImpl(url, {
      ...init,
      signal: timeout.signal,
      headers: {
        Authorization: `Bearer ${apiKey}`,
        Accept: "application/json, text/event-stream",
        ...(init.body === undefined ? {} : { "Content-Type": "application/json" }),
        ...init.headers,
      },
    });
    if (!response.ok) {
      const status = [400, 401, 402, 403, 404, 409, 413, 422, 429, 500, 502, 503, 504].includes(response.status)
        ? response.status
        : 502;
      const code = status === 401 || status === 403 ? "beatapi_access_denied"
        : status === 402 ? "beatapi_credits_unavailable"
          : status === 404 ? "beatapi_resource_unavailable"
            : status === 429 ? "beatapi_rate_limited"
              : status === 400 || status === 422 ? "beatapi_request_rejected"
                : status === 503 ? "beatapi_temporarily_unavailable"
                  : "beatapi_upstream_unavailable";
      const retryAfter = safeRetryAfter(response.headers.get("retry-after"));
      try { await response.body?.cancel(); } catch { /* discard upstream error body */ }
      throw new BeatApiError({ status, code, retryAfter });
    }
    return response;
  } catch (error) {
    if (signal?.aborted) throw error;
    if (error instanceof BeatApiError) throw error;
    throw new BeatApiError({ status: 502 });
  } finally {
    timeout.cleanup();
  }
}

async function readJson(response, maxBytes = 2_000_000, signal, timeoutMs = 20_000) {
  if (!response.body?.getReader) throw new BeatApiError({ status: 502, code: "beatapi_invalid_response" });
  const reader = response.body.getReader();
  const chunks = [];
  let totalBytes = 0;
  let timeoutId;
  let abortHandler;
  const interrupted = new Promise((_, reject) => {
    timeoutId = setTimeout(() => {
      void reader.cancel().catch(() => {});
      reject(new BeatApiError({ status: 504, code: "beatapi_timeout" }));
    }, timeoutMs);
    abortHandler = () => {
      void reader.cancel(signal?.reason).catch(() => {});
      reject(signal?.reason instanceof Error ? signal.reason : new DOMException("The request was aborted.", "AbortError"));
    };
    if (signal?.aborted) abortHandler();
    else signal?.addEventListener("abort", abortHandler, { once: true });
  });
  try {
    while (true) {
      const { value, done } = await Promise.race([reader.read(), interrupted]);
      if (done) break;
      totalBytes += value?.byteLength ?? 0;
      if (totalBytes > maxBytes) {
        await reader.cancel();
        throw new BeatApiError({ status: 502, code: "beatapi_invalid_response" });
      }
      chunks.push(value);
    }
  } finally {
    clearTimeout(timeoutId);
    signal?.removeEventListener("abort", abortHandler);
    reader.releaseLock();
  }
  const body = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }
  try { return JSON.parse(new TextDecoder().decode(body)); }
  catch { throw new BeatApiError({ status: 502, code: "beatapi_invalid_response" }); }
}

export async function fetchBeatTextModels({ apiKey, signal, fetchImpl = globalThis.fetch } = {}) {
  const response = await request(apiKey, BEAT_TEXT_MODELS_URL, { method: "GET" }, { signal, fetchImpl });
  const payload = await readJson(response, 2_000_000, signal);
  const models = Array.isArray(payload?.data) ? payload.data : [];
  const unique = new Map();
  for (const model of models) {
    const id = typeof model?.id === "string" ? model.id.trim() : "";
    if (!MODEL_ID_PATTERN.test(id) || unique.has(id)) continue;
    const displayName = typeof model.name === "string" && model.name.trim() ? model.name.trim().slice(0, 120) : id;
    const provider = typeof model.provider === "string" && model.provider.trim() ? model.provider.trim().slice(0, 80) : "";
    unique.set(id, { id, displayName, providerId: "beatapi", providerName: provider || "Empresa do modelo" });
    if (unique.size >= 500) break;
  }
  return [...unique.values()];
}

export async function fetchBeatChatCompletion({ apiKey, model, messages, temperature, maxOutputTokens, signal, fetchImpl = globalThis.fetch } = {}) {
  if (typeof model !== "string" || !MODEL_ID_PATTERN.test(model)) throw new BeatApiError({ status: 400, code: "beatapi_model_id_invalid" });
  if (!Array.isArray(messages) || messages.length === 0 || messages.length > 80
    || messages.some((message) => !message || !["system", "user", "assistant"].includes(message.role) || typeof message.content !== "string")) {
    throw new BeatApiError({ status: 400, code: "beatapi_messages_invalid" });
  }
  const body = { model, messages, stream: true };
  if (temperature !== undefined) body.temperature = temperature;
  if (maxOutputTokens !== undefined) body.max_tokens = maxOutputTokens;
  const response = await request(apiKey, BEAT_TEXT_CHAT_URL, { method: "POST", body: JSON.stringify(body) }, { signal, timeoutMs: 180_000, fetchImpl });
  const contentType = response.headers.get("content-type")?.toLowerCase() ?? "";
  if (!response.body || (!contentType.includes("text/event-stream") && !contentType.includes("application/json"))) {
    try { await response.body?.cancel(); } catch { /* discard malformed response */ }
    throw new BeatApiError({ status: 502, code: "beatapi_invalid_response" });
  }
  const jsonPayload = contentType.includes("application/json") ? await readJson(response, 2_000_000, signal, 180_000) : null;
  if (jsonPayload && (!Array.isArray(jsonPayload.choices) || jsonPayload.choices.length === 0)) throw new BeatApiError({ status: 502, code: "beatapi_invalid_response" });
  return { response, jsonPayload };
}

function normalizeMediaType(value) {
  return typeof value === "string" && MEDIA_TYPES.has(value.toLowerCase()) ? value.toLowerCase() : "";
}

function sanitizeSchema(value, depth = 0) {
  if (depth > 10) return undefined;
  if (value === null || typeof value === "boolean" || (typeof value === "number" && Number.isFinite(value))) return value;
  if (typeof value === "string") return value.slice(0, 1200);
  if (Array.isArray(value)) return value.slice(0, 80).map((entry) => sanitizeSchema(entry, depth + 1)).filter((entry) => entry !== undefined);
  if (!value || typeof value !== "object") return undefined;
  const result = {};
  for (const [key, entry] of Object.entries(value).slice(0, 120)) {
    if (!/^[A-Za-z0-9_.-]{1,80}$/.test(key)) continue;
    const normalized = sanitizeSchema(entry, depth + 1);
    if (normalized !== undefined) result[key] = normalized;
  }
  return result;
}

function normalizeMediaModel(model, expectedType) {
  const id = typeof model?.id === "string" ? model.id.trim() : "";
  const mediaType = normalizeMediaType(model?.media_type);
  if (!MODEL_ID_PATTERN.test(id) || mediaType !== expectedType) return null;
  const inputSchema = model.input_schema && typeof model.input_schema === "object" && !Array.isArray(model.input_schema)
    ? sanitizeSchema(model.input_schema)
    : null;
  const serializedSchema = inputSchema ? JSON.stringify(inputSchema) : "";
  const schema = serializedSchema.length <= 80_000 ? inputSchema : null;
  const inputModes = Array.isArray(model.input_modes)
    ? [...new Set(model.input_modes.filter((mode) => ["text", "image", "frames", "reference"].includes(mode)))].slice(0, 8)
    : [];
  const availability = typeof model.availability === "string" ? model.availability.slice(0, 80)
    : typeof model.availability?.status === "string" ? model.availability.status.slice(0, 80)
      : "available";
  const providerValue = model.provider ?? model.provider_name ?? model.owned_by;
  const providerName = typeof providerValue === "string" && providerValue.trim() ? providerValue.trim().slice(0, 80) : "Empresa do modelo";
  return {
    id,
    name: typeof model.name === "string" && model.name.trim() ? model.name.trim().slice(0, 120) : id,
    providerName,
    mediaType,
    inputModes,
    requiresTopup: model.requires_topup === true,
    availability,
    inputSchema: schema,
    required: Array.isArray(schema?.required) ? schema.required.filter((field) => typeof field === "string").slice(0, 40) : [],
  };
}

export async function fetchBeatMediaModels({ mediaType, apiKey, signal, fetchImpl = globalThis.fetch } = {}) {
  const type = normalizeMediaType(mediaType);
  if (!type) throw new BeatApiError({ status: 400, code: "beatapi_media_type_invalid" });
  const url = new URL(BEAT_MEDIA_MODELS_URL);
  url.searchParams.set("media_type", type);
  const response = await request(apiKey, url.toString(), { method: "GET" }, { signal, fetchImpl });
  const payload = await readJson(response, 4_000_000, signal);
  const rawModels = Array.isArray(payload?.data?.data) ? payload.data.data : Array.isArray(payload?.data) ? payload.data : [];
  const unique = new Map();
  for (const entry of rawModels) {
    const model = normalizeMediaModel(entry, type);
    if (model && !unique.has(model.id)) unique.set(model.id, model);
    if (unique.size >= 250) break;
  }
  return [...unique.values()];
}

function collectSchemaPropertyNames(schema, names = new Set(), depth = 0) {
  if (!schema || typeof schema !== "object" || depth > 10) return names;
  if (schema.properties && typeof schema.properties === "object" && !Array.isArray(schema.properties)) {
    for (const key of Object.keys(schema.properties)) {
      if (/^[A-Za-z0-9_.-]{1,80}$/.test(key)) names.add(key);
    }
  }
  for (const key of ["oneOf", "anyOf", "allOf"]) {
    if (Array.isArray(schema[key])) for (const branch of schema[key].slice(0, 30)) collectSchemaPropertyNames(branch, names, depth + 1);
  }
  return names;
}

function assertSafeJsonValue(value, depth = 0) {
  if (depth > 8) throw new BeatApiError({ status: 400, code: "beatapi_request_invalid" });
  if (value === null || typeof value === "boolean") return;
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new BeatApiError({ status: 400, code: "beatapi_request_invalid" });
    return;
  }
  if (typeof value === "string") {
    if (value.length > 20_000) throw new BeatApiError({ status: 400, code: "beatapi_request_invalid" });
    return;
  }
  if (Array.isArray(value)) {
    if (value.length > 80) throw new BeatApiError({ status: 400, code: "beatapi_request_invalid" });
    for (const entry of value) assertSafeJsonValue(entry, depth + 1);
    return;
  }
  if (!value || typeof value !== "object" || Object.keys(value).length > 120) throw new BeatApiError({ status: 400, code: "beatapi_request_invalid" });
  for (const [key, entry] of Object.entries(value)) {
    if (!/^[A-Za-z0-9_.-]{1,80}$/.test(key)) throw new BeatApiError({ status: 400, code: "beatapi_request_invalid" });
    assertSafeJsonValue(entry, depth + 1);
  }
}

function validateMediaInput(model, input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new BeatApiError({ status: 400, code: "beatapi_request_invalid" });
  const modelId = typeof input.model === "string" ? input.model : "";
  if (modelId !== model.id) throw new BeatApiError({ status: 400, code: "beatapi_model_id_invalid" });
  const allowedProperties = collectSchemaPropertyNames(model.inputSchema);
  allowedProperties.add("prompt");
  const body = { model: modelId };
  for (const [key, value] of Object.entries(input)) {
    if (key === "model") continue;
    if (!allowedProperties.has(key)) throw new BeatApiError({ status: 400, code: "beatapi_request_invalid" });
    assertSafeJsonValue(value);
    if (key === "prompt" && typeof value !== "string") throw new BeatApiError({ status: 400, code: "beatapi_request_invalid" });
    body[key] = value;
  }
  if (new TextEncoder().encode(JSON.stringify(body)).byteLength > 50_000) throw new BeatApiError({ status: 413, code: "beatapi_request_too_large" });
  return body;
}

export async function createBeatMediaTask({ apiKey, mediaType, input, signal, fetchImpl = globalThis.fetch } = {}) {
  const type = normalizeMediaType(mediaType);
  if (!type) throw new BeatApiError({ status: 400, code: "beatapi_media_type_invalid" });
  const models = await fetchBeatMediaModels({ mediaType: type, apiKey, signal, fetchImpl });
  const model = models.find((entry) => entry.id === input?.model);
  if (!model) throw new BeatApiError({ status: 404, code: "beatapi_model_unavailable" });
  const body = validateMediaInput(model, input);
  const url = `${BEAT_TASKS_URL}/v1/${type === "image" ? "images" : "videos"}/tasks`;
  const response = await request(apiKey, url, {
    method: "POST",
    headers: { "Idempotency-Key": crypto.randomUUID() },
    body: JSON.stringify(body),
  }, { signal, timeoutMs: 60_000, fetchImpl });
  const payload = await readJson(response, 1_000_000, signal);
  const task = payload?.data;
  if (!task || typeof task.id !== "string" || !TASK_ID_PATTERN.test(task.id)) throw new BeatApiError({ status: 502, code: "beatapi_invalid_response" });
  return sanitizeBeatTask(task);
}

export async function fetchBeatMediaTask({ apiKey, taskId, signal, fetchImpl = globalThis.fetch } = {}) {
  if (typeof taskId !== "string" || !TASK_ID_PATTERN.test(taskId)) throw new BeatApiError({ status: 400, code: "beatapi_task_id_invalid" });
  const url = `${BEAT_TASKS_URL}/v1/tasks/${encodeURIComponent(taskId)}`;
  const response = await request(apiKey, url, { method: "GET" }, { signal, fetchImpl });
  const payload = await readJson(response, 1_000_000, signal);
  const task = payload?.data;
  if (!task || task.id !== taskId) throw new BeatApiError({ status: 502, code: "beatapi_invalid_response" });
  return sanitizeBeatTask(task);
}

function sanitizeBeatTask(task) {
  const media = Array.isArray(task?.output?.media) ? task.output.media.flatMap((entry) => {
    const type = ["image", "video"].includes(entry?.type) ? entry.type : "";
    let url = "";
    try {
      const parsed = new URL(entry?.url);
      if (parsed.protocol === "https:" && (parsed.hostname === "beatapi.io" || parsed.hostname.endsWith(".beatapi.io"))) url = parsed.toString();
    } catch { /* omit invalid media links */ }
    if (!type || !url) return [];
    return [{ type, url, mimeType: typeof entry.mime_type === "string" ? entry.mime_type.slice(0, 80) : "" }];
  }) : [];
  return {
    id: String(task.id).slice(0, 140),
    model: typeof task.model === "string" ? task.model.slice(0, 160) : "",
    mediaType: task.media_type === "video" ? "video" : "image",
    status: ["queued", "processing", "succeeded", "failed"].includes(task.status) ? task.status : "processing",
    pollAfterSeconds: Number.isInteger(task.poll_after_seconds) ? Math.min(120, Math.max(2, task.poll_after_seconds)) : 5,
    media,
    errorCode: typeof task.error_code === "string" ? task.error_code.slice(0, 80) : "",
    errorMessage: typeof task.error_message === "string" ? task.error_message.slice(0, 300) : "",
    retryable: task.retryable === true,
    usage: task.usage && typeof task.usage === "object" ? {
      creditsCharged: Number.isFinite(task.usage.credits_charged) ? task.usage.credits_charged : null,
      creditsRefunded: Number.isFinite(task.usage.credits_refunded) ? task.usage.credits_refunded : null,
    } : null,
  };
}
