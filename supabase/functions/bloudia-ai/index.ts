import { OpenRouter } from "@openrouter/sdk";

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Max-Age": "86400",
  "Access-Control-Expose-Headers": "X-Chat-Quota-Model, X-Chat-Quota-Limit, X-Chat-Quota-Used, X-Chat-Quota-Remaining, X-Chat-Quota-Reset, X-Chat-Quota-Day",
};

const GROQ_CHAT_ENDPOINT = "https://api.groq.com/openai/v1/chat/completions";
const GROQ_MODELS_ENDPOINT = "https://api.groq.com/openai/v1/models";
const DEFAULT_GROQ_MODEL_ID = "openai/gpt-oss-120b";
const OPENROUTER_REQUEST_TIMEOUT_MS = 60000;
const MAX_REQUEST_BYTES = 700000;

type ChatMessage = { role: "user" | "assistant"; content: string };
type OpenRouterModelConfig = { maxCompletionTokens: number };
type GroqModelConfig = {
  maxCompletionTokens: number;
  reasoningEffort?: "low" | "none";
  includeReasoning?: boolean;
  preview?: boolean;
};
type GroqErrorSummary = { code: string; type: string; param: string };
type NetworkFailureCode =
  | "timeout"
  | "dns"
  | "tls"
  | "connection_refused"
  | "connection_reset"
  | "request_configuration"
  | "network_error";
type ChatQuota = {
  modelId: string;
  dailyLimit: number;
  used: number;
  remaining: number;
  resetAt: string;
  usageDay: string;
};
type QuotaReservation = { allowed: boolean; quota: ChatQuota };

const GROQ_MODELS: Record<string, GroqModelConfig> = Object.freeze({
  "openai/gpt-oss-120b": {
    maxCompletionTokens: 4096,
    reasoningEffort: "low",
    includeReasoning: false,
  },
  "openai/gpt-oss-20b": {
    maxCompletionTokens: 4096,
    reasoningEffort: "low",
    includeReasoning: false,
  },
  "qwen/qwen3.8-27b": {
    maxCompletionTokens: 4096,
    reasoningEffort: "none",
    preview: true,
  },
});

// Keep server routing allowlisted. These are canonical model slugs from the
// OpenRouter catalog, not provider names supplied by the browser.
const OPENROUTER_MODELS: Record<string, OpenRouterModelConfig> = Object.freeze({
  "meta/muse-ember-1.1:free": { maxCompletionTokens: 2048 },
});

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      ...CORS_HEADERS,
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}

function errorResponse(
  code: string,
  message: string,
  status: number,
  requestId?: string,
  diagnostics: Record<string, string | number> = {},
): Response {
  return jsonResponse({
    error: {
      ...diagnostics,
      code,
      message,
      ...(requestId ? { requestId } : {}),
    },
  }, status);
}

