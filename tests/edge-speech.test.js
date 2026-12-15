import assert from "node:assert/strict";
import test from "node:test";

let handler;
const geminiKey = "test-gemini-speech-key-server-only";
const testUserId = "6f9619ff-8b86-4d11-b42d-00c04fc964ff";
const secrets = new Map([["GEMINI_API_KEY", geminiKey]]);
const originalFetch = globalThis.fetch;
globalThis.Deno = {
  env: { get: (name) => secrets.get(name) },
  serve: (callback) => {
    handler = callback;
  },
};
await import("../supabase/functions/bloudia-speech/index.ts");
assert.equal(
  typeof handler,
  "function",
  "the Gemini TTS handler should be registered",
);

function makeAuthorizedRequest(
  body,
  { userId = testUserId, requestId = "req-speech-test-123" } = {},
) {
  const payload = Buffer.from(JSON.stringify({
    sub: userId,
    exp: Math.floor(Date.now() / 1000) + 3600,
  })).toString("base64url");
  const token = `header.${payload}.signature`;
  return new Request("https://supabase.test/functions/v1/bloudia-speech", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      apikey: "sb_publishable_test",
      "Content-Type": "application/json",
      "X-Client-Info": `bloudia-web; request-id=${requestId}`,
    },
    body: JSON.stringify(body),
  });
}

async function invoke(request, mockFetch = async () => {
  assert.fail("this request must not reach Gemini");
}) {
  globalThis.fetch = mockFetch;
  try {
    return await handler(request);
  } finally {
    globalThis.fetch = originalFetch;
  }
}

test("Gemini TTS validates the user's JWT before calling the provider", async () => {
  const response = await invoke(
    new Request("https://supabase.test/functions/v1/bloudia-speech", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "speech", text: "Olá." }),
    }),
  );

  assert.equal(response.status, 401);
  assert.equal(response.headers.get("x-bloudia-handler"), "bloudia-speech");
  assert.equal((await response.json()).error.code, "AUTH_REQUIRED");
});

test("Gemini TTS returns a safe JSON 500 for unexpected request-handler initialization failures", async () => {
  const originalConsoleError = console.error;
  const logEntries = [];
  const request = new Proxy(
    makeAuthorizedRequest({
      action: "speech",
      text: "Confidential speech content.",
    }),
    {
      get(target, property) {
        if (property === "headers") {
          throw new Error(
            "private speech payload or credential",
          );
        }
        return Reflect.get(target, property, target);
      },
    },
  );
  console.error = (...args) => logEntries.push(args);
  let response;
  try {
    response = await invoke(request);
  } finally {
    console.error = originalConsoleError;
  }

  assert.equal(response.status, 500);
  assert.match(response.headers.get("content-type"), /application\/json/i);
  const payload = await response.json();
  assert.equal(payload.error.code, "SPEECH_INTERNAL_ERROR");
  assert.match(payload.error.message, /erro inesperado/i);
  assert.equal(
    JSON.stringify(payload).includes("private speech payload"),
    false,
  );
  assert.equal(
    JSON.stringify(logEntries).includes("private speech payload"),
    false,
  );
  assert.equal(logEntries[0][1].errorType, "Error");
});

test("Gemini TTS restores the previous Brazilian Portuguese voice and returns a playable WAV", async () => {
  const pcm = Uint8Array.from([0, 0, 64, 0, 128, 0, 255, 0]);
  let requestedUrl = "";
  let requestHeaders;
  let requestBody;
  const response = await invoke(
    makeAuthorizedRequest({ action: "speech", text: "Olá, mundo." }),
    async (url, init) => {
      requestedUrl = String(url);
      requestHeaders = new Headers(init.headers);
      requestBody = JSON.parse(init.body);
      return Response.json({
        candidates: [{
          content: {
            parts: [{
              inlineData: {
                mimeType: "audio/L16;codec=pcm;rate=24000",
                data: Buffer.from(pcm).toString("base64"),
              },
            }],
          },
        }],
      });
    },
  );

  assert.equal(response.status, 200);
  assert.equal(
    requestedUrl,
    "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash-preview-tts:generateContent",
  );
  assert.equal(requestHeaders.get("x-goog-api-key"), geminiKey);
  assert.equal(requestHeaders.get("authorization"), null);
  assert.equal(requestBody.generationConfig.responseModalities[0], "AUDIO");
  assert.equal(
    requestBody.generationConfig.speechConfig.voiceConfig.prebuiltVoiceConfig
      .voiceName,
    "Aoede",
  );
  assert.match(requestBody.contents[0].parts[0].text, /português brasileiro/i);
  assert.match(requestBody.contents[0].parts[0].text, /voz natural/i);
  assert.doesNotMatch(requestBody.contents[0].parts[0].text, /voz masculina/i);
  assert.match(requestBody.contents[0].parts[0].text, /Olá, mundo\./);
  assert.equal(response.headers.get("content-type"), "audio/wav");
  assert.equal(response.headers.get("x-request-id"), "req-speech-test-123");
  assert.equal(response.headers.get("x-bloudia-handler"), "bloudia-speech");

  const wav = new Uint8Array(await response.arrayBuffer());
  const view = new DataView(wav.buffer);
  assert.equal(new TextDecoder().decode(wav.slice(0, 4)), "RIFF");
  assert.equal(new TextDecoder().decode(wav.slice(8, 12)), "WAVE");
  assert.equal(new TextDecoder().decode(wav.slice(12, 16)), "fmt ");
  assert.equal(new TextDecoder().decode(wav.slice(36, 40)), "data");
  assert.equal(view.getUint32(24, true), 24000);
  assert.equal(view.getUint16(22, true), 1);
  assert.deepEqual(wav.slice(44), pcm);
});

test("Gemini TTS rejects empty or oversized text before provider usage", async (context) => {
  await context.test("empty text", async () => {
    const response = await invoke(
      makeAuthorizedRequest({ action: "speech", text: "  " }),
    );
    assert.equal(response.status, 400);
    assert.equal((await response.json()).error.code, "SPEECH_TEXT_REQUIRED");
  });

  await context.test("oversized text", async () => {
    const response = await invoke(
      makeAuthorizedRequest({ action: "speech", text: "x".repeat(3201) }),
    );
    assert.equal(response.status, 413);
    assert.equal((await response.json()).error.code, "SPEECH_TEXT_TOO_LONG");
  });
});

test("Gemini provider failures are translated without exposing upstream details", async () => {
  const response = await invoke(
    makeAuthorizedRequest({ action: "speech", text: "Olá." }),
    async () =>
      Response.json({
        error: {
          status: "RESOURCE_EXHAUSTED",
          message: "private provider detail",
        },
      }, { status: 429 }),
  );
  const payload = await response.json();

  assert.equal(response.status, 429);
  assert.equal(payload.error.code, "SPEECH_PROVIDER_UNAVAILABLE");
  assert.match(payload.error.message, /limite de uso/i);
  assert.equal(
    JSON.stringify(payload).includes("private provider detail"),
    false,
  );
});

test("Gemini TTS fails safely when the server-side key is not configured", async () => {
  secrets.delete("GEMINI_API_KEY");
  try {
    const response = await invoke(
      makeAuthorizedRequest({ action: "speech", text: "Olá." }),
    );
    assert.equal(response.status, 503);
    assert.equal((await response.json()).error.code, "SPEECH_UNAVAILABLE");
  } finally {
    secrets.set("GEMINI_API_KEY", geminiKey);
  }
});
