const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, apikey, content-type, x-client-info, x-client-request-id",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Max-Age": "86400",
  "Access-Control-Expose-Headers":
    "X-Request-Id, sb-request-id, X-Bloudia-Handler",
};

const GEMINI_API_ENDPOINT =
  "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash-preview-tts:generateContent";
const GEMINI_SPEECH_VOICE = "Aoede";
const MAX_REQUEST_BYTES = 40000;
const MAX_SPEECH_TEXT_LENGTH = 3200;
const MAX_AUDIO_BYTES = 12 * 1024 * 1024;
const UPSTREAM_TIMEOUT_MS = 60000;
const USER_ID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

type JsonRecord = Record<string, unknown>;
type GeminiInlineAudioPart = { data: string; mimeType?: string };

function asRecord(value: unknown): JsonRecord | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as JsonRecord
    : null;
}

function safeErrorType(error: unknown): string {
  const name = error instanceof Error ? error.name : "UnknownError";
  return /^[A-Za-z][A-Za-z0-9]{0,31}$/.test(name) ? name : "UnknownError";
}

function requestWasAborted(request: Request, error: unknown): boolean {
  if (error instanceof Error && error.name === "AbortError") return true;
  try {
    return request.signal.aborted;
  } catch {
    return false;
  }
}

function makeRequestId(request: Request): string {
  const clientRequestId = request.headers.get("x-client-request-id")?.trim() ??
    "";
  if (/^[A-Za-z0-9_-]{1,80}$/.test(clientRequestId)) return clientRequestId;
  const clientInfoRequestId = (request.headers.get("x-client-info") ?? "")
    .split(/[;,]/)
    .map((part) => part.trim())
    .find((part) => /^request-id=[A-Za-z0-9_-]{1,80}$/i.test(part))
    ?.slice("request-id=".length) ?? "";
  if (/^[A-Za-z0-9_-]{1,80}$/.test(clientInfoRequestId)) {
    return clientInfoRequestId;
  }
  try {
    return crypto.randomUUID();
  } catch {
    return `req-${Date.now().toString(36)}-${
      Math.random().toString(36).slice(2, 10)
    }`;
  }
}

function getAuthenticatedUserId(request: Request): string | null {
  const authorization = String(request.headers.get("Authorization") ?? "")
    .trim();
  const separator = authorization.indexOf(" ");
  if (
    separator < 0 ||
    authorization.slice(0, separator).toLowerCase() !== "bearer"
  ) return null;
  const token = authorization.slice(separator + 1).trim();
  const payloadSegment = token.split(".")[1];
  if (!payloadSegment) return null;
  try {
    const base64 = payloadSegment.replace(/-/g, "+").replace(/_/g, "/");
    const binary = atob(base64.padEnd(Math.ceil(base64.length / 4) * 4, "="));
    const bytes = Uint8Array.from(
      binary,
      (character) => character.charCodeAt(0),
    );
    const payload = asRecord(JSON.parse(new TextDecoder().decode(bytes)));
    return typeof payload?.sub === "string" && USER_ID_PATTERN.test(payload.sub)
      ? payload.sub
      : null;
  } catch {
    return null;
  }
}

function jsonResponse(
  payload: unknown,
  status: number,
  requestId: string,
): Response {
  const headers = new Headers(CORS_HEADERS);
  headers.set("Content-Type", "application/json; charset=utf-8");
  headers.set("Cache-Control", "no-store");
  headers.set("X-Bloudia-Handler", "bloudia-speech");
  if (requestId) headers.set("X-Request-Id", requestId);
  return new Response(JSON.stringify(payload), { status, headers });
}

