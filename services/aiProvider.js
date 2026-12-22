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

export async function streamDemoChat({ messages, signal, onDelta = () => {} } = {}) {
  assertNotAborted(signal);
  return streamDemo({ messages: normalizedMessages(messages), signal, onDelta });
}

function safeDiagnostic(value) {
  if (typeof value !== "string" || /AIza[\w-]{30,}|nvapi-[\w-]{20,}|(?:gsk_|sk-|sb_secret_|eyJ)[\w.-]{12,}/i.test(value)) return "";
  return /^[a-zA-Z0-9_.:-]{1,80}$/.test(value) ? value : "";
}

function responseRequestReferences(response) {
  const references = [];
  const requestId = safeDiagnostic(response.headers?.get("X-Request-Id") ?? "");
  const platformRequestId = safeDiagnostic(response.headers?.get("sb-request-id") ?? "");
  if (requestId) references.push(`referência ${requestId}`);
  if (platformRequestId && platformRequestId !== requestId) references.push(`Supabase ${platformRequestId}`);
  return references;
}

function responseRequestReference(response) {
  const references = responseRequestReferences(response);
  return references.length ? ` Identificador: ${references.join(" · ")}.` : "";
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

async function readJsonResponse(response, onDelta, signal) {
  let payload;
  try {
    payload = await response.json();
  } catch {
    throw new Error(`A resposta não pôde ser interpretada. Tente novamente.${responseRequestReference(response)}`);
  }
  assertNotAborted(signal);
  const text = typeof payload?.reply === "string" ? payload.reply : extractText(payload);
  if (text) onDelta(text);
  return text;
}

async function readEventStream(response, onDelta, signal) {
  if (!response.body?.getReader) return readJsonResponse(response, onDelta, signal);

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
          // Ignore SSE comments and keep-alive events.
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

const API_PROVIDER_IDS = new Set(["groq", "gemini", "kimi", "claude", "nightrouter"]);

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
  if (status === 503) return new Error("O assistente ainda não está configurado. Confira as secrets Groq, Gemini, Kimi e Claude nas Edge Functions do Supabase.");
  if (status === 502) return new Error("Os provedores de IA estão indisponíveis ou atingiram seus limites. Tente novamente em alguns instantes.");
  return new Error("Não foi possível gerar uma resposta. Tente novamente.");
}

export async function requestNightRouterModels({ supabaseClient, signal } = {}) {
  assertNotAborted(signal);
  let accessToken;
  try { accessToken = await supabaseClient?.getAccessToken?.(); }
  catch { throw new Error("Sua sessão expirou. Entre novamente no Bloudia para carregar os modelos."); }
  assertNotAborted(signal);
  if (typeof accessToken !== "string" || !accessToken.trim()) throw new Error("Entre na sua conta do Bloudia para carregar os modelos.");
  let response;
  try {
    response = await fetch("/api/agent?models=nightrouter", {
      method: "GET",
      headers: { Accept: "application/json", Authorization: "Bearer " + accessToken, "X-Bloudia-Supabase-Environment": supabaseClient?.environment === "staging" ? "staging" : "production" },
      signal,
    });
  } catch (error) {
    if (signal?.aborted || error?.name === "AbortError") throw createAbortError();
    throw new Error("Não foi possível carregar o catálogo NightRouter.");
  }
  if (!response.ok) {
    let payload = null;
    try { payload = await response.json(); } catch { /* resposta sem JSON */ }
    throw new Error(typeof payload?.error?.message === "string" ? payload.error.message : "Não foi possível carregar os modelos NightRouter.");
  }
  const payload = await response.json();
  assertNotAborted(signal);
  return (Array.isArray(payload?.models) ? payload.models : [])
    .filter((model) => typeof model?.id === "string" && /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,159}$/.test(model.id))
    .map((model) => ({ id: model.id, name: typeof model.name === "string" && model.name.trim() ? model.name.trim().slice(0, 120) : model.id, provider: typeof model.provider === "string" && model.provider.trim() ? model.provider.trim().slice(0, 80) : "NightRouter" }));
}
export async function requestApiChat({
  supabaseClient,
  messages,
  prompt,
  systemPrompt = "",
  temperature = 0.7,
  signal,
  onDelta = () => {},
  modelId = "",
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
        "X-Bloudia-Supabase-Environment": supabaseClient?.environment === "staging" ? "staging" : "production",
      },
      body: JSON.stringify({
        ...(normalized.length ? { messages: normalized } : { prompt }),
        systemPrompt: String(systemPrompt ?? "").slice(0, 10_000),
        temperature: Number.isFinite(Number(temperature)) ? Math.min(2, Math.max(0, Number(temperature))) : 0.7,
        ...(typeof modelId === "string" && modelId.trim() ? { model: modelId.trim() } : {}),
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
    reply = await readEventStream(response, onDelta, signal);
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
