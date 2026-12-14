const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info, x-client-request-id",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Max-Age": "86400",
  "Access-Control-Expose-Headers": "X-Request-Id, sb-request-id, X-Chat-Quota-Limit-Milliseconds, X-Chat-Quota-Used-Milliseconds, X-Chat-Quota-Reserved-Milliseconds, X-Chat-Quota-Remaining-Milliseconds, X-Chat-Quota-Request-Reservation-Milliseconds, X-Chat-Quota-Limit-Minutes, X-Chat-Quota-Used-Minutes, X-Chat-Quota-Reserved-Minutes, X-Chat-Quota-Remaining-Minutes, X-Chat-Quota-Request-Cost-Minutes, X-Chat-Quota-Reset, X-Chat-Quota-Day",
};

const GROQ_CHAT_ENDPOINT = "https://api.groq.com/openai/v1/chat/completions";
const GROQ_MODELS_ENDPOINT = "https://api.groq.com/openai/v1/models";
const GEMINI_MODELS_ENDPOINT = "https://generativelanguage.googleapis.com/v1beta/models";
const DEFAULT_CHAT_MODEL_ID = "gemini-3.5-flash-lite";
const OPENROUTER_REQUEST_TIMEOUT_MS = 60000;
const MAX_REQUEST_BYTES = 700000;

type ChatMessage = { role: "user" | "assistant"; content: string };
type GeminiModelConfig = { maxOutputTokens: number; googleSearch?: boolean };
type OpenRouterModelConfig = { maxCompletionTokens: number };
type GroqModelConfig = {
  maxCompletionTokens: number;
  reasoningEffort?: "low" | "none";
  includeReasoning?: boolean;
  preview?: boolean;
};
type GroqErrorSummary = { code: string; type: string; param: string };
type GeminiErrorSummary = { code: string; status: string };
type NetworkFailureCode =
  | "timeout"
  | "dns"
  | "tls"
  | "connection_refused"
  | "connection_reset"
  | "request_configuration"
  | "network_error";
type DailyQuota = {
  dailyLimitMs: number;
  usedMs: number;
  reservedMs: number;
  remainingMs: number;
  requestReservationMs: number;
  resetAt: string;
  usageDay: string;
};
type DailyModelUsage = { modelId: string; responseCount: number; totalDurationMs: number };
type QuotaReservation = { allowed: boolean; dailyQuota: DailyQuota };
type QuotaExtension = { allowed: boolean; dailyQuota: DailyQuota };

const DAILY_QUOTA_LIMIT_MS = 18_000_000;
const DAILY_QUOTA_LIMIT_MINUTES = 300;
const QUOTA_RESERVATION_LEASE_MS = 60_000;
const QUOTA_RENEWAL_MAX_DELAY_MS = 15_000;
const SUPPORTED_QUOTA_MODELS = new Set([
  "openai/gpt-oss-20b",
  "gemini-3.5-flash-lite",
  "gemma-4-31b-it",
]);

const GEMINI_MODELS: Record<string, GeminiModelConfig> = Object.freeze({
  "gemini-3.5-flash-lite": {
    maxOutputTokens: 4096,
    googleSearch: true,
  },
  "gemma-4-31b-it": {
    maxOutputTokens: 4096,
  },
});

const GROQ_MODELS: Record<string, GroqModelConfig> = Object.freeze({
  "openai/gpt-oss-20b": {
    maxCompletionTokens: 4096,
    reasoningEffort: "low",
    includeReasoning: false,
  },
});

// OpenRouter models are temporarily disabled while the Muse response issue is investigated.
const OPENROUTER_MODELS: Record<string, OpenRouterModelConfig> = Object.freeze({});

function jsonResponse(payload: unknown, status = 200, requestId?: string): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      ...CORS_HEADERS,
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      ...(requestId ? { "X-Request-Id": requestId } : {}),
    },
  });
}

function errorResponse(
  code: string,
  message: string,
  status: number,
  requestId?: string,
  diagnostics: Record<string, unknown> = {},
): Response {
  return jsonResponse({
    error: {
      ...diagnostics,
      code,
      message,
      ...(requestId ? { requestId } : {}),
    },
  }, status, requestId);
}

function makeRequestId(request: Request): string {
  const clientRequestId = request.headers.get("x-client-request-id")?.trim() ?? "";
  if (/^[A-Za-z0-9_-]{1,80}$/.test(clientRequestId)) return clientRequestId;
  const clientInfoRequestId = (request.headers.get("x-client-info") ?? "")
    .split(/[;,]/)
    .map((part) => part.trim())
    .find((part) => /^request-id=[A-Za-z0-9_-]{1,80}$/i.test(part))
    ?.slice("request-id=".length) ?? "";
  if (/^[A-Za-z0-9_-]{1,80}$/.test(clientInfoRequestId)) return clientInfoRequestId;
  try {
    return crypto.randomUUID();
  } catch {
    return `req-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  }
}

type GroqCredential = { apiKey: string; invalid: boolean };

function normalizeGroqCredential(value: string | undefined): GroqCredential {
  // Secrets are entered as plain values, but copied .env strings can contain
  // whitespace or line breaks that make the Authorization header invalid.
  const apiKey = (value ?? "").replace(/\s+/g, "");
  if (!apiKey) return { apiKey: "", invalid: false };
  if (!/^[\x21-\x7E]+$/.test(apiKey)) return { apiKey: "", invalid: true };
  return { apiKey, invalid: false };
}

function getGroqCredential(): GroqCredential {
  const primary = normalizeGroqCredential(Deno.env.get("GROQ_API_KEY"));
  if (primary.apiKey || primary.invalid) return primary;
  for (let slot = 1; slot <= 10; slot += 1) {
    const credential = normalizeGroqCredential(Deno.env.get(`GROQ_API_KEY_${slot}`));
    if (credential.apiKey || credential.invalid) return credential;
  }
  return { apiKey: "", invalid: false };
}

type OpenRouterCredential = { apiKey: string; invalid: boolean };

function normalizeOpenRouterCredential(value: string | undefined): OpenRouterCredential {
  const apiKey = (value ?? "").trim();
  if (!apiKey) return { apiKey: "", invalid: false };
  if (!/^[\x21-\x7E]+$/.test(apiKey)) return { apiKey: "", invalid: true };
  return { apiKey, invalid: false };
}

function getOpenRouterCredential(): OpenRouterCredential {
  return normalizeOpenRouterCredential(Deno.env.get("OPENROUTER_API_KEY"));
}

type GeminiCredential = { apiKey: string; invalid: boolean };

function normalizeGeminiCredential(value: string | undefined): GeminiCredential {
  const apiKey = (value ?? "").replace(/\s+/g, "");
  if (!apiKey) return { apiKey: "", invalid: false };
  if (!/^[\x21-\x7E]+$/.test(apiKey)) return { apiKey: "", invalid: true };
  return { apiKey, invalid: false };
}

function getGeminiCredential(): GeminiCredential {
  return normalizeGeminiCredential(Deno.env.get("GEMINI_API_KEY"));
}

async function createOpenRouterClient(apiKey: string) {
  // OpenRouter is disabled in OPENROUTER_MODELS; defer npm resolution so this
  // optional provider cannot prevent Groq/Gemini requests from booting.
  const { OpenRouter } = await import("npm:@openrouter/sdk@1.5.197");
  return new OpenRouter({
    apiKey,
    appTitle: "Bloudia",
    retryConfig: { strategy: "none" },
    timeoutMs: OPENROUTER_REQUEST_TIMEOUT_MS,
  });
}

const USER_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

// Supabase's gateway verifies the JWT signature before invoking this function (verify_jwt=true).
// Read only the verified user subject here; never accept a user ID from the request body.
function getAuthenticatedUserId(request: Request): string | null {
  const authorization = request.headers.get("Authorization") ?? "";
  const token = authorization.match(/^Bearer\s+(.+)$/i)?.[1];
  const payloadSegment = token?.split(".")[1];
  if (!payloadSegment) return null;
  try {
    const base64 = payloadSegment.replace(/-/g, "+").replace(/_/g, "/");
    const binary = atob(base64.padEnd(Math.ceil(base64.length / 4) * 4, "="));
    const bytes = Uint8Array.from(binary, (character) => character.charCodeAt(0));
    const payload = JSON.parse(new TextDecoder().decode(bytes));
    return typeof payload?.sub === "string" && USER_ID_PATTERN.test(payload.sub) ? payload.sub : null;
  } catch {
    return null;
  }
}

function quotaRpcUrl(request: Request, functionName: string): string {
  const baseUrl = (Deno.env.get("SUPABASE_URL") || new URL(request.url).origin).replace(/\/+$/, "");
  return `${baseUrl}/rest/v1/rpc/${functionName}`;
}

async function callQuotaRpc(
  request: Request,
  functionName: string,
  payload: Record<string, unknown>,
  signal: AbortSignal | null = null,
): Promise<unknown> {
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")?.trim();
  if (!serviceRoleKey) throw new Error("quota_service_configuration_missing");

  let response: Response;
  try {
    response = await fetch(quotaRpcUrl(request, functionName), {
      method: "POST",
      headers: {
        apikey: serviceRoleKey,
        Authorization: `Bearer ${serviceRoleKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(payload),
      ...(signal ? { signal } : {}),
    });
  } catch {
    throw new Error("quota_service_request_failed");
  }
  if (!response.ok) {
    try { await response.body?.cancel(); } catch { /* resposta já encerrada */ }
    throw new Error(`quota_service_http_${response.status}`);
  }
  try {
    return await response.json();
  } catch {
    throw new Error("quota_service_invalid_response");
  }
}

