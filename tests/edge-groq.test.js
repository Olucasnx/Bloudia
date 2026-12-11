import assert from "node:assert/strict";
import test from "node:test";

let handler;
const serverKey = "test-groq-key-server-only";
const geminiServerKey = "test-gemini-key-server-only";
const serviceRoleKey = "test-service-role-server-only";
const testUserId = "6f9619ff-8b86-4d11-b42d-00c04fc964ff";
const secrets = new Map([
  ["GROQ_API_KEY_1", serverKey],
  ["SUPABASE_URL", "https://supabase.test"],
  ["SUPABASE_SERVICE_ROLE_KEY", serviceRoleKey],
]);
const originalFetch = globalThis.fetch;

globalThis.Deno = {
  env: { get: (name) => secrets.get(name) },
  serve: (callback) => { handler = callback; },
};
await import("../supabase/functions/bloudia-ai/index.ts");
assert.equal(typeof handler, "function", "the chat handler should be registered");

const DAILY_QUOTA_LIMIT_MS = 18_000_000;
const INITIAL_QUOTA_RESERVATION_MS = 60_000;
const quotaResetAt = "2026-12-07T00:00:00.000Z";
const quotaUsageDay = "2026-12-06";

function makeQuotaRow(usedMs = 0, reservedMs = 0, requestReservationMs = 0) {
  const usedMinutes = Math.floor(usedMs / 60_000);
  const reservedMinutes = Math.ceil(reservedMs / 60_000);
  return {
    daily_limit_milliseconds: DAILY_QUOTA_LIMIT_MS,
    used_milliseconds: usedMs,
    reserved_milliseconds: reservedMs,
    remaining_milliseconds: Math.max(DAILY_QUOTA_LIMIT_MS - usedMs - reservedMs, 0),
    request_reservation_milliseconds: requestReservationMs,
    daily_limit_minutes: 300,
    used_minutes: usedMinutes,
    reserved_minutes: reservedMinutes,
    remaining_minutes: Math.max(300 - usedMinutes - reservedMinutes, 0),
    request_cost_minutes: Math.ceil(requestReservationMs / 60_000),
    reset_at: quotaResetAt,
    usage_day: quotaUsageDay,
  };
}

function makeQuotaStatus(usedMs = 0, reservedMs = 0, requestReservationMs = 0) {
  const row = makeQuotaRow(usedMs, reservedMs, requestReservationMs);
  return {
    dailyLimitMs: row.daily_limit_milliseconds,
    usedMs: row.used_milliseconds,
    reservedMs: row.reserved_milliseconds,
    remainingMs: row.remaining_milliseconds,
    requestReservationMs: row.request_reservation_milliseconds,
    dailyLimitMinutes: row.daily_limit_minutes,
    usedMinutes: row.used_minutes,
    reservedMinutes: row.reserved_minutes,
    remainingMinutes: row.remaining_minutes,
    requestCostMinutes: row.request_cost_minutes,
    resetAt: row.reset_at,
    usageDay: row.usage_day,
  };
}

function defaultQuotaRpc(functionName, payload, init) {
  assert.equal(new Headers(init.headers).get("authorization"), `Bearer ${serviceRoleKey}`);
  assert.equal(new Headers(init.headers).get("apikey"), serviceRoleKey);
  if (functionName === "bloudia_get_daily_chat_quota_status") {
    return Response.json([makeQuotaRow()]);
  }
  if (functionName === "bloudia_reserve_daily_chat_quota") {
    return Response.json([{ allowed: true, ...makeQuotaRow(0, INITIAL_QUOTA_RESERVATION_MS, INITIAL_QUOTA_RESERVATION_MS) }]);
  }
  if (functionName === "bloudia_extend_daily_chat_quota_reservation") {
    const target = payload.p_target_reserved_milliseconds;
    return Response.json([{ allowed: true, ...makeQuotaRow(0, target, target) }]);
  }
  if (functionName === "bloudia_release_daily_chat_quota") {
    return Response.json([makeQuotaRow()]);
  }
  if (functionName === "bloudia_complete_daily_chat_quota") return Response.json(true);
  return Response.json({ message: "unknown quota RPC" }, { status: 404 });
}

function makeAuthorizedRequest(body = { action: "chat", messages: [{ role: "user", content: "hello" }] }, userId = testUserId, requestId = "") {
  const payload = Buffer.from(JSON.stringify({
    sub: userId,
    email: "anyone@example.test",
    exp: Math.floor(Date.now() / 1000) + 3600,
  })).toString("base64url");
  const token = `header.${payload}.signature`;
  return new Request("https://supabase.test/functions/v1/bloudia-ai", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      Origin: "https://app.test",
      ...(requestId ? { "X-Client-Info": `bloudia-web; request-id=${requestId}` } : {}),
    },
    body: JSON.stringify(body),
  });
}

function makeRequest(extra = {}, userId = testUserId) {
  return makeAuthorizedRequest({
    action: "chat",
    messages: [{ role: "user", content: "hello" }],
    modelId: "openai/gpt-oss-20b",
    ...extra,
  }, userId);
}

async function invokeWithFetch(mockFetch, request = makeRequest(), quotaRpc = defaultQuotaRpc) {
  const mockedFetch = async (url, init) => {
    const functionName = String(url).match(/\/rest\/v1\/rpc\/([^/?]+)$/)?.[1];
    if (functionName) {
      const payload = init?.body ? JSON.parse(init.body) : {};
      return quotaRpc(functionName, payload, init);
    }
    return mockFetch(url, init);
  };
  globalThis.fetch = mockedFetch;
  let response;
  try {
    response = await handler(request);
  } finally {
    globalThis.fetch = originalFetch;
  }
  if (!response.body) return response;

  const bodyReader = response.body.getReader();
  const wrappedBody = new ReadableStream({
    async pull(controller) {
      const previousFetch = globalThis.fetch;
      globalThis.fetch = mockedFetch;
      try {
        const { value, done } = await bodyReader.read();
        if (done) {
          controller.close();
          bodyReader.releaseLock();
        } else {
          controller.enqueue(value);
        }
      } catch (error) {
        controller.error(error);
      } finally {
        globalThis.fetch = previousFetch;
      }
    },
    async cancel(reason) {
      const previousFetch = globalThis.fetch;
      globalThis.fetch = mockedFetch;
      try { await bodyReader.cancel(reason); } finally { globalThis.fetch = previousFetch; }
    },
  }, { highWaterMark: 0 });
  return new Response(wrappedBody, { status: response.status, statusText: response.statusText, headers: response.headers });
}

