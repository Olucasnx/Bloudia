import { PRODUCTION_SUPABASE_CONFIG, STAGING_SUPABASE_CONFIG } from "../services/supabaseConfig.js";

// This Vercel route is only an authenticated relay. Provider credentials stay in Supabase Edge Function secrets.
const MAX_REQUEST_BYTES = 700_000;
const ALLOWED_PRODUCTION_ORIGINS = new Set(["https://bloudia.vercel.app"]);
const ALLOWED_METHODS = "GET, POST, OPTIONS";
const ALLOWED_HEADERS = "Authorization, Content-Type, X-Bloudia-Supabase-Environment";
const FORWARDED_HEADERS = [
  "content-type",
  "cache-control",
  "x-request-id",
  "sb-request-id",
  "x-bloudia-proxy",
  "x-bloudia-handler",
  "x-bloudia-provider",
];

class ApiError extends Error {
  constructor(status, message, code = "") {
    super(message);
    this.status = status;
    this.code = code;
  }
}

function safeErrorType(error) {
  const name = error instanceof Error ? error.name : "UnknownError";
  return /^[A-Za-z][A-Za-z0-9]{0,31}$/.test(name) ? name : "UnknownError";
}

function headerValue(request, name) {
  const headers = request?.headers;
  if (!headers) return "";
  if (typeof headers.get === "function") return String(headers.get(name) ?? "");
  const value = headers[name.toLowerCase()] ?? headers[name] ?? "";
  return Array.isArray(value) ? String(value[0] ?? "") : String(value ?? "");
}

function normalizedHost(value) {
  const host = String(value ?? "").trim().toLowerCase().replace(/\.$/, "");
  if (!host || /[\s/@]/.test(host)) return "";
  try {
    return new URL(`https://${host}`).host.toLowerCase();
  } catch {
    return "";
  }
}

function isAllowedOrigin(origin, request) {
  if (!origin) return true;
  let parsed;
  try {
    parsed = new URL(origin);
  } catch {
    return false;
  }
  if (parsed.protocol !== "https:" && parsed.hostname !== "localhost" && parsed.hostname !== "127.0.0.1") return false;

  const requestHost = normalizedHost(headerValue(request, "host"));
  const forwardedProtocol = headerValue(request, "x-forwarded-proto").split(",")[0].trim().toLowerCase();
  const requestProtocol = forwardedProtocol === "https" || forwardedProtocol === "http"
    ? forwardedProtocol
    : request?.socket?.encrypted
      ? "https"
      : "http";
  if (requestHost && parsed.host.toLowerCase() === requestHost && parsed.protocol === `${requestProtocol}:`) return true;
  if (ALLOWED_PRODUCTION_ORIGINS.has(parsed.origin)) return true;

  const deploymentHosts = [process.env.VERCEL_URL, process.env.VERCEL_PROJECT_PRODUCTION_URL]
    .map(normalizedHost)
    .filter(Boolean);
  return deploymentHosts.includes(parsed.host.toLowerCase()) && parsed.protocol === "https:";
}

function setHeader(response, name, value) {
  response.setHeader?.(name, value);
}

function sendJson(response, status, payload) {
  response.statusCode = status;
  setHeader(response, "Content-Type", "application/json; charset=utf-8");
  setHeader(response, "Cache-Control", "no-store");
  response.end?.(JSON.stringify(payload));
}

function sendEmpty(response, status) {
  response.statusCode = status;
  setHeader(response, "Cache-Control", "no-store");
  response.end?.();
}

function configureCors(request, response) {
  const origin = headerValue(request, "origin");
  setHeader(response, "Vary", "Origin");
  setHeader(response, "Access-Control-Allow-Methods", ALLOWED_METHODS);
  setHeader(response, "Access-Control-Allow-Headers", ALLOWED_HEADERS);
  setHeader(response, "Access-Control-Max-Age", "86400");
  if (!isAllowedOrigin(origin, request)) return false;
  if (origin) setHeader(response, "Access-Control-Allow-Origin", origin);
  return true;
}

function utf8ByteLength(value) {
  return new TextEncoder().encode(value).byteLength;
}

async function readStreamBody(request) {
  if (typeof request?.[Symbol.asyncIterator] !== "function") return "";
  const chunks = [];
  let totalBytes = 0;
  for await (const chunk of request) {
    const bytes = typeof chunk === "string" ? new TextEncoder().encode(chunk) : new Uint8Array(chunk);
    totalBytes += bytes.byteLength;
    if (totalBytes > MAX_REQUEST_BYTES) throw new ApiError(413, "A solicitação é muito grande. Reduza o histórico e tente novamente.", "REQUEST_TOO_LARGE");
    chunks.push(bytes);
  }
  const body = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(body);
}