function quotaRows(value: unknown): unknown[] {
  if (Array.isArray(value)) return value;
  return value && typeof value === "object" ? [value] : [];
}

function parseDailyQuota(value: unknown): DailyQuota | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const row = value as Record<string, unknown>;
  const dailyLimitMs = Number(row.daily_limit_milliseconds ?? row.dailyLimitMs);
  const usedMs = Number(row.used_milliseconds ?? row.usedMs);
  const reservedMs = Number(row.reserved_milliseconds ?? row.reservedMs);
  const remainingMs = Number(row.remaining_milliseconds ?? row.remainingMs);
  const requestReservationMs = Number(row.request_reservation_milliseconds ?? row.requestReservationMs ?? 0);
  const resetAt = typeof row.reset_at === "string" ? row.reset_at : typeof row.resetAt === "string" ? row.resetAt : "";
  const usageDay = typeof row.usage_day === "string" ? row.usage_day : typeof row.usageDay === "string" ? row.usageDay : "";
  if (dailyLimitMs !== DAILY_QUOTA_LIMIT_MS
    || !Number.isSafeInteger(usedMs) || usedMs < 0
    || !Number.isSafeInteger(reservedMs) || reservedMs < 0
    || !Number.isSafeInteger(remainingMs) || remainingMs < 0
    || usedMs + reservedMs + remainingMs !== dailyLimitMs
    || !Number.isSafeInteger(requestReservationMs) || requestReservationMs < 0 || requestReservationMs > dailyLimitMs
    || !Number.isFinite(Date.parse(resetAt))
    || !/^\d{4}-\d{2}-\d{2}$/.test(usageDay)) return null;
  return { dailyLimitMs, usedMs, reservedMs, remainingMs, requestReservationMs, resetAt, usageDay };
}

async function getDailyQuotaStatus(request: Request, userId: string, signal: AbortSignal | null = request.signal): Promise<DailyQuota> {
  const result = await callQuotaRpc(request, "bloudia_get_daily_chat_quota_status", { p_user_id: userId }, signal);
  const quota = parseDailyQuota(quotaRows(result)[0]);
  if (!quota) throw new Error("quota_service_invalid_status");
  return quota;
}

function parseDailyModelUsageRows(value: unknown): DailyModelUsage[] | null {
  if (!Array.isArray(value)) return null;
  const rows: DailyModelUsage[] = [];
  const seenModelIds = new Set<string>();
  for (const item of value) {
    if (!item || typeof item !== "object" || Array.isArray(item)) return null;
    const row = item as Record<string, unknown>;
    const modelId = typeof row.model_id === "string" ? row.model_id : "";
    if (modelId === "deepseek-flash") continue;
    const responseCount = Number(row.response_count);
    const totalDurationMs = Number(row.total_duration_ms);
    if (!SUPPORTED_QUOTA_MODELS.has(modelId)
      || seenModelIds.has(modelId)
      || !Number.isSafeInteger(responseCount) || responseCount < 1
      || !Number.isSafeInteger(totalDurationMs) || totalDurationMs < 0) return null;
    seenModelIds.add(modelId);
    rows.push({ modelId, responseCount, totalDurationMs });
  }
  return rows;
}

async function getDailyModelUsage(request: Request, userId: string): Promise<DailyModelUsage[]> {
  const result = await callQuotaRpc(request, "bloudia_get_daily_model_response_usage", { p_user_id: userId }, request.signal);
  const modelUsage = parseDailyModelUsageRows(result);
  if (!modelUsage) throw new Error("quota_service_invalid_model_usage");
  return modelUsage;
}

async function reserveDailyQuota(request: Request, userId: string, modelId: string, requestId: string): Promise<QuotaReservation> {
  const result = await callQuotaRpc(request, "bloudia_reserve_daily_chat_quota", {
    p_user_id: userId,
    p_model_id: modelId,
    p_request_id: requestId,
  }, request.signal);
  const row = quotaRows(result)[0] as Record<string, unknown> | undefined;
  const dailyQuota = parseDailyQuota(row);
  if (!dailyQuota || typeof row?.allowed !== "boolean") throw new Error("quota_service_invalid_reservation");
  return { allowed: row.allowed, dailyQuota };
}

async function extendDailyQuotaReservation(
  request: Request,
  userId: string,
  requestId: string,
  targetReservationMs: number,
): Promise<QuotaExtension> {
  const result = await callQuotaRpc(request, "bloudia_extend_daily_chat_quota_reservation", {
    p_user_id: userId,
    p_request_id: requestId,
    p_target_reserved_milliseconds: targetReservationMs,
  }, request.signal);
  const row = quotaRows(result)[0] as Record<string, unknown> | undefined;
  const dailyQuota = parseDailyQuota(row);
  if (!dailyQuota || typeof row?.allowed !== "boolean") throw new Error("quota_service_invalid_extension");
  return { allowed: row.allowed, dailyQuota };
}

async function completeDailyQuota(request: Request, userId: string, requestId: string, durationMs: number): Promise<void> {
  const result = await callQuotaRpc(request, "bloudia_complete_daily_chat_quota", {
    p_user_id: userId,
    p_request_id: requestId,
    p_duration_ms: durationMs,
  });
  if (result !== true) throw new Error("quota_service_invalid_completion");
}

async function releaseDailyQuota(request: Request, userId: string, modelId: string, requestId: string): Promise<DailyQuota | null> {
  try {
    const result = await callQuotaRpc(request, "bloudia_release_daily_chat_quota", {
      p_user_id: userId,
      p_model_id: modelId,
      p_request_id: requestId,
    });
    return parseDailyQuota(quotaRows(result)[0]);
  } catch (error) {
    console.error("[bloudia-ai] Daily chat quota release failed", {
      requestId,
      cause: error instanceof Error ? error.message : "UnknownError",
    });
    return null;
  }
}

function logQuotaFailure(operation: string, requestId: string, error: unknown): void {
  const message = error instanceof Error ? error.message : "UnknownError";
  const safeCause = /^quota_service_(configuration_missing|request_failed|invalid_response|invalid_status|invalid_model_usage|invalid_reservation|invalid_extension|invalid_completion|http_\d{3})$/.test(message)
    ? message
    : "quota_service_error";
  console.error("[bloudia-ai] Daily chat quota service failed", { operation, requestId, cause: safeCause });
}

function clampNumber(value: unknown, minimum: number, maximum: number, fallback: number): number {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(maximum, Math.max(minimum, parsed));
}

function validateMessages(value: unknown): ChatMessage[] | null {
  if (!Array.isArray(value) || value.length === 0 || value.length > 80) return null;
  const messages: ChatMessage[] = [];
  let totalLength = 0;
  for (const item of value) {
    if (!item || (item.role !== "user" && item.role !== "assistant") || typeof item.content !== "string") return null;
    if (item.content.length > 500000) return null;
    totalLength += item.content.length;
    if (totalLength > 550000) return null;
    messages.push({ role: item.role, content: item.content });
  }
  return messages;
}