function getAuthorization(init) {
  return new Headers(init.headers).get("authorization");
}

test("status validates the server credential and returns only allowlisted active models", async () => {
  const response = await invokeWithFetch(async (url, init) => {
    assert.equal(String(url), "https://api.groq.com/openai/v1/models");
    assert.equal(new Headers(init.headers).get("authorization"), `Bearer ${serverKey}`);
    return Response.json({
      data: [
        { id: "openai/gpt-oss-120b" },
        { id: "openai/gpt-oss-20b" },
        { id: "qwen/qwen3.8-27b" },
        { id: "llama-3.3-70b-versatile" },
        { id: "untrusted-model" },
      ],
    });
  }, makeAuthorizedRequest({ action: "status" }));
  const status = await response.json();
  assert.equal(response.status, 200);
  assert.deepEqual(status, {
    configured: true,
    modelIds: ["openai/gpt-oss-20b"],
    dailyQuota: makeQuotaStatus(),
  });
  assert.equal(JSON.stringify(status).includes(serverKey), false);
});

test("status exposes Gemma and Gemini when the existing server-side Gemini key is configured", async () => {
  const originalKey = secrets.get("GEMINI_API_KEY");
  secrets.set("GEMINI_API_KEY", geminiServerKey);
  try {
    const response = await invokeWithFetch(async (_url, init) => {
      assert.equal(getAuthorization(init), `Bearer ${serverKey}`);
      return Response.json({ data: [{ id: "openai/gpt-oss-20b" }] });
    }, makeAuthorizedRequest({ action: "status" }));
    const status = await response.json();
    assert.equal(response.status, 200);
    assert.equal(status.configured, true);
    assert.deepEqual(status.modelIds, ["openai/gpt-oss-20b", "gemini-3.5-flash-lite", "gemma-4-31b-it"]);
    assert.equal(JSON.stringify(status).includes(geminiServerKey), false);
  } finally {
    if (originalKey === undefined) secrets.delete("GEMINI_API_KEY");
    else secrets.set("GEMINI_API_KEY", originalKey);
  }
});

test("status never exposes a retired DeepSeek model even if its legacy secret remains", async () => {
  const secretName = "DEEPSEEK_API_KEY";
  const originalKey = secrets.get(secretName);
  secrets.set(secretName, "retired-deepseek-key");
  try {
    const response = await invokeWithFetch(async (url, init) => {
      assert.equal(String(url), "https://api.groq.com/openai/v1/models");
      assert.equal(getAuthorization(init), `Bearer ${serverKey}`);
      return Response.json({ data: [{ id: "openai/gpt-oss-20b" }] });
    }, makeAuthorizedRequest({ action: "status" }));
    const status = await response.json();
    assert.equal(response.status, 200);
    assert.equal(status.configured, true);
    assert.deepEqual(status.modelIds, ["openai/gpt-oss-20b"]);
    assert.equal(JSON.stringify(status).includes("deepseek-flash"), false);
  } finally {
    if (originalKey === undefined) secrets.delete(secretName);
    else secrets.set(secretName, originalKey);
  }
});

test("usage action returns per-model elapsed totals only for the user authenticated by the JWT", async () => {
  let quotaPayload;
  const response = await invokeWithFetch(async () => {
    assert.fail("Usage lookup must not call an AI provider");
  }, makeAuthorizedRequest({ action: "usage", userId: "attacker-controlled-user" }), async (functionName, payload, init) => {
    assert.equal(functionName, "bloudia_get_daily_model_response_usage");
    assert.equal(new Headers(init.headers).get("authorization"), `Bearer ${serviceRoleKey}`);
    quotaPayload = payload;
    return Response.json([
      { model_id: "deepseek-flash", response_count: 2, total_duration_ms: 3661234 },
      { model_id: "gemini-3.5-flash-lite", response_count: 1, total_duration_ms: 4500 },
    ]);
  });

  assert.equal(response.status, 200);
  assert.deepEqual(quotaPayload, { p_user_id: testUserId });
  assert.deepEqual(await response.json(), {
    modelUsage: [
      { modelId: "gemini-3.5-flash-lite", responseCount: 1, totalDurationMs: 4500 },
    ],
  });
});

test("status marks an invalid Groq credential unavailable without exposing its response", async () => {
  const response = await invokeWithFetch(async () => Response.json({
    error: { code: "invalid_api_key", message: `private ${serverKey}` },
  }, { status: 401 }), makeAuthorizedRequest({ action: "status" }));
  assert.deepEqual(await response.json(), {
    configured: false,
    modelIds: [],
    dailyQuota: makeQuotaStatus(),
  });
});

test("server credential whitespace is removed before building the Authorization header", async () => {
  const originalKey = secrets.get("GROQ_API_KEY_1");
  secrets.set("GROQ_API_KEY_1", ` ${serverKey.slice(0, 8)}\r\n${serverKey.slice(8)} `);
  let authorization = "";
  try {
    const response = await invokeWithFetch(async (_url, init) => {
      authorization = getAuthorization(init);
      return new Response(
        'data: {"choices":[{"delta":{"content":"credential works"}}]}\n\n' + "data: [DONE]\n\n",
        { status: 200, headers: { "content-type": "text/event-stream" } },
      );
    });
    assert.equal(response.status, 200);
    assert.equal(authorization, `Bearer ${serverKey}`);
    assert.match(await response.text(), /\[DONE\]/);
  } finally {
    if (originalKey === undefined) secrets.delete("GROQ_API_KEY_1");
    else secrets.set("GROQ_API_KEY_1", originalKey);
  }
});

test("credential characters that cannot appear in an HTTP header fail closed before upstream fetch", async () => {
  const originalKey = secrets.get("GROQ_API_KEY_1");
  secrets.set("GROQ_API_KEY_1", `bad\u0000${serverKey}`);
  let upstreamCalls = 0;
  try {
    const response = await invokeWithFetch(async () => {
      upstreamCalls += 1;
      return Response.json({});
    });
    const payload = await response.json();
    assert.equal(response.status, 503);
    assert.equal(payload.error.code, "ASSISTANT_CONFIGURATION_ERROR");
    assert.equal(payload.error.failureStage, "configuration");
    assert.equal(upstreamCalls, 0);
    assert.equal(JSON.stringify(payload).includes(serverKey), false);
  } finally {
    if (originalKey === undefined) secrets.delete("GROQ_API_KEY_1");
    else secrets.set("GROQ_API_KEY_1", originalKey);
  }
});

