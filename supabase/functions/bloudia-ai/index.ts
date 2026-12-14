import { Ollama } from "ollama";

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info, x-client-request-id",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Max-Age": "86400",
  "Access-Control-Expose-Headers": "X-Request-Id, sb-request-id, X-Chat-Quota-Limit-Milliseconds, X-Chat-Quota-Used-Milliseconds, X-Chat-Quota-Reserved-Milliseconds, X-Chat-Quota-Remaining-Milliseconds, X-Chat-Quota-Request-Reservation-Milliseconds, X-Chat-Quota-Limit-Minutes, X-Chat-Quota-Used-Minutes, X-Chat-Quota-Reserved-Minutes, X-Chat-Quota-Remaining-Minutes, X-Chat-Quota-Request-Cost-Minutes, X-Chat-Quota-Reset, X-Chat-Quota-Day",
};

const OLLAMA_CLOUD_HOST = "https://ollama.com";
const DEFAULT_CHAT_MODEL_ID = "glm-5.3-flash";
const MAX_REQUEST_BYTES = 700000;

type ChatMessage = { role: "user" | "assistant"; content: string };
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
  "glm-5.3-flash",
  "openai/gpt-oss-20b",
  "gemini-3.5-flash-lite",
  "gemma-4-31b-it",
]);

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

type OllamaCredential = { apiKey: string; invalid: boolean };

function normalizeOllamaCredential(value: string | undefined): OllamaCredential {
  const apiKey = (value ?? "").trim();
  if (!apiKey) return { apiKey: "", invalid: false };
  if (!/^[\x21-\x7E]+$/.test(apiKey)) return { apiKey: "", invalid: true };
  return { apiKey, invalid: false };
}