async function readLimitedBody(request: Request): Promise<string | null> {
  const reader = request.body?.getReader();
  if (!reader) return "";
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      totalBytes += value.byteLength;
      if (totalBytes > MAX_REQUEST_BYTES) {
        await reader.cancel();
        return null;
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const body = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(body);
}

function safeProviderField(value: unknown): string {
  if (typeof value !== "string") return "";
  const field = value.replace(/[^a-zA-Z0-9_.:-]/g, "");
  return /AIza[\w-]{30,}|(?:gsk_|sk-|sb_secret_|eyJ)[\w.-]{12,}/i.test(field) ? "" : field.slice(0, 80);
}

function classifyNetworkFailure(error: unknown): NetworkFailureCode {
  const message = error instanceof Error ? error.message.toLowerCase().slice(0, 500) : "";
  if (/timed out|timeout|deadline/.test(message)) return "timeout";
  if (/dns|name resolution|failed to lookup|no such host|could not resolve/.test(message)) return "dns";
  if (/tls|ssl|certificate/.test(message)) return "tls";
  if (/connection refused|connect refused/.test(message)) return "connection_refused";
  if (/connection reset|reset by peer|broken pipe/.test(message)) return "connection_reset";
  if (/invalid header|header value.*invalid|invalid character.*header/.test(message)) return "request_configuration";
  return "network_error";
}

async function readGroqError(response: Response): Promise<GroqErrorSummary> {
  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    try { await response.body?.cancel(); } catch { /* resposta já encerrada */ }
    return { code: "", type: "", param: "" };
  }
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    return { code: "", type: "", param: "" };
  }
  const error = (payload as Record<string, unknown>).error;
  if (!error || typeof error !== "object" || Array.isArray(error)) {
    return { code: "", type: "", param: "" };
  }
  const details = error as Record<string, unknown>;
  return {
    code: safeProviderField(details.code),
    type: safeProviderField(details.type),
    param: safeProviderField(details.param),
  };
}

function logGroqFailure(
  operation: "models" | "chat",
  requestId: string,
  response: Response,
  summary: GroqErrorSummary,
  modelId?: string,
): void {
  console.error("[bloudia-ai] Groq request failed", {
    operation,
    requestId,
    modelId,
    status: response.status,
    providerCode: summary.code || undefined,
    providerType: summary.type || undefined,
    providerParam: summary.param || undefined,
    providerRequestId: safeProviderField(response.headers.get("x-request-id")),
  });
}

async function readGeminiError(response: Response): Promise<GeminiErrorSummary> {
  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    try { await response.body?.cancel(); } catch { /* resposta já encerrada */ }
    return { code: "", status: "" };
  }
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return { code: "", status: "" };
  const error = (payload as Record<string, unknown>).error;
  if (!error || typeof error !== "object" || Array.isArray(error)) return { code: "", status: "" };
  const details = error as Record<string, unknown>;
  return {
    code: safeProviderField(typeof details.code === "number" ? String(details.code) : details.code),
    status: safeProviderField(details.status),
  };
}

function logGeminiFailure(
  operation: "chat",
  requestId: string,
  modelId: string,
  response: Response,
  summary: GeminiErrorSummary,
): void {
  console.error("[bloudia-ai] Gemini request failed", {
    operation,
    requestId,
    modelId,
    status: response.status,
    providerCode: summary.code || undefined,
    providerStatus: summary.status || undefined,
    providerRequestId: safeProviderField(
      response.headers.get("x-goog-request-id") ?? response.headers.get("x-request-id"),
    ),
  });
}

async function getModelStatus(apiKey: string, request: Request, requestId: string): Promise<{ configured: boolean; modelIds: string[] }> {
  if (!apiKey) return { configured: false, modelIds: [] };

  let response: Response;
  try {
    response = await fetch(GROQ_MODELS_ENDPOINT, {
      method: "GET",
      headers: { Authorization: `Bearer ${apiKey}` },
      signal: request.signal,
    });
  } catch (error) {
    if (request.signal.aborted || (error as Error)?.name === "AbortError") throw error;
    console.error("[bloudia-ai] Groq model check failed", {
      operation: "models",
      requestId,
      cause: (error as Error)?.name ?? "UnknownError",
    });
    return { configured: false, modelIds: [] };
  }

  if (!response.ok) {
    const summary = await readGroqError(response);
    logGroqFailure("models", requestId, response, summary);
    return { configured: false, modelIds: [] };
  }

  let payload: unknown;
  try {
    payload = await response.json();
  } catch (error) {
    console.error("[bloudia-ai] Groq model check returned invalid data", {
      operation: "models",
      requestId,
      status: response.status,
      cause: (error as Error)?.name ?? "UnknownError",
    });
    return { configured: false, modelIds: [] };
  }
  if (!payload || typeof payload !== "object" || !Array.isArray((payload as Record<string, unknown>).data)) {
    console.error("[bloudia-ai] Groq model check returned invalid data", {
      operation: "models",
      requestId,
      status: response.status,
      cause: "InvalidModelList",
    });
    return { configured: false, modelIds: [] };
  }

  const activeModelIds = new Set(
    ((payload as { data: unknown[] }).data)
      .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === "object" && !Array.isArray(item))
      .map((item) => item.id)
      .filter((id): id is string => typeof id === "string"),
  );
  const modelIds = Object.keys(GROQ_MODELS).filter((modelId) => activeModelIds.has(modelId));
  return { configured: modelIds.length > 0, modelIds };
}

async function getOpenRouterModelStatus(
  apiKey: string,
  request: Request,
  requestId: string,
): Promise<{ configured: boolean; modelIds: string[] }> {
  if (!apiKey || Object.keys(OPENROUTER_MODELS).length === 0) return { configured: false, modelIds: [] };

  const client = await createOpenRouterClient(apiKey);
  const modelIds: string[] = [];
  for (const modelId of Object.keys(OPENROUTER_MODELS)) {
    const separator = modelId.indexOf("/");
    if (separator < 1) continue;
    try {
      const result = await client.models.get({
        author: modelId.slice(0, separator),
        slug: modelId.slice(separator + 1),
      }, {
        signal: request.signal,
        retries: { strategy: "none" },
        timeoutMs: OPENROUTER_REQUEST_TIMEOUT_MS,
      });
      if (result.data?.id === modelId && result.data.endpoints?.includes("/api/v1/chat/completions")) {
        modelIds.push(modelId);
      }
    } catch (error) {
      if (request.signal.aborted || (error as Error)?.name === "AbortError") throw error;
      const status = Number((error as { statusCode?: unknown })?.statusCode);
      console.error("[bloudia-ai] OpenRouter model check failed", {
        operation: "models",
        requestId,
        modelId,
        status: Number.isInteger(status) && status >= 100 && status <= 599 ? status : undefined,
        cause: (error as Error)?.name ?? "UnknownError",
      });
    }
  }
  return { configured: modelIds.length > 0, modelIds };
}

function getGeminiModelStatus(credential: GeminiCredential): { configured: boolean; modelIds: string[] } {
  if (!credential.apiKey || credential.invalid) return { configured: false, modelIds: [] };
  const modelIds = Object.keys(GEMINI_MODELS);
  return { configured: modelIds.length > 0, modelIds };
}

function quotaPayload(dailyQuota: DailyQuota): Record<string, unknown> {
  const usedMinutes = Math.floor(dailyQuota.usedMs / 60_000);
  const reservedMinutes = Math.ceil(dailyQuota.reservedMs / 60_000);
  const remainingMinutes = Math.max(0, DAILY_QUOTA_LIMIT_MINUTES - usedMinutes - reservedMinutes);
  return {
    ...dailyQuota,
    dailyLimitMinutes: DAILY_QUOTA_LIMIT_MINUTES,
    usedMinutes,
    reservedMinutes,
    remainingMinutes,
    requestCostMinutes: Math.ceil(dailyQuota.requestReservationMs / 60_000),
  };
}

function quotaDiagnostics(dailyQuota: DailyQuota): Record<string, unknown> {
  return { dailyQuota: quotaPayload(dailyQuota) };
}

function setQuotaHeaders(headers: Headers, dailyQuota: DailyQuota): void {
  const legacy = quotaPayload(dailyQuota);
  headers.set("X-Chat-Quota-Limit-Milliseconds", String(dailyQuota.dailyLimitMs));
  headers.set("X-Chat-Quota-Used-Milliseconds", String(dailyQuota.usedMs));
  headers.set("X-Chat-Quota-Reserved-Milliseconds", String(dailyQuota.reservedMs));
  headers.set("X-Chat-Quota-Remaining-Milliseconds", String(dailyQuota.remainingMs));
  headers.set("X-Chat-Quota-Request-Reservation-Milliseconds", String(dailyQuota.requestReservationMs));
  headers.set("X-Chat-Quota-Limit-Minutes", String(legacy.dailyLimitMinutes));
  headers.set("X-Chat-Quota-Used-Minutes", String(legacy.usedMinutes));
  headers.set("X-Chat-Quota-Reserved-Minutes", String(legacy.reservedMinutes));
  headers.set("X-Chat-Quota-Remaining-Minutes", String(legacy.remainingMinutes));
  headers.set("X-Chat-Quota-Request-Cost-Minutes", String(legacy.requestCostMinutes));
  headers.set("X-Chat-Quota-Reset", dailyQuota.resetAt);
  headers.set("X-Chat-Quota-Day", dailyQuota.usageDay);
}