test("quota status failure does not block the model preflight", async () => {
  const response = await invokeWithFetch(async () => Response.json({
    data: [{ id: "openai/gpt-oss-120b" }, { id: "openai/gpt-oss-20b" }],
  }), makeAuthorizedRequest({ action: "status" }), async (functionName) => {
    assert.equal(functionName, "bloudia_get_daily_chat_quota_status");
    return Response.json({ message: "private database detail" }, { status: 503 });
  });
  assert.deepEqual(await response.json(), {
    configured: true,
    modelIds: ["openai/gpt-oss-20b"],
    dailyQuota: null,
  });
});

test("status fails closed when model availability cannot be verified", async (context) => {
  await context.test("network error", async () => {
    const response = await invokeWithFetch(async () => {
      throw new TypeError("private network detail");
    }, makeAuthorizedRequest({ action: "status" }));
    assert.deepEqual(await response.json(), {
      configured: false,
      modelIds: [],
      dailyQuota: makeQuotaStatus(),
    });
  });

  await context.test("upstream server error", async () => {
    const response = await invokeWithFetch(async () => Response.json({
      error: { message: `private ${serverKey}` },
    }, { status: 503 }), makeAuthorizedRequest({ action: "status" }));
    assert.deepEqual(await response.json(), {
      configured: false,
      modelIds: [],
      dailyQuota: makeQuotaStatus(),
    });
  });

  await context.test("malformed successful response", async () => {
    const response = await invokeWithFetch(async () => new Response("not json", { status: 200 }), makeAuthorizedRequest({ action: "status" }));
    assert.deepEqual(await response.json(), {
      configured: false,
      modelIds: [],
      dailyQuota: makeQuotaStatus(),
    });
  });
});

test("CORS preflight is handled before the user authorization check", async () => {
  const response = await handler(new Request("https://supabase.test/functions/v1/bloudia-ai", {
    method: "OPTIONS",
    headers: { Origin: "https://app.test", "Access-Control-Request-Headers": "authorization, apikey, content-type, x-client-info" },
  }));
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("access-control-allow-origin"), "*");
  assert.match(response.headers.get("access-control-allow-headers"), /authorization/i);
  assert.match(response.headers.get("access-control-allow-headers"), /apikey/i);
  assert.match(response.headers.get("access-control-allow-headers"), /x-client-info/i);
  assert.match(response.headers.get("access-control-allow-headers"), /x-client-request-id/i);
});

test("chat errors preserve a safe client request ID in the body and response headers", async () => {
  const requestId = "req_client_20261206_abc123";
  const response = await invokeWithFetch(
    async () => assert.fail("invalid action should be rejected before provider calls"),
    makeAuthorizedRequest({ action: "not-a-real-action" }, testUserId, requestId),
  );
  assert.equal(response.status, 400);
  assert.equal((await response.json()).error.requestId, requestId);
  assert.equal(response.headers.get("x-request-id"), requestId);
  assert.match(response.headers.get("access-control-expose-headers"), /x-request-id/i);
});

test("a bearer token without an authenticated user ID is rejected before quota or provider calls", async () => {
  let upstreamCalls = 0;
  const request = makeAuthorizedRequest({ action: "chat", messages: [{ role: "user", content: "hello" }] }, null);
  const response = await invokeWithFetch(async () => {
    upstreamCalls += 1;
    return Response.json({});
  }, request);
  assert.equal(response.status, 401);
  assert.equal((await response.json()).error.code, "AUTH_REQUIRED");
  assert.equal(upstreamCalls, 0);
});

test("status and chat both require an authenticated request", async () => {
  let upstreamCalls = 0;
  const request = new Request("https://supabase.test/functions/v1/bloudia-ai", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action: "chat", messages: [{ role: "user", content: "hello" }] }),
  });
  const response = await invokeWithFetch(async () => {
    upstreamCalls += 1;
    return Response.json({ choices: [{ message: { content: "unexpected" } }] });
  }, request);
  assert.equal(response.status, 401);
  assert.equal(upstreamCalls, 0);
});

test("chat uses the selected allowlisted Groq model and ignores client route fields", async () => {
  const endpoint = "https://api.groq.com/openai/v1/chat/completions";
  let endpointSeen = "";
  let upstreamBody;
  const response = await invokeWithFetch(async (url, init) => {
    endpointSeen = String(url);
    upstreamBody = JSON.parse(init.body);
    assert.equal(getAuthorization(init), `Bearer ${serverKey}`);
    return new Response(
      'data: {"choices":[{"delta":{"content":"fixed route"}}]}\n\n' + "data: [DONE]\n\n",
      { status: 200, headers: { "content-type": "text/event-stream" } },
    );
  }, makeRequest({
    routeId: "untrusted-route",
    provider: "untrusted-provider",
    model: "untrusted-model",
    modelId: "openai/gpt-oss-20b",
    endpoint: "https://attacker.example/chat",
    apiKey: "client-controlled-key",
    temperature: 0.4,
    systemPrompt: "Seja claro.",
  }));

  assert.equal(response.status, 200);
  assert.equal(endpointSeen, endpoint);
  assert.deepEqual(upstreamBody, {
    model: "openai/gpt-oss-20b",
    messages: [
      { role: "system", content: "Seja claro." },
      { role: "user", content: "hello" },
    ],
    temperature: 0.4,
    max_completion_tokens: 4096,
    stream: true,
    reasoning_effort: "low",
    include_reasoning: false,
  });
  assert.equal(JSON.stringify(upstreamBody).includes(serverKey), false);
  assert.equal(JSON.stringify(upstreamBody).includes("client-controlled-key"), false);
  assert.match(response.headers.get("content-type"), /^text\/event-stream/);
  assert.match(await response.text(), /fixed route/);
});

