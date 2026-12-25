import { BLOUDIA_EXTERNAL_MODELS, discoverExternalModels } from "../_shared/bloudia-model-registry.js";
import { ARENA_ROUTER_MODEL_ID, ARENA_ROUTER_RESPONSE_MODEL_ID } from "../_shared/arena-adapter.js";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, content-type, x-client-request-id",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Max-Age": "86400",
  "Access-Control-Expose-Headers": "x-request-id, x-arena-routing-mode, retry-after",
};
const MAX_BODY = 256000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const API_ENDPOINT = "/v1/chat/completions";
const MODELS_ENDPOINT = "/v1/models";
type ApiTokenUsage = { prompt_tokens: number; completion_tokens: number; total_tokens: number };
function normalizeApiUsage(value: unknown): ApiTokenUsage | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const usage = value as Record<string, unknown>;
  const prompt = usage.prompt_tokens, completion = usage.completion_tokens, total = usage.total_tokens;
  if (!Number.isSafeInteger(prompt) || !Number.isSafeInteger(completion) || (prompt as number) < 0 || (completion as number) < 0) return null;
  const totalTokens = Number.isSafeInteger(total) && (total as number) >= 0 ? total as number : (prompt as number) + (completion as number);
  if (!Number.isSafeInteger(totalTokens)) return null;
  return { prompt_tokens: prompt as number, completion_tokens: completion as number, total_tokens: totalTokens };
}

function json(payload: unknown, status = 200, id: string = crypto.randomUUID()) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { ...CORS, "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", "x-request-id": id },
  });
}
function fail(code: string, message: string, status: number, id: string) {
  return json({ error: { message, type: status === 401 ? "authentication_error" : "invalid_request_error", code, request_id: id } }, status, id);
}
async function readBody(request: Request): Promise<string | null> {
  const reader = request.body?.getReader();
  if (!reader) return "";
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const item = await reader.read();
      if (item.done) break;
      if (!item.value) continue;
      total += item.value.byteLength;
      if (total > MAX_BODY) { await reader.cancel(); return null; }
      chunks.push(item.value);
    }
  } finally { reader.releaseLock(); }
  const output = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) { output.set(chunk, offset); offset += chunk.length; }
  return new TextDecoder().decode(output);
}
async function digest(value: string) {
  const result = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return [...new Uint8Array(result)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}
async function sign(userId: string, timestamp: string, requestId: string, secret: string) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const result = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(userId + "." + timestamp + "." + requestId));
  return [...new Uint8Array(result)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}
function serviceConfig() {
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")?.trim() ?? "";
  const baseUrl = (Deno.env.get("SUPABASE_URL") ?? "").replace(/\/+$/, "");
  if (!serviceKey || !baseUrl) throw new Error("service_configuration_missing");
  return { serviceKey, baseUrl };
}
async function serviceRest(path: string, init: RequestInit = {}) {
  const { serviceKey, baseUrl } = serviceConfig();
  const headers = new Headers(init.headers);
  headers.set("apikey", serviceKey);
  headers.set("Authorization", "Bearer " + serviceKey);
  headers.set("Content-Type", "application/json");
  headers.set("Accept", "application/json");
  headers.set("Accept-Encoding", "identity");
  return await fetch(baseUrl + "/rest/v1/" + path, { ...init, headers });
}
async function hasVerifiedProvider() {
  const configuredProviders = new Set(BLOUDIA_EXTERNAL_MODELS
    .filter((model) => (model.providerId !== "claude" || Deno.env.get("CLAUDE_API_ENABLED")?.trim().toLowerCase() === "true")
      && /^[\x21-\x7E]+$/.test(Deno.env.get(model.credentialName)?.trim() ?? ""))
    .map((model) => model.providerId));
  if (!configuredProviders.size) return false;
  try {
    const modelsQuery = new URLSearchParams({ select: "id,provider_id", status: "eq.available", model_type: "eq.chat_completion", limit: "100" });
    const modelsResponse = await serviceRest(`bloudia_models?${modelsQuery}`);
    if (!modelsResponse.ok) return false;
    const models = await modelsResponse.json();
    const cutoff = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();
    for (const model of Array.isArray(models) ? models : []) {
      if (!configuredProviders.has(model.provider_id) || typeof model.id !== "string") continue;
      const verificationQuery = new URLSearchParams({
        select: "id",
        model_id: `eq.${model.id}`,
        result: "eq.passed",
        method: "in.(provider_smoke_test,deployment_health)",
        verified_at: `gte.${cutoff}`,
        limit: "1",
      });
      const verificationResponse = await serviceRest(`bloudia_model_verifications?${verificationQuery}`);
      if (verificationResponse.ok && (await verificationResponse.json()).length) return true;
    }
  } catch {
    return false;
  }
  return false;
}