function translateGroqFailure(status: number, summary: GroqErrorSummary): { status: number; code: string; message: string } {
  if (status === 429) {
    return { status: 429, code: "RATE_LIMITED", message: "O assistente está ocupado. Aguarde um pouco e tente novamente." };
  }
  if (status === 401 || status === 403) {
    return { status: 503, code: "PROVIDER_AUTH_ERROR", message: "O assistente está indisponível no momento." };
  }
  const providerCode = `${summary.code} ${summary.type}`.toLowerCase();
  if (status === 404 || /model.*(not.?found|decommission|unavailable)|model_not_found/.test(providerCode)) {
    return { status: 422, code: "MODEL_UNAVAILABLE", message: "Este modelo não está disponível no momento." };
  }
  if (status === 400 || status === 422) {
    return { status: 422, code: "MODEL_REQUEST_REJECTED", message: "Não foi possível processar a solicitação agora." };
  }
  return { status: 502, code: "PROVIDER_UNAVAILABLE", message: "Não foi possível gerar uma resposta agora." };
}

function translateGeminiFailure(status: number, summary: GeminiErrorSummary): { status: number; code: string; message: string } {
  if (status === 429 || summary.status === "RESOURCE_EXHAUSTED") {
    return { status: 429, code: "RATE_LIMITED", message: "O Gemini atingiu um limite de uso. Aguarde um pouco e tente novamente." };
  }
  if (status === 401 || status === 403 || summary.status === "UNAUTHENTICATED" || summary.status === "PERMISSION_DENIED") {
    return { status: 503, code: "PROVIDER_AUTH_ERROR", message: "A autenticação do Gemini falhou no servidor." };
  }
  if (status === 404 || summary.status === "NOT_FOUND") {
    return { status: 422, code: "MODEL_UNAVAILABLE", message: "O modelo Gemini escolhido não está disponível no momento." };
  }
  if (status === 400 || status === 422 || summary.status === "INVALID_ARGUMENT") {
    return { status: 422, code: "MODEL_REQUEST_REJECTED", message: "O Gemini não aceitou os parâmetros desta solicitação." };
  }
  return { status: 502, code: "PROVIDER_UNAVAILABLE", message: "Não foi possível gerar uma resposta pelo Gemini agora." };
}

function openRouterErrorStatus(error: unknown): number | null {
  if (!error || typeof error !== "object") return null;
  const status = Number((error as { statusCode?: unknown }).statusCode);
  return Number.isInteger(status) && status >= 100 && status <= 599 ? status : null;
}

function openRouterRequestReference(error: unknown): string {
  if (!error || typeof error !== "object") return "";
  const headers = (error as { headers?: Headers }).headers;
  if (!headers || typeof headers.get !== "function") return "";
  return safeProviderField(headers.get("x-openrouter-request-id") ?? headers.get("x-request-id"));
}

function translateOpenRouterFailure(status: number | null): { status: number; code: string; message: string } {
  if (status === 429) return { status: 429, code: "RATE_LIMITED", message: "O OpenRouter está ocupado. Aguarde um pouco e tente novamente." };
  if (status === 401 || status === 403) return { status: 503, code: "PROVIDER_AUTH_ERROR", message: "A autenticação do OpenRouter falhou no servidor." };
  if (status === 402) return { status: 402, code: "PROVIDER_PAYMENT_REQUIRED", message: "A conta OpenRouter precisa de créditos para concluir esta solicitação." };
  if (status === 404) return { status: 422, code: "MODEL_UNAVAILABLE", message: "Este modelo OpenRouter não está disponível no momento." };
  if (status === 400 || status === 422) return { status: 422, code: "MODEL_REQUEST_REJECTED", message: "O OpenRouter não aceitou os parâmetros desta solicitação." };
  return { status: 502, code: "PROVIDER_UNAVAILABLE", message: "Não foi possível gerar uma resposta pelo OpenRouter agora." };
}

function makeOpenRouterEventStream(source: AsyncIterable<unknown>): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  let iterator: AsyncIterator<unknown> | undefined;
  let cancelled = false;
  return new ReadableStream<Uint8Array>({
    start() {
      iterator = source[Symbol.asyncIterator]();
    },
    async pull(controller) {
      if (cancelled) return;
      try {
        const next = await iterator!.next();
        if (next.done) {
          controller.enqueue(encoder.encode("data: [DONE]\n\n"));
          controller.close();
        } else {
          controller.enqueue(encoder.encode(`data: ${JSON.stringify(next.value)}\n\n`));
        }
      } catch (error) {
        controller.error(error);
      }
    },
    async cancel(reason) {
      cancelled = true;
      try { await iterator?.return?.(reason); } catch { /* o provedor já encerrou o fluxo */ }
    },
  }, { highWaterMark: 0 });
}

function geminiChunkText(payload: Record<string, unknown>): string {
  const candidates = Array.isArray(payload.candidates) ? payload.candidates : [];
  const candidate = candidates[0];
  if (!candidate || typeof candidate !== "object" || Array.isArray(candidate)) return "";
  const content = (candidate as Record<string, unknown>).content;
  if (!content || typeof content !== "object" || Array.isArray(content)) return "";
  const parts = (content as Record<string, unknown>).parts;
  if (!Array.isArray(parts)) return "";
  return parts.map((part) => {
    if (!part || typeof part !== "object" || Array.isArray(part)) return "";
    const item = part as Record<string, unknown>;
    return item.thought !== true && typeof item.text === "string" ? item.text : "";
  }).join("");
}

function geminiGroundingPayload(payload: Record<string, unknown>): {
  sources: Array<{ title: string; url: string }>;
  searchSuggestionsHtml?: string;
} | null {
  const candidates = Array.isArray(payload.candidates) ? payload.candidates : [];
  const firstCandidate = candidates[0];
  if (!firstCandidate || typeof firstCandidate !== "object" || Array.isArray(firstCandidate)) return null;
  const metadata = (firstCandidate as Record<string, unknown>).groundingMetadata;
  if (!metadata || typeof metadata !== "object" || Array.isArray(metadata)) return null;
  const grounding = metadata as Record<string, unknown>;
  const chunks = Array.isArray(grounding.groundingChunks) ? grounding.groundingChunks : [];
  const sources: Array<{ title: string; url: string }> = [];
  const seen = new Set<string>();

  for (const chunk of chunks) {
    if (!chunk || typeof chunk !== "object" || Array.isArray(chunk)) continue;
    const web = (chunk as Record<string, unknown>).web;
    if (!web || typeof web !== "object" || Array.isArray(web)) continue;
    const record = web as Record<string, unknown>;
    const rawUrl = typeof record.uri === "string" ? record.uri.trim() : "";
    if (!rawUrl || rawUrl.length > 2048) continue;
    let parsedUrl: URL;
    try {
      parsedUrl = new URL(rawUrl);
    } catch {
      continue;
    }
    if (!["https:", "http:"].includes(parsedUrl.protocol) || parsedUrl.username || parsedUrl.password) continue;
    const url = parsedUrl.href;
    if (seen.has(url)) continue;
    seen.add(url);
    const title = typeof record.title === "string" ? record.title.replace(/\s+/g, " ").trim().slice(0, 180) : "";
    sources.push({ title: title || parsedUrl.hostname, url });
    if (sources.length >= 6) break;
  }

  const entryPoint = grounding.searchEntryPoint;
  const renderedContent = entryPoint && typeof entryPoint === "object" && !Array.isArray(entryPoint)
    ? (entryPoint as Record<string, unknown>).renderedContent
    : undefined;
  const searchSuggestionsHtml = typeof renderedContent === "string" && renderedContent.length <= 30_000
    ? renderedContent
    : undefined;
  if (sources.length === 0 && !searchSuggestionsHtml) return null;
  return { sources, ...(searchSuggestionsHtml ? { searchSuggestionsHtml } : {}) };
}