function parseJson(raw) {
  if (typeof raw !== "string" || !raw.trim()) throw new ApiError(400, "Envie um corpo JSON válido.", "INVALID_REQUEST");
  if (utf8ByteLength(raw) > MAX_REQUEST_BYTES) throw new ApiError(413, "A solicitação é muito grande. Reduza o histórico e tente novamente.", "REQUEST_TOO_LARGE");
  try {
    return JSON.parse(raw);
  } catch {
    throw new ApiError(400, "O corpo da solicitação não contém JSON válido.", "INVALID_REQUEST");
  }
}

async function readJsonBody(request) {
  let raw = request?.body;
  if (raw === undefined && typeof request?.json === "function") {
    try {
      raw = await request.json();
    } catch {
      throw new ApiError(400, "O corpo da solicitação não contém JSON válido.", "INVALID_REQUEST");
    }
  } else if (raw === undefined) {
    raw = await readStreamBody(request);
  }

  if (typeof raw === "string") return parseJson(raw);
  if (raw instanceof Uint8Array) return parseJson(new TextDecoder().decode(raw));
  if (raw && typeof raw === "object" && !Array.isArray(raw)) {
    let serialized;
    try {
      serialized = JSON.stringify(raw);
    } catch {
      throw new ApiError(400, "O corpo da solicitação não contém JSON válido.", "INVALID_REQUEST");
    }
    if (utf8ByteLength(serialized) > MAX_REQUEST_BYTES) {
      throw new ApiError(413, "A solicitação é muito grande. Reduza o histórico e tente novamente.", "REQUEST_TOO_LARGE");
    }
    return raw;
  }
  throw new ApiError(400, "Envie um corpo JSON válido.", "INVALID_REQUEST");
}