function getOllamaCredential(): OllamaCredential {
  return normalizeOllamaCredential(Deno.env.get("OLLAMA_API_KEY"));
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

type OllamaChatStream = AsyncIterable<unknown> & { abort?: () => void };

function ollamaErrorStatus(error: unknown): number | null {
  if (!error || typeof error !== "object") return null;
  const status = Number((error as { status_code?: unknown; statusCode?: unknown }).status_code
    ?? (error as { statusCode?: unknown }).statusCode);
  return Number.isInteger(status) && status >= 100 && status <= 599 ? status : null;
}

function translateOllamaFailure(status: number | null): { status: number; code: string; message: string } {
  if (status === 429) return { status: 429, code: "RATE_LIMITED", message: "Ollama Cloud atingiu um limite de uso. Aguarde antes de tentar novamente." };
  if (status === 401 || status === 403) return { status: 502, code: "PROVIDER_AUTH_ERROR", message: "A autenticação do Ollama Cloud falhou no servidor." };
  if (status === 402) return { status: 402, code: "PROVIDER_PAYMENT_REQUIRED", message: "A conta Ollama Cloud precisa de créditos para concluir esta solicitação." };
  if (status === 404) return { status: 503, code: "MODEL_UNAVAILABLE", message: "O modelo glm-5.3-flash não está disponível no Ollama Cloud." };
  if (status === 400 || status === 422) return { status: 422, code: "MODEL_REQUEST_REJECTED", message: "O Ollama Cloud não aceitou os parâmetros desta solicitação." };
  return { status: 502, code: "PROVIDER_UNAVAILABLE", message: "Não foi possível gerar uma resposta pelo Ollama Cloud agora." };
}

function makeOllamaEventStream(source: OllamaChatStream, signal: AbortSignal): ReadableStream<Uint8Array> {
  const iterator = source[Symbol.asyncIterator]();
  const encoder = new TextEncoder();
  let terminal = false;
  let cancelled = false;
  const abort = () => {
    try { source.abort?.(); } catch { /* solicitação já encerrada */ }
  };
  const detachAbort = () => signal.removeEventListener("abort", abort);

  return new ReadableStream<Uint8Array>({
    start() {
      if (signal.aborted) abort();
      else signal.addEventListener("abort", abort, { once: true });
    },
    async pull(controller) {
      if (terminal || cancelled) return;
      try {
        while (!terminal && !cancelled) {
          const next = await iterator.next();
          if (next.done) {
            controller.enqueue(encoder.encode("data: [DONE]\n\n"));
            controller.close();
            terminal = true;
            detachAbort();
            return;
          }
          const payload = next.value && typeof next.value === "object" && !Array.isArray(next.value)
            ? next.value as Record<string, unknown>
            : {};
          const message = payload.message && typeof payload.message === "object" && !Array.isArray(payload.message)
            ? payload.message as Record<string, unknown>
            : {};
          const content = typeof message.content === "string" ? message.content : "";
          if (!content) continue;
          const openAiChunk = { choices: [{ delta: { content } }] };
          controller.enqueue(encoder.encode(`data: ${JSON.stringify(openAiChunk)}\n\n`));
          return;
        }
      } catch (error) {
        if (terminal || cancelled) return;
        terminal = true;
        detachAbort();
        controller.error(error);
      }
    },
    async cancel(reason) {
      if (cancelled) return;
      cancelled = true;
      detachAbort();
      abort();
      try { await iterator.return?.(reason); } catch { /* fluxo cancelado */ }
    },
  }, { highWaterMark: 0 });
}

function ollamaFetchForRequest(request: Request): typeof fetch {
  return (input, init = {}) => {
    const signals = [request.signal, init.signal]
      .filter((signal): signal is AbortSignal => signal instanceof AbortSignal);
    const signal = signals.length > 1 ? AbortSignal.any(signals) : signals[0];
    return fetch(input, { ...init, ...(signal ? { signal } : {}) });
  };
}

async function sendOllamaChat({
  apiKey,
  modelId,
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
  request: Request;
  requestId: string;
  userId: string;
  dailyQuota: DailyQuota;
  messages: ChatMessage[];
  systemPrompt: string;
  temperature: number;
  responseStartedAt: number;
}): Promise<Response> {
  let stream: OllamaChatStream | null = null;
  let requestFailed = false;
  let requestFailure: unknown;
  try {
    const client = new Ollama({
      host: OLLAMA_CLOUD_HOST,
      headers: { Authorization: `Bearer ${apiKey}` },
      fetch: ollamaFetchForRequest(request),
    });
    const chatMessages = [
      ...(systemPrompt ? [{ role: "system" as const, content: systemPrompt }] : []),
      ...messages,
    ];
    // The SDK awaits HTTP headers here, so upstream auth, payment, model and
    // rate-limit errors are returned before the Edge Function starts SSE.
    stream = await client.chat({
      model: modelId,
      messages: chatMessages,
      options: { temperature, num_predict: 4096 },
      stream: true,
    }) as unknown as OllamaChatStream;
  } catch (error) {
    requestFailed = true;
    requestFailure = error;
  }

  if (requestFailed) {
    const releasedQuota = await releaseDailyQuota(request, userId, modelId, requestId);
    if (request.signal.aborted || (requestFailure as Error)?.name === "AbortError") throw requestFailure;
    const upstreamStatus = ollamaErrorStatus(requestFailure);
    const failure = translateOllamaFailure(upstreamStatus);
    const networkCode = upstreamStatus ? "" : classifyNetworkFailure(requestFailure);
    console.error("[bloudia-ai] Ollama request failed", {
      operation: "chat",
      requestId,
      modelId,
      status: upstreamStatus ?? undefined,
      cause: (requestFailure as Error)?.name ?? "UnknownError",
      ...(networkCode ? { networkCode } : {}),
    });
    return errorResponse(failure.code, failure.message, failure.status, requestId, {
      provider: "ollama",
      ...(upstreamStatus
        ? { upstreamStatus }
        : { failureStage: "upstream_network", networkCode }),
      ...quotaDiagnostics(releasedQuota ?? dailyQuota),
    });
  }

  if (!stream || typeof stream[Symbol.asyncIterator] !== "function") {
    const releasedQuota = await releaseDailyQuota(request, userId, modelId, requestId);
    return errorResponse("PROVIDER_UNAVAILABLE", "Ollama Cloud retornou uma resposta inválida.", 502, requestId, {
      provider: "ollama",
      ...quotaDiagnostics(releasedQuota ?? dailyQuota),
    });
  }

  const headers = new Headers(CORS_HEADERS);
  headers.set("Cache-Control", "no-store");
  headers.set("Content-Type", "text/event-stream; charset=utf-8");
  headers.set("X-Request-Id", requestId);
  setQuotaHeaders(headers, dailyQuota);
  const managedStream = makeQuotaEventStream(makeOllamaEventStream(stream, request.signal), {
    request,
    requestId,
    userId,
    modelId,
    provider: "Ollama",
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

  const credential = getOllamaCredential();
  const apiKey = credential.apiKey;

  if (input.action === "status") {
    if (credential.invalid) {
      console.error("[bloudia-ai] Ollama credential has invalid header characters", { operation: "models", requestId });
    }
    const modelIds = apiKey ? [DEFAULT_CHAT_MODEL_ID] : [];
    const dailyQuota = await getDailyQuotaStatus(request, userId).catch((error) => {
      logQuotaFailure("status", requestId, error);
      return null;
    });
    return jsonResponse({
      configured: modelIds.length > 0,
      modelIds,
      dailyQuota: dailyQuota ? quotaPayload(dailyQuota) : null,
    }, 200, requestId);
  }
  if (input.action !== "chat") {
    return errorResponse("UNKNOWN_ACTION", "A solicitação não foi reconhecida.", 400, requestId);
  }

  const requestedModelId = input.modelId === undefined ? DEFAULT_CHAT_MODEL_ID : input.modelId;
  if (typeof requestedModelId !== "string" || requestedModelId !== DEFAULT_CHAT_MODEL_ID) {
    return errorResponse("MODEL_NOT_ALLOWED", "Este modelo não está disponível. Escolha glm-5.3-flash.", 400, requestId);
  }
  const messages = validateMessages(input.messages);
  if (!messages) return errorResponse("INVALID_MESSAGES", "A mensagem está vazia ou é grande demais.", 400, requestId);

  if (credential.invalid) {
    console.error("[bloudia-ai] Ollama credential has invalid header characters", { operation: "chat", requestId });
    return errorResponse("ASSISTANT_CONFIGURATION_ERROR", "A credencial do Ollama contém caracteres inválidos no servidor.", 503, requestId, {
      provider: "ollama",
      failureStage: "configuration",
    });
  }
  if (!apiKey) {
    return errorResponse(
      "ASSISTANT_UNAVAILABLE",
      "Ollama Cloud não está configurado no servidor. Configure OLLAMA_API_KEY nas secrets da Edge Function.",
      503,
      requestId,
      { provider: "ollama", failureStage: "configuration" },
    );
  }

  let reservation: QuotaReservation;
  try {
    reservation = await reserveDailyQuota(request, userId, requestedModelId, requestId);
  } catch (error) {
    const releasedQuota = await releaseDailyQuota(request, userId, requestedModelId, requestId);
    logQuotaFailure("reserve", requestId, error);
    return errorResponse("QUOTA_SERVICE_UNAVAILABLE", "Não foi possível verificar seu orçamento diário compartilhado. Tente novamente.", 503, requestId, {
      provider: "ollama",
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
  return await sendOllamaChat({
    apiKey,
    modelId: requestedModelId,
    request,
    requestId,
    userId,
    dailyQuota: reservation.dailyQuota,
    messages,
    systemPrompt,
    temperature,
    responseStartedAt,
  });
});