function makeGeminiEventStream(source: ReadableStream<Uint8Array>): ReadableStream<Uint8Array> {
  const reader = source.getReader();
  const encoder = new TextEncoder();
  const decoder = new TextDecoder();
  let buffer = "";
  let eventName = "";
  let dataLines: string[] = [];
  let upstreamDone = false;
  let providerFinished = false;
  let terminal = false;
  let cancelled = false;

  const closeWithError = (controller: ReadableStreamDefaultController<Uint8Array>) => {
    controller.enqueue(encoder.encode('event: error\ndata: {"error":true}\n\n'));
    controller.close();
    terminal = true;
  };

  const dispatchFrame = (controller: ReadableStreamDefaultController<Uint8Array>): "output" | "terminal" | null => {
    if (dataLines.length === 0) {
      eventName = "";
      return null;
    }
    const data = dataLines.join("\n");
    const currentEvent = eventName;
    dataLines = [];
    eventName = "";
    if (data.trim() === "[DONE]") {
      controller.enqueue(encoder.encode("data: [DONE]\n\n"));
      controller.close();
      terminal = true;
      return "terminal";
    }

    let payload: unknown;
    try {
      payload = JSON.parse(data);
    } catch {
      return null;
    }
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) return null;
    const record = payload as Record<string, unknown>;
    const candidates = Array.isArray(record.candidates) ? record.candidates : [];
    const firstCandidate = candidates[0] && typeof candidates[0] === "object" && !Array.isArray(candidates[0])
      ? candidates[0] as Record<string, unknown>
      : undefined;
    const finishReason = typeof firstCandidate?.finishReason === "string" ? firstCandidate.finishReason : "";
    if (finishReason) providerFinished = true;
    const blocked = Boolean(
      record.error
      || record.promptFeedback && typeof record.promptFeedback === "object"
        && (record.promptFeedback as Record<string, unknown>).blockReason
      || ["SAFETY", "RECITATION", "BLOCKLIST", "PROHIBITED_CONTENT", "SPII"].includes(finishReason),
    );
    if (currentEvent === "error" || blocked) {
      closeWithError(controller);
      return "terminal";
    }

    const grounding = geminiGroundingPayload(record);
    if (grounding) controller.enqueue(encoder.encode(`event: sources\ndata: ${JSON.stringify(grounding)}\n\n`));

    const content = geminiChunkText(record);
    if (!content) return null;
    const openAiChunk = { choices: [{ delta: { content } }] };
    controller.enqueue(encoder.encode(`data: ${JSON.stringify(openAiChunk)}\n\n`));
    return "output";
  };

  const processLine = (line: string, controller: ReadableStreamDefaultController<Uint8Array>): "output" | "terminal" | null => {
    if (line === "") return dispatchFrame(controller);
    if (line.startsWith(":")) return null;
    if (line.startsWith("event:")) eventName = line.slice(6).trim();
    else if (line.startsWith("data:")) dataLines.push(line.slice(5).replace(/^ /, ""));
    return null;
  };

  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      if (terminal || cancelled) return;
      try {
        while (!terminal && !cancelled) {
          const delimiterIndex = buffer.search(/[\r\n]/);
          if (delimiterIndex >= 0) {
            if (buffer[delimiterIndex] === "\r" && delimiterIndex === buffer.length - 1 && !upstreamDone) {
              // Wait for a possible LF byte so CRLF is consumed as one delimiter.
            } else {
              const delimiterLength = buffer[delimiterIndex] === "\r" && buffer[delimiterIndex + 1] === "\n" ? 2 : 1;
              const line = buffer.slice(0, delimiterIndex);
              buffer = buffer.slice(delimiterIndex + delimiterLength);
              const result = processLine(line, controller);
              if (result) return;
              continue;
            }
          }

          if (upstreamDone) {
            if (buffer) {
              const line = buffer;
              buffer = "";
              const result = processLine(line, controller);
              if (result) return;
            }
            const result = dispatchFrame(controller);
            if (result) return;
            if (!providerFinished) {
              closeWithError(controller);
              return;
            }
            controller.enqueue(encoder.encode("data: [DONE]\n\n"));
            controller.close();
            terminal = true;
            return;
          }

          const { value, done } = await reader.read();
          if (done) {
            upstreamDone = true;
            buffer += decoder.decode();
          } else {
            buffer += decoder.decode(value, { stream: true });
          }
        }
      } catch (error) {
        if (cancelled || terminal) return;
        controller.error(error);
      }
    },
    async cancel(reason) {
      cancelled = true;
      try { await reader.cancel(reason); } catch { /* fluxo já encerrado */ }
    },
  }, { highWaterMark: 0 });
}

function streamedText(value: unknown): string {
  if (typeof value === "string") return value;
  if (!Array.isArray(value)) return "";
  return value.map((part) => typeof part === "string"
    ? part
    : part && typeof part === "object" && typeof (part as Record<string, unknown>).text === "string"
      ? (part as Record<string, string>).text
      : "").join("");
}

