const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Max-Age": "86400",
};

const GROQ_SLOT_COUNT = 10;
const DEFAULT_GROQ_START_SLOT = 1;
const DEFAULT_MODELS = {
  gemini: "gemini-3.5-flash-lite",
  groq: "openai/gpt-oss-120b",
};
const ALTERNATE_PROVIDER_STATUSES = new Set([400, 401, 403, 404, 408, 409, 422, 429, 500, 502, 503, 504]);

type ProviderId = "gemini" | "groq";
type ChatMessage = { role: "user" | "assistant"; content: string };
type ProviderRoute = { provider: ProviderId; modelId: string; secretNames: string[] };
type ProviderFailure = { status: number; message: string };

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

function getGroqStartSlot(): number {
  const configured = Number(Deno.env.get("BLOUDIA_GROQ_START_SLOT"));
  return Number.isInteger(configured) && configured >= 1 && configured <= GROQ_SLOT_COUNT
    ? configured
    : DEFAULT_GROQ_START_SLOT;
}

function getGroqSecretNamesStartingAt(startSlot: number): string[] {
  return Array.from({ length: GROQ_SLOT_COUNT }, (_value, offset) => {
    const slot = ((startSlot - 1 + offset) % GROQ_SLOT_COUNT) + 1;
    return `GROQ_API_KEY_${slot}`;
  });
}

function getGroqSecretValue(secretName: string): string {
  const configuredValue = Deno.env.get(secretName)?.trim();
  if (configuredValue) return configuredValue;
  if (secretName === "GROQ_API_KEY_1") return Deno.env.get("GROQ_API_KEY")?.trim() ?? "";
  return "";
}

function configuredProviders(): Record<string, boolean | Record<string, boolean>> {
  const groq: Record<string, boolean> = {};
  for (let index = 1; index <= GROQ_SLOT_COUNT; index += 1) {
    groq[`key_groq_${index}`] = Boolean(getGroqSecretValue(`GROQ_API_KEY_${index}`));
  }
  return {
    gemini: Boolean(Deno.env.get("GEMINI_API_KEY")?.trim()),
    groq,
  };
}

function safeModelId(name: string, fallback: string): string {
  const configured = Deno.env.get(name)?.trim() ?? "";
  return configured.length <= 160 && /^[A-Za-z0-9._/-]+$/.test(configured) ? configured : fallback;
}

function getProviderRoutes(): ProviderRoute[] {
  const routes: ProviderRoute[] = [];
  const geminiKey = Deno.env.get("GEMINI_API_KEY")?.trim();
  if (geminiKey) {
    routes.push({
      provider: "gemini",
      modelId: safeModelId("BLOUDIA_GEMINI_MODEL", DEFAULT_MODELS.gemini),
      secretNames: ["GEMINI_API_KEY"],
    });
  }

  const groqSecretNames = getGroqSecretNamesStartingAt(getGroqStartSlot())
    .filter((name) => Boolean(getGroqSecretValue(name)));
  if (groqSecretNames.length > 0) {
    routes.push({
      provider: "groq",
      modelId: safeModelId("BLOUDIA_GROQ_MODEL", DEFAULT_MODELS.groq),
      secretNames: groqSecretNames,
    });
  }
  return routes;
}

function clampNumber(value: unknown, minimum: number, maximum: number, fallback: number): number {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(maximum, Math.max(minimum, parsed));
}

