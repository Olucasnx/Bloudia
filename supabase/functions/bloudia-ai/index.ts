const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Max-Age": "86400",
};

const GROQ_ENDPOINT = "https://api.groq.com/openai/v1/chat/completions";
const GROQ_MODEL = "openai/gpt-oss-120b";
const MAX_COMPLETION_TOKENS = 4096;
const MAX_REQUEST_BYTES = 700000;

type ChatMessage = { role: "user" | "assistant"; content: string };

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

function getGroqApiKey(): string {
  const primary = Deno.env.get("GROQ_API_KEY")?.trim();
  if (primary) return primary;
  for (let slot = 1; slot <= 10; slot += 1) {
    const key = Deno.env.get(`GROQ_API_KEY_${slot}`)?.trim();
    if (key) return key;
  }
  return "";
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

Deno.serve(async (request: Request): Promise<Response> => {
  if (request.method === "OPTIONS") return new Response("ok", { headers: CORS_HEADERS });
  if (request.method !== "POST") return jsonResponse({ error: { message: "Use POST para enviar uma mensagem." } }, 405);
  if (!request.headers.get("Authorization")?.startsWith("Bearer ")) {
    return jsonResponse({ error: { message: "Entre ou crie uma conta para conversar." } }, 401);
  }

  const contentLength = Number(request.headers.get("content-length") ?? 0);
  if (contentLength > MAX_REQUEST_BYTES) {
    return jsonResponse({ error: { message: "A mensagem é muito grande." } }, 413);
  }

  let bodyText: string | null;
  try {
    bodyText = await readLimitedBody(request);
  } catch {
    return jsonResponse({ error: { message: "Não foi possível ler a mensagem." } }, 400);
  }
  if (bodyText === null) return jsonResponse({ error: { message: "A mensagem é muito grande." } }, 413);

  let parsedInput: unknown;
  try {
    parsedInput = JSON.parse(bodyText);
  } catch {
    return jsonResponse({ error: { message: "Não foi possível ler a mensagem." } }, 400);
  }
  if (!parsedInput || typeof parsedInput !== "object" || Array.isArray(parsedInput)) {
    return jsonResponse({ error: { message: "Não foi possível ler a mensagem." } }, 400);
  }
  const input = parsedInput as Record<string, unknown>;

  const apiKey = getGroqApiKey();
  if (input.action === "status") return jsonResponse({ configured: Boolean(apiKey) });
  if (input.action !== "chat") return jsonResponse({ error: { message: "A solicitação não foi reconhecida." } }, 400);

  const messages = validateMessages(input.messages);
  if (!messages) return jsonResponse({ error: { message: "A mensagem está vazia ou é grande demais." } }, 400);
  if (!apiKey) return jsonResponse({ error: { message: "O assistente está indisponível agora." } }, 503);

  const systemPrompt = typeof input.systemPrompt === "string" ? input.systemPrompt.slice(0, 10000).trim() : "";
  const temperature = clampNumber(input.temperature, 0, 2, 0.7);
  const body = {
    model: GROQ_MODEL,
    messages: [
      ...(systemPrompt ? [{ role: "system", content: systemPrompt }] : []),
      ...messages,
    ],
    temperature,
    max_completion_tokens: MAX_COMPLETION_TOKENS,
    stream: true,
  };

  let upstream: Response;
  try {
    upstream = await fetch(GROQ_ENDPOINT, {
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
    return jsonResponse({ error: { message: "Não foi possível gerar uma resposta agora." } }, 502);
  }

  if (!upstream.ok) {
    const status = upstream.status === 429 ? 429 : 502;
    try { await upstream.body?.cancel(); } catch { /* resposta já encerrada */ }
    const message = status === 429
      ? "O assistente está ocupado. Aguarde um pouco e tente novamente."
      : "Não foi possível gerar uma resposta agora.";
    return jsonResponse({ error: { message } }, status);
  }

  const headers = new Headers(CORS_HEADERS);
  headers.set("Cache-Control", "no-store");
  headers.set("Content-Type", upstream.headers.get("content-type") ?? "text/event-stream; charset=utf-8");
  return new Response(upstream.body, { status: upstream.status, headers });
});