function makeQuotaEventStream(source: ReadableStream<Uint8Array>, {
  request,
  requestId,
  userId,
  modelId,
  provider,
  quotaAtReservation,
  responseStartedAt,
}: {
  request: Request;
  requestId: string;
  userId: string;
  modelId: string;
  provider: string;
  quotaAtReservation: DailyQuota;
  responseStartedAt: number;
}): ReadableStream<Uint8Array> {
  const reader = source.getReader();
  const encoder = new TextEncoder();
  const decoder = new TextDecoder();
  let streamController: ReadableStreamDefaultController<Uint8Array> | undefined;
  let textBuffer = "";
  let eventName = "";
  let dataLines: string[] = [];
  let hasText = false;
  let settled = false;
  let completionInProgress = false;
  let renewalInProgress = false;
  let cancelled = false;
  let reservationMs = quotaAtReservation.requestReservationMs;
  let renewalTimer: ReturnType<typeof setTimeout> | undefined;
  let deadlineTimer: ReturnType<typeof setTimeout> | undefined;

  const clearTimers = () => {
    if (renewalTimer !== undefined) clearTimeout(renewalTimer);
    if (deadlineTimer !== undefined) clearTimeout(deadlineTimer);
    renewalTimer = undefined;
    deadlineTimer = undefined;
  };

  const writeEvent = (name: string, payload: unknown) => {
    if (!streamController || cancelled) return;
    streamController.enqueue(encoder.encode(`event: ${name}\ndata: ${JSON.stringify(payload)}\n\n`));
  };

  const closeStream = () => {
    const controller = streamController;
    if (!controller) return;
    try { controller.close(); } catch { /* fluxo já encerrado */ }
  };

  const finishFailure = async (reason: string, emitError = true) => {
    if (settled) return;
    settled = true;
    completionInProgress = false;
    clearTimers();
    request.signal.removeEventListener("abort", abortStream);
    console.error(`[bloudia-ai] ${provider} stream did not complete`, {
      requestId,
      modelId,
      failureStage: reason,
    });
    try { await reader.cancel(reason); } catch { /* fluxo já encerrado */ }
    const dailyQuota = await releaseDailyQuota(request, userId, modelId, requestId);
    if (!cancelled && emitError) {
      if (dailyQuota) writeEvent("quota", { dailyQuota: quotaPayload(dailyQuota) });
      writeEvent("error", { error: true, requestId });
      closeStream();
    }
  };

  const updateDeadline = () => {
    if (settled || completionInProgress || cancelled) return;
    if (deadlineTimer !== undefined) clearTimeout(deadlineTimer);
    const remainingMs = reservationMs - (performance.now() - responseStartedAt);
    if (remainingMs <= 0) {
      void finishFailure("quota_time_allowance_exhausted");
      return;
    }
    deadlineTimer = setTimeout(() => {
      if (settled || completionInProgress || cancelled) return;
      void finishFailure("quota_time_allowance_exhausted");
    }, Math.ceil(remainingMs));
  };

  const renewReservation = async () => {
    if (settled || completionInProgress || cancelled || request.signal.aborted || renewalInProgress) return;
    renewalInProgress = true;
    renewalTimer = undefined;
    const elapsedMs = Math.max(0, Math.ceil(performance.now() - responseStartedAt));
    const targetReservationMs = Math.min(DAILY_QUOTA_LIMIT_MS, elapsedMs + QUOTA_RESERVATION_LEASE_MS);

    try {
      if (targetReservationMs > reservationMs) {
        const extension = await extendDailyQuotaReservation(request, userId, requestId, targetReservationMs);
        if (settled || cancelled) return;
        if (extension.allowed) {
          if (extension.dailyQuota.requestReservationMs < targetReservationMs) {
            throw new Error("quota_service_invalid_extension");
          }
          reservationMs = extension.dailyQuota.requestReservationMs;
        }
        writeEvent("quota", { dailyQuota: quotaPayload(extension.dailyQuota) });
      }
    } catch (error) {
      if (!cancelled && !request.signal.aborted) logQuotaFailure("extend", requestId, error);
    } finally {
      renewalInProgress = false;
      updateDeadline();
      scheduleRenewal();
    }
  };

  const scheduleRenewal = () => {
    if (settled || completionInProgress || cancelled || request.signal.aborted || renewalInProgress) return;
    if (renewalTimer !== undefined) clearTimeout(renewalTimer);
    const remainingMs = reservationMs - (performance.now() - responseStartedAt);
    if (remainingMs <= 0) {
      updateDeadline();
      return;
    }
    const delay = Math.min(QUOTA_RENEWAL_MAX_DELAY_MS, Math.max(100, Math.floor(remainingMs / 2)));
    renewalTimer = setTimeout(() => { void renewReservation(); }, delay);
  };

  const finishSuccess = async () => {
    if (settled || completionInProgress) return;
    if (!hasText) {
      await finishFailure("empty_response");
      return;
    }
    completionInProgress = true;
    clearTimers();
    const responseDurationMs = Math.min(DAILY_QUOTA_LIMIT_MS, Math.max(0, Math.ceil(performance.now() - responseStartedAt)));
    try {
      await completeDailyQuota(request, userId, requestId, responseDurationMs);
    } catch (error) {
      logQuotaFailure("complete", requestId, error);
      // Repeating the same duration is safe if PostgREST lost an already-committed result.
      try {
        await completeDailyQuota(request, userId, requestId, responseDurationMs);
      } catch (retryError) {
        logQuotaFailure("complete_retry", requestId, retryError);
        completionInProgress = false;
        await finishFailure("quota_completion_failed");
        return;
      }
    }

    if (settled) return;
    settled = true;
    completionInProgress = false;
    request.signal.removeEventListener("abort", abortStream);

    let dailyQuota: DailyQuota | null = null;
    try {
      dailyQuota = await getDailyQuotaStatus(request, userId, null);
    } catch (error) {
      logQuotaFailure("status_after_completion", requestId, error);
    }
    if (!dailyQuota) {
      const usedMs = Math.min(quotaAtReservation.dailyLimitMs, quotaAtReservation.usedMs + responseDurationMs);
      const reservedMs = Math.max(0, quotaAtReservation.reservedMs - quotaAtReservation.requestReservationMs);
      dailyQuota = {
        ...quotaAtReservation,
        usedMs,
        reservedMs,
        remainingMs: Math.max(0, quotaAtReservation.dailyLimitMs - usedMs - reservedMs),
        requestReservationMs: 0,
      };
    }
    if (!cancelled) {
      writeEvent("quota", { dailyQuota: quotaPayload(dailyQuota) });
      const controller = streamController;
      if (controller) controller.enqueue(encoder.encode("data: [DONE]\n\n"));
      closeStream();
    }
  };

  const dispatchFrame = (): "done" | "provider_error" | null => {
    if (dataLines.length === 0) {
      eventName = "";
      return null;
    }
    const data = dataLines.join("\n");
    const currentEvent = eventName;
    dataLines = [];
    eventName = "";
    if (data.trim() === "[DONE]") return "done";

    let payload: unknown;
    try {
      payload = JSON.parse(data);
    } catch {
      return null;
    }
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) return null;
    const record = payload as Record<string, unknown>;
    if (currentEvent === "error" || record.type === "error" || record.error) return "provider_error";

    const choice = Array.isArray(record.choices) ? record.choices[0] as Record<string, unknown> | undefined : undefined;
    const delta = choice?.delta && typeof choice.delta === "object" ? choice.delta as Record<string, unknown> : undefined;
    const message = choice?.message && typeof choice.message === "object" ? choice.message as Record<string, unknown> : undefined;
    const content = streamedText(delta?.content ?? delta?.text ?? message?.content ?? choice?.text);
    if (content) hasText = true;

    if (!cancelled && streamController) {
      const prefix = currentEvent && currentEvent !== "message" ? `event: ${currentEvent}\n` : "";
      streamController.enqueue(encoder.encode(`${prefix}${data.split("\n").map((line) => `data: ${line}`).join("\n")}\n\n`));
    }
    return null;
  };

  const processLine = (line: string): "done" | "provider_error" | null => {
    if (line === "") return dispatchFrame();
    if (line.startsWith(":")) return null;
    if (line.startsWith("event:")) eventName = line.slice(6).trim();
    else if (line.startsWith("data:")) dataLines.push(line.slice(5).replace(/^ /, ""));
    return null;
  };

  const takeLines = (final = false): string[] => {
    const lines: string[] = [];
    let start = 0;
    for (let index = 0; index < textBuffer.length; index += 1) {
      const character = textBuffer[index];
      if (character !== "\n" && character !== "\r") continue;
      if (character === "\r" && index + 1 === textBuffer.length && !final) break;
      lines.push(textBuffer.slice(start, index));
      if (character === "\r" && textBuffer[index + 1] === "\n") index += 1;
      start = index + 1;
    }
    if (final && start < textBuffer.length) {
      lines.push(textBuffer.slice(start));
      start = textBuffer.length;
    }
    textBuffer = textBuffer.slice(start);
    return lines;
  };

  const processAvailableLines = (final = false): "done" | "provider_error" | null => {
    let result: "done" | "provider_error" | null = null;
    for (const line of takeLines(final)) {
      result = processLine(line);
      if (result) return result;
    }
    return result;
  };

  const abortStream = () => {
    if (settled || cancelled) return;
    cancelled = true;
    clearTimers();
    void reader.cancel().catch(() => {});
    void finishFailure("request_aborted", false);
    closeStream();
  };

  return new ReadableStream<Uint8Array>({
    start(controller) {
      streamController = controller;
      request.signal.addEventListener("abort", abortStream, { once: true });
      if (request.signal.aborted) abortStream();
      else {
        updateDeadline();
        scheduleRenewal();
      }
    },
    async pull() {
      if (cancelled || settled) return;
      try {
        const { value, done } = await reader.read();
        if (done) {
          textBuffer += decoder.decode();
          const terminal = processAvailableLines(true) ?? processLine("");
          if (terminal === "done") await finishSuccess();
          else await finishFailure(terminal === "provider_error" ? "provider_error" : hasText ? "incomplete_stream" : "empty_response");
          return;
        }
        textBuffer += decoder.decode(value, { stream: true });
        const terminal = processAvailableLines();
        if (terminal === "done") await finishSuccess();
        else if (terminal === "provider_error") await finishFailure("provider_error");
      } catch (error) {
        if (cancelled || settled) return;
        console.error(`[bloudia-ai] ${provider} stream read failed`, {
          requestId,
          modelId,
          cause: (error as Error)?.name ?? "UnknownError",
        });
        await finishFailure("stream_read_failed");
      }
    },
    async cancel(reason) {
      if (cancelled) return;
      cancelled = true;
      clearTimers();
      request.signal.removeEventListener("abort", abortStream);
      try { await reader.cancel(reason); } catch { /* fluxo já encerrado */ }
      if (!settled) await finishFailure("client_cancelled", false);
    },
  }, { highWaterMark: 0 });
}

async function sendGeminiChat({
  apiKey,
  modelId,
  modelConfig,
  request,
  requestId,
  userId,
  dailyQuota,
  messages,
  systemPrompt,
  responseStartedAt,
}: {
  apiKey: string;
  modelId: string;
  modelConfig: GeminiModelConfig;
  request: Request;
  requestId: string;
  userId: string;
  dailyQuota: DailyQuota;
  messages: ChatMessage[];
  systemPrompt: string;
  responseStartedAt: number;
}): Promise<Response> {
  const endpoint = `${GEMINI_MODELS_ENDPOINT}/${encodeURIComponent(modelId)}:streamGenerateContent?alt=sse`;
  const body: Record<string, unknown> = {
    contents: messages.map(({ role, content }) => ({
      role: role === "assistant" ? "model" : "user",
      parts: [{ text: content }],
    })),
    generationConfig: {
      maxOutputTokens: modelConfig.maxOutputTokens,
    },
  };
  if (modelConfig.googleSearch) body.tools = [{ google_search: {} }];
  if (systemPrompt) body.systemInstruction = { parts: [{ text: systemPrompt }] };

  let upstream: Response;
  try {
    upstream = await fetch(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-goog-api-key": apiKey,
      },
      body: JSON.stringify(body),
      signal: request.signal,
    });
  } catch (error) {
    const releasedQuota = await releaseDailyQuota(request, userId, modelId, requestId);
    if (request.signal.aborted || (error as Error)?.name === "AbortError") throw error;
    const networkCode = classifyNetworkFailure(error);
    console.error("[bloudia-ai] Gemini request failed", {
      operation: "chat",
      requestId,
      modelId,
      cause: (error as Error)?.name ?? "UnknownError",
      networkCode,
    });
    return errorResponse("PROVIDER_UNAVAILABLE", "Não foi possível gerar uma resposta agora.", 502, requestId, {
      provider: "gemini",
      failureStage: "upstream_network",
      networkCode,
      ...quotaDiagnostics(releasedQuota ?? dailyQuota),
    });
  }

  if (!upstream.ok) {
    const summary = await readGeminiError(upstream);
    logGeminiFailure("chat", requestId, modelId, upstream, summary);
    const failure = translateGeminiFailure(upstream.status, summary);
    const releasedQuota = await releaseDailyQuota(request, userId, modelId, requestId);
    return errorResponse(failure.code, failure.message, failure.status, requestId, {
      provider: "gemini",
      upstreamStatus: upstream.status,
      providerCode: summary.code,
      providerType: summary.status,
      providerRequestId: safeProviderField(
        upstream.headers.get("x-goog-request-id") ?? upstream.headers.get("x-request-id"),
      ),
      ...quotaDiagnostics(releasedQuota ?? dailyQuota),
    });
  }

  if (!upstream.body) {
    const releasedQuota = await releaseDailyQuota(request, userId, modelId, requestId);
    return errorResponse("PROVIDER_UNAVAILABLE", "O Gemini retornou um fluxo de resposta vazio.", 502, requestId, {
      provider: "gemini",
      ...quotaDiagnostics(releasedQuota ?? dailyQuota),
    });
  }

  let eventSource = upstream.body;
  if (upstream.headers.get("content-type")?.toLowerCase().includes("application/json")) {
    let payload: unknown;
    try {
      payload = await upstream.json();
    } catch {
      const releasedQuota = await releaseDailyQuota(request, userId, modelId, requestId);
      return errorResponse("PROVIDER_UNAVAILABLE", "A resposta do Gemini não pôde ser interpretada.", 502, requestId, {
        provider: "gemini",
        ...quotaDiagnostics(releasedQuota ?? dailyQuota),
      });
    }
    eventSource = new Response(`data: ${JSON.stringify(payload)}\n\n`).body!;
  }

  const headers = new Headers(CORS_HEADERS);
  headers.set("Cache-Control", "no-store");
  headers.set("Content-Type", "text/event-stream; charset=utf-8");
  headers.set("X-Request-Id", requestId);
  setQuotaHeaders(headers, dailyQuota);
  const managedStream = makeQuotaEventStream(makeGeminiEventStream(eventSource), {
    request,
    requestId,
    userId,
    modelId,
    provider: "Gemini",
    quotaAtReservation: dailyQuota,
    responseStartedAt,
  });
  return new Response(managedStream, { status: 200, headers });
}

