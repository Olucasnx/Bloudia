import { Ollama } from "ollama";

export const OLLAMA_CLOUD_HOST = "https://ollama.com";
export const OLLAMA_KEYS_URL = "https://ollama.com/settings/keys";
export const OLLAMA_MODEL_ID = "glm-5.3-flash";

export function readOllamaConfig(env = process.env) {
  const apiKey = typeof env?.OLLAMA_API_KEY === "string" ? env.OLLAMA_API_KEY.trim() : "";
  if (!apiKey) {
    throw new Error(`OLLAMA_API_KEY is not set. Add it to .env or the process environment. Create a key at ${OLLAMA_KEYS_URL}.`);
  }
  if (!/^[\x21-\x7E]+$/.test(apiKey)) {
    throw new Error("OLLAMA_API_KEY contains unsupported characters. Check the server-side secret configuration.");
  }
  return { apiKey, model: OLLAMA_MODEL_ID };
}

export function createOllamaClient(apiKey, { fetchImpl } = {}) {
  const key = typeof apiKey === "string" ? apiKey.trim() : "";
  if (!key || !/^[\x21-\x7E]+$/.test(key)) {
    throw new Error("OLLAMA_API_KEY is missing or malformed.");
  }
  const config = {
    host: OLLAMA_CLOUD_HOST,
    headers: { Authorization: `Bearer ${key}` },
  };
  if (typeof fetchImpl === "function") config.fetch = fetchImpl;
  return new Ollama(config);
}

export async function requestOllamaChat({
  client,
  model = OLLAMA_MODEL_ID,
  prompt,
  onText = () => {},
  signal,
}) {
  const userPrompt = typeof prompt === "string" ? prompt.trim() : "";
  if (!userPrompt) throw new Error("Provide a non-empty prompt for the Ollama request.");
  if (!client || typeof client.chat !== "function") throw new Error("Ollama SDK client is unavailable.");
  if (signal?.aborted) throw new DOMException("The request was aborted.", "AbortError");

  const stream = await client.chat({
    model,
    messages: [{ role: "user", content: userPrompt }],
    stream: true,
    options: { temperature: 0.2, num_predict: 160 },
  });
  const abort = () => stream?.abort?.();
  signal?.addEventListener("abort", abort, { once: true });
  let answer = "";
  try {
    for await (const part of stream) {
      if (signal?.aborted) throw new DOMException("The request was aborted.", "AbortError");
      const delta = typeof part?.message?.content === "string" ? part.message.content : "";
      if (!delta) continue;
      answer += delta;
      onText(delta);
    }
  } finally {
    signal?.removeEventListener("abort", abort);
  }
  if (!answer.trim()) throw new Error("Ollama returned an empty response.");
  return answer;
}

export function ollamaErrorStatus(error) {
  for (const candidate of [error?.status_code, error?.statusCode, error?.status]) {
    const status = Number(candidate);
    if (Number.isInteger(status) && status >= 100 && status <= 599) return status;
  }
  return 0;
}

export function redactSecret(message, secret) {
  const safeMessage = String(message ?? "Ollama request failed");
  const redacted = secret ? safeMessage.split(secret).join("[redacted]") : safeMessage;
  return redacted.replace(/Bearer\s+[^\s"']+/gi, "Bearer [redacted]").slice(0, 500);
}

export function formatOllamaError(error, apiKey = "") {
  const status = ollamaErrorStatus(error);
  if (status === 401 || status === 403) return "Ollama authentication failed (HTTP 401/403). Check OLLAMA_API_KEY.";
  if (status === 402) return "Ollama Cloud requires usage credits (HTTP 402). Add credits to the Ollama account.";
  if (status === 404) return `Ollama could not find model ${OLLAMA_MODEL_ID} (HTTP 404). Verify the model name.`;
  if (status === 429) return "Ollama usage limit reached (HTTP 429). Stop and retry after the limit resets.";
  return redactSecret(error instanceof Error ? error.message : "Ollama request failed.", apiKey);
}