async function validateKey(key: string) {
  const response = await serviceRest("rpc/bloudia_validate_api_key", {
    method: "POST",
    body: JSON.stringify({ p_key_hash: await digest(key) }),
  });
  if (!response.ok) throw new Error("key_validation_failed");
  const rows = await response.json();
  const owner = Array.isArray(rows) && rows.length === 1 ? rows[0] : null;
  if (!owner || typeof owner.user_id !== "string" || !UUID.test(owner.user_id)
    || typeof owner.api_key_id !== "string" || !UUID.test(owner.api_key_id)) return null;
  return owner as { user_id: string; api_key_id: string; rate_limit_per_minute: number };
}
async function consumeRateLimit(owner: { api_key_id: string; rate_limit_per_minute: number }) {
  const response = await serviceRest("rpc/bloudia_consume_api_rate_limit", {
    method: "POST",
    body: JSON.stringify({ p_api_key_id: owner.api_key_id, p_limit: owner.rate_limit_per_minute }),
  });
  if (!response.ok) throw new Error("rate_limit_failed");
  const rows = await response.json();
  const rate = Array.isArray(rows) && rows.length === 1 ? rows[0] : null;
  return Boolean(rate && rate.allowed === true);
}
async function consumeStream(response: Response): Promise<{ content: string; usage: ApiTokenUsage | null; finishReason: string; routingMode: "router" | null }> {
  if (!response.ok || !response.body) throw new Error("core_unavailable");
  if ((response.headers.get("content-type") ?? "").includes("application/json")) {
    const payload = await response.json();
    if (typeof payload?.reply === "string" && payload.reply.trim()) return { content: payload.reply, usage: normalizeApiUsage(payload.usage), finishReason: "stop", routingMode: response.headers.get("x-arena-routing-mode") === "router" ? "router" : null };
    throw new Error("empty_core_response");
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "", output = "";
  let usage: ApiTokenUsage | null = null;
  let finishReason = "stop";
  let routingMode: "router" | null = response.headers.get("x-arena-routing-mode") === "router" ? "router" : null;
  const dispatch = (frame: string) => {
    const lines = frame.split(/\r?\n/);
    const eventName = lines.find((line) => line.startsWith("event:"))?.slice(6).trim() ?? "";
    const data = lines.filter((line) => line.startsWith("data:")).map((line) => line.slice(5).replace(/^ /, "")).join("\n");
    if (!data || data.trim() === "[DONE]") return;
    try {
      const payload = JSON.parse(data);
      if (eventName === "bloudia-usage") { usage = normalizeApiUsage(payload?.usage); return; }
      if (eventName === "bloudia-finish") {
        if (["stop", "length", "content_filter"].includes(payload?.finish_reason)) finishReason = payload.finish_reason;
        return;
      }
      if (eventName === "bloudia-routing" && payload?.mode === "router") { routingMode = "router"; return; }
      const content = payload?.choices?.[0]?.delta?.content;
      if (typeof content === "string") output += content;
    } catch { /* ignora frames auxiliares do Core */ }
  };
  while (true) {
    const item = await reader.read();
    if (item.done) break;
    buffer += decoder.decode(item.value, { stream: true });
    const frames = buffer.split(/\r?\n\r?\n/);
    buffer = frames.pop() ?? "";
    for (const frame of frames) dispatch(frame);
  }
  buffer += decoder.decode();
  if (buffer.trim()) dispatch(buffer);
  if (!output) throw new Error("empty_core_response");
  return { content: output, usage, finishReason, routingMode };
}
async function recordUsage(owner: { user_id: string; api_key_id: string }, requestId: string, status: number, startedAt: number, usage: ApiTokenUsage | null = null, endpoint = API_ENDPOINT) {
  try {
    const response = await serviceRest("bloudia_api_usage", {
      method: "POST",
      headers: { Prefer: "return=minimal" },
      body: JSON.stringify({
        api_key_id: owner.api_key_id,
        user_id: owner.user_id,
        request_id: requestId,
        endpoint,
        status_code: status,
        input_tokens: usage?.prompt_tokens ?? null,
        output_tokens: usage?.completion_tokens ?? null,
        total_tokens: usage?.total_tokens ?? null,
        latency_ms: Math.max(0, Math.round(performance.now() - startedAt)),
      }),
    });
    if (!response.ok) console.error("[bloudia-api-v1] Usage event could not be stored", { requestId, status: response.status });
  } catch {
    console.error("[bloudia-api-v1] Usage event storage unavailable", { requestId });
  }
}

async function streamingResponse(
  upstream: Response,
  owner: { user_id: string; api_key_id: string },
  requestId: string,
  startedAt: number,
  completionId: string,
  created: number,
  signal: AbortSignal,
  includeUsage: boolean,
  publicModel = "bloudia",
): Promise<Response> {
  const contentType = upstream.headers.get("content-type") ?? "";
  let fallbackText: string | null = null;
  let usage: ApiTokenUsage | null = null;
  let finishReason = "stop";
  if (contentType.includes("application/json")) {
    const payload = await upstream.json();
    fallbackText = typeof payload?.reply === "string" ? payload.reply : null;
    usage = normalizeApiUsage(payload?.usage);
    if (fallbackText === null) throw new Error("invalid_stream_fallback");
  } else if (!upstream.body) {
    throw new Error("stream_body_missing");
  }

  const reader = fallbackText === null ? upstream.body!.getReader() : null;
  const encoder = new TextEncoder();
  const decoder = new TextDecoder();
  let usageRecorded = false;
  const recordOnce = async (status: number) => {
    if (usageRecorded) return;
    usageRecorded = true;
    await recordUsage(owner, requestId, status, startedAt, usage);
  };
  const cancelUpstreamOnAbort = () => {
    if (!reader) return;
    try { void reader.cancel().catch(() => {}); } catch { /* fluxo já encerrado */ }
  };
  const chunk = (delta: Record<string, unknown>, finishReason: string | null = null) => ({
    id: completionId,
    object: "chat.completion.chunk",
    created,
    model: publicModel,
    choices: [{ index: 0, delta, finish_reason: finishReason }],
  });
  const body = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (value: string) => controller.enqueue(encoder.encode(value));
      const sendChunk = (value: unknown) => send(`data: ${JSON.stringify(value)}\n\n`);
      const finish = () => {
        sendChunk(chunk({}, finishReason));
        if (includeUsage && usage) sendChunk({ id: completionId, object: "chat.completion.chunk", created, model: publicModel, choices: [], usage });
        send("data: [DONE]\n\n");
      };
      try {
        sendChunk(chunk({ role: "assistant" }));
        if (fallbackText !== null) {
          if (fallbackText) sendChunk(chunk({ content: fallbackText }));
          finish();
          await recordOnce(200);
          controller.close();
          return;
        }

        let buffer = "";
        let ended = false;
        let failed = false;
        if (signal.aborted) cancelUpstreamOnAbort();
        else signal.addEventListener("abort", cancelUpstreamOnAbort, { once: true });
        const dispatch = (frame: string) => {
          const lines = frame.split(/\r?\n/);
          const eventName = lines.find((line) => line.startsWith("event:"))?.slice(6).trim() ?? "";
          const data = lines.filter((line) => line.startsWith("data:")).map((line) => line.slice(5).replace(/^ /, "")).join("\n");
          if (!data) return false;
          if (data.trim() === "[DONE]") return true;
          let payload: Record<string, unknown>;
          try {
            const parsed = JSON.parse(data);
            if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return false;
            payload = parsed as Record<string, unknown>;
          } catch { return false; }
          if (eventName === "bloudia-usage") {
            usage = normalizeApiUsage(payload.usage);
            return false;
          }
          if (eventName === "bloudia-finish") {
            if (["stop", "length", "content_filter"].includes(payload.finish_reason as string)) finishReason = payload.finish_reason as string;
            return false;
          }
          if (eventName === "bloudia-routing" && payload.mode === "router") {
            send(`event: bloudia-routing\ndata: ${JSON.stringify({ mode: "router", upstream_model: "arena-router" })}\n\n`);
            return false;
          }
          if (eventName === "error" || payload.error || payload.type === "error") {
            failed = true;
            send(`event: error\ndata: ${JSON.stringify({ error: { message: "O serviço de IA não conseguiu concluir a resposta.", code: "upstream_error" } })}\n\n`);
            return true;
          }
          const choices = payload.choices;
          const choice = Array.isArray(choices) ? choices[0] as Record<string, unknown> | undefined : undefined;
          const delta = choice?.delta && typeof choice.delta === "object" ? choice.delta as Record<string, unknown> : {};
          const content = delta.content ?? delta.text ?? choice?.text;
          const text = typeof content === "string"
            ? content
            : Array.isArray(content)
              ? content.map((part) => typeof part === "string" ? part : typeof part?.text === "string" ? part.text : "").join("")
              : "";
          if (text) sendChunk(chunk({ content: text }));
          return false;
        };

        while (!ended && !signal.aborted) {
          const item = await reader!.read();
          if (item.done) {
            buffer += decoder.decode();
            if (buffer.trim()) ended = dispatch(buffer);
            break;
          }
          buffer += decoder.decode(item.value, { stream: true });
          const frames = buffer.split(/\r?\n\r?\n/);
          buffer = frames.pop() ?? "";
          for (const frame of frames) {
            if (dispatch(frame)) { ended = true; break; }
          }
        }
        signal.removeEventListener("abort", cancelUpstreamOnAbort);
        if (signal.aborted) {
          await recordOnce(499);
          try { controller.close(); } catch { /* cliente já encerrou o fluxo */ }
          return;
        }
        if (failed) {
          send("data: [DONE]\n\n");
          await recordOnce(502);
        } else {
          finish();
          await recordOnce(200);
        }
        controller.close();
      } catch {
        signal.removeEventListener("abort", cancelUpstreamOnAbort);
        await recordOnce(signal.aborted ? 499 : 502);
        try {
          send(`event: error\ndata: ${JSON.stringify({ error: { message: "A transmissão foi interrompida.", code: "stream_interrupted" } })}\n\n`);
          send("data: [DONE]\n\n");
          controller.close();
        } catch { /* cliente cancelou o fluxo */ }
      }
    },
    async cancel(reason) {
      try { await reader?.cancel(reason); } catch { /* fluxo cancelado */ }
      await recordOnce(499);
    },
  }, { highWaterMark: 1 });

  return new Response(body, {
    status: 200,
    headers: {
      ...CORS,
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "x-request-id": requestId,
      ...(upstream.headers.get("x-arena-routing-mode") ? { "x-arena-routing-mode": upstream.headers.get("x-arena-routing-mode")! } : {}),
    },
  });
}

