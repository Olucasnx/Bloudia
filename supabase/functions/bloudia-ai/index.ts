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
const MAX_REQUEST_BYTES = 700000;

type ChatMessage = { role: "user" | "assistant"; content: string };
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

  if (input.action === "status") {
    if (credential.invalid) {
      console.error("[bloudia-ai] Groq credential has invalid header characters", { operation: "models", requestId });
    }
    const [status, quotas] = await Promise.all([
      getModelStatus(apiKey, request, requestId),
      getChatQuotaStatuses(request, userId).catch((error) => {
        logQuotaFailure("status", requestId, error);
        return [] as ChatQuota[];
      }),
    ]);
    return jsonResponse({ ...status, quotas });
  }
  if (input.action !== "chat") {
    return errorResponse("UNKNOWN_ACTION", "A solicitação não foi reconhecida.", 400, requestId);
  }

  const requestedModelId = input.modelId === undefined ? DEFAULT_GROQ_MODEL_ID : input.modelId;
  if (typeof requestedModelId !== "string" || !Object.hasOwn(GROQ_MODELS, requestedModelId)) {
    return errorResponse("MODEL_NOT_ALLOWED", "Este modelo não está disponível. Escolha outro modelo.", 400, requestId);
  }
  const modelConfig = GROQ_MODELS[requestedModelId];
  const messages = validateMessages(input.messages);
  if (!messages) return errorResponse("INVALID_MESSAGES", "A mensagem está vazia ou é grande demais.", 400, requestId);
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
