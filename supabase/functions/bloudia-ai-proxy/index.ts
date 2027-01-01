// This thin relay exists so browser OPTIONS requests can receive CORS headers
// before authentication. Its gateway JWT check is disabled; every POST is
// forwarded to a JWT-verified function, which validates the user's original
// bearer token before running chat or speech generation.
const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, apikey, content-type, x-client-info, x-client-request-id",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Max-Age": "86400",
  "Access-Control-Expose-Headers":
    "X-Request-Id, sb-request-id, X-Bloudia-Proxy, X-Bloudia-Handler, X-Bloudia-Provider, X-Bloudia-Diagnostic-Store, X-Chat-Quota-Limit-Milliseconds, X-Chat-Quota-Used-Milliseconds, X-Chat-Quota-Reserved-Milliseconds, X-Chat-Quota-Remaining-Milliseconds, X-Chat-Quota-Request-Reservation-Milliseconds, X-Chat-Quota-Limit-Minutes, X-Chat-Quota-Used-Minutes, X-Chat-Quota-Reserved-Minutes, X-Chat-Quota-Remaining-Minutes, X-Chat-Quota-Request-Cost-Minutes, X-Chat-Quota-Reset, X-Chat-Quota-Day",
  "X-Bloudia-Proxy": "bloudia-ai-proxy",
};

const MAX_REQUEST_BYTES = 700000;
const FAILURE_DIAGNOSTICS_TABLE = "bloudia_agent_failure_diagnostics";
const FORWARDED_RESPONSE_HEADERS = [
  "cache-control",
  "content-type",
  "x-request-id",
  "sb-request-id",
  "x-bloudia-handler",
  "x-bloudia-provider",
  "x-chat-quota-limit-milliseconds",
  "x-chat-quota-used-milliseconds",
  "x-chat-quota-reserved-milliseconds",
  "x-chat-quota-remaining-milliseconds",
  "x-chat-quota-request-reservation-milliseconds",
  "x-chat-quota-limit-minutes",
  "x-chat-quota-used-minutes",
  "x-chat-quota-reserved-minutes",
  "x-chat-quota-remaining-minutes",
  "x-chat-quota-request-cost-minutes",
  "x-chat-quota-reset",
  "x-chat-quota-day",
];

type ProxyPayload = Record<string, unknown>;
type AgentProxyFailure = {
  baseUrl: string;
  payload: ProxyPayload;
  stage: string;
  errorType: string;
  errorKind: string;
  status?: number | null;
  failureCode?: string;
};

function requestIdFromRequest(request: Request): string {
  const directId = request.headers.get("x-client-request-id")?.trim() ?? "";
  if (/^[A-Za-z0-9_-]{1,80}$/.test(directId)) return directId;

  const clientInfoId = (request.headers.get("x-client-info") ?? "")
    .split(/[;,]/)
    .map((part) => part.trim())
    .find((part) => /^request-id=[A-Za-z0-9_-]{1,80}$/i.test(part))
    ?.slice("request-id=".length) ?? "";
  return /^[A-Za-z0-9_-]{1,80}$/.test(clientInfoId) ? clientInfoId : "";
}

function safeLogId(value: string | null): string {
  return typeof value === "string" && /^[A-Za-z0-9_.:-]{1,80}$/.test(value)
    ? value
    : "";
}

function safeErrorType(error: unknown): string {
  const name = error instanceof Error ? error.name : "UnknownError";
  return /^[A-Za-z][A-Za-z0-9]{0,31}$/.test(name) ? name : "UnknownError";
}

function requestWasAborted(request: Request, error: unknown): boolean {
  if (error instanceof Error && error.name === "AbortError") return true;
  try {
    return request.signal.aborted;
  } catch {
    return false;
  }
}