function requestKey(request: Request) {
  const authorization = request.headers.get("authorization") ?? "";
  const key = authorization.toLowerCase().startsWith("bearer bld_live_") ? authorization.slice(7).trim() : "";
  return /^bld_live_[A-Za-z0-9_-]{32,}$/.test(key) ? key : "";
}

Deno.serve(async (request: Request) => {
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
  const suppliedId = request.headers.get("x-client-request-id") ?? "";
  const requestId = /^[A-Za-z0-9_-]{1,80}$/.test(suppliedId) ? suppliedId : crypto.randomUUID();
  const startedAt = performance.now();
  if (!["GET", "POST"].includes(request.method)) return fail("method_not_allowed", "Use GET ou POST.", 405, requestId);

  const key = requestKey(request);
  if (!key) return fail("invalid_api_key", "Chave de API inválida ou ausente.", 401, requestId);
  let owner: { user_id: string; api_key_id: string; rate_limit_per_minute: number } | null;
  try { owner = await validateKey(key); }
  catch { return fail("authentication_unavailable", "Falha ao validar a chave de API.", 503, requestId); }
  if (!owner) return fail("invalid_api_key", "Chave inválida, expirada ou revogada.", 401, requestId);

  const path = new URL(request.url).pathname;
  if (request.method === "GET" && path.endsWith("/models")) {
    const finishModelsResponse = async (response: Response) => {
      await recordUsage(owner, requestId, response.status, startedAt, null, MODELS_ENDPOINT);
      return response;
    };
    let allowed: boolean;
    try { allowed = await consumeRateLimit(owner); }
    catch { return await finishModelsResponse(fail("rate_limit_service_unavailable", "Não foi possível validar o limite de uso.", 503, requestId)); }
    if (!allowed) {
      return await finishModelsResponse(fail("rate_limit_exceeded", "Limite de solicitações por minuto atingido. Aguarde e tente novamente.", 429, requestId));
    }

    const data: Array<Record<string, unknown>> = await hasVerifiedProvider() ? [{ id: "bloudia", object: "model", owned_by: "bloudia" }] : [];
    const arenaKey = Deno.env.get("ARENA_API_KEY")?.trim() ?? "";
    if (/^[\x21-\x7E]+$/.test(arenaKey)) {
      try {
        const catalog = await discoverExternalModels("arena", arenaKey);
        data.push(...catalog.data.filter((model: { id: string }) => model.id !== ARENA_ROUTER_RESPONSE_MODEL_ID).map((model: Record<string, unknown>) => ({ ...model, object: model.object ?? "model", owned_by: model.owned_by ?? "arena" })));
        if (!catalog.data.some((model: { id: string }) => model.id === ARENA_ROUTER_MODEL_ID)) {
          data.push({ id: ARENA_ROUTER_MODEL_ID, object: "model", owned_by: "arena" });
        }
      } catch (error) {
        const apiError = error && typeof error === "object" ? error as { status?: unknown; code?: unknown; retryAfter?: unknown } : {};
        const safeCode = typeof apiError.code === "string" && /^arena_[a-z_]{1,80}$/.test(apiError.code) ? apiError.code : "arena_upstream_unavailable";
        const status = apiError.status === 429 ? 429 : apiError.status === 504 ? 504 : apiError.status === 401 || apiError.status === 403 ? 503 : 502;
        const retryAfter = typeof apiError.retryAfter === "string" && /^\d{1,6}$/.test(apiError.retryAfter)
          ? String(Math.min(86_400, Number(apiError.retryAfter)))
          : null;
        if (data.length === 0) {
          const response = fail(safeCode, status === 429 ? "A descoberta de modelos está temporariamente limitada." : status === 504 ? "A descoberta de modelos excedeu o tempo limite." : status === 503 ? "A autenticação do provedor de modelos falhou." : "Não foi possível descobrir modelos do provedor.", status, requestId);
          if (status === 429 && retryAfter) response.headers.set("Retry-After", retryAfter);
          return await finishModelsResponse(response);
        }
        const response = json({ object: "list", data, warnings: [{ provider: "arena", code: safeCode, message: "A descoberta Arena está temporariamente indisponível." }] }, 200, requestId);
        if (status === 429 && retryAfter) response.headers.set("Retry-After", retryAfter);
        return await finishModelsResponse(response);
      }
    }
    return await finishModelsResponse(json({ object: "list", data }, 200, requestId));
  }
  const directFunctionPath = path.endsWith("/bloudia-api-v1");
  if (request.method !== "POST" || (!directFunctionPath && path !== "/" && !path.endsWith("/chat/completions"))) {
    return fail("not_found", "Endpoint não encontrado.", 404, requestId);
  }

  const raw = await readBody(request).catch(() => null);
  if (raw === null) return fail("request_too_large", "Solicitação muito grande.", 413, requestId);
  let input: Record<string, unknown>;
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("invalid_json");
    input = parsed;
  } catch { return fail("invalid_json", "JSON inválido.", 400, requestId); }
  const supportedParameters = new Set(["model", "messages", "temperature", "top_p", "stop", "max_tokens", "max_completion_tokens", "stream", "stream_options"]);
  const unsupportedParameter = Object.keys(input).find((parameter) => !supportedParameters.has(parameter));
  if (unsupportedParameter) return fail("unsupported_parameter", `Parâmetro não suportado: ${unsupportedParameter}.`, 400, requestId);
  const requestedModel = typeof input.model === "string" ? input.model : "";
  if (requestedModel !== "bloudia" && !/^[A-Za-z0-9][A-Za-z0-9._:/-]{0,159}$/.test(requestedModel)) return fail("model_not_found", "Modelo não disponível.", 404, requestId);
  if (requestedModel === "bloudia" && (input.top_p !== undefined || input.stop !== undefined)) return fail("unsupported_parameter", "top_p e stop estão disponíveis somente para modelos Arena selecionados diretamente.", 400, requestId);
  const hasMaxTokens = Object.prototype.hasOwnProperty.call(input, "max_tokens");
  const hasMaxCompletionTokens = Object.prototype.hasOwnProperty.call(input, "max_completion_tokens");
  if (hasMaxTokens && hasMaxCompletionTokens) return fail("conflicting_parameters", "Use apenas um entre max_tokens e max_completion_tokens.", 400, requestId);
  const requestedOutputTokens = hasMaxCompletionTokens ? input.max_completion_tokens : hasMaxTokens ? input.max_tokens : undefined;
  if ((hasMaxTokens || hasMaxCompletionTokens)
    && (!Number.isSafeInteger(requestedOutputTokens) || (requestedOutputTokens as number) < 1 || (requestedOutputTokens as number) > 16_384)) {
    return fail("invalid_max_tokens", "max_tokens deve ser um inteiro entre 1 e 16384.", 400, requestId);
  }
  if (!Array.isArray(input.messages) || !input.messages.length || input.messages.length > 80) return fail("invalid_messages", "Lista de mensagens inválida.", 400, requestId);

  const messages: Array<{ role: string; content: string }> = [];
  let chars = 0;
  for (const item of input.messages) {
    if (!item || typeof item !== "object" || Array.isArray(item)) return fail("invalid_messages", "Mensagem inválida.", 400, requestId);
    const message = item as Record<string, unknown>;
    if (!["system", "user", "assistant"].includes(String(message.role)) || typeof message.content !== "string" || message.content.length > 100000) {
      return fail("invalid_messages", "Mensagem inválida.", 400, requestId);
    }
    chars += message.content.length;
    if (chars > MAX_BODY) return fail("request_too_large", "Contexto muito grande.", 413, requestId);
    messages.push({ role: String(message.role), content: message.content });
  }
  if (!messages.some((message) => message.role === "user")) return fail("invalid_messages", "Inclua uma mensagem de usuário.", 400, requestId);
  if (input.temperature !== undefined && (typeof input.temperature !== "number" || !Number.isFinite(input.temperature) || input.temperature < 0 || input.temperature > 2)) {
    return fail("invalid_temperature", "temperature deve ficar entre 0 e 2.", 400, requestId);
  }
  if (input.top_p !== undefined && (typeof input.top_p !== "number" || !Number.isFinite(input.top_p) || input.top_p < 0 || input.top_p > 1)) {
    return fail("invalid_top_p", "top_p deve ficar entre 0 e 1.", 400, requestId);
  }
  if (input.stop !== undefined && !((typeof input.stop === "string" && input.stop.length <= 128) || (Array.isArray(input.stop) && input.stop.length > 0 && input.stop.length <= 8 && input.stop.every((item) => typeof item === "string" && item.length <= 128)))) {
    return fail("invalid_stop", "stop deve ser uma string ou uma lista de até 8 strings.", 400, requestId);
  }
  if (input.stream !== undefined && typeof input.stream !== "boolean") {
    return fail("invalid_stream", "stream deve ser booleano.", 400, requestId);
  }
  const rawStreamOptions = input.stream_options;
  if (rawStreamOptions !== undefined) {
    if (input.stream !== true || !rawStreamOptions || typeof rawStreamOptions !== "object" || Array.isArray(rawStreamOptions)) {
      return fail("invalid_stream_options", "stream_options só pode ser usado com stream: true.", 400, requestId);
    }
    const options = rawStreamOptions as Record<string, unknown>;
    if (Object.keys(options).some((key) => key !== "include_usage")
      || (options.include_usage !== undefined && typeof options.include_usage !== "boolean")) {
      return fail("invalid_stream_options", "A única opção de streaming suportada é include_usage (booleano).", 400, requestId);
    }
  }
  const streamOptions = rawStreamOptions as Record<string, unknown> | undefined;
  const includeUsage = streamOptions?.include_usage === true;

  let allowed: boolean;
  try { allowed = await consumeRateLimit(owner); }
  catch { return fail("rate_limit_service_unavailable", "Não foi possível validar o limite de uso.", 503, requestId); }
  if (!allowed) {
    await recordUsage(owner, requestId, 429, startedAt);
    return fail("rate_limit_exceeded", "Limite de solicitações por minuto atingido. Aguarde e tente novamente.", 429, requestId);
  }

  const { serviceKey, baseUrl } = serviceConfig();
  const timestamp = String(Date.now());
  const signature = await sign(owner.user_id, timestamp, requestId, serviceKey);
  let upstream: Response;
  try {
    upstream = await fetch(baseUrl + "/functions/v1/bloudia-provider-chat", {
      method: "POST",
      headers: {
        Authorization: "Bearer " + serviceKey,
        apikey: serviceKey,
        "Content-Type": "application/json",
        "x-bloudia-api-user": owner.user_id,
        "x-bloudia-api-timestamp": timestamp,
        "x-bloudia-api-request": requestId,
        "x-bloudia-api-signature": signature,
      },
      body: JSON.stringify({
        action: "provider-chat",
        captureUsage: true,
        ...(requestedModel !== "bloudia" ? { arenaModel: requestedModel } : {}),
        ...(requestedOutputTokens !== undefined ? { maxOutputTokens: requestedOutputTokens } : {}),
        messages: messages.filter((message) => message.role !== "system"),
        systemPrompt: messages.filter((message) => message.role === "system").map((message) => message.content).join("\n\n").slice(0, 10000),
        temperature: input.temperature,
        topP: input.top_p,
        stop: input.stop,
      }),
      signal: request.signal,
    });
  } catch {
    await recordUsage(owner, requestId, 502, startedAt);
    return fail("core_unavailable", "Serviço de IA indisponível.", 502, requestId);
  }

  if (!upstream.ok || !upstream.body) {
    const retryAfterRaw = upstream.headers.get("retry-after") ?? "";
    const retryAfter = /^\d{1,6}$/.test(retryAfterRaw) ? String(Math.min(86_400, Number(retryAfterRaw))) : null;
    const arenaStatus = requestedModel !== "bloudia";
    const status = upstream.status === 429 ? 429
      : upstream.status === 504 ? 504
      : arenaStatus && (upstream.status === 400 || upstream.status === 422) ? 400
      : arenaStatus && (upstream.status === 402 || upstream.status === 404) ? upstream.status
      : 502;
    const errorCode = status === 429 ? "rate_limit_exceeded"
      : status === 504 ? "upstream_timeout"
      : status === 402 ? "provider_payment_required"
      : status === 404 ? "model_not_found"
      : status === 400 ? "provider_request_rejected"
      : "core_unavailable";
    const errorMessage = status === 429 ? "O provedor está limitando solicitações. Aguarde e tente novamente."
      : status === 402 ? "O provedor não pode atender à solicitação no momento."
      : status === 404 ? "O modelo solicitado não está disponível."
      : status === 400 ? "O provedor rejeitou os parâmetros da solicitação."
      : "Não foi possível concluir a solicitação.";
    await recordUsage(owner, requestId, status, startedAt);
    const response = fail(errorCode, errorMessage, status, requestId);
    if (retryAfter) response.headers.set("Retry-After", retryAfter);
    return response;
  }
  if (input.stream === true) {
    try {
      const completionId = "chatcmpl-" + crypto.randomUUID().replace(/-/g, "");
      return await streamingResponse(upstream, owner, requestId, startedAt, completionId, Math.floor(Date.now() / 1000), request.signal, includeUsage, requestedModel);
    } catch {
      await recordUsage(owner, requestId, 502, startedAt);
      return fail("core_unavailable", "Não foi possível iniciar a transmissão.", 502, requestId);
    }
  }

  if ((upstream.headers.get("content-type") ?? "").includes("application/json")) {
    let payload: Record<string, unknown> | null = null;
    try { payload = await upstream.json(); } catch { /* invalid upstream JSON */ }
    const content = payload && typeof payload.reply === "string" ? payload.reply : "";
    if (!content) {
      await recordUsage(owner, requestId, 502, startedAt);
      return fail("core_unavailable", "Não foi possível concluir a solicitação.", 502, requestId);
    }
    const usage = normalizeApiUsage(payload?.usage);
    await recordUsage(owner, requestId, 200, startedAt, usage);
    const response = json({
      id: "chatcmpl-" + crypto.randomUUID().replace(/-/g, ""),
      object: "chat.completion",
      created: Math.floor(Date.now() / 1000),
      model: upstream.headers.get("x-arena-routing-mode") === "router" ? ARENA_ROUTER_MODEL_ID : requestedModel,
      choices: [{ index: 0, message: { role: "assistant", content }, finish_reason: "stop" }],
      usage,
    }, 200, requestId);
    const routingMode = upstream.headers.get("x-arena-routing-mode");
    if (routingMode) response.headers.set("x-arena-routing-mode", routingMode);
    return response;
  }

  let result: { content: string; usage: ApiTokenUsage | null; finishReason: string; routingMode: "router" | null };
  try { result = await consumeStream(upstream); }
  catch {
    await recordUsage(owner, requestId, 502, startedAt);
    return fail("core_unavailable", "Não foi possível concluir a solicitação.", 502, requestId);
  }
  await recordUsage(owner, requestId, 200, startedAt, result.usage);
  const response = json({
    id: "chatcmpl-" + crypto.randomUUID().replace(/-/g, ""),
    object: "chat.completion",
    created: Math.floor(Date.now() / 1000),
    model: result.routingMode === "router" ? ARENA_ROUTER_MODEL_ID : requestedModel,
    choices: [{ index: 0, message: { role: "assistant", content: result.content }, finish_reason: result.finishReason }],
    usage: result.usage,
  }, 200, requestId);
  if (result.routingMode === "router") response.headers.set("x-arena-routing-mode", "router");
  return response;
});