test("Gemini 3.5 Flash-Lite grounds answers in Google Search and streams verified sources", async () => {
  const originalKey = secrets.get("GEMINI_API_KEY");
  secrets.set("GEMINI_API_KEY", ` ${geminiServerKey.slice(0, 8)}\r\n${geminiServerKey.slice(8)} `);
  let endpointSeen = "";
  let upstreamBody;
  try {
    const response = await invokeWithFetch(async (url, init) => {
      endpointSeen = String(url);
      upstreamBody = JSON.parse(init.body);
      assert.equal(new Headers(init.headers).get("x-goog-api-key"), geminiServerKey);
      assert.equal(getAuthorization(init), null);
      const frames = [
        { candidates: [{ content: { role: "model", parts: [{ text: "Olá " }] } }] },
        { candidates: [{
          content: { role: "model", parts: [{ text: "do Gemini." }], finishReason: "STOP" },
          groundingMetadata: {
            groundingChunks: [
              { web: { uri: "https://vertexaisearch.cloud.google.com/grounding-api-redirect/uefa", title: "UEFA" } },
              { web: { uri: "javascript:alert(1)", title: "Unsafe result" } },
            ],
            searchEntryPoint: { renderedContent: '<a href="https://www.google.com/search?q=euro">More search results</a>' },
          },
        }] },
      ].map((frame) => `data: ${JSON.stringify(frame)}\n\n`).join("");
      return new Response(frames, { status: 200, headers: { "content-type": "text/event-stream" } });
    }, makeRequest({
      modelId: "gemini-3.5-flash-lite",
      messages: [
        { role: "user", content: "hello" },
        { role: "assistant", content: "previous answer" },
        { role: "user", content: "continue" },
      ],
      systemPrompt: "Seja claro.",
      temperature: 0.4,
      provider: "client-controlled-provider",
      apiKey: "client-controlled-key",
    }));

    assert.equal(response.status, 200);
    assert.equal(endpointSeen, "https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:streamGenerateContent?alt=sse");
    assert.deepEqual(upstreamBody, {
      contents: [
        { role: "user", parts: [{ text: "hello" }] },
        { role: "model", parts: [{ text: "previous answer" }] },
        { role: "user", parts: [{ text: "continue" }] },
      ],
      generationConfig: { maxOutputTokens: 4096 },
      tools: [{ google_search: {} }],
      systemInstruction: { parts: [{ text: "Seja claro." }] },
    });
    assert.equal(JSON.stringify(upstreamBody).includes(geminiServerKey), false);
    assert.equal(JSON.stringify(upstreamBody).includes("client-controlled-key"), false);
    assert.match(response.headers.get("content-type"), /^text\/event-stream/);
    const stream = await response.text();
    assert.match(stream, /Olá /);
    assert.match(stream, /do Gemini\./);
    assert.match(stream, /event: sources/);
    assert.match(stream, /UEFA/);
    assert.match(stream, /More search results/);
    assert.doesNotMatch(stream, /Unsafe result/);
    assert.match(stream, /event: quota/);
    assert.equal(stream.includes(geminiServerKey), false);
  } finally {
    if (originalKey === undefined) secrets.delete("GEMINI_API_KEY");
    else secrets.set("GEMINI_API_KEY", originalKey);
  }
});

test("Gemma 4 31B IT uses the existing Gemini server key and quota-managed API route", async () => {
  const originalKey = secrets.get("GEMINI_API_KEY");
  secrets.set("GEMINI_API_KEY", geminiServerKey);
  let endpointSeen = "";
  let upstreamBody;
  const quotaCalls = [];
  try {
    const response = await invokeWithFetch(async (url, init) => {
      endpointSeen = String(url);
      upstreamBody = JSON.parse(init.body);
      assert.equal(new Headers(init.headers).get("x-goog-api-key"), geminiServerKey);
      assert.equal(getAuthorization(init), null);
      const frame = { candidates: [{ content: { parts: [{ text: "Resposta Gemma." }] }, finishReason: "STOP" }] };
      return new Response(`data: ${JSON.stringify(frame)}\n\n`, { status: 200, headers: { "content-type": "text/event-stream" } });
    }, makeRequest({ modelId: "gemma-4-31b-it", systemPrompt: "Seja clara." }), async (functionName, payload, init) => {
      quotaCalls.push({ functionName, payload });
      return defaultQuotaRpc(functionName, payload, init);
    });

    assert.equal(response.status, 200);
    assert.equal(endpointSeen, "https://generativelanguage.googleapis.com/v1beta/models/gemma-4-31b-it:streamGenerateContent?alt=sse");
    assert.deepEqual(upstreamBody, {
      contents: [{ role: "user", parts: [{ text: "hello" }] }],
      generationConfig: { maxOutputTokens: 4096 },
      systemInstruction: { parts: [{ text: "Seja clara." }] },
    });
    assert.match(await response.text(), /Resposta Gemma\./);
    assert.equal(quotaCalls[0].functionName, "bloudia_reserve_daily_chat_quota");
    assert.equal(quotaCalls[0].payload.p_model_id, "gemma-4-31b-it");
    assert.equal(JSON.stringify(upstreamBody).includes(geminiServerKey), false);
  } finally {
    if (originalKey === undefined) secrets.delete("GEMINI_API_KEY");
    else secrets.set("GEMINI_API_KEY", originalKey);
  }
});

test("Gemini requests fail closed when the server key is missing", async () => {
  const originalKey = secrets.get("GEMINI_API_KEY");
  secrets.delete("GEMINI_API_KEY");
  let providerCalls = 0;
  let quotaCalls = 0;
  try {
    const response = await invokeWithFetch(async () => {
      providerCalls += 1;
      return Response.json({});
    }, makeRequest({ modelId: "gemini-3.5-flash-lite" }), async (functionName) => {
      quotaCalls += 1;
      return defaultQuotaRpc(functionName, {}, {});
    });
    const payload = await response.json();
    assert.equal(response.status, 503);
    assert.equal(payload.error.code, "ASSISTANT_UNAVAILABLE");
    assert.equal(payload.error.provider, "gemini");
    assert.equal(providerCalls, 0);
    assert.equal(quotaCalls, 0);
  } finally {
    if (originalKey === undefined) secrets.delete("GEMINI_API_KEY");
    else secrets.set("GEMINI_API_KEY", originalKey);
  }
});

test("an incomplete Gemini stream releases its lease instead of charging partial output", async () => {
  const originalKey = secrets.get("GEMINI_API_KEY");
  secrets.set("GEMINI_API_KEY", geminiServerKey);
  const calls = [];
  try {
    const response = await invokeWithFetch(async () => {
      const partial = { candidates: [{ content: { parts: [{ text: "partial Gemini answer" }] } }] };
      return new Response(`data: ${JSON.stringify(partial)}\n\n`, {
        status: 200,
        headers: { "content-type": "text/event-stream" },
      });
    }, makeRequest({ modelId: "gemini-3.5-flash-lite" }), async (functionName, payload, init) => {
      calls.push({ functionName, payload });
      if (functionName === "bloudia_reserve_daily_chat_quota") {
        return Response.json([{ allowed: true, ...makeQuotaRow(0, INITIAL_QUOTA_RESERVATION_MS, INITIAL_QUOTA_RESERVATION_MS) }]);
      }
      if (functionName === "bloudia_release_daily_chat_quota") {
        return Response.json([makeQuotaRow()]);
      }
      assert.fail(`An incomplete Gemini stream must not be charged by ${functionName}`);
    });

    const stream = await response.text();
    assert.equal(response.status, 200);
    assert.match(stream, /partial Gemini answer/);
    assert.match(stream, /event: error/);
    assert.doesNotMatch(stream, /data: \[DONE\]/);
    assert.deepEqual(calls.map(({ functionName }) => functionName), [
      "bloudia_reserve_daily_chat_quota",
      "bloudia_release_daily_chat_quota",
    ]);
  } finally {
    if (originalKey === undefined) secrets.delete("GEMINI_API_KEY");
    else secrets.set("GEMINI_API_KEY", originalKey);
  }
});

