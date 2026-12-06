const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Max-Age": "86400",
};

const PROVIDER_SECRET_NAMES: Record<string, string> = {
  openai: "OPENAI_API_KEY",
  gemini: "GEMINI_API_KEY",
  anthropic: "ANTHROPIC_API_KEY",
  openrouter: "OPENROUTER_API_KEY",
};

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

function getGroqSecretName(apiKeyRef: unknown): string | null {
  if (typeof apiKeyRef !== "string") return null;
  const match = apiKeyRef.match(/^key_groq_(10|[1-9])$/);
  return match ? `GROQ_API_KEY_${match[1]}` : null;
}

function getGroqSecretNamesStartingAt(apiKeyRef: unknown): string[] {
  const primary = getGroqSecretName(apiKeyRef);
  if (!primary) return [];
  const firstSlot = Number(primary.slice("GROQ_API_KEY_".length));
  return Array.from({ length: 10 }, (_value, offset) => {
    const slot = ((firstSlot - 1 + offset) % 10) + 1;
    return `GROQ_API_KEY_${slot}`;
  });
}

function getGroqSecretValue(secretName: string): string {
  const configuredValue = Deno.env.get(secretName)?.trim();
  if (configuredValue) return configuredValue;
  if (secretName === "GROQ_API_KEY_1") return Deno.env.get("GROQ_API_KEY")?.trim() ?? "";
  return "";
}

function getSecretName(provider: string, apiKeyRef: unknown): string | null {
  if (provider === "groq") return getGroqSecretName(apiKeyRef);
  return PROVIDER_SECRET_NAMES[provider] ?? null;
}