function makeRequestId() {
  try {
    return globalThis.crypto.randomUUID().replaceAll("-", "");
  } catch {
    return `req-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  }
}

function createRequestSignal(request, response) {
  const controller = new AbortController();
  const abort = () => controller.abort();
  if (request?.aborted === true || request?.signal?.aborted) abort();
  else request?.signal?.addEventListener?.("abort", abort, { once: true });

  const onRequestAbort = () => abort();
  const onResponseClose = () => {
    if (!response?.writableEnded) abort();
  };
  request?.once?.("aborted", onRequestAbort);
  response?.once?.("close", onResponseClose);

  return {
    signal: controller.signal,
    cleanup() {
      request?.signal?.removeEventListener?.("abort", abort);
      request?.removeListener?.("aborted", onRequestAbort);
      response?.removeListener?.("close", onResponseClose);
    },
  };
}

function makeSupabasePayload(input, action) {
  if (action === "provider-status" || action === "provider-models") return { action };
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new ApiError(400, "Envie um corpo JSON com `messages` ou `prompt`.", "INVALID_REQUEST");
  }
  const payload = { action: "provider-chat" };
  if (Object.hasOwn(input, "messages")) payload.messages = input.messages;
  if (Object.hasOwn(input, "prompt")) payload.prompt = input.prompt;
  if (Object.hasOwn(input, "systemPrompt")) payload.systemPrompt = input.systemPrompt;
  if (Object.hasOwn(input, "temperature")) payload.temperature = input.temperature;
  if (Object.hasOwn(input, "model")) payload.model = input.model;
  if (Object.hasOwn(input, "maxOutputTokens")) payload.maxOutputTokens = input.maxOutputTokens;
  return payload;
}

async function writeUpstreamResponse(upstream, response, signal) {
  response.statusCode = upstream.status;
  for (const name of FORWARDED_HEADERS) {
    const value = upstream.headers.get(name);
    if (value !== null) setHeader(response, name, value);
  }
  if (!upstream.headers.has("cache-control")) setHeader(response, "Cache-Control", "no-store");

  if (!upstream.body) {
    response.end?.();
    return;
  }

  const reader = upstream.body.getReader();
  const chunks = [];
  try {
    while (!signal.aborted) {
      const { value, done } = await reader.read();
      if (done) break;
      if (typeof response.write === "function") {
        if (response.write(Buffer.from(value)) === false) {
          await new Promise((resolve) => response.once?.("drain", resolve) ?? resolve());
        }
      } else {
        chunks.push(Buffer.from(value));
      }
    }
    if (typeof response.write === "function") response.end?.();
    else response.end?.(Buffer.concat(chunks).toString("utf8"));
  } catch {
    try { await reader.cancel(); } catch { /* fluxo já encerrado */ }
    if (!response.headersSent) {
      sendJson(response, 502, { error: { code: "EDGE_UPSTREAM_UNAVAILABLE", message: "A conexão com o serviço de IA foi interrompida. Tente novamente." } });
    } else {
      response.end?.();
    }
  } finally {
    reader.releaseLock?.();
  }
}

async function proxyToSupabase(request, response, action, input, authorization, environment) {
  const supabaseConfig = environment === "staging" ? STAGING_SUPABASE_CONFIG : PRODUCTION_SUPABASE_CONFIG;
  const supabaseAiProxyUrl = `${supabaseConfig.url}/functions/v1/bloudia-ai-proxy`;
  const requestId = makeRequestId();
  const upstreamStartedAt = Date.now();
  const connection = createRequestSignal(request, response);
  const controller = new AbortController();
  const abortForConnection = () => controller.abort();
  if (connection.signal.aborted) abortForConnection();
  else connection.signal.addEventListener("abort", abortForConnection, { once: true });
  const timeout = setTimeout(() => controller.abort(), 55_000);
  const signal = controller.signal;
  try {
    const upstream = await fetch(supabaseAiProxyUrl, {
      method: "POST",
      headers: {
        Accept: action === "provider-chat" ? "text/event-stream, application/json" : "application/json",
        Authorization: authorization,
        apikey: supabaseConfig.publishableKey,
        "Content-Type": "application/json",
        "X-Client-Info": `bloudia-vercel; request-id=${requestId}`,
      },
      body: JSON.stringify(makeSupabasePayload(input, action)),
      signal,
    });
    await writeUpstreamResponse(upstream, response, signal);
  } catch (error) {
    if (!connection.signal.aborted) {
      console.error("[api/agent] Supabase proxy request failed", {
        requestId,
        action,
        phase: "supabase_proxy",
        errorType: safeErrorType(error),
        elapsedMs: Math.max(0, Date.now() - upstreamStartedAt),
      });
      sendJson(response, 502, {
        error: {
          code: "EDGE_UPSTREAM_UNAVAILABLE",
          message: "Não foi possível conectar ao serviço de IA do Supabase. Tente novamente.",
          requestId,
        },
      });
    }
  } finally {
    clearTimeout(timeout);
    connection.signal.removeEventListener("abort", abortForConnection);
    connection.cleanup();
  }
}

export default async function agentHandler(request, response) {
  if (!configureCors(request, response)) {
    sendJson(response, 403, { error: { code: "ORIGIN_NOT_ALLOWED", message: "Esta origem não está autorizada a usar o assistente." } });
    return;
  }

  if (request.method === "OPTIONS") {
    sendEmpty(response, 204);
    return;
  }

  const requestedEnvironment = headerValue(request, "x-bloudia-supabase-environment").trim().toLowerCase();
  const environment = requestedEnvironment || "production";
  if (environment !== "production" && environment !== "staging") {
    sendJson(response, 400, { error: { code: "INVALID_SUPABASE_ENVIRONMENT", message: "Ambiente Supabase inválido." } });
    return;
  }

  if (request.method !== "GET" && request.method !== "POST") {
    setHeader(response, "Allow", ALLOWED_METHODS);
    sendJson(response, 405, { error: { code: "METHOD_NOT_ALLOWED", message: "Use GET, POST ou OPTIONS." } });
    return;
  }

  const authorization = headerValue(request, "authorization").trim();
  if (!/^Bearer\s+\S+$/i.test(authorization)) {
    sendJson(response, 401, { error: { code: "AUTH_REQUIRED", message: "Entre na sua conta do Bloudia para continuar." } });
    return;
  }

  if (request.method === "GET") {
    let wantsModels = false;
    try { wantsModels = new URL(request.url, "https://bloudia.invalid").searchParams.get("models") === "nightrouter"; } catch { /* mantém status padrão */ }
    await proxyToSupabase(request, response, wantsModels ? "provider-models" : "provider-status", null, authorization, environment);
    return;
  }

  if (!headerValue(request, "content-type").toLowerCase().includes("application/json")) {
    sendJson(response, 415, { error: { code: "UNSUPPORTED_MEDIA_TYPE", message: "Envie a solicitação como application/json." } });
    return;
  }

  try {
    const input = await readJsonBody(request);
    await proxyToSupabase(request, response, "provider-chat", input, authorization, environment);
  } catch (error) {
    if (error instanceof ApiError) {
      sendJson(response, error.status, { error: { code: error.code, message: error.message } });
      return;
    }
    sendJson(response, 500, { error: { code: "INTERNAL_ERROR", message: "Não foi possível processar a solicitação." } });
  }
}