test("Gemini rate limits refund the reserved app quota and hide provider details", async () => {
  const originalKey = secrets.get("GEMINI_API_KEY");
  secrets.set("GEMINI_API_KEY", geminiServerKey);
  const calls = [];
  try {
    const response = await invokeWithFetch(async (url, init) => {
      assert.equal(String(url), "https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:streamGenerateContent?alt=sse");
      assert.equal(new Headers(init.headers).get("x-goog-api-key"), geminiServerKey);
      return Response.json({ error: { code: 429, status: "RESOURCE_EXHAUSTED", message: `private ${geminiServerKey}` } }, { status: 429 });
    }, makeRequest({ modelId: "gemini-3.5-flash-lite" }), async (functionName, payload) => {
      calls.push({ functionName, payload });
      if (functionName === "bloudia_reserve_daily_chat_quota") {
        assert.equal(payload.p_model_id, "gemini-3.5-flash-lite");
        return Response.json([{ allowed: true, ...makeQuotaRow(0, INITIAL_QUOTA_RESERVATION_MS, INITIAL_QUOTA_RESERVATION_MS) }]);
      }
      if (functionName === "bloudia_release_daily_chat_quota") {
        assert.equal(payload.p_model_id, "gemini-3.5-flash-lite");
        return Response.json([makeQuotaRow()]);
      }
      assert.fail(`Unexpected quota RPC: ${functionName}`);
    });
    const payload = await response.json();
    assert.equal(response.status, 429);
    assert.equal(payload.error.code, "RATE_LIMITED");
    assert.equal(payload.error.provider, "gemini");
    assert.match(payload.error.message, /Gemini/);
    assert.equal(JSON.stringify(payload).includes("private"), false);
    assert.equal(JSON.stringify(payload).includes(geminiServerKey), false);
    assert.deepEqual(calls.map(({ functionName }) => functionName), [
      "bloudia_reserve_daily_chat_quota",
      "bloudia_release_daily_chat_quota",
    ]);
  } finally {
    if (originalKey === undefined) secrets.delete("GEMINI_API_KEY");
    else secrets.set("GEMINI_API_KEY", originalKey);
  }
});

test("Gemini 3.5 Flash-Lite thought chunks are not exposed to the chat", async () => {
  const originalKey = secrets.get("GEMINI_API_KEY");
  secrets.set("GEMINI_API_KEY", geminiServerKey);
  try {
    const response = await invokeWithFetch(async () => new Response([
      `data: ${JSON.stringify({ candidates: [{ content: { parts: [{ text: "private reasoning", thought: true }] } }] })}\n\n`,
      `data: ${JSON.stringify({ candidates: [{ content: { parts: [{ text: "Visible answer" }] }, finishReason: "STOP" }] })}\n\n`,
    ].join(""), { status: 200, headers: { "content-type": "text/event-stream" } }), makeRequest({ modelId: "gemini-3.5-flash-lite" }));
    const stream = await response.text();
    assert.match(stream, /Visible answer/);
    assert.doesNotMatch(stream, /private reasoning/);
  } finally {
    if (originalKey === undefined) secrets.delete("GEMINI_API_KEY");
    else secrets.set("GEMINI_API_KEY", originalKey);
  }
});

test("Groq JSON completions are normalized to the same quota-managed SSE response", async () => {
  let completed = false;
  const response = await invokeWithFetch(async () => Response.json({
    choices: [{ message: { content: "JSON fallback answer" } }],
  }), makeRequest({ modelId: "openai/gpt-oss-20b" }), async (functionName, payload) => {
    if (functionName === "bloudia_reserve_daily_chat_quota") {
      return Response.json([{ allowed: true, ...makeQuotaRow(0, INITIAL_QUOTA_RESERVATION_MS, INITIAL_QUOTA_RESERVATION_MS) }]);
    }
    if (functionName === "bloudia_complete_daily_chat_quota") {
      completed = true;
      return Response.json(true);
    }
    if (functionName === "bloudia_get_daily_chat_quota_status") {
      return Response.json([completed ? makeQuotaRow(900_000, 0) : makeQuotaRow(0, INITIAL_QUOTA_RESERVATION_MS, INITIAL_QUOTA_RESERVATION_MS)]);
    }
    assert.fail(`Unexpected quota RPC: ${functionName}`);
  });

  const stream = await response.text();
  assert.equal(response.status, 200);
  assert.match(stream, /JSON fallback answer/);
  assert.match(stream, /data: \[DONE\]/);
  assert.equal(completed, true);
});

