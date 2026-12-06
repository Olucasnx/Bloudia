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

async function readErrorDetail(response) {
  try {
    const text = await response.text();
    if (!text) return "";
    try {
      const parsed = JSON.parse(text);
      return parsed?.error?.message ?? parsed?.message ?? text;
    } catch {
      return text;
    }
  } catch {
    return "";
  }
}

function proxyHttpError(status, detail = "") {
  const cleanDetail = String(detail ?? "").trim();
  const suffix = cleanDetail ? `\n\nDetalhe: ${cleanDetail.slice(0, 500)}` : "";
  if (status === 401) return new Error(`Sua sessão expirou. Entre novamente no Bloudia.${suffix}`);
  if (status === 403) return new Error(`A conta ou o proxy recusou esta solicitação.${suffix}`);
  if (status === 429) return new Error(`O limite de uso foi atingido. Aguarde e tente novamente.${suffix}`);
  if (status === 502) {
    const genericMessage = "Não foi possível alcançar o provedor de IA. Verifique a conexão e tente novamente.";
    if (!cleanDetail || cleanDetail === genericMessage) return new Error(genericMessage);
    return new Error(`Não foi possível alcançar o provedor de IA.${suffix}`);
  }
  if (status === 503) return new Error(`O assistente ainda não está configurado no servidor.${suffix}`);
  return new Error(cleanDetail || `O proxy seguro respondeu com HTTP ${status}.`);
}

function extractContent(value) {
  if (typeof value === "string") return value;
  if (!Array.isArray(value)) return "";
  return value.map((part) => typeof part === "string" ? part : (part?.text ?? "")).join("");
}

function extractText(payload, eventName = "") {
  if (!payload || typeof payload !== "object") return "";

  if (eventName === "error" || payload.type === "error" || payload.error) {
    const error = payload.error;
    const message = typeof error === "string" ? error : error?.message ?? payload.message;
    if (message) throw new Error(message);
  }

  const parts = payload.candidates?.[0]?.content?.parts;
  if (Array.isArray(parts)) return parts.map((part) => part?.text ?? "").join("");
  return extractContent(payload.choices?.[0]?.delta?.content ?? payload.choices?.[0]?.message?.content);
}

async function readJsonResponse(response, onDelta, signal) {
  let payload;
  try {
    payload = await response.json();
  } catch {
    throw new Error("O proxy respondeu em um formato que não pôde ser interpretado como JSON.");
  }
  assertNotAborted(signal);
  const text = extractText(payload);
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

  const dispatch = () => {
    if (dataLines.length === 0) {
      eventName = "";
      return;
    }
    const data = dataLines.join("\n");
    dataLines = [];
    const currentEvent = eventName;
    eventName = "";
    if (data.trim() === "[DONE]") return;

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
          // Comentários e keep-alive do protocolo SSE.
        } else if (line.startsWith("data:")) dataLines.push(line.slice(5).replace(/^ /, ""));
        else if (line.startsWith("event:")) eventName = line.slice(6).trim();
      }
    }
    buffer += decoder.decode();
    if (buffer.startsWith("data:")) dataLines.push(buffer.slice(5).replace(/^ /, ""));
    dispatch();
    return completeText;
  } catch (error) {
    try { await reader.cancel(error); } catch { /* stream já encerrado */ }
    if (signal?.aborted || error?.name === "AbortError") throw createAbortError();
    throw error;
  } finally {
    reader.releaseLock?.();
  }
}

async function invokeProxy(supabaseClient, payload, signal) {
  try {
    return await supabaseClient.invokeFunction(payload, signal);
  } catch (error) {
    if (signal?.aborted || error?.name === "AbortError") throw createAbortError();
    if (typeof navigator !== "undefined" && navigator.onLine === false) {
      throw new Error("Sem conexão com a internet. Verifique sua rede e tente novamente.");
    }
    throw new Error(error?.message ?? "Não foi possível conectar ao proxy seguro do Supabase.");
  }
}

export async function streamChat({
  supabaseClient,
  demoMode = false,
  messages,
  routeId = "auto",
  systemPrompt = "",
  temperature = 0.7,
  maxTokens = 4096,
  signal,
  onDelta = () => {},
}) {
  assertNotAborted(signal);
  const normalized = normalizedMessages(messages);
  if (demoMode) return streamDemo({ messages: normalized, signal, onDelta });
  if (!supabaseClient) throw new Error("O proxy seguro não está disponível. Entre no Bloudia e tente novamente.");

  const response = await invokeProxy(supabaseClient, {
    action: "chat",
    messages: normalized,
    routeId: /^[a-z0-9][a-z0-9_-]{0,47}$/.test(String(routeId)) ? String(routeId) : "auto",
    systemPrompt: String(systemPrompt ?? ""),
    temperature: Math.min(2, Math.max(0, Number(temperature) || 0)),
    maxTokens: Math.round(Math.min(32000, Math.max(1, Number(maxTokens) || 4096))),
  }, signal);

  if (!response.ok) throw proxyHttpError(response.status, await readErrorDetail(response));
  const contentType = response.headers.get("content-type")?.toLowerCase() ?? "";
  if (contentType.includes("text/event-stream")) return readEventStream(response, onDelta, signal);
  return readJsonResponse(response, onDelta, signal);
}
