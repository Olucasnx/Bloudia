const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info, x-client-request-id",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Max-Age": "86400",
  "Access-Control-Expose-Headers": "X-Request-Id, sb-request-id",
};

const MAX_REQUEST_BYTES = 700_000;
const USER_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
// Keep the retired chat ID readable in historical latency summaries; no chat is handled here.
const HISTORICAL_USAGE_MODEL_IDS = new Set([
  "glm-5.3-flash",
  "openai/gpt-oss-20b",
  "gemini-3.5-flash-lite",
  "gemma-4-31b-it",
]);

type DailyModelUsage = { modelId: string; responseCount: number; totalDurationMs: number };

function jsonResponse(payload: unknown, status = 200, requestId = ""): Response {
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

function errorResponse(code: string, message: string, status: number, requestId = ""): Response {
  return jsonResponse({ error: { code, message, ...(requestId ? { requestId } : {}) } }, status, requestId);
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

async function readLimitedBody(request: Request): Promise<string | null> {
  const declaredBytes = Number(request.headers.get("content-length") ?? 0);
  if (Number.isFinite(declaredBytes) && declaredBytes > MAX_REQUEST_BYTES) return null;
  const reader = request.body?.getReader();
  if (!reader) return "";
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      if (!value) continue;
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
    if (!HISTORICAL_USAGE_MODEL_IDS.has(modelId)
      || seenModelIds.has(modelId)
      || !Number.isSafeInteger(responseCount) || responseCount < 1
      || !Number.isSafeInteger(totalDurationMs) || totalDurationMs < 0) return null;
    seenModelIds.add(modelId);
    rows.push({ modelId, responseCount, totalDurationMs });
  }
  return rows;
}

async function getDailyModelUsage(request: Request, userId: string): Promise<DailyModelUsage[]> {
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")?.trim();
  if (!serviceRoleKey) throw new Error("usage_service_configuration_missing");
  const baseUrl = (Deno.env.get("SUPABASE_URL") || new URL(request.url).origin).replace(/\/+$/, "");
  let response: Response;
  try {
    response = await fetch(`${baseUrl}/rest/v1/rpc/bloudia_get_daily_model_response_usage`, {
      method: "POST",
      headers: {
        apikey: serviceRoleKey,
        Authorization: `Bearer ${serviceRoleKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ p_user_id: userId }),
      signal: request.signal,
    });
  } catch {
    throw new Error("usage_service_request_failed");
  }
  if (!response.ok) {
    try { await response.body?.cancel(); } catch { /* resposta já encerrada */ }
    throw new Error(`usage_service_http_${response.status}`);
  }
  let value: unknown;
  try {
    value = await response.json();
  } catch {
    throw new Error("usage_service_invalid_response");
  }
  const modelUsage = parseDailyModelUsageRows(value);
  if (!modelUsage) throw new Error("usage_service_invalid_usage");
  return modelUsage;
}

function logUsageFailure(requestId: string, error: unknown): void {
  const message = error instanceof Error ? error.message : "UnknownError";
  const cause = /^usage_service_(configuration_missing|request_failed|invalid_response|invalid_usage|http_\d{3})$/.test(message)
    ? message
    : "usage_service_error";
  console.error("[bloudia-ai] Historical usage lookup failed", { requestId, cause });
}

Deno.serve(async (request: Request): Promise<Response> => {
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS_HEADERS });
  const requestId = makeRequestId(request);
  if (request.method !== "POST") return errorResponse("METHOD_NOT_ALLOWED", "Use POST para consultar o histórico de latência.", 405, requestId);
  if (!request.headers.get("Authorization")?.startsWith("Bearer ")) {
    return errorResponse("AUTH_REQUIRED", "Entre na sua conta do Bloudia para continuar.", 401, requestId);
  }

  const userId = getAuthenticatedUserId(request);
  if (!userId) return errorResponse("AUTH_REQUIRED", "Entre na sua conta do Bloudia para continuar.", 401, requestId);
  const contentLength = Number(request.headers.get("content-length") ?? 0);
  if (contentLength > MAX_REQUEST_BYTES) return errorResponse("REQUEST_TOO_LARGE", "A solicitação é muito grande.", 413, requestId);

  let bodyText: string | null;
  try {
    bodyText = await readLimitedBody(request);
  } catch {
    return errorResponse("INVALID_REQUEST", "Não foi possível ler a solicitação.", 400, requestId);
  }
  if (bodyText === null) return errorResponse("REQUEST_TOO_LARGE", "A solicitação é muito grande.", 413, requestId);

  let input: unknown;
  try {
    input = JSON.parse(bodyText);
  } catch {
    return errorResponse("INVALID_REQUEST", "Envie um corpo JSON válido.", 400, requestId);
  }
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    return errorResponse("INVALID_REQUEST", "Envie um corpo JSON válido.", 400, requestId);
  }
  const action = (input as Record<string, unknown>).action;
  if (action !== "usage") {
    if (action === "chat" || action === "status") {
      return errorResponse("LEGACY_CHAT_DISABLED", "Esta rota antiga foi desativada. Use o chat hospedado atualizado.", 410, requestId);
    }
    return errorResponse("UNKNOWN_ACTION", "A solicitação não foi reconhecida.", 400, requestId);
  }

  try {
    const modelUsage = await getDailyModelUsage(request, userId);
    return jsonResponse({ modelUsage }, 200, requestId);
  } catch (error) {
    if (request.signal.aborted) throw error;
    logUsageFailure(requestId, error);
    return errorResponse("USAGE_SERVICE_UNAVAILABLE", "Não foi possível carregar seus tempos de resposta por modelo agora. Tente novamente.", 503, requestId);
  }
});