test("chat reserves a short time lease and charges the measured duration only after completion", async () => {
  const calls = [];
  let completed = false;
  let chargedDurationMs = 0;
  const response = await invokeWithFetch(async (_url, init) => {
    assert.equal(JSON.parse(init.body).model, "openai/gpt-oss-20b");
    return new Response(
      'data: {"choices":[{"delta":{"content":"Chargado após resposta"}}]}\n\n' + "data: [DONE]\n\n",
      { status: 200, headers: { "content-type": "text/event-stream" } },
    );
  }, makeRequest({ modelId: "openai/gpt-oss-20b" }), async (functionName, payload, init) => {
    calls.push({ functionName, payload });
    assert.equal(new Headers(init.headers).get("authorization"), `Bearer ${serviceRoleKey}`);
    if (functionName === "bloudia_reserve_daily_chat_quota") {
      assert.equal(payload.p_user_id, testUserId);
      assert.equal(payload.p_model_id, "openai/gpt-oss-20b");
      assert.match(payload.p_request_id, /^[a-f0-9-]{36}$/i);
      return Response.json([{ allowed: true, ...makeQuotaRow(0, INITIAL_QUOTA_RESERVATION_MS, INITIAL_QUOTA_RESERVATION_MS) }]);
    }
    if (functionName === "bloudia_complete_daily_chat_quota") {
      completed = true;
      chargedDurationMs = payload.p_duration_ms;
      assert.equal(payload.p_user_id, testUserId);
      assert.equal(payload.p_request_id, calls[0].payload.p_request_id);
      assert.ok(Number.isSafeInteger(chargedDurationMs) && chargedDurationMs > 0);
      assert.ok(chargedDurationMs <= INITIAL_QUOTA_RESERVATION_MS);
      return Response.json(true);
    }
    if (functionName === "bloudia_get_daily_chat_quota_status") {
      return Response.json([completed ? makeQuotaRow(chargedDurationMs, 0) : makeQuotaRow(0, INITIAL_QUOTA_RESERVATION_MS, INITIAL_QUOTA_RESERVATION_MS)]);
    }
    return Response.json({ message: "unexpected quota RPC" }, { status: 404 });
  });

  assert.equal(response.status, 200);
  assert.equal(response.headers.get("x-chat-quota-limit-milliseconds"), "18000000");
  assert.equal(response.headers.get("x-chat-quota-used-milliseconds"), "0");
  assert.equal(response.headers.get("x-chat-quota-reserved-milliseconds"), "60000");
  assert.equal(response.headers.get("x-chat-quota-remaining-milliseconds"), "17940000");
  assert.equal(response.headers.get("x-chat-quota-request-reservation-milliseconds"), "60000");
  assert.equal(response.headers.get("x-chat-quota-limit-minutes"), "300");
  assert.equal(response.headers.get("x-chat-quota-reserved-minutes"), "1");
  assert.equal(response.headers.get("x-chat-quota-remaining-minutes"), "299");
  assert.match(response.headers.get("access-control-expose-headers"), /x-chat-quota-remaining-milliseconds/i);
  const stream = await response.text();
  assert.match(stream, /Chargado após resposta/);
  assert.match(stream, /event: quota/);
  assert.deepEqual(calls.map(({ functionName }) => functionName), [
    "bloudia_reserve_daily_chat_quota",
    "bloudia_complete_daily_chat_quota",
    "bloudia_get_daily_chat_quota_status",
  ]);
});

