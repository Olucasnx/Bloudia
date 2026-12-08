const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Max-Age": "86400",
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
    return jsonResponse(await getModelStatus(apiKey, request, requestId));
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
    });
  }

  if (!upstream.ok) {
    const summary = await readGroqError(upstream);
    logGroqFailure("chat", requestId, upstream, summary, requestedModelId);
    const failure = translateGroqFailure(upstream.status, summary);
    return errorResponse(failure.code, failure.message, failure.status, requestId, {
      upstreamStatus: upstream.status,
      providerCode: summary.code,
      providerType: summary.type,
      providerParam: summary.param,
      providerRequestId: safeProviderField(upstream.headers.get("x-request-id")),
    });
  }

  const headers = new Headers(CORS_HEADERS);
  headers.set("Cache-Control", "no-store");
  headers.set("Content-Type", upstream.headers.get("content-type") ?? "text/event-stream; charset=utf-8");
  headers.set("X-Request-Id", requestId);
  return new Response(upstream.body, { status: upstream.status, headers });
});