function makeRequestId(): string {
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

function createOpenRouterClient(apiKey: string): OpenRouter {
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

function parseQuotaRow(value: unknown, fallbackModelId = ""): ChatQuota | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const row = value as Record<string, unknown>;
  const modelId = typeof row.model_id === "string" ? row.model_id : fallbackModelId;
  const dailyLimit = Number(row.daily_limit);
  const used = Number(row.used);
  const remaining = Number(row.remaining);
  const resetAt = typeof row.reset_at === "string" ? row.reset_at : "";
  const usageDay = typeof row.usage_day === "string" ? row.usage_day : "";
  if (!Object.hasOwn(GROQ_MODELS, modelId)
    || !Number.isInteger(dailyLimit) || dailyLimit < 1
    || !Number.isInteger(used) || used < 0 || used > dailyLimit
    || !Number.isInteger(remaining) || remaining < 0 || remaining > dailyLimit
    || used + remaining !== dailyLimit
    || !Number.isFinite(Date.parse(resetAt))
    || !/^\d{4}-\d{2}-\d{2}$/.test(usageDay)) return null;
  return { modelId, dailyLimit, used, remaining, resetAt, usageDay };
}

async function getChatQuotaStatuses(request: Request, userId: string): Promise<ChatQuota[]> {
  const result = await callQuotaRpc(request, "bloudia_get_chat_quota_status", { p_user_id: userId }, request.signal);
  return quotaRows(result).map((row) => parseQuotaRow(row)).filter((quota): quota is ChatQuota => quota !== null);
}

async function reserveChatQuota(request: Request, userId: string, modelId: string, requestId: string): Promise<QuotaReservation> {
  const result = await callQuotaRpc(request, "bloudia_reserve_chat_quota", {
    p_user_id: userId,
    p_model_id: modelId,
    p_request_id: requestId,
  }, request.signal);
  const row = quotaRows(result)[0] as Record<string, unknown> | undefined;
  const quota = parseQuotaRow(row, modelId);
  if (!quota || typeof row?.allowed !== "boolean") throw new Error("quota_service_invalid_reservation");
  return { allowed: row.allowed, quota };
}

async function completeChatQuota(request: Request, userId: string, requestId: string): Promise<void> {
  await callQuotaRpc(request, "bloudia_complete_chat_quota", {
    p_user_id: userId,
    p_request_id: requestId,
  });
}

async function releaseChatQuota(request: Request, userId: string, modelId: string, requestId: string): Promise<ChatQuota | null> {
  try {
    const result = await callQuotaRpc(request, "bloudia_release_chat_quota", {
      p_user_id: userId,
      p_model_id: modelId,
      p_request_id: requestId,
    });
    return parseQuotaRow(quotaRows(result)[0], modelId);
  } catch (error) {
    console.error("[bloudia-ai] Chat quota release failed", {
      requestId,
      cause: error instanceof Error ? error.message : "UnknownError",
    });
    return null;
  }
}

function logQuotaFailure(operation: string, requestId: string, error: unknown): void {
  const message = error instanceof Error ? error.message : "UnknownError";
  const safeCause = /^quota_service_(configuration_missing|request_failed|invalid_response|invalid_reservation|http_\d{3})$/.test(message)
    ? message
    : "quota_service_error";
  console.error("[bloudia-ai] Chat quota service failed", { operation, requestId, cause: safeCause });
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
  return value.replace(/[^a-zA-Z0-9_.:-]/g, "").slice(0, 80);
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
  if (!apiKey) return { configured: false, modelIds: [] };

  const client = createOpenRouterClient(apiKey);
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

function quotaDiagnostics(quota: ChatQuota): Record<string, string | number> {
  return {
    modelId: quota.modelId,
    dailyLimit: quota.dailyLimit,
    used: quota.used,
    remaining: quota.remaining,
    resetAt: quota.resetAt,
    usageDay: quota.usageDay,
  };
}

function setQuotaHeaders(headers: Headers, quota: ChatQuota): void {
  headers.set("X-Chat-Quota-Model", quota.modelId);
  headers.set("X-Chat-Quota-Limit", String(quota.dailyLimit));
  headers.set("X-Chat-Quota-Used", String(quota.used));
  headers.set("X-Chat-Quota-Remaining", String(quota.remaining));
  headers.set("X-Chat-Quota-Reset", quota.resetAt);
  headers.set("X-Chat-Quota-Day", quota.usageDay);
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

function makeOpenRouterEventStream(source: AsyncIterable<unknown>, request: Request, requestId: string): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  let iterator: AsyncIterator<unknown> | undefined;
  let streamController: ReadableStreamDefaultController<Uint8Array> | undefined;
  let cancelled = false;
  const closeOnAbort = () => {
    cancelled = true;
    request.signal.removeEventListener("abort", closeOnAbort);
    try { streamController?.close(); } catch { /* o fluxo já foi cancelado */ }
    try {
      const returned = iterator?.return?.();
      if (returned) void Promise.resolve(returned).catch(() => {});
    } catch { /* o provedor já encerrou o fluxo */ }
  };

  return new ReadableStream<Uint8Array>({
    start(controller) {
      streamController = controller;
      iterator = source[Symbol.asyncIterator]();
      request.signal.addEventListener("abort", closeOnAbort, { once: true });
      if (request.signal.aborted) closeOnAbort();

      void (async () => {
        try {
          while (!cancelled) {
            const next = await iterator!.next();
            if (next.done) break;
            if (!cancelled) controller.enqueue(encoder.encode(`data: ${JSON.stringify(next.value)}\n\n`));
          }
          if (cancelled) return;
          controller.enqueue(encoder.encode("data: [DONE]\n\n"));
          controller.close();
        } catch (error) {
          if (cancelled || request.signal.aborted) return;
          console.error("[bloudia-ai] OpenRouter stream failed", {
            requestId,
            cause: (error as Error)?.name ?? "UnknownError",
          });
          controller.enqueue(encoder.encode('event: error\ndata: {"error":true}\n\n'));
          controller.enqueue(encoder.encode("data: [DONE]\n\n"));
          controller.close();
        } finally {
          request.signal.removeEventListener("abort", closeOnAbort);
        }
      })();
    },
    async cancel() {
      cancelled = true;
      request.signal.removeEventListener("abort", closeOnAbort);
      try { await iterator?.return?.(); } catch { /* o provedor já encerrou o fluxo */ }
    },
  });
}

async function sendOpenRouterChat({
  apiKey,
  modelId,
  modelConfig,
  request,
  requestId,
  messages,
  systemPrompt,
  temperature,
}: {
  apiKey: string;
  modelId: string;
  modelConfig: OpenRouterModelConfig;
  request: Request;
  requestId: string;
  messages: ChatMessage[];
  systemPrompt: string;
  temperature: number;
}): Promise<Response> {
  const client = createOpenRouterClient(apiKey);
  const sdkMessages = [
    ...(systemPrompt ? [{ role: "system" as const, content: systemPrompt }] : []),
    ...messages,
  ];

  let stream: AsyncIterable<unknown>;
  try {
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
    });
  }

  if (!stream || typeof stream[Symbol.asyncIterator] !== "function") {
    return errorResponse("PROVIDER_UNAVAILABLE", "O OpenRouter retornou uma resposta inválida.", 502, requestId, { provider: "openrouter" });
  }

  const headers = new Headers(CORS_HEADERS);
  headers.set("Cache-Control", "no-store");
  headers.set("Content-Type", "text/event-stream; charset=utf-8");
  headers.set("X-Request-Id", requestId);
  return new Response(makeOpenRouterEventStream(stream, request, requestId), { status: 200, headers });
}