test("an empty provider stream is reported as a failure and releases its time lease", async () => {
  const calls = [];
  const response = await invokeWithFetch(async () => new Response("data: [DONE]\n\n", {
    status: 200,
    headers: { "content-type": "text/event-stream" },
  }), makeRequest({ modelId: "openai/gpt-oss-20b" }), async (functionName, payload) => {
    calls.push(functionName);
    if (functionName === "bloudia_reserve_daily_chat_quota") {
      return Response.json([{ allowed: true, ...makeQuotaRow(0, INITIAL_QUOTA_RESERVATION_MS, INITIAL_QUOTA_RESERVATION_MS) }]);
    }
    if (functionName === "bloudia_release_daily_chat_quota") {
      return Response.json([makeQuotaRow()]);
    }
    assert.fail(`An empty response must not be charged by ${functionName}`);
  });

  const stream = await response.text();
  assert.equal(response.status, 200);
  assert.match(stream, /event: quota/);
  assert.match(stream, /\"remainingMinutes\":300/);
  assert.match(stream, /event: error/);
  assert.deepEqual(calls, ["bloudia_reserve_daily_chat_quota", "bloudia_release_daily_chat_quota"]);
});

test("a truncated Groq stream releases its lease instead of charging partial output", async () => {
  const calls = [];
  const response = await invokeWithFetch(async () => new Response(
    'data: {"choices":[{"delta":{"content":"partial Groq answer"}}]}\n\n',
    { status: 200, headers: { "content-type": "text/event-stream" } },
  ), makeRequest(), async (functionName, payload, init) => {
    calls.push({ functionName, payload });
    if (functionName === "bloudia_reserve_daily_chat_quota") {
      return Response.json([{ allowed: true, ...makeQuotaRow(0, INITIAL_QUOTA_RESERVATION_MS, INITIAL_QUOTA_RESERVATION_MS) }]);
    }
    if (functionName === "bloudia_release_daily_chat_quota") return Response.json([makeQuotaRow()]);
    assert.fail(`A truncated Groq stream must not be charged by ${functionName}`);
  });

  const stream = await response.text();
  assert.equal(response.status, 200);
  assert.match(stream, /partial Groq answer/);
  assert.match(stream, /event: quota/);
  assert.match(stream, /event: error/);
  assert.doesNotMatch(stream, /data: \[DONE\]/);
  assert.deepEqual(calls.map(({ functionName }) => functionName), [
    "bloudia_reserve_daily_chat_quota",
    "bloudia_release_daily_chat_quota",
  ]);
});

test("client interruption releases its time lease without charging a response", async () => {
  const calls = [];
  const response = await invokeWithFetch(async () => new Response(new ReadableStream({
    start() {},
  }), { status: 200, headers: { "content-type": "text/event-stream" } }), makeRequest(), async (functionName, payload, init) => {
    calls.push({ functionName, payload });
    return defaultQuotaRpc(functionName, payload, init);
  });

  assert.equal(response.status, 200);
  await response.body.cancel("user stopped generation");

  assert.deepEqual(calls.map(({ functionName }) => functionName), [
    "bloudia_reserve_daily_chat_quota",
    "bloudia_release_daily_chat_quota",
  ]);
  assert.equal(calls.some(({ functionName }) => functionName === "bloudia_complete_daily_chat_quota"), false);
});

test("the shared daily quota rejects new generations when all five hours are consumed", async () => {
  let upstreamCalls = 0;
  const response = await invokeWithFetch(async () => {
    upstreamCalls += 1;
    return Response.json({});
  }, makeRequest({ modelId: "openai/gpt-oss-20b" }), async (functionName, payload) => {
    assert.equal(functionName, "bloudia_reserve_daily_chat_quota");
    assert.equal(payload.p_user_id, testUserId);
    assert.equal(payload.p_model_id, "openai/gpt-oss-20b");
    return Response.json([{ allowed: false, ...makeQuotaRow(DAILY_QUOTA_LIMIT_MS, 0, 0) }]);
  });
  const payload = await response.json();
  assert.equal(response.status, 429);
  assert.equal(payload.error.code, "DAILY_QUOTA_EXCEEDED");
  assert.equal(payload.error.dailyQuota.dailyLimitMinutes, 300);
  assert.equal(payload.error.dailyQuota.usedMs, DAILY_QUOTA_LIMIT_MS);
  assert.equal(payload.error.dailyQuota.remainingMs, 0);
  assert.equal(payload.error.dailyQuota.usedMinutes, 300);
  assert.equal(payload.error.dailyQuota.remainingMinutes, 0);
  assert.equal(payload.error.dailyQuota.requestReservationMs, 0);
  assert.equal(upstreamCalls, 0);
});

test("quota verification failure fails closed without calling Groq", async () => {
  let upstreamCalls = 0;
  const response = await invokeWithFetch(async () => {
    upstreamCalls += 1;
    return Response.json({});
  }, makeRequest(), async () => Response.json({ message: "private database detail" }, { status: 503 }));
  const payload = await response.json();
  assert.equal(response.status, 503);
  assert.equal(payload.error.code, "QUOTA_SERVICE_UNAVAILABLE");
  assert.equal(payload.error.failureStage, "quota");
  assert.equal(JSON.stringify(payload).includes("private database detail"), false);
  assert.equal(upstreamCalls, 0);
});

test("an ambiguous reservation failure attempts an idempotent release by request ID", async () => {
  const calls = [];
  let upstreamCalls = 0;
  const response = await invokeWithFetch(async () => {
    upstreamCalls += 1;
    return Response.json({});
  }, makeRequest(), async (functionName, payload) => {
    calls.push({ functionName, payload });
    if (functionName === "bloudia_reserve_daily_chat_quota") {
      return Response.json({ message: "RPC response lost after commit" }, { status: 503 });
    }
    if (functionName === "bloudia_release_daily_chat_quota") {
      assert.equal(payload.p_user_id, testUserId);
      assert.equal(payload.p_request_id, calls[0].payload.p_request_id);
      return Response.json([makeQuotaRow()]);
    }
    return Response.json({ message: "unexpected quota RPC" }, { status: 404 });
  });
  const payload = await response.json();
  assert.equal(response.status, 503);
  assert.equal(payload.error.code, "QUOTA_SERVICE_UNAVAILABLE");
  assert.equal(payload.error.dailyQuota.remainingMinutes, 300);
  assert.deepEqual(calls.map(({ functionName }) => functionName), [
    "bloudia_reserve_daily_chat_quota",
    "bloudia_release_daily_chat_quota",
  ]);
  assert.equal(upstreamCalls, 0);
});

test("requests without a model default to Gemini 3.5 Flash-Lite using the server key", async () => {
  const originalKey = secrets.get("GEMINI_API_KEY");
  secrets.set("GEMINI_API_KEY", geminiServerKey);
  const quotaCalls = [];
  let endpointSeen = "";
  try {
    const response = await invokeWithFetch(async (url, init) => {
      endpointSeen = String(url);
      assert.equal(endpointSeen, "https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:streamGenerateContent?alt=sse");
      assert.equal(new Headers(init.headers).get("x-goog-api-key"), geminiServerKey);
      assert.equal(getAuthorization(init), null);
      const frame = { candidates: [{ content: { parts: [{ text: "Default Gemini response" }] }, finishReason: "STOP" }] };
      return new Response(`data: ${JSON.stringify(frame)}\n\n`, { status: 200, headers: { "content-type": "text/event-stream" } });
    }, makeAuthorizedRequest({ action: "chat", messages: [{ role: "user", content: "hello" }] }), async (functionName, payload, init) => {
      quotaCalls.push({ functionName, payload });
      if (functionName === "bloudia_reserve_daily_chat_quota") {
        assert.equal(payload.p_model_id, "gemini-3.5-flash-lite");
      }
      return defaultQuotaRpc(functionName, payload, init);
    });

    assert.equal(response.status, 200);
    assert.match(await response.text(), /Default Gemini response/);
    assert.equal(endpointSeen, "https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:streamGenerateContent?alt=sse");
    assert.equal(quotaCalls[0].functionName, "bloudia_reserve_daily_chat_quota");
    assert.equal(quotaCalls[0].payload.p_model_id, "gemini-3.5-flash-lite");
    assert.equal(quotaCalls.some(({ functionName }) => functionName === "bloudia_complete_daily_chat_quota"), true);
  } finally {
    if (originalKey === undefined) secrets.delete("GEMINI_API_KEY");
    else secrets.set("GEMINI_API_KEY", originalKey);
  }
});

test("retired model IDs, including Muse, are rejected before quota or provider calls", async () => {
  for (const modelId of [
    "openai/gpt-oss-120b",
    "qwen/qwen3.8-27b",
    "meta/muse-ember-1.1:free",
    "deepseek-flash",
    "deepseek-chat",
  ]) {
    const response = await invokeWithFetch(async () => {
      assert.fail(`Retired model ${modelId} must not call a provider`);
    }, makeRequest({ modelId }), async (functionName) => {
      assert.fail(`Retired model ${modelId} must not call ${functionName}`);
    });
    assert.equal(response.status, 400, `${modelId} should be rejected`);
    assert.equal((await response.json()).error.code, "MODEL_NOT_ALLOWED");
  }
});

test("unapproved model IDs are rejected without making an upstream request", async () => {
  let upstreamCalls = 0;
  const response = await invokeWithFetch(async () => {
    upstreamCalls += 1;
    return Response.json({});
  }, makeRequest({ modelId: "llama-3.3-70b-versatile" }));
  assert.equal(response.status, 400);
  assert.deepEqual((await response.json()).error.code, "MODEL_NOT_ALLOWED");
  assert.equal(upstreamCalls, 0);
});

test("provider failures release the reservation so unsuccessful sends do not consume quota", async () => {
  const calls = [];
  const response = await invokeWithFetch(async () => Response.json({ error: { message: "private provider detail" } }, { status: 500 }), makeRequest(), async (functionName, payload) => {
    calls.push({ functionName, payload });
    if (functionName === "bloudia_reserve_daily_chat_quota") {
      return Response.json([{ allowed: true, ...makeQuotaRow(0, INITIAL_QUOTA_RESERVATION_MS, INITIAL_QUOTA_RESERVATION_MS) }]);
    }
    if (functionName === "bloudia_release_daily_chat_quota") {
      assert.equal(payload.p_user_id, testUserId);
      assert.equal(payload.p_request_id, calls[0].payload.p_request_id);
      return Response.json([makeQuotaRow()]);
    }
    return Response.json({ message: "unexpected quota RPC" }, { status: 404 });
  });
  assert.equal(response.status, 502);
  assert.deepEqual(calls.map(({ functionName }) => functionName), [
    "bloudia_reserve_daily_chat_quota",
    "bloudia_release_daily_chat_quota",
  ]);
  assert.equal((await response.json()).error.dailyQuota.remainingMinutes, 300);
});

test("a rate limit returns one friendly error without retrying another configured key", async () => {
  secrets.set("GROQ_API_KEY_2", "alternate-server-key");
  let attempts = 0;
  try {
    const response = await invokeWithFetch(async (_url, init) => {
      attempts += 1;
      assert.equal(getAuthorization(init), `Bearer ${serverKey}`);
      return Response.json({ error: { message: `private quota detail ${serverKey}` } }, { status: 429 });
    });
    const payload = await response.json();
    assert.equal(response.status, 429);
    assert.equal(attempts, 1);
    assert.match(payload.error.message, /ocupado/i);
    assert.equal(payload.error.message.includes(serverKey), false);
    assert.equal(payload.error.message.includes("private quota detail"), false);
  } finally {
    secrets.delete("GROQ_API_KEY_2");
  }
});

test("upstream auth and retired-model failures get safe, distinct diagnostics", async (context) => {
  await context.test("invalid server credential", async () => {
    const response = await invokeWithFetch(async () => Response.json({
      error: { code: "invalid_api_key", type: "authentication_error", message: `private detail ${serverKey}` },
    }, { status: 401 }));
    const payload = await response.json();
    assert.equal(response.status, 503);
    assert.equal(payload.error.code, "PROVIDER_AUTH_ERROR");
    assert.equal(payload.error.message.includes("private detail"), false);
    assert.equal(payload.error.requestId.length > 0, true);
    assert.equal(payload.error.upstreamStatus, 401);
    assert.equal(payload.error.providerCode, "invalid_api_key");
  });

  await context.test("model no longer available upstream", async () => {
    const response = await invokeWithFetch(async () => Response.json({
      error: { code: "model_not_found", type: "invalid_request_error", message: "private model detail" },
    }, { status: 404 }));
    const payload = await response.json();
    assert.equal(response.status, 422);
    assert.equal(payload.error.code, "MODEL_UNAVAILABLE");
    assert.equal(payload.error.message.includes("private model detail"), false);
    assert.equal(payload.error.upstreamStatus, 404);
    assert.equal(payload.error.providerCode, "model_not_found");
  });
});

test("network and upstream errors do not trigger route or key failover", async (context) => {
  await context.test("network error", async () => {
    let attempts = 0;
    const response = await invokeWithFetch(async () => {
      attempts += 1;
      throw new TypeError("simulated network failure");
    });
    const payload = await response.json();
    assert.equal(response.status, 502);
    assert.equal(attempts, 1);
    assert.match(payload.error.message, /não foi possível gerar/i);
    assert.equal(payload.error.failureStage, "upstream_network");
    assert.equal(payload.error.networkCode, "network_error");
    assert.equal(payload.error.message.includes(serverKey), false);
  });

  await context.test("network timeout gets a safe diagnostic category", async () => {
    const response = await invokeWithFetch(async () => {
      throw new TypeError("Connection timed out while connecting");
    });
    const payload = await response.json();
    assert.equal(response.status, 502);
    assert.equal(payload.error.failureStage, "upstream_network");
    assert.equal(payload.error.networkCode, "timeout");
    assert.equal(JSON.stringify(payload).includes("Connection timed out"), false);
  });

  await context.test("upstream server error", async () => {
    let attempts = 0;
    const response = await invokeWithFetch(async () => {
      attempts += 1;
      return Response.json({ error: { message: "private upstream detail" } }, { status: 500 });
    });
    const payload = await response.json();
    assert.equal(response.status, 502);
    assert.equal(attempts, 1);
    assert.match(payload.error.message, /não foi possível gerar/i);
    assert.equal(payload.error.upstreamStatus, 500);
    assert.equal(payload.error.message.includes("private upstream detail"), false);
  });
});

test("missing credentials and invalid messages fail closed", async () => {
  const savedSecrets = new Map(secrets);
  try {
    for (const name of [...secrets.keys()]) {
      if (name.startsWith("GROQ_API_KEY")) secrets.delete(name);
    }
    const status = await handler(makeAuthorizedRequest({ action: "status" }));
    assert.deepEqual(await status.json(), { configured: false, modelIds: [], dailyQuota: null });
    const unavailable = await invokeWithFetch(async () => {
      throw new Error("The configured key must not be used");
    });
    assert.equal(unavailable.status, 503);
    assert.equal((await unavailable.json()).error.code, "ASSISTANT_UNAVAILABLE");

    secrets.set("GROQ_API_KEY", serverKey);
    const invalid = await handler(makeAuthorizedRequest({ action: "chat", messages: [] }));
    assert.equal(invalid.status, 400);
    const invalidNull = await handler(makeAuthorizedRequest(null));
    assert.equal(invalidNull.status, 400);
    const invalidArray = await handler(makeAuthorizedRequest([]));
    assert.equal(invalidArray.status, 400);
  } finally {
    secrets.clear();
    for (const [name, value] of savedSecrets) secrets.set(name, value);
  }
});

test("status exposes only GPT-OSS 20B and does not contact OpenRouter even when configured", async () => {
  const secretName = "OPENROUTER_API_KEY";
  const originalSecret = secrets.get(secretName);
  const openRouterKey = "test-openrouter-key-server-only";
  secrets.set(secretName, openRouterKey);
  const upstreamUrls = [];

  try {
    const response = await invokeWithFetch(async (input, init) => {
      const request = input instanceof Request ? input : new Request(String(input), init);
      const url = new URL(request.url);
      upstreamUrls.push(url.href);
      assert.equal(url.href, "https://api.groq.com/openai/v1/models");
      return Response.json({ data: [
        { id: "openai/gpt-oss-120b" },
        { id: "openai/gpt-oss-20b" },
        { id: "qwen/qwen3.8-27b" },
        { id: "llama-3.3-70b-versatile" },
      ] });
    }, makeAuthorizedRequest({ action: "status" }));

    const status = await response.json();
    assert.equal(response.status, 200);
    assert.equal(status.configured, true);
    assert.deepEqual(status.modelIds, ["openai/gpt-oss-20b"]);
    assert.deepEqual(status.dailyQuota, makeQuotaStatus());
    assert.deepEqual(upstreamUrls, ["https://api.groq.com/openai/v1/models"]);
    assert.equal(JSON.stringify(status).includes(openRouterKey), false);
  } finally {
    if (originalSecret === undefined) secrets.delete(secretName);
    else secrets.set(secretName, originalSecret);
  }
});