function errorResponse(
  code: string,
  message: string,
  status: number,
  requestId: string,
): Response {
  return jsonResponse(
    {
      error: {
        code,
        message,
        ...(requestId ? { requestId } : {}),
      },
    },
    status,
    requestId,
  );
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
      if (!value) continue;
      totalBytes += value.byteLength;
      if (totalBytes > MAX_REQUEST_BYTES) {
        try {
          await reader.cancel();
        } catch { /* body is discarded */ }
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

function normalizeGeminiCredential(
  value: unknown,
): { apiKey: string; invalid: boolean } {
  const apiKey = Array.from(String(value ?? ""))
    .filter((character) => character.trim() !== "")
    .join("");
  if (!apiKey) return { apiKey: "", invalid: false };
  const printableAscii = Array.from(apiKey).every((character) => {
    const code = character.charCodeAt(0);
    return code >= 33 && code <= 126;
  });
  return printableAscii
    ? { apiKey, invalid: false }
    : { apiKey: "", invalid: true };
}

function decodeBase64(value: string): Uint8Array<ArrayBuffer> {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes;
}

function ascii(view: DataView, offset: number, value: string): void {
  for (let index = 0; index < value.length; index += 1) {
    view.setUint8(offset + index, value.charCodeAt(index));
  }
}

function pcmToWav(
  pcm: Uint8Array,
  sampleRate: number,
): Uint8Array<ArrayBuffer> {
  const wav = new Uint8Array(44 + pcm.byteLength);
  const view = new DataView(wav.buffer);
  ascii(view, 0, "RIFF");
  view.setUint32(4, 36 + pcm.byteLength, true);
  ascii(view, 8, "WAVE");
  ascii(view, 12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  ascii(view, 36, "data");
  view.setUint32(40, pcm.byteLength, true);
  wav.set(pcm, 44);
  return wav;
}

function sampleRateFromMimeType(mimeType: string): number {
  const ratePart = String(mimeType).split(";")
    .map((part) => part.trim())
    .find((part) => part.toLowerCase().startsWith("rate="));
  const rate = Number(ratePart?.slice(5));
  return Number.isInteger(rate) && rate >= 8000 && rate <= 96000 ? rate : 24000;
}

function upstreamFailureMessage(status: number): string {
  if (status === 429) {
    return "O Gemini atingiu um limite de uso para a voz. Aguarde um pouco e tente novamente.";
  }
  if (status === 401 || status === 403) {
    return "A voz do Gemini está indisponível no momento.";
  }
  if (status === 404) {
    return "O modelo de voz do Gemini não está disponível no momento.";
  }
  if (status === 400 || status === 422) {
    return "O Gemini não conseguiu sintetizar esta resposta. Tente novamente.";
  }
  return "Não foi possível gerar a voz do Gemini agora.";
}

function safeProviderStatus(payload: unknown): string {
  const error = asRecord(asRecord(payload)?.error);
  const value = error?.status;
  return typeof value === "string"
    ? value.replace(/[^A-Za-z0-9_.:-]/g, "").slice(0, 80)
    : "";
}

function collectAudioParts(payload: unknown): GeminiInlineAudioPart[] {
  const record = asRecord(payload);
  const candidates = Array.isArray(record?.candidates) ? record.candidates : [];
  const audioParts: GeminiInlineAudioPart[] = [];
  for (const candidate of candidates) {
    const content = asRecord(asRecord(candidate)?.content);
    const parts = Array.isArray(content?.parts) ? content.parts : [];
    for (const rawPart of parts) {
      const part = asRecord(rawPart);
      const inline = asRecord(part?.inlineData ?? part?.inline_data);
      if (typeof inline?.data !== "string" || inline.data.length === 0) {
        continue;
      }
      const mimeType = typeof inline.mimeType === "string"
        ? inline.mimeType
        : typeof inline.mime_type === "string"
        ? inline.mime_type
        : undefined;
      audioParts.push({ data: inline.data, ...(mimeType ? { mimeType } : {}) });
    }
  }
  return audioParts;
}

async function synthesizeSpeech(
  text: string,
  apiKey: string,
  request: Request,
  requestId: string,
): Promise<Response> {
  const controller = new AbortController();
  const abortFromRequest = () => controller.abort();
  if (request.signal.aborted) controller.abort();
  else {request.signal.addEventListener("abort", abortFromRequest, {
      once: true,
    });}
  const timeoutId = setTimeout(() => controller.abort(), UPSTREAM_TIMEOUT_MS);

  let upstream: Response;
  let payload: unknown;
  try {
    upstream = await fetch(GEMINI_API_ENDPOINT, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-goog-api-key": apiKey,
      },
      body: JSON.stringify({
        contents: [{
          parts: [{
            text:
              `Leia em português brasileiro, com voz natural, acolhedora e conversacional, somente este texto sem acrescentar comentários: ${text}`,
          }],
        }],
        generationConfig: {
          responseModalities: ["AUDIO"],
          speechConfig: {
            voiceConfig: {
              prebuiltVoiceConfig: { voiceName: GEMINI_SPEECH_VOICE },
            },
          },
        },
      }),
      signal: controller.signal,
    });
    if (!upstream.ok) {
      try {
        payload = await upstream.json();
      } catch {
        payload = null;
      }
      const providerStatus = safeProviderStatus(payload);
      console.error("[bloudia-speech] Gemini request failed", {
        requestId,
        status: upstream.status,
        providerStatus: providerStatus || undefined,
      });
      return errorResponse(
        "SPEECH_PROVIDER_UNAVAILABLE",
        upstreamFailureMessage(upstream.status),
        upstream.status === 429 ? 429 : 502,
        requestId,
      );
    }
    try {
      payload = await upstream.json();
    } catch {
      return errorResponse(
        "SPEECH_INVALID_RESPONSE",
        "O Gemini retornou um áudio inválido. Tente novamente.",
        502,
        requestId,
      );
    }
  } catch (error) {
    if (requestWasAborted(request, error)) throw error;
    console.error("[bloudia-speech] Gemini request failed", {
      requestId,
      cause: error instanceof Error ? error.name : "UnknownError",
    });
    return errorResponse(
      "SPEECH_PROVIDER_UNAVAILABLE",
      "Não foi possível conectar ao serviço de voz do Gemini. Tente novamente.",
      502,
      requestId,
    );
  } finally {
    clearTimeout(timeoutId);
    request.signal.removeEventListener("abort", abortFromRequest);
  }

  const audioParts = collectAudioParts(payload);
  if (!audioParts.length) {
    return errorResponse(
      "SPEECH_INVALID_RESPONSE",
      "O Gemini não retornou áudio para esta resposta. Tente novamente.",
      502,
      requestId,
    );
  }

  let totalBytes = 0;
  const audioChunks: Uint8Array[] = [];
  let mimeType = "";
  try {
    for (const part of audioParts) {
      const chunk = decodeBase64(part.data);
      totalBytes += chunk.byteLength;
      if (totalBytes > MAX_AUDIO_BYTES) {
        return errorResponse(
          "SPEECH_AUDIO_TOO_LARGE",
          "Esta resposta ficou longa demais para ser lida em voz alta.",
          413,
          requestId,
        );
      }
      audioChunks.push(chunk);
      if (!mimeType && typeof part.mimeType === "string") {
        mimeType = part.mimeType;
      }
    }
  } catch {
    return errorResponse(
      "SPEECH_INVALID_RESPONSE",
      "O Gemini retornou um áudio inválido. Tente novamente.",
      502,
      requestId,
    );
  }

  let audioBytes: Uint8Array<ArrayBuffer>;
  const normalizedMimeType = mimeType.toLowerCase();
  if (
    normalizedMimeType.startsWith("audio/wav") ||
    normalizedMimeType.startsWith("audio/x-wav")
  ) {
    audioBytes = new Uint8Array(totalBytes);
    let offset = 0;
    for (const chunk of audioChunks) {
      audioBytes.set(chunk, offset);
      offset += chunk.byteLength;
    }
  } else if (
    normalizedMimeType.startsWith("audio/l16") ||
    normalizedMimeType.startsWith("audio/pcm") || !normalizedMimeType
  ) {
    const pcm = new Uint8Array(totalBytes);
    let offset = 0;
    for (const chunk of audioChunks) {
      pcm.set(chunk, offset);
      offset += chunk.byteLength;
    }
    audioBytes = pcmToWav(pcm, sampleRateFromMimeType(mimeType));
  } else {
    return errorResponse(
      "SPEECH_INVALID_RESPONSE",
      "O formato do áudio do Gemini não é compatível.",
      502,
      requestId,
    );
  }

  const headers = new Headers(CORS_HEADERS);
  headers.set("Content-Type", "audio/wav");
  headers.set("Cache-Control", "no-store");
  headers.set("X-Bloudia-Handler", "bloudia-speech");
  headers.set("X-Request-Id", requestId);
  return new Response(audioBytes, { status: 200, headers });
}

Deno.serve(async (request: Request): Promise<Response> => {
  let requestId = "";
  try {
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }
    requestId = makeRequestId(request);
    if (request.method !== "POST") {
      return errorResponse(
        "METHOD_NOT_ALLOWED",
        "Use POST para gerar uma resposta falada.",
        405,
        requestId,
      );
    }
    if (!getAuthenticatedUserId(request)) {
      return errorResponse(
        "AUTH_REQUIRED",
        "Entre ou crie uma conta para usar a voz com IA.",
        401,
        requestId,
      );
    }

    const contentLength = Number(request.headers.get("content-length") ?? 0);
    if (contentLength > MAX_REQUEST_BYTES) {
      return errorResponse(
        "REQUEST_TOO_LARGE",
        "A solicitação de voz é muito grande.",
        413,
        requestId,
      );
    }
    let bodyText: string | null;
    try {
      bodyText = await readLimitedBody(request);
    } catch {
      return errorResponse(
        "INVALID_REQUEST",
        "Não foi possível ler a solicitação de voz.",
        400,
        requestId,
      );
    }
    if (bodyText === null) {
      return errorResponse(
        "REQUEST_TOO_LARGE",
        "A solicitação de voz é muito grande.",
        413,
        requestId,
      );
    }

    let input: JsonRecord | null;
    try {
      input = asRecord(JSON.parse(bodyText));
    } catch {
      return errorResponse(
        "INVALID_REQUEST",
        "A solicitação de voz não é válida.",
        400,
        requestId,
      );
    }
    if (!input || input.action !== "speech") {
      return errorResponse(
        "UNKNOWN_ACTION",
        "A solicitação de voz não foi reconhecida.",
        400,
        requestId,
      );
    }

    const text = typeof input.text === "string" ? input.text.trim() : "";
    if (!text) {
      return errorResponse(
        "SPEECH_TEXT_REQUIRED",
        "Não há texto para ler em voz alta.",
        400,
        requestId,
      );
    }
    if (text.length > MAX_SPEECH_TEXT_LENGTH) {
      return errorResponse(
        "SPEECH_TEXT_TOO_LONG",
        "Esta parte da resposta ficou longa demais para ser lida em voz alta.",
        413,
        requestId,
      );
    }

    const credential = normalizeGeminiCredential(
      Deno.env.get("GEMINI_API_KEY"),
    );
    if (credential.invalid) {
      console.error(
        "[bloudia-speech] Gemini credential has invalid header characters",
        { requestId },
      );
      return errorResponse(
        "SPEECH_CONFIGURATION_ERROR",
        "A voz com IA está mal configurada no servidor.",
        503,
        requestId,
      );
    }
    if (!credential.apiKey) {
      return errorResponse(
        "SPEECH_UNAVAILABLE",
        "A voz com IA não está configurada no servidor.",
        503,
        requestId,
      );
    }

    return await synthesizeSpeech(text, credential.apiKey, request, requestId);
  } catch (error) {
    if (requestWasAborted(request, error)) throw error;
    console.error("[bloudia-speech] Handler failed", {
      requestId: requestId || undefined,
      errorType: safeErrorType(error),
    });
    return errorResponse(
      "SPEECH_INTERNAL_ERROR",
      "A voz com IA encontrou um erro inesperado. Tente novamente.",
      500,
      requestId,
    );
  }
});
