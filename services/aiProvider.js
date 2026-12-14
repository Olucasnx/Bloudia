import { DEFAULT_MODEL_ID, normalizeModelId } from "./modelCatalog.js";
import { formatQuotaHours, normalizeDailyQuota } from "./assistantStatus.js";
import { normalizeSources } from "../utils/sourceLinks.js";

function createAbortError() {
  if (typeof DOMException !== "undefined") return new DOMException("A geração foi interrompida.", "AbortError");
  const error = new Error("A geração foi interrompida.");
  error.name = "AbortError";
  return error;
}

function assertNotAborted(signal) {
  if (signal?.aborted) throw createAbortError();
}

function wait(milliseconds, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(createAbortError());
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", abort);
      resolve();
    }, milliseconds);
    const abort = () => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", abort);
      reject(createAbortError());
    };
    signal?.addEventListener("abort", abort, { once: true });
  });
}

function normalizedMessages(messages) {
  return (Array.isArray(messages) ? messages : [])
    .filter((message) => (message?.role === "user" || message?.role === "assistant") && typeof message.content === "string")
    .map((message) => ({ role: message.role, content: message.content }));
}

function makeDemoResponse(messages) {
  const lastUserMessage = [...messages].reverse().find((message) => message.role === "user")?.content ?? "";
  const excerpt = lastUserMessage.trim().replace(/\s+/g, " ").slice(0, 150);
  const excerptLine = excerpt ? `\n\n**Sua mensagem:** “${excerpt}${lastUserMessage.length > excerpt.length ? "…" : ""}”` : "";
  return `**Modo de demonstração local**\n\nEsta resposta de exemplo foi criada no próprio dispositivo; o assistente conectado não foi chamado.${excerptLine}\n\nCrie uma conta ou entre no Bloudia para conversar com o assistente.`;
}

async function streamDemo({ messages, signal, onDelta }) {
  const answer = makeDemoResponse(messages);
  const chunks = answer.match(/\S+\s*/g) ?? [answer];
  for (const chunk of chunks) {
    assertNotAborted(signal);
    onDelta(chunk);
    await wait(15, signal);
  }
  return answer;
}

function safeDiagnostic(value) {
  if (typeof value !== "string" || /AIza[\w-]{30,}|(?:gsk_|sk-|sb_secret_|eyJ)[\w.-]{12,}/i.test(value)) return "";
  return /^[a-zA-Z0-9_.:-]{1,80}$/.test(value) ? value : "";
}

const NETWORK_FAILURE_MESSAGES = Object.freeze({
  timeout: (provider) => `A conexão com ${providerWithArticle(provider)} expirou`,
  dns: (provider) => `Não foi possível localizar ${providerWithArticle(provider)} (DNS)`,
  tls: (provider) => `A conexão segura com ${providerWithArticle(provider)} falhou (TLS)`,
  connection_refused: (provider) => `A conexão com ${providerWithArticle(provider)} foi recusada`,
  connection_reset: (provider) => `A conexão com ${providerWithArticle(provider)} foi interrompida`,
  request_configuration: (provider) => `A chamada ao ${providerLabel(provider)} não pôde ser configurada no servidor`,
  network_error: (provider) => `Ocorreu uma falha de transporte ao conectar ao ${providerLabel(provider)}`,
});

function safeNetworkCode(value) {
  return typeof value === "string" && Object.hasOwn(NETWORK_FAILURE_MESSAGES, value) ? value : "";
}

function providerLabel() {
  return "Ollama";
}

function providerWithArticle() {
  return "o Ollama";
}