async function readLimitedBody(
  request: Request,
): Promise<Uint8Array<ArrayBuffer> | null> {
  const reader = request.body?.getReader();
  if (!reader) return new Uint8Array();

  const chunks: Uint8Array[] = [];
  let totalBytes = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      if (!value) continue;
      if (totalBytes + value.byteLength > MAX_REQUEST_BYTES) {
        try {
          await reader.cancel();
        } catch { /* o corpo já pode estar cancelado */ }
        return null;
      }
      totalBytes += value.byteLength;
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
  return body;
}

function jsonResponse(
  payload: unknown,
  status: number,
  requestId = "",
  diagnosticStore = "",
): Response {
  const headers = new Headers(CORS_HEADERS);
  headers.set("Content-Type", "application/json; charset=utf-8");
  headers.set("Cache-Control", "no-store");
  if (requestId) headers.set("X-Request-Id", requestId);
  if (diagnosticStore) {
    headers.set("X-Bloudia-Diagnostic-Store", diagnosticStore);
  }
  return new Response(JSON.stringify(payload), { status, headers });
}

function safeRecord(value: unknown): ProxyPayload | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as ProxyPayload
    : null;
}

async function safeAgentFailureCode(response: Response): Promise<string> {
  try {
    const payload = safeRecord(await response.clone().json());
    const error = safeRecord(payload?.error);
    const code = error?.code;
    return typeof code === "string" && /^[A-Z_]{3,64}$/.test(code)
      ? code
      : "AGENT_REQUEST_FAILED";
  } catch {
    return "AGENT_REQUEST_FAILED";
  }
}

async function persistAgentProxyFailure({
  baseUrl,
  payload,
  stage,
  errorType,
  errorKind,
  status = null,
  failureCode = "AGENT_REQUEST_FAILED",
}: AgentProxyFailure): Promise<string> {
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")?.trim() ??
    "";
  if (!baseUrl || !serviceRoleKey) return "not_configured";
  const action = typeof payload.action === "string" &&
      ["run", "approve", "reject", "status"].includes(payload.action)
    ? payload.action
    : "unknown";
  const safeErrorName = /^[A-Za-z][A-Za-z0-9]{0,31}$/.test(errorType)
    ? errorType
    : "UnknownError";
  const safeFailureCode = /^[A-Z_]{3,64}$/.test(failureCode)
    ? failureCode
    : "AGENT_REQUEST_FAILED";
  const row = {
    singleton: true,
    source: "proxy",
    occurred_at: new Date().toISOString(),
    action,
    failure_code: safeFailureCode,
    stage,
    provider: null,
    error_type: safeErrorName,
    error_kind: errorKind,
    http_status: status !== null && Number.isInteger(status) && status >= 100 &&
        status <= 599
      ? status
      : null,
  };
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 1500);
  let outcome = "network_error";
  try {
    const response = await fetch(
      `${baseUrl}/rest/v1/${FAILURE_DIAGNOSTICS_TABLE}`,
      {
        method: "POST",
        signal: controller.signal,
        headers: {
          apikey: serviceRoleKey,
          Authorization: `Bearer ${serviceRoleKey}`,
          "Content-Type": "application/json",
          Prefer: "resolution=merge-duplicates,return=minimal",
        },
        body: JSON.stringify(row),
      },
    );
    outcome = response.ok ? "stored" : `http_${response.status}`;
    if (!response.ok) {
      console.error("[bloudia-ai-proxy] Agent diagnostic write was rejected", {
        status: response.status,
      });
    }
  } catch (error) {
    outcome = error instanceof Error && error.name === "AbortError"
      ? "timeout"
      : "network_error";
    console.error("[bloudia-ai-proxy] Agent diagnostic write failed", {
      errorType: safeErrorType(error),
    });
  } finally {
    clearTimeout(timeoutId);
  }
  return outcome;
}