function configuredProviders(): Record<string, boolean | Record<string, boolean>> {
  const groq: Record<string, boolean> = {};
  for (let index = 1; index <= 10; index += 1) {
    groq[`key_groq_${index}`] = Boolean(getGroqSecretValue(`GROQ_API_KEY_${index}`));
  }
  return {
    openai: Boolean(Deno.env.get("OPENAI_API_KEY")?.trim()),
    gemini: Boolean(Deno.env.get("GEMINI_API_KEY")?.trim()),
    anthropic: Boolean(Deno.env.get("ANTHROPIC_API_KEY")?.trim()),
    openrouter: Boolean(Deno.env.get("OPENROUTER_API_KEY")?.trim()),
    groq,
  };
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

function extractTestText(provider: string, payload: any): string {
  if (provider === "gemini") {
    return payload?.candidates?.[0]?.content?.parts?.map((part: any) => part?.text ?? "").join("") ?? "";
  }
  if (provider === "anthropic") {
    return payload?.content?.filter((part: any) => part?.type === "text").map((part: any) => part?.text ?? "").join("") ?? "";
  }
  const content = payload?.choices?.[0]?.message?.content;
  if (typeof content === "string") return content;
  if (Array.isArray(content)) return content.map((part: any) => part?.text ?? "").join("");
  return "";
}

function validateMessages(value: unknown): Array<{ role: "user" | "assistant"; content: string }> | null {
  if (!Array.isArray(value) || value.length === 0 || value.length > 80) return null;
  const messages: Array<{ role: "user" | "assistant"; content: string }> = [];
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

function endpointFor(provider: string, modelId: string, streaming: boolean): string {
  if (provider === "openai") return "https://api.openai.com/v1/chat/completions";
  if (provider === "groq") return "https://api.groq.com/openai/v1/chat/completions";
  if (provider === "openrouter") return "https://openrouter.ai/api/v1/chat/completions";
  if (provider === "anthropic") return "https://api.anthropic.com/v1/messages";
  const action = streaming ? "streamGenerateContent?alt=sse" : "generateContent";
  return `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(modelId)}:${action}`;
}

function buildProviderRequest(
  provider: string,
  modelId: string,
  apiKey: string,
  messages: Array<{ role: "user" | "assistant"; content: string }>,
  systemPrompt: string,
  temperature: number,
  maxTokens: number,
  streaming: boolean,
  requestOrigin: string | null,
): { endpoint: string; init: RequestInit } {
  const endpoint = endpointFor(provider, modelId, streaming);
  let body: Record<string, unknown>;
  const headers: Record<string, string> = { "Content-Type": "application/json" };

  if (provider === "gemini") {
    headers["x-goog-api-key"] = apiKey;
    body = {
      contents: messages.map((message) => ({
        role: message.role === "assistant" ? "model" : "user",
        parts: [{ text: message.content }],
      })),
      generationConfig: { temperature, maxOutputTokens: maxTokens },
      ...(systemPrompt ? { systemInstruction: { parts: [{ text: systemPrompt }] } } : {}),
    };
  } else if (provider === "anthropic") {
    headers["x-api-key"] = apiKey;
    headers["anthropic-version"] = "2023-06-01";
    body = {
      model: modelId,
      max_tokens: maxTokens,
      temperature,
      messages: messages.map((message) => ({ role: message.role, content: message.content })),
      stream: streaming,
      ...(systemPrompt ? { system: systemPrompt } : {}),
    };
  } else {
    headers.Authorization = `Bearer ${apiKey}`;
    if (provider === "openrouter") {
      try {
        if (requestOrigin) headers["HTTP-Referer"] = new URL(requestOrigin).origin;
      } catch {
        // O cabeçalho é opcional; não confie em um origin malformado.
      }
      headers["X-Title"] = "Bloudia";
    }
    body = {
      model: modelId,
      messages: [
        ...(systemPrompt ? [{ role: "system", content: systemPrompt }] : []),
        ...messages,
      ],
      temperature,
      max_tokens: maxTokens,
      stream: streaming,
    };
  }

  return {
    endpoint,
    init: { method: "POST", headers, body: JSON.stringify(body) },
  };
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

  const action = input?.action === "test" ? "test" : input?.action === "chat" ? "chat" : null;
  if (!action) return jsonResponse({ error: { message: "Ação inválida." } }, 400);

  const model = input?.model;
  const provider = typeof model?.provider === "string" ? model.provider : "";
  const modelId = typeof model?.modelId === "string" ? model.modelId.trim() : "";
  const allowedProviders = ["openai", "gemini", "anthropic", "openrouter", "groq"];
  if (!allowedProviders.includes(provider) || !modelId || modelId.length > 160 || !/^[A-Za-z0-9._/-]+$/.test(modelId)) {
    return jsonResponse({ error: { message: "O provedor ou identificador do modelo é inválido." } }, 400);
  }

  const primarySecretName = getSecretName(provider, model.apiKeyRef);
  if (!primarySecretName) return jsonResponse({ error: { message: "A referência da chave não é válida para este provedor." } }, 400);
  const secretNames = provider === "groq"
    ? getGroqSecretNamesStartingAt(model.apiKeyRef)
    : [primarySecretName];
  const availableSecrets = secretNames
    .map((name) => ({ name, value: provider === "groq" ? getGroqSecretValue(name) : Deno.env.get(name)?.trim() ?? "" }))
    .filter((secret) => secret.value);
  if (availableSecrets.length === 0) {
    const missingSecretMessage = provider === "groq"
      ? "Configure ao menos um secret GROQ_API_KEY_1 até GROQ_API_KEY_10 na Supabase Edge Function. GROQ_API_KEY também é aceito como alias legado do slot 1."
      : `Configure o secret ${primarySecretName} na Supabase Edge Function.`;
    return jsonResponse({ error: { message: missingSecretMessage } }, 503);
  }

  const messages = action === "test"
    ? [{ role: "user" as const, content: "Responda somente com OK." }]
    : validateMessages(input?.messages);
  if (!messages) return jsonResponse({ error: { message: "As mensagens estão vazias, grandes demais ou em formato inválido." } }, 400);

  const systemPrompt = action === "test" ? "" : (typeof input.systemPrompt === "string" ? input.systemPrompt.slice(0, 10000) : "");
  const temperature = action === "test" ? 0 : clampNumber(input.temperature, 0, 2, 0.7);
  const maxTokens = action === "test" ? 8 : Math.round(clampNumber(input.maxTokens, 1, 32000, 4096));
  const streaming = action === "chat" && model.supportsStream === true;
  let upstream: Response | null = null;

  for (let index = 0; index < availableSecrets.length; index += 1) {
    const secret = availableSecrets[index];
    const { endpoint, init } = buildProviderRequest(
      provider,
      modelId,
      secret.value,
      messages,
      systemPrompt,
      temperature,
      maxTokens,
      streaming,
      request.headers.get("origin"),
    );

    try {
      upstream = await fetch(endpoint, { ...init, signal: request.signal });
    } catch {
      return jsonResponse({ error: { message: "Não foi possível alcançar o provedor de IA. Verifique a conexão e tente novamente." } }, 502);
    }

    if (upstream.ok) break;

    const detail = safeProviderError(await upstream.text()).replaceAll(secret.value, "[redacted]");
    const canFailOver = provider === "groq"
      && upstream.status === 429
      && index < availableSecrets.length - 1;
    if (canFailOver) continue;

    const isFinalGroqRateLimit = provider === "groq" && upstream.status === 429;
    const errorMessage = isFinalGroqRateLimit
      ? `Todas as ${availableSecrets.length} chaves Groq configuradas atingiram o limite ou a cota.${detail ? ` Último retorno: ${detail}` : ""}`
      : detail || `O provedor respondeu com HTTP ${upstream.status}.`;
    return jsonResponse({ error: { message: errorMessage } }, upstream.status);
  }

  if (!upstream) return jsonResponse({ error: { message: "O provedor não retornou uma resposta." } }, 502);

  if (action === "test") {
    let payload: any;
    try {
      payload = await upstream.json();
    } catch {
      return jsonResponse({ error: { message: "O provedor respondeu em um formato inesperado." } }, 502);
    }
    if (!extractTestText(provider, payload)) {
      return jsonResponse({ error: { message: "O endpoint respondeu, mas não retornou texto. Confira o ID do modelo." } }, 502);
    }
    return jsonResponse({ ok: true });
  }

  const headers = new Headers(CORS_HEADERS);
  headers.set("Cache-Control", "no-store");
  headers.set("Content-Type", upstream.headers.get("content-type") ?? "application/json; charset=utf-8");
  return new Response(upstream.body, { status: upstream.status, headers });
});