function quotaRenewalText(quota) {
  if (!quota) return "";
  const date = new Date(quota.resetAt);
  if (!Number.isFinite(date.getTime())) return "";
  return new Intl.DateTimeFormat("pt-BR", { hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(date);
}

function errorReference(details) {
  const references = [];
  if (details.requestId) references.push(`referência ${details.requestId}`);
  if (details.platformRequestId && details.platformRequestId !== details.requestId) references.push(`Supabase ${details.platformRequestId}`);
  if (details.providerRequestId) references.push(`${providerLabel(details.provider)} ${details.providerRequestId}`);
  return references.length ? ` Identificador: ${references.join(" · ")}.` : "";
}

function responseRequestId(response) {
  return safeDiagnostic(response.headers?.get("X-Request-Id") ?? "");
}

function responsePlatformRequestId(response) {
  return safeDiagnostic(response.headers?.get("sb-request-id") ?? "");
}

function responseRequestReferences(response) {
  const references = [];
  const requestId = responseRequestId(response);
  const platformRequestId = responsePlatformRequestId(response);
  if (requestId) references.push(`referência ${requestId}`);
  if (platformRequestId && platformRequestId !== requestId) references.push(`Supabase ${platformRequestId}`);
  return references;
}

function responseRequestReference(response) {
  const references = responseRequestReferences(response);
  return references.length ? ` Identificador: ${references.join(" · ")}.` : "";
}

function responseRouteDetails(response) {
  return {
    proxyHandled: response.headers?.get("X-Bloudia-Proxy") === "bloudia-ai-proxy",
    handlerHandled: response.headers?.get("X-Bloudia-Handler") === "bloudia-ai",
  };
}

function edgeRouteDiagnostic(details) {
  if (details.proxyHandled && details.handlerHandled) return "Diagnóstico: proxy e função principal responderam.";
  if (details.proxyHandled) return "Diagnóstico: o proxy respondeu; a função principal não confirmou uma resposta.";
  return "Diagnóstico: a resposta não confirmou a origem no proxy.";
}

function withResponseRequestId(error, response) {
  const references = responseRequestReferences(response);
  const message = error instanceof Error ? error.message : "A conexão foi interrompida antes da conclusão da resposta. Tente novamente.";
  const missingReferences = references.filter((reference) => {
    const id = reference.split(" ").at(-1);
    return id && !message.includes(id);
  });
  if (missingReferences.length === 0) return error;
  const diagnosticError = new Error(`${message} Identificador: ${missingReferences.join(" · ")}.`);
  if (error instanceof Error) {
    diagnosticError.name = error.name;
    diagnosticError.cause = error;
  }
  return diagnosticError;
}

function upstreamDiagnostic(details) {
  const status = Number(details.upstreamStatus);
  const hasStatus = Number.isInteger(status) && status >= 100 && status <= 599;
  const providerCode = safeDiagnostic(details.providerCode);
  const provider = providerLabel(details.provider);
  const facts = [];
  if (hasStatus) facts.push(`HTTP ${status}`);
  if (providerCode) facts.push(`código ${provider} ${providerCode}`);
  return facts.length ? ` (${facts.join("; ")})` : "";
}

function responseError(status, details = {}) {
  const { code = "" } = details;
  const upstreamStatus = details.upstreamStatus ?? status;
  const reference = errorReference(details);
  const diagnostic = upstreamDiagnostic(details);
  const networkCode = safeNetworkCode(details.networkCode);
  const providerDiagnostic = diagnostic || ` (HTTP ${upstreamStatus})`;
  if (status === 401 || code === "AUTH_REQUIRED") return new Error(`Sua sessão expirou. Entre novamente no Bloudia.${reference}`);
  if (status === 403) return new Error(`Não foi possível autorizar esta solicitação. Entre novamente e tente outra vez.${reference}`);
  if (status === 413) return new Error(`A mensagem é muito grande. Tente enviar menos conteúdo.${reference}`);
  if (code === "DAILY_QUOTA_EXCEEDED") {
    const quota = details.dailyQuota;
    const remaining = Number.isSafeInteger(quota?.remainingMs) ? ` Seu saldo atual é de ${formatQuotaHours(quota.remainingMs)}.` : "";
    const resetTime = quotaRenewalText(quota);
    const reset = resetTime ? ` A cota renova às ${resetTime} no seu horário local.` : " A cota renova diariamente.";
    return new Error(`A cota diária de 5 horas está insuficiente.${remaining}${reset} Tente novamente após a renovação.${reference}`);
  }
  if (code === "QUOTA_SERVICE_UNAVAILABLE") return new Error(`Não foi possível verificar seu orçamento diário compartilhado. Tente novamente em instantes.${reference}`);
  if (status === 429 || code === "RATE_LIMITED") {
    return new Error(`Ollama Cloud atingiu um limite de uso. Aguarde antes de tentar novamente.${diagnostic}${reference}`);
  }
  if (code === "MODEL_UNAVAILABLE" && details.provider === "ollama") {
    return new Error(`O Ollama Cloud não encontrou o modelo glm-5.3-flash. Confira se o modelo está disponível na conta.${diagnostic}${reference}`);
  }
  if (code === "MODEL_UNAVAILABLE" || code === "MODEL_NOT_ALLOWED") return new Error(`Este modelo não está disponível agora. Escolha glm-5.3-flash e tente novamente.${diagnostic}${reference}`);
  if (code === "MODEL_REQUEST_REJECTED") return new Error(`O Ollama Cloud não aceitou os parâmetros desta solicitação.${diagnostic}${reference}`);
  if (code === "PROVIDER_PAYMENT_REQUIRED") return new Error(`A conta ${providerLabel()} Cloud precisa de créditos para concluir esta solicitação.${reference}`);
  if (code === "ASSISTANT_UNAVAILABLE") {
    const message = details.provider === "ollama"
      ? "Ollama Cloud não está configurado no servidor. Configure OLLAMA_API_KEY nas secrets da Edge Function."
      : "O assistente não está configurado no servidor no momento.";
    return new Error(`${message}${reference}`);
  }
  if (code === "ASSISTANT_CONFIGURATION_ERROR") {
    const message = details.provider === "ollama"
      ? "A credencial Ollama está malformada no servidor. Corrija OLLAMA_API_KEY e tente novamente."
      : "A credencial do assistente está malformada no servidor. Corrija a configuração e tente novamente.";
    return new Error(`${message}${reference}`);
  }
  if (code === "PROVIDER_AUTH_ERROR") {
    const message = details.provider === "ollama"
      ? `A autenticação do Ollama Cloud falhou${providerDiagnostic}. Verifique OLLAMA_API_KEY nas secrets da Edge Function.`
      : `A autenticação do assistente falhou${providerDiagnostic}. Verifique a credencial nas configurações do servidor.`;
    return new Error(`${message}${reference}`);
  }
  if (code === "PROVIDER_UNAVAILABLE") {
    const reason = details.failureStage === "upstream_network"
      ? NETWORK_FAILURE_MESSAGES[networkCode]?.("ollama") ?? "Não foi possível conectar ao Ollama Cloud"
      : "O Ollama Cloud não conseguiu concluir a solicitação";
    return new Error(`${reason}${providerDiagnostic}. Tente novamente.${reference}`);
  }
  if (status === 503) {
    const codeHint = safeDiagnostic(code);
    const codeDiagnostic = !diagnostic && codeHint ? ` (código ${codeHint})` : diagnostic;
    return new Error(`O assistente está indisponível no momento. Tente novamente mais tarde.${codeDiagnostic}${reference} ${edgeRouteDiagnostic(details)}`);
  }
  if (status >= 500) return new Error(`O serviço do assistente falhou${diagnostic || ` (HTTP ${status})`}. Tente novamente.${reference}`);
  return new Error(`Não foi possível gerar uma resposta${diagnostic || ` (HTTP ${status})`}. Tente novamente.${reference}`);
}

async function getResponseErrorDetails(response) {
  const headerRequestId = responseRequestId(response);
  const baseDetails = {
    requestId: headerRequestId,
    platformRequestId: responsePlatformRequestId(response),
    ...responseRouteDetails(response),
  };
  try {
    const payload = await response.json();
    const error = payload?.error && typeof payload.error === "object" && !Array.isArray(payload.error)
      ? payload.error
      : payload && typeof payload === "object" && !Array.isArray(payload)
        ? payload
        : null;
    if (!error) return baseDetails;
    const upstreamStatus = Number(error.upstreamStatus);
    return {
      ...baseDetails,
      code: safeDiagnostic(error.code),
      requestId: safeDiagnostic(error.requestId) || headerRequestId,
      upstreamStatus: Number.isInteger(upstreamStatus) && upstreamStatus >= 100 && upstreamStatus <= 599 ? upstreamStatus : null,
      provider: safeDiagnostic(error.provider),
      providerCode: safeDiagnostic(error.providerCode),
      providerRequestId: safeDiagnostic(error.providerRequestId),
      failureStage: safeDiagnostic(error.failureStage),
      networkCode: safeNetworkCode(error.networkCode),
      dailyQuota: normalizeDailyQuota(error.dailyQuota),
    };
  } catch {
    return baseDetails;
  }
}

function quotaFromResponseHeaders(headers) {
  const dailyLimitMs = headers.get("X-Chat-Quota-Limit-Milliseconds");
  if (dailyLimitMs !== null) {
    return normalizeDailyQuota({
      dailyLimitMs: Number(dailyLimitMs),
      usedMs: Number(headers.get("X-Chat-Quota-Used-Milliseconds")),
      reservedMs: Number(headers.get("X-Chat-Quota-Reserved-Milliseconds")),
      remainingMs: Number(headers.get("X-Chat-Quota-Remaining-Milliseconds")),
      requestReservationMs: Number(headers.get("X-Chat-Quota-Request-Reservation-Milliseconds")),
      resetAt: headers.get("X-Chat-Quota-Reset"),
      usageDay: headers.get("X-Chat-Quota-Day"),
    });
  }

  return normalizeDailyQuota({
    dailyLimitMinutes: Number(headers.get("X-Chat-Quota-Limit-Minutes")),
    usedMinutes: Number(headers.get("X-Chat-Quota-Used-Minutes")),
    reservedMinutes: Number(headers.get("X-Chat-Quota-Reserved-Minutes")),
    remainingMinutes: Number(headers.get("X-Chat-Quota-Remaining-Minutes")),
    requestCostMinutes: Number(headers.get("X-Chat-Quota-Request-Cost-Minutes")),
    resetAt: headers.get("X-Chat-Quota-Reset"),
    usageDay: headers.get("X-Chat-Quota-Day"),
  });
}

function extractContent(value) {
  if (typeof value === "string") return value;
  if (!Array.isArray(value)) return "";
  return value.map((part) => typeof part === "string" ? part : (part?.text ?? "")).join("");
}

function extractText(payload, eventName = "") {
  if (!payload || typeof payload !== "object") return "";
  if (eventName === "error" || payload.type === "error" || payload.error) {
    const requestId = safeDiagnostic(payload.requestId);
    throw new Error(`O provedor não concluiu a resposta. Tente novamente.${requestId ? ` Identificador: ${requestId}.` : ""}`);
  }
  const choice = payload.choices?.[0];
  const content = choice?.delta?.content ?? choice?.delta?.text ?? choice?.message?.content ?? choice?.text;
  return extractContent(content);
}

function emitSources(payload, onSources) {
  const sources = normalizeSources(payload?.sources);
  const searchSuggestionsHtml = typeof payload?.searchSuggestionsHtml === "string"
    && payload.searchSuggestionsHtml.length <= 30_000
    ? payload.searchSuggestionsHtml
    : "";
  if (sources.length || searchSuggestionsHtml) onSources(sources, { searchSuggestionsHtml });
}

async function readJsonResponse(response, onDelta, signal, onSources = () => {}) {
  let payload;
  try {
    payload = await response.json();
  } catch {
    throw new Error(`A resposta não pôde ser interpretada. Tente novamente.${responseRequestReference(response)}`);
  }
  assertNotAborted(signal);
  emitSources(payload, onSources);
  const text = extractText(payload);
  if (text) onDelta(text);
  return text;
}

async function readEventStream(response, onDelta, onQuota, signal, onSources) {
  if (!response.body?.getReader) return readJsonResponse(response, onDelta, signal, onSources);

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let dataLines = [];
  let eventName = "";
  let completeText = "";
  let sawDone = false;

  const dispatch = () => {
    if (dataLines.length === 0) {
      eventName = "";
      return;
    }
    const data = dataLines.join("\n");
    dataLines = [];
    const currentEvent = eventName;
    eventName = "";
    if (data.trim() === "[DONE]") {
      sawDone = true;
      return;
    }

    let payload;
    try {
      payload = JSON.parse(data);
    } catch {
      return;
    }
    if (currentEvent === "quota") {
      const quota = normalizeDailyQuota(payload?.dailyQuota);
      if (quota) onQuota(quota);
      return;
    }
    if (currentEvent === "sources") {
      emitSources(payload, onSources);
      return;
    }
    const delta = extractText(payload, currentEvent);
    if (delta) {
      completeText += delta;
      onDelta(delta);
    }
  };

  try {
    while (true) {
      assertNotAborted(signal);
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() ?? "";
      for (const line of lines) {
        if (line === "") dispatch();
        else if (line.startsWith(":")) {
          // Comentários e keep-alive do protocolo SSE.
        } else if (line.startsWith("data:")) dataLines.push(line.slice(5).replace(/^ /, ""));
        else if (line.startsWith("event:")) eventName = line.slice(6).trim();
      }
    }
    buffer += decoder.decode();
    if (buffer.startsWith("data:")) dataLines.push(buffer.slice(5).replace(/^ /, ""));
    dispatch();
    if (!sawDone) throw new Error("A conexão foi encerrada antes da conclusão da resposta. Tente novamente.");
    return completeText;
  } catch (error) {
    try { await reader.cancel(error); } catch { /* fluxo já encerrado */ }
    if (signal?.aborted || error?.name === "AbortError") throw createAbortError();
    throw withResponseRequestId(error, response);
  } finally {
    reader.releaseLock?.();
  }
}

async function sendChatRequest(supabaseClient, payload, signal) {
  try {
    return await supabaseClient.invokeFunction(payload, signal);
  } catch (error) {
    if (signal?.aborted || error?.name === "AbortError") throw createAbortError();
    if (error?.code === "SESSION_EXPIRED" || error?.code === "AUTH_REQUIRED") throw error;
    const requestId = safeDiagnostic(error?.requestId);
    const message = typeof navigator !== "undefined" && navigator.onLine === false
      ? "Sem conexão com a internet. Verifique sua rede e tente novamente."
      : "Não foi possível conectar. Verifique sua conexão e tente novamente.";
    const connectionError = new Error(`${message}${requestId ? ` Identificador: ${requestId}.` : ""}`);
    connectionError.code = "EDGE_CONNECTION_FAILED";
    if (requestId) connectionError.requestId = requestId;
    throw connectionError;
  }
}

export async function streamChat({
  supabaseClient,
  demoMode = false,
  messages,
  modelId = DEFAULT_MODEL_ID,
  systemPrompt = "",
  temperature = 0.7,
  signal,
  onDelta = () => {},
  onQuota = () => {},
  onSources = () => {},
}) {
  assertNotAborted(signal);
  const normalized = normalizedMessages(messages);
  if (demoMode) return streamDemo({ messages: normalized, signal, onDelta });
  if (!supabaseClient) throw new Error("Entre no Bloudia para começar uma conversa.");

  const parsedTemperature = Number(temperature);
  const response = await sendChatRequest(supabaseClient, {
    action: "chat",
    modelId: normalizeModelId(modelId),
    messages: normalized,
    systemPrompt: String(systemPrompt ?? "").slice(0, 10000),
    temperature: Number.isFinite(parsedTemperature) ? Math.min(2, Math.max(0, parsedTemperature)) : 0.7,
  }, signal);

  const headerQuota = quotaFromResponseHeaders(response.headers);
  if (headerQuota) onQuota(headerQuota);
  if (!response.ok) {
    const details = await getResponseErrorDetails(response);
    if (details.dailyQuota) onQuota(details.dailyQuota);
    const error = responseError(response.status, details);
    error.code = details.code;
    throw error;
  }
  const contentType = response.headers.get("content-type")?.toLowerCase() ?? "";
  const answer = contentType.includes("text/event-stream")
    ? await readEventStream(response, onDelta, onQuota, signal, onSources)
    : await readJsonResponse(response, onDelta, signal, onSources);
  if (!answer.trim()) throw new Error(`O provedor terminou sem enviar texto. Tente novamente ou escolha outro modelo.${responseRequestReference(response)}`);
  return answer;
}

const API_PROVIDER_IDS = new Set(["nvidia", "groq", "gemini"]);

function apiResponseError(payload, status) {
  const rawError = payload?.error;
  const message = typeof rawError === "string"
    ? rawError.trim()
    : typeof rawError?.message === "string"
      ? rawError.message.trim()
      : "";
  if (message && message.length <= 400 && !/(?:AIza[\w-]{30,}|nvapi-[\w-]{20,}|(?:gsk_|sk-|sb_secret_|eyJ)[\w.-]{12,})/i.test(message)) {
    return new Error(message);
  }
  if (status === 401 || status === 403) return new Error("Sua sessão do Bloudia expirou. Entre novamente para continuar.");
  if (status === 404) return new Error("A rota de IA não foi encontrada. Verifique a publicação da Vercel e da Edge Function do Supabase.");
  if (status === 503) return new Error("O assistente ainda não está configurado. Confira as secrets NVIDIA, Groq e Gemini nas Edge Functions do Supabase.");
  if (status === 502) return new Error("Os provedores de IA estão indisponíveis ou atingiram seus limites. Tente novamente em alguns instantes.");
  return new Error("Não foi possível gerar uma resposta. Tente novamente.");
}

export async function requestApiChat({
  supabaseClient,
  messages,
  prompt,
  systemPrompt = "",
  temperature = 0.7,
  signal,
  onDelta = () => {},
} = {}) {
  assertNotAborted(signal);
  const normalized = normalizedMessages(messages);
  if (normalized.length === 0 && typeof prompt !== "string") {
    throw new Error("Escreva uma mensagem antes de enviar.");
  }

  let accessToken;
  try {
    accessToken = await supabaseClient?.getAccessToken?.();
  } catch {
    if (signal?.aborted) throw createAbortError();
    throw new Error("Sua sessão expirou. Entre novamente no Bloudia para continuar.");
  }
  assertNotAborted(signal);
  if (typeof accessToken !== "string" || !accessToken.trim()) {
    throw new Error("Entre na sua conta do Bloudia para enviar mensagens.");
  }

  let response;
  try {
    response = await fetch("/api/agent", {
      method: "POST",
      headers: {
        Accept: "text/event-stream, application/json",
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        ...(normalized.length ? { messages: normalized } : { prompt }),
        systemPrompt: String(systemPrompt ?? "").slice(0, 10_000),
        temperature: Number.isFinite(Number(temperature)) ? Math.min(2, Math.max(0, Number(temperature))) : 0.7,
      }),
      signal,
    });
  } catch (error) {
    if (signal?.aborted || error?.name === "AbortError") throw createAbortError();
    throw new Error("Não foi possível conectar à API de IA do Bloudia. Verifique a publicação da Vercel e da Edge Function do Supabase.");
  }

  if (!response.ok) {
    let payload = null;
    try { payload = await response.json(); } catch { /* resposta sem JSON */ }
    assertNotAborted(signal);
    throw apiResponseError(payload, response.status);
  }

  assertNotAborted(signal);
  const contentType = response.headers.get("content-type")?.toLowerCase() ?? "";
  let payload = null;
  let reply = "";
  if (contentType.includes("text/event-stream")) {
    reply = await readEventStream(response, onDelta, () => {}, signal, () => {});
  } else {
    try {
      payload = await response.json();
    } catch {
      if (signal?.aborted) throw createAbortError();
      throw new Error("A API de IA retornou uma resposta inválida. Tente novamente.");
    }
    assertNotAborted(signal);
    reply = typeof payload?.reply === "string" ? payload.reply.trim() : extractText(payload).trim();
    if (reply) onDelta(reply);
  }
  assertNotAborted(signal);
  if (!reply.trim()) throw new Error("O assistente terminou sem enviar texto. Tente novamente.");
  const responseProvider = response.headers.get("X-Bloudia-Provider")?.toLowerCase() ?? "";
  const payloadProvider = typeof payload?.providerUsed === "string" ? payload.providerUsed.toLowerCase() : "";
  const providerUsed = API_PROVIDER_IDS.has(responseProvider)
    ? responseProvider
    : API_PROVIDER_IDS.has(payloadProvider)
      ? payloadProvider
      : "";
  return { reply: reply.trim(), providerUsed };
}