Deno.serve(async (request: Request): Promise<Response> => {
  if (request.method === "OPTIONS") return new Response("ok", { headers: CORS_HEADERS });
  if (request.method !== "POST") return errorResponse("METHOD_NOT_ALLOWED", "Use POST para enviar uma mensagem.", 405);
  if (!request.headers.get("Authorization")?.startsWith("Bearer ")) {
    return errorResponse("AUTH_REQUIRED", "Entre ou crie uma conta para conversar.", 401);
  }

  const requestId = makeRequestId();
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
    return errorResponse("INVALID_REQUEST", "Não foi possível ler a mensagem.", 400, requestId);
  }
  const input = parsedInput as Record<string, unknown>;
  const credential = getGroqCredential();
  const apiKey = credential.apiKey;
  const openRouterCredential = getOpenRouterCredential();

  if (input.action === "status") {
    if (credential.invalid) {
      console.error("[bloudia-ai] Groq credential has invalid header characters", { operation: "models", requestId });
    }
    if (openRouterCredential.invalid) {
      console.error("[bloudia-ai] OpenRouter credential has invalid header characters", { operation: "models", requestId });
    }
    const [groqStatus, openRouterStatus, quotas] = await Promise.all([
      getModelStatus(apiKey, request, requestId),
      getOpenRouterModelStatus(openRouterCredential.apiKey, request, requestId),
      getChatQuotaStatuses(request, userId).catch((error) => {
        logQuotaFailure("status", requestId, error);
        return [] as ChatQuota[];
      }),
    ]);
    const modelIds = [...groqStatus.modelIds, ...openRouterStatus.modelIds];
    return jsonResponse({ configured: modelIds.length > 0, modelIds, quotas });
  }
  if (input.action !== "chat") {
    return errorResponse("UNKNOWN_ACTION", "A solicitação não foi reconhecida.", 400, requestId);
  }

  const requestedModelId = input.modelId === undefined ? DEFAULT_GROQ_MODEL_ID : input.modelId;
  if (typeof requestedModelId !== "string"
    || (!Object.hasOwn(GROQ_MODELS, requestedModelId) && !Object.hasOwn(OPENROUTER_MODELS, requestedModelId))) {
    return errorResponse("MODEL_NOT_ALLOWED", "Este modelo não está disponível. Escolha outro modelo.", 400, requestId);
  }
  const messages = validateMessages(input.messages);
  if (!messages) return errorResponse("INVALID_MESSAGES", "A mensagem está vazia ou é grande demais.", 400, requestId);

  if (Object.hasOwn(OPENROUTER_MODELS, requestedModelId)) {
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
    const systemPrompt = typeof input.systemPrompt === "string" ? input.systemPrompt.slice(0, 10000).trim() : "";
    const temperature = clampNumber(input.temperature, 0, 2, 0.7);
    return await sendOpenRouterChat({
      apiKey: openRouterCredential.apiKey,
      modelId: requestedModelId,
      modelConfig: OPENROUTER_MODELS[requestedModelId],
      request,
      requestId,
      messages,
      systemPrompt,
      temperature,
    });
  }

  const modelConfig = GROQ_MODELS[requestedModelId];
  if (credential.invalid) {
    console.error("[bloudia-ai] Groq credential has invalid header characters", { operation: "chat", requestId });
    return errorResponse("ASSISTANT_CONFIGURATION_ERROR", "A credencial do assistente contém caracteres inválidos no servidor.", 503, requestId, { failureStage: "configuration" });
  }
  if (!apiKey) return errorResponse("ASSISTANT_UNAVAILABLE", "O assistente está indisponível agora.", 503, requestId, { failureStage: "configuration" });

  let reservation: QuotaReservation;
  try {
    reservation = await reserveChatQuota(request, userId, requestedModelId, requestId);
  } catch (error) {
    // A timed-out RPC may have committed before its response was lost. Releasing by
    // the same request ID is idempotent and prevents that ambiguous reservation charging the user.
    const releasedQuota = await releaseChatQuota(request, userId, requestedModelId, requestId);
    logQuotaFailure("reserve", requestId, error);
    return errorResponse("QUOTA_SERVICE_UNAVAILABLE", "Não foi possível verificar seu limite diário. Tente novamente.", 503, requestId, {
      failureStage: "quota",
      ...(releasedQuota ? quotaDiagnostics(releasedQuota) : {}),
    });
  }
  if (!reservation.allowed) {
    return errorResponse(
      "MODEL_QUOTA_EXCEEDED",
      `Você atingiu o limite diário de ${reservation.quota.dailyLimit} mensagens deste modelo. Escolha outro modelo ou tente após a renovação.`,
      429,
      requestId,
      quotaDiagnostics(reservation.quota),
    );
  }

  const systemPrompt = typeof input.systemPrompt === "string" ? input.systemPrompt.slice(0, 10000).trim() : "";
  const temperature = clampNumber(input.temperature, 0, 2, 0.7);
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
    const releasedQuota = await releaseChatQuota(request, userId, requestedModelId, requestId);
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
      failureStage: "upstream_network",
      networkCode,
      ...quotaDiagnostics(releasedQuota ?? reservation.quota),
    });
  }

  if (!upstream.ok) {
    const summary = await readGroqError(upstream);
    logGroqFailure("chat", requestId, upstream, summary, requestedModelId);
    const failure = translateGroqFailure(upstream.status, summary);
    const releasedQuota = await releaseChatQuota(request, userId, requestedModelId, requestId);
    return errorResponse(failure.code, failure.message, failure.status, requestId, {
      upstreamStatus: upstream.status,
      providerCode: summary.code,
      providerType: summary.type,
      providerParam: summary.param,
      providerRequestId: safeProviderField(upstream.headers.get("x-request-id")),
      ...quotaDiagnostics(releasedQuota ?? reservation.quota),
    });
  }

  try {
    await completeChatQuota(request, userId, requestId);
  } catch (error) {
    logQuotaFailure("complete", requestId, error);
  }
  const headers = new Headers(CORS_HEADERS);
  headers.set("Cache-Control", "no-store");
  headers.set("Content-Type", upstream.headers.get("content-type") ?? "text/event-stream; charset=utf-8");
  headers.set("X-Request-Id", requestId);
  setQuotaHeaders(headers, reservation.quota);
  return new Response(upstream.body, { status: upstream.status, headers });
});