function safeProviderError(raw: string): string {
  try {
    const parsed = JSON.parse(raw);
    const message = parsed?.error?.message ?? parsed?.message ?? parsed?.error;
    return typeof message === "string" ? message.slice(0, 700) : raw.slice(0, 700);
  } catch {
    return raw.slice(0, 700);
  }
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

async function readLimitedBody(request: Request, maximumBytes: number): Promise<string | null> {
  const reader = request.body?.getReader();
  if (!reader) return "";
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      totalBytes += value.byteLength;
      if (totalBytes > maximumBytes) {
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

function endpointFor(provider: ProviderId, modelId: string, streaming: boolean): string {
  if (provider === "groq") return "https://api.groq.com/openai/v1/chat/completions";
  const action = streaming ? "streamGenerateContent?alt=sse" : "generateContent";
  return `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(modelId)}:${action}`;
}

function buildProviderRequest(
  route: ProviderRoute,
  apiKey: string,
  messages: ChatMessage[],
  systemPrompt: string,
  temperature: number,
  maxTokens: number,
): { endpoint: string; init: RequestInit } {
  const streaming = true;
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  let body: Record<string, unknown>;

  if (route.provider === "gemini") {
    headers["x-goog-api-key"] = apiKey;
    body = {
      contents: messages.map((message) => ({
        role: message.role === "assistant" ? "model" : "user",
        parts: [{ text: message.content }],
      })),
      generationConfig: { temperature, maxOutputTokens: maxTokens },
      ...(systemPrompt ? { systemInstruction: { parts: [{ text: systemPrompt }] } } : {}),
    };
  } else {
    headers.Authorization = `Bearer ${apiKey}`;
    body = {
      model: route.modelId,
      messages: [
        ...(systemPrompt ? [{ role: "system", content: systemPrompt }] : []),
        ...messages,
      ],
      temperature,
      max_completion_tokens: maxTokens,
      stream: streaming,
    };
  }

  return {
    endpoint: endpointFor(route.provider, route.modelId, streaming),
    init: { method: "POST", headers, body: JSON.stringify(body) },
  };
}

function canTryAlternateProvider(status: number): boolean {
  return ALTERNATE_PROVIDER_STATUSES.has(status);
}

async function requestProvider(
  route: ProviderRoute,
  messages: ChatMessage[],
  systemPrompt: string,
  temperature: number,
  maxTokens: number,
  signal: AbortSignal,
): Promise<Response | ProviderFailure> {
  let lastRateLimitDetail = "";

  for (let index = 0; index < route.secretNames.length; index += 1) {
    const secretName = route.secretNames[index];
    const apiKey = route.provider === "groq"
      ? getGroqSecretValue(secretName)
      : Deno.env.get(secretName)?.trim() ?? "";
    if (!apiKey) continue;
    const { endpoint, init } = buildProviderRequest(route, apiKey, messages, systemPrompt, temperature, maxTokens);

    let upstream: Response;
    try {
      upstream = await fetch(endpoint, { ...init, signal });
    } catch (error) {
      if (signal.aborted || (error as Error)?.name === "AbortError") throw error;
      return {
        status: 502,
        message: "Não foi possível alcançar o provedor de IA. Verifique a conexão e tente novamente.",
      };
    }

    if (upstream.ok) return upstream;

    const detail = safeProviderError(await upstream.text()).replaceAll(apiKey, "[redacted]");
    if (route.provider === "groq" && upstream.status === 429 && index < route.secretNames.length - 1) {
      lastRateLimitDetail = detail;
      continue;
    }

    if (route.provider === "groq" && upstream.status === 429) {
      const message = `Todas as ${index + 1} chaves Groq configuradas atingiram o limite ou a cota.${detail ? ` Último retorno: ${detail}` : ""}`;
      return { status: 429, message };
    }
    return {
      status: upstream.status,
      message: detail || `O provedor respondeu com HTTP ${upstream.status}.`,
    };
  }

  return {
    status: 503,
    message: lastRateLimitDetail || "Nenhuma chave configurada do provedor está disponível.",
  };
}

function providerFailureResponse(failure: ProviderFailure): Response {
  if (failure.status === 429) return jsonResponse({ error: { message: failure.message } }, 429);
  return jsonResponse({ error: { message: failure.message } }, 502);
}

Deno.serve(async (request: Request): Promise<Response> => {
  if (request.method === "OPTIONS") return new Response("ok", { headers: CORS_HEADERS });
  if (request.method !== "POST") return jsonResponse({ error: { message: "Use POST para chamar este endpoint." } }, 405);

  // O gateway da Supabase valida a assinatura do JWT (verify_jwt=true); o cadastro no Auth é aberto.
  if (!request.headers.get("Authorization")?.startsWith("Bearer ")) {
    return jsonResponse({ error: { message: "Entre ou crie uma conta para usar o chat." } }, 401);
  }

  const maximumBodyBytes = 700000;
  const contentLength = Number(request.headers.get("content-length") ?? 0);
  if (contentLength > maximumBodyBytes) return jsonResponse({ error: { message: "A solicitação excede o limite de tamanho." } }, 413);

  const bodyText = await readLimitedBody(request, maximumBodyBytes);
  if (bodyText === null) return jsonResponse({ error: { message: "A solicitação excede o limite de tamanho." } }, 413);
  let input: any;
  try {
    input = JSON.parse(bodyText);
  } catch {
    return jsonResponse({ error: { message: "O corpo da solicitação precisa ser JSON válido." } }, 400);
  }

  if (input?.action === "status") return jsonResponse({ configured: configuredProviders() });
  if (input?.action !== "chat") return jsonResponse({ error: { message: "Ação inválida." } }, 400);

  const messages = validateMessages(input?.messages);
  if (!messages) return jsonResponse({ error: { message: "As mensagens estão vazias, grandes demais ou em formato inválido." } }, 400);

  const routes = getProviderRoutes();
  if (routes.length === 0) {
    return jsonResponse({ error: { message: "O assistente ainda não está configurado no servidor." } }, 503);
  }

  const systemPrompt = typeof input.systemPrompt === "string" ? input.systemPrompt.slice(0, 10000) : "";
  const temperature = clampNumber(input.temperature, 0, 2, 0.7);
  const maxTokens = Math.round(clampNumber(input.maxTokens, 1, 8192, 4096));
  let lastFailure: ProviderFailure = { status: 502, message: "O provedor não retornou uma resposta." };

  for (let index = 0; index < routes.length; index += 1) {
    const result = await requestProvider(routes[index], messages, systemPrompt, temperature, maxTokens, request.signal);
    if (result instanceof Response) {
      const headers = new Headers(CORS_HEADERS);
      headers.set("Cache-Control", "no-store");
      headers.set("Content-Type", result.headers.get("content-type") ?? "application/json; charset=utf-8");
      return new Response(result.body, { status: result.status, headers });
    }

    lastFailure = result;
    if (index < routes.length - 1 && canTryAlternateProvider(result.status)) continue;
    return providerFailureResponse(result);
  }

  return providerFailureResponse(lastFailure);
});
