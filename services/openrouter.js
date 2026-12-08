export const DEFAULT_OPENROUTER_MODEL = "meta/muse-ember-1.1:free";
export const OPENROUTER_KEYS_URL = "https://openrouter.ai/keys";

export function readOpenRouterConfig(env = process.env) {
  const apiKey = typeof env?.OPENROUTER_API_KEY === "string" ? env.OPENROUTER_API_KEY.trim() : "";
  if (!apiKey) {
    throw new Error(`OPENROUTER_API_KEY is not set. Create a key at ${OPENROUTER_KEYS_URL} and export it in your environment.`);
  }

  const configuredModel = typeof env.OPENROUTER_MODEL === "string" ? env.OPENROUTER_MODEL.trim() : "";
  return {
    apiKey,
    model: configuredModel || DEFAULT_OPENROUTER_MODEL,
  };
}

function chunkText(chunk) {
  const content = chunk?.choices?.[0]?.delta?.content;
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .map((part) => typeof part === "string" ? part : (typeof part?.text === "string" ? part.text : ""))
    .join("");
}

export async function requestOpenRouterChat({ client, model = DEFAULT_OPENROUTER_MODEL, prompt, onText = () => {} }) {
  const userPrompt = typeof prompt === "string" ? prompt.trim() : "";
  if (!userPrompt) throw new Error("Provide a non-empty prompt for the OpenRouter request.");
  if (!client?.chat || typeof client.chat.send !== "function") throw new Error("OpenRouter SDK client is unavailable.");

  const stream = await client.chat.send({
    chatRequest: {
      model,
      messages: [{ role: "user", content: userPrompt }],
      maxCompletionTokens: 512,
      stream: true,
    },
  }, {
    retries: { strategy: "none" },
    timeoutMs: 60000,
  });

  let answer = "";
  for await (const chunk of stream) {
    if (chunk?.error) {
      const message = typeof chunk.error === "string" ? chunk.error : chunk.error.message;
      throw new Error(message || "OpenRouter returned a stream error.");
    }
    const delta = chunkText(chunk);
    if (!delta) continue;
    answer += delta;
    onText(delta);
  }

  if (!answer.trim()) throw new Error("OpenRouter returned an empty response.");
  return answer;
}

export function redactSecret(message, secret) {
  const safeMessage = String(message ?? "OpenRouter request failed");
  return secret ? safeMessage.split(secret).join("[redacted]").slice(0, 500) : safeMessage.slice(0, 500);
}