async function sendOpenRouterChat({
  apiKey,
  modelId,
  modelConfig,
  request,
  requestId,
  userId,
  dailyQuota,
  messages,
  systemPrompt,
  temperature,
  responseStartedAt,
}: {
  apiKey: string;
  modelId: string;
  modelConfig: OpenRouterModelConfig;
  request: Request;
  requestId: string;
  userId: string;
  dailyQuota: DailyQuota;
  messages: ChatMessage[];
  systemPrompt: string;
  temperature: number;
  responseStartedAt: number;
}): Promise<Response> {
  const sdkMessages = [
    ...(systemPrompt ? [{ role: "system" as const, content: systemPrompt }] : []),
    ...messages,
  ];

  let stream: AsyncIterable<unknown>;
  try {
    const client = await createOpenRouterClient(apiKey);
    stream = await client.chat.send({
      chatRequest: {
        model: modelId,
        messages: sdkMessages,
        temperature,
        maxCompletionTokens: modelConfig.maxCompletionTokens,
        stream: true,
      },
    }, {
      signal: request.signal,
      retries: { strategy: "none" },
      timeoutMs: OPENROUTER_REQUEST_TIMEOUT_MS,
    }) as AsyncIterable<unknown>;
  } catch (error) {
    const releasedQuota = await releaseDailyQuota(request, userId, modelId, requestId);
    if (request.signal.aborted || (error as Error)?.name === "AbortError") throw error;
    const upstreamStatus = openRouterErrorStatus(error);
    const failure = translateOpenRouterFailure(upstreamStatus);
    const reference = openRouterRequestReference(error);
    console.error("[bloudia-ai] OpenRouter request failed", {
      operation: "chat",
      requestId,
      modelId,
      status: upstreamStatus ?? undefined,
      providerRequestId: reference || undefined,
      cause: (error as Error)?.name ?? "UnknownError",
    });
    return errorResponse(failure.code, failure.message, failure.status, requestId, {
      provider: "openrouter",
      ...(upstreamStatus ? { upstreamStatus } : { failureStage: "upstream_network", networkCode: classifyNetworkFailure(error) }),
      ...(reference ? { providerRequestId: reference } : {}),
      ...quotaDiagnostics(releasedQuota ?? dailyQuota),
    });
  }

  if (!stream || typeof stream[Symbol.asyncIterator] !== "function") {
    const releasedQuota = await releaseDailyQuota(request, userId, modelId, requestId);
    return errorResponse("PROVIDER_UNAVAILABLE", "O OpenRouter retornou uma resposta inválida.", 502, requestId, {
      provider: "openrouter",
      ...quotaDiagnostics(releasedQuota ?? dailyQuota),
    });
  }

  const headers = new Headers(CORS_HEADERS);
  headers.set("Cache-Control", "no-store");
  headers.set("Content-Type", "text/event-stream; charset=utf-8");
  headers.set("X-Request-Id", requestId);
  setQuotaHeaders(headers, dailyQuota);
  const source = makeOpenRouterEventStream(stream);
  const managedStream = makeQuotaEventStream(source, {
    request,
    requestId,
    userId,
    modelId,
    provider: "OpenRouter",
    quotaAtReservation: dailyQuota,
    responseStartedAt,
  });
  return new Response(managedStream, { status: 200, headers });
}