Deno.serve(async (request: Request): Promise<Response> => {
  let requestId = "";
  try {
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }

    requestId = requestIdFromRequest(request);
    if (request.method !== "POST") {
      return jsonResponse(
        {
          error: {
            code: "METHOD_NOT_ALLOWED",
            message: "Use POST para enviar uma mensagem.",
          },
        },
        405,
        requestId,
      );
    }

    if (!request.headers.get("authorization")?.startsWith("Bearer ")) {
      return jsonResponse(
        {
          error: {
            code: "AUTH_REQUIRED",
            message: "Entre ou crie uma conta para conversar.",
          },
        },
        401,
        requestId,
      );
    }
    if (!request.headers.get("apikey")?.trim()) {
      return jsonResponse(
        {
          error: {
            code: "AUTH_REQUIRED",
            message: "A solicitação não contém a chave pública do projeto.",
          },
        },
        401,
        requestId,
      );
    }

    const contentLength = Number(request.headers.get("content-length") ?? 0);
    if (contentLength > MAX_REQUEST_BYTES) {
      return jsonResponse(
        {
          error: {
            code: "REQUEST_TOO_LARGE",
            message: "A mensagem é muito grande.",
          },
        },
        413,
        requestId,
      );
    }

    let body: Uint8Array<ArrayBuffer> | null;
    try {
      body = await readLimitedBody(request);
    } catch {
      return jsonResponse(
        {
          error: {
            code: "INVALID_REQUEST",
            message: "Não foi possível ler a mensagem.",
          },
        },
        400,
        requestId,
      );
    }
    if (body === null) {
      return jsonResponse(
        {
          error: {
            code: "REQUEST_TOO_LARGE",
            message: "A mensagem é muito grande.",
          },
        },
        413,
        requestId,
      );
    }

    let parsedPayload: unknown;
    try {
      parsedPayload = JSON.parse(new TextDecoder().decode(body));
    } catch {
      return jsonResponse(
        {
          error: {
            code: "INVALID_REQUEST",
            message: "Envie um corpo JSON válido.",
          },
        },
        400,
        requestId,
      );
    }
    if (
      !parsedPayload || typeof parsedPayload !== "object" ||
      Array.isArray(parsedPayload)
    ) {
      return jsonResponse(
        {
          error: {
            code: "INVALID_REQUEST",
            message: "Envie um corpo JSON válido.",
          },
        },
        400,
        requestId,
      );
    }
    const payload = parsedPayload as Record<string, unknown>;

    let targetFunction = "";
    if (payload._route === "integrations") {
      targetFunction = "bloudia-integrations";
    } else if (payload._route === "agent") targetFunction = "bloudia-agent";
    else if (
      payload.action === "provider-chat" || payload.action === "provider-status" ||
      payload.action === "beat-media-models" || payload.action === "beat-media-create" ||
      payload.action === "beat-media-task"
    ) targetFunction = "bloudia-provider-chat";
    else if (payload.action === "speech") targetFunction = "bloudia-speech";
    else if (payload.action === "usage") targetFunction = "bloudia-ai";
    else if (payload.action === "chat" || payload.action === "status") {
      return jsonResponse(
        {
          error: {
            code: "LEGACY_CHAT_DISABLED",
            message:
              "Esta rota antiga foi desativada. Atualize o Bloudia e use o chat hospedado.",
          },
        },
        410,
        requestId,
      );
    } else {
      return jsonResponse(
        {
          error: {
            code: "UNKNOWN_ACTION",
            message: "A solicitação não foi reconhecida.",
          },
        },
        400,
        requestId,
      );
    }

    const upstreamHeaders = new Headers();
    for (
      const headerName of [
        "authorization",
        "apikey",
        "content-type",
        "x-client-info",
      ]
    ) {
      const value = request.headers.get(headerName);
      if (value) upstreamHeaders.set(headerName, value);
    }
    if (requestId) upstreamHeaders.set("x-client-request-id", requestId);

    let baseUrl = Deno.env.get("SUPABASE_URL") || new URL(request.url).origin;
    while (baseUrl.endsWith("/")) baseUrl = baseUrl.slice(0, -1);
    const upstreamStartedAt = performance.now();
    let upstream;
    try {
      upstream = await fetch(`${baseUrl}/functions/v1/${targetFunction}`, {
        method: "POST",
        headers: upstreamHeaders,
        body,
        signal: request.signal,
      });
    } catch (error) {
      if (requestWasAborted(request, error)) throw error;
      console.error("[bloudia-ai-proxy] upstream request failed", {
        requestId: requestId || undefined,
        targetFunction,
        elapsedMs: Math.max(
          0,
          Math.round(performance.now() - upstreamStartedAt),
        ),
        cause: error instanceof Error ? error.name : "UnknownError",
      });
      let diagnosticStore = "";
      if (targetFunction === "bloudia-agent") {
        diagnosticStore = await persistAgentProxyFailure({
          baseUrl,
          payload,
          stage: "proxy.agent_upstream_fetch",
          errorType: error instanceof Error ? error.name : "UnknownError",
          errorKind: "upstream_fetch_failed",
        });
      }
      return jsonResponse(
        {
          error: {
            code: "EDGE_UPSTREAM_UNAVAILABLE",
            message:
              "Não foi possível conectar ao serviço de IA. Tente novamente.",
            ...(requestId ? { requestId } : {}),
          },
        },
        502,
        requestId,
        diagnosticStore,
      );
    }

    const expectedHandler = targetFunction;
    const handlerReached =
      upstream.headers.get("x-bloudia-handler") === expectedHandler;
    let diagnosticStore = "";
    if (!upstream.ok) {
      console.error("[bloudia-ai-proxy] upstream returned non-success", {
        requestId: requestId || undefined,
        targetFunction,
        status: upstream.status,
        elapsedMs: Math.max(
          0,
          Math.round(performance.now() - upstreamStartedAt),
        ),
        handlerReached,
        supabaseRequestId: safeLogId(upstream.headers.get("sb-request-id")) ||
          undefined,
      });
      if (
        targetFunction === "bloudia-agent" && upstream.status >= 400 &&
        upstream.status !== 499
      ) {
        diagnosticStore = await persistAgentProxyFailure({
          baseUrl,
          payload,
          stage: handlerReached
            ? "proxy.agent_handler_http"
            : "proxy.agent_upstream_unreached",
          errorType: "ResponseError",
          errorKind: handlerReached
            ? "agent_http_failure"
            : "edge_gateway_http",
          status: upstream.status,
          failureCode: await safeAgentFailureCode(upstream),
        });
      }
    }

    const responseHeaders = new Headers(CORS_HEADERS);
    for (const headerName of FORWARDED_RESPONSE_HEADERS) {
      const value = upstream.headers.get(headerName);
      if (value !== null) responseHeaders.set(headerName, value);
    }
    if (handlerReached) {
      responseHeaders.set("X-Bloudia-Handler", expectedHandler);
    }
    if (diagnosticStore) {
      responseHeaders.set("X-Bloudia-Diagnostic-Store", diagnosticStore);
    }
    if (!responseHeaders.has("x-request-id") && requestId) {
      responseHeaders.set("X-Request-Id", requestId);
    }

    const responseBody = [204, 205, 304].includes(upstream.status)
      ? null
      : upstream.body;
    return new Response(responseBody, {
      status: upstream.status,
      statusText: upstream.statusText,
      headers: responseHeaders,
    });
  } catch (error) {
    if (requestWasAborted(request, error)) throw error;
    const errorType = safeErrorType(error);
    console.error("[bloudia-ai-proxy] Handler failed", {
      requestId: requestId || undefined,
      errorType,
    });
    return jsonResponse(
      {
        error: {
          code: "INTERNAL_ERROR",
          message: "Não foi possível processar a solicitação. Tente novamente.",
          ...(requestId ? { requestId } : {}),
        },
      },
      500,
      requestId,
    );
  }
});