Deno.serve(async (request: Request): Promise<Response> => {
  if (request.method === "OPTIONS") return new Response("ok", { headers: CORS_HEADERS });
  const requestId = makeRequestId(request);
  if (request.method !== "POST") return errorResponse("METHOD_NOT_ALLOWED", "Use POST para enviar uma mensagem.", 405, requestId);
  if (!request.headers.get("Authorization")?.startsWith("Bearer ")) {
    return errorResponse("AUTH_REQUIRED", "Entre ou crie uma conta para conversar.", 401, requestId);
  }

  const userId = getAuthenticatedUserId(request);
  if (!userId) return errorResponse("AUTH_REQUIRED", "Entre ou crie uma conta para conversar.", 401, requestId);

  const contentLength = Number(request.headers.get("content-length") ?? 0);
  if (contentLength > MAX_REQUEST_BYTES) {
    return errorResponse("REQUEST_TOO_LARGE", "A mensagem é muito grande.", 413, requestId);
  }

  let bodyText: string | null;
  try {
    bodyText = await readLimitedBody(request);
  } catch {
    return errorResponse("INVALID_REQUEST", "Não foi possível ler a mensagem.", 400, requestId);
  }
  if (bodyText === null) return errorResponse("REQUEST_TOO_LARGE", "A mensagem é muito grande.", 413, requestId);

  let parsedInput: unknown;
  try {
    parsedInput = JSON.parse(bodyText);
  } catch {
    return errorResponse("INVALID_REQUEST", "Não foi possível ler a mensagem.", 400, requestId);
  }
  if (!parsedInput || typeof parsedInput !== "object" || Array.isArray(parsedInput)) {
    return errorResponse("INVALID_REQUEST", "A solicitação não foi reconhecida.", 400, requestId);
  }
  const input = parsedInput as Record<string, unknown>;
  if (input.action === "usage") {
    try {
      const modelUsage = await getDailyModelUsage(request, userId);
      return jsonResponse({ modelUsage }, 200, requestId);
    } catch (error) {
      logQuotaFailure("model_usage", requestId, error);
      return errorResponse("USAGE_SERVICE_UNAVAILABLE", "Não foi possível carregar seus tempos de resposta por modelo agora. Tente novamente.", 503, requestId);
    }
  }

  const credential = getGroqCredential();
  const apiKey = credential.apiKey;
  const openRouterCredential = getOpenRouterCredential();
  const geminiCredential = getGeminiCredential();

  if (input.action === "status") {
    if (credential.invalid) {
      console.error("[bloudia-ai] Groq credential has invalid header characters", { operation: "models", requestId });
    }
    if (openRouterCredential.invalid) {
      console.error("[bloudia-ai] OpenRouter credential has invalid header characters", { operation: "models", requestId });
    }
    if (geminiCredential.invalid) {
      console.error("[bloudia-ai] Gemini credential has invalid header characters", { operation: "models", requestId });
    }
    const [groqStatus, openRouterStatus, geminiStatus, dailyQuota] = await Promise.all([
      getModelStatus(apiKey, request, requestId),
      getOpenRouterModelStatus(openRouterCredential.apiKey, request, requestId),
      Promise.resolve(getGeminiModelStatus(geminiCredential)),
      getDailyQuotaStatus(request, userId).catch((error) => {
        logQuotaFailure("status", requestId, error);
        return null;
      }),
    ]);
    const modelIds = [...groqStatus.modelIds, ...openRouterStatus.modelIds, ...geminiStatus.modelIds];
    return jsonResponse({ configured: modelIds.length > 0, modelIds, dailyQuota: dailyQuota ? quotaPayload(dailyQuota) : null }, 200, requestId);
  }
  if (input.action !== "chat") {
    return errorResponse("UNKNOWN_ACTION", "A solicitação não foi reconhecida.", 400, requestId);
  }

  const requestedModelId = input.modelId === undefined ? DEFAULT_CHAT_MODEL_ID : input.modelId;
  if (typeof requestedModelId !== "string"
    || (!Object.hasOwn(GROQ_MODELS, requestedModelId)
      && !Object.hasOwn(OPENROUTER_MODELS, requestedModelId)
      && !Object.hasOwn(GEMINI_MODELS, requestedModelId))) {
    return errorResponse("MODEL_NOT_ALLOWED", "Este modelo não está disponível. Escolha outro modelo.", 400, requestId);
  }
  const messages = validateMessages(input.messages);
  if (!messages) return errorResponse("INVALID_MESSAGES", "A mensagem está vazia ou é grande demais.", 400, requestId);

  const useGemini = Object.hasOwn(GEMINI_MODELS, requestedModelId);
  const useOpenRouter = Object.hasOwn(OPENROUTER_MODELS, requestedModelId);
  if (useGemini) {
    if (geminiCredential.invalid) {
      console.error("[bloudia-ai] Gemini credential has invalid header characters", { operation: "chat", requestId });
      return errorResponse("ASSISTANT_CONFIGURATION_ERROR", "A credencial Gemini contém caracteres inválidos no servidor.", 503, requestId, {
        provider: "gemini",
        failureStage: "configuration",
      });
    }
    if (!geminiCredential.apiKey) {
      return errorResponse(
        "ASSISTANT_UNAVAILABLE",
        "Gemini não está configurado no servidor. Configure GEMINI_API_KEY nas secrets da Edge Function.",
        503,
        requestId,
        { provider: "gemini", failureStage: "configuration" },
      );
    }
  } else if (useOpenRouter) {
    if (openRouterCredential.invalid) {
      console.error("[bloudia-ai] OpenRouter credential has invalid header characters", { operation: "chat", requestId });
      return errorResponse("ASSISTANT_CONFIGURATION_ERROR", "A credencial OpenRouter contém caracteres inválidos no servidor.", 503, requestId, {
        provider: "openrouter",
        failureStage: "configuration",
      });
    }
    if (!openRouterCredential.apiKey) {
      return errorResponse(
        "ASSISTANT_UNAVAILABLE",
        "OpenRouter não está configurado no servidor. Crie uma chave em https://openrouter.ai/keys e configure OPENROUTER_API_KEY nas secrets da Edge Function.",
        503,
        requestId,
        { provider: "openrouter", failureStage: "configuration" },
      );
    }
  } else {
    if (credential.invalid) {
      console.error("[bloudia-ai] Groq credential has invalid header characters", { operation: "chat", requestId });
      return errorResponse("ASSISTANT_CONFIGURATION_ERROR", "A credencial do assistente contém caracteres inválidos no servidor.", 503, requestId, {
        provider: "groq",
        failureStage: "configuration",
      });
    }
    if (!apiKey) return errorResponse("ASSISTANT_UNAVAILABLE", "O assistente está indisponível agora.", 503, requestId, {
      provider: "groq",
      failureStage: "configuration",
    });
  }

  let reservation: QuotaReservation;
  try {
    reservation = await reserveDailyQuota(request, userId, requestedModelId, requestId);
  } catch (error) {
    // A timed-out RPC may have committed before its response was lost. Releasing
    // by the same request ID is idempotent and prevents an ambiguous charge.
    const releasedQuota = await releaseDailyQuota(request, userId, requestedModelId, requestId);
    logQuotaFailure("reserve", requestId, error);
    return errorResponse("QUOTA_SERVICE_UNAVAILABLE", "Não foi possível verificar seu orçamento diário compartilhado. Tente novamente.", 503, requestId, {
      provider: useGemini ? "gemini" : useOpenRouter ? "openrouter" : "groq",
      failureStage: "quota",
      ...(releasedQuota ? quotaDiagnostics(releasedQuota) : {}),
    });
  }
  if (!reservation.allowed) {
    return errorResponse(
      "DAILY_QUOTA_EXCEEDED",
      "O orçamento diário compartilhado de 5 horas está esgotado.",
      429,
      requestId,
      quotaDiagnostics(reservation.dailyQuota),
    );
  }

  const systemPrompt = typeof input.systemPrompt === "string" ? input.systemPrompt.slice(0, 10000).trim() : "";
  const temperature = clampNumber(input.temperature, 0, 2, 0.7);
  const responseStartedAt = performance.now();
  if (useGemini) {
    return await sendGeminiChat({
      apiKey: geminiCredential.apiKey,
      modelId: requestedModelId,
      modelConfig: GEMINI_MODELS[requestedModelId],
      request,
      requestId,
      userId,
      dailyQuota: reservation.dailyQuota,
      messages,
      responseStartedAt,
      systemPrompt,
    });
  }
  if (useOpenRouter) {
    return await sendOpenRouterChat({
      apiKey: openRouterCredential.apiKey,
      modelId: requestedModelId,
      modelConfig: OPENROUTER_MODELS[requestedModelId],
      request,
      requestId,
      userId,
      dailyQuota: reservation.dailyQuota,
      messages,
      responseStartedAt,
      systemPrompt,
      temperature,
    });
  }
  const modelConfig = GROQ_MODELS[requestedModelId];
  const body: Record<string, unknown> = {
    model: requestedModelId,
    messages: [
      ...(systemPrompt ? [{ role: "system", content: systemPrompt }] : []),
      ...messages,
    ],
    temperature,
    max_completion_tokens: modelConfig.maxCompletionTokens,
    stream: true,
  };
  if (modelConfig.reasoningEffort) body.reasoning_effort = modelConfig.reasoningEffort;
  if (modelConfig.includeReasoning !== undefined) body.include_reasoning = modelConfig.includeReasoning;

  let upstream: Response;
  try {
    upstream = await fetch(GROQ_CHAT_ENDPOINT, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify(body),
      signal: request.signal,
    });
  } catch (error) {
    const releasedQuota = await releaseDailyQuota(request, userId, requestedModelId, requestId);
    if (request.signal.aborted || (error as Error)?.name === "AbortError") throw error;
    const networkCode = classifyNetworkFailure(error);
    console.error("[bloudia-ai] Groq request failed", {
      operation: "chat",
      requestId,
      modelId: requestedModelId,
      cause: (error as Error)?.name ?? "UnknownError",
      networkCode,
    });
    return errorResponse("PROVIDER_UNAVAILABLE", "Não foi possível gerar uma resposta agora.", 502, requestId, {
      provider: "groq",
      failureStage: "upstream_network",
      networkCode,
      ...quotaDiagnostics(releasedQuota ?? reservation.dailyQuota),
    });
  }

  if (!upstream.ok) {
    const summary = await readGroqError(upstream);
    logGroqFailure("chat", requestId, upstream, summary, requestedModelId);
    const failure = translateGroqFailure(upstream.status, summary);
    const releasedQuota = await releaseDailyQuota(request, userId, requestedModelId, requestId);
    return errorResponse(failure.code, failure.message, failure.status, requestId, {
      provider: "groq",
      upstreamStatus: upstream.status,
      providerCode: summary.code,
      providerType: summary.type,
      providerParam: summary.param,
      providerRequestId: safeProviderField(upstream.headers.get("x-request-id")),
      ...quotaDiagnostics(releasedQuota ?? reservation.dailyQuota),
    });
  }

  if (!upstream.body) {
    const releasedQuota = await releaseDailyQuota(request, userId, requestedModelId, requestId);
    return errorResponse("PROVIDER_UNAVAILABLE", "O Groq retornou um fluxo de resposta vazio.", 502, requestId, {
      provider: "groq",
      ...quotaDiagnostics(releasedQuota ?? reservation.dailyQuota),
    });
  }

  let eventSource = upstream.body;
  if (upstream.headers.get("content-type")?.toLowerCase().includes("application/json")) {
    let payload: unknown;
    try {
      payload = await upstream.json();
    } catch {
      const releasedQuota = await releaseDailyQuota(request, userId, requestedModelId, requestId);
      return errorResponse("PROVIDER_UNAVAILABLE", "A resposta do Groq não pôde ser interpretada.", 502, requestId, {
        provider: "groq",
        ...quotaDiagnostics(releasedQuota ?? reservation.dailyQuota),
      });
    }
    eventSource = new Response(`data: ${JSON.stringify(payload)}\n\ndata: [DONE]\n\n`).body!;
  }

  const headers = new Headers(CORS_HEADERS);
  headers.set("Cache-Control", "no-store");
  headers.set("Content-Type", "text/event-stream; charset=utf-8");
  headers.set("X-Request-Id", requestId);
  setQuotaHeaders(headers, reservation.dailyQuota);
  const managedStream = makeQuotaEventStream(eventSource, {
    request,
    requestId,
    userId,
    modelId: requestedModelId,
    provider: "Groq",
    quotaAtReservation: reservation.dailyQuota,
    responseStartedAt,
  });
  return new Response(managedStream, { status: 200, headers });
});
