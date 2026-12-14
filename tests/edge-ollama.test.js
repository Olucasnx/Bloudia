import assert from "node:assert/strict";
import test from "node:test";

let handler;
const serverKey = "test-ollama-key-server-only";
const serviceRoleKey = "test-service-role-server-only";
const testUserId = "6f9619ff-8b86-4d11-b42d-00c04fc964ff";
const modelId = "glm-5.3-flash";
const secrets = new Map([
  ["OLLAMA_API_KEY", serverKey],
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

function defaultQuotaRpc(functionName, payload, init) {
  assert.equal(new Headers(init.headers).get("authorization"), `Bearer ${serviceRoleKey}`);
  assert.equal(new Headers(init.headers).get("apikey"), serviceRoleKey);
  if (functionName === "bloudia_get_daily_chat_quota_status") {
    return Response.json([makeQuotaRow()]);
  }
  if (functionName === "bloudia_reserve_daily_chat_quota") {
    assert.equal(payload.p_model_id, modelId);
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
    modelId,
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

test("status exposes only the configured Ollama model and never calls or reveals provider credentials", async () => {
  let providerCalls = 0;
  const response = await invokeWithFetch(async () => {
    providerCalls += 1;
    assert.fail("status preflight must not call the Ollama API");
  }, makeAuthorizedRequest({ action: "status" }));
  const status = await response.json();

  assert.equal(response.status, 200);
  assert.deepEqual(status, {
    configured: true,
    modelIds: [modelId],
    dailyQuota: {
      dailyLimitMs: DAILY_QUOTA_LIMIT_MS,
      usedMs: 0,
      reservedMs: 0,
      remainingMs: DAILY_QUOTA_LIMIT_MS,
      requestReservationMs: 0,
      dailyLimitMinutes: 300,
      usedMinutes: 0,
      reservedMinutes: 0,
      remainingMinutes: 300,
      requestCostMinutes: 0,
      resetAt: quotaResetAt,
      usageDay: quotaUsageDay,
    },
  });
  assert.equal(providerCalls, 0);
  assert.equal(JSON.stringify(status).includes(serverKey), false);
});

test("status reports Ollama as unconfigured when OLLAMA_API_KEY is absent", async () => {
  const originalKey = secrets.get("OLLAMA_API_KEY");
  secrets.delete("OLLAMA_API_KEY");
  try {
    const response = await invokeWithFetch(async () => assert.fail("status must not call the provider"), makeAuthorizedRequest({ action: "status" }));
    const status = await response.json();
    assert.equal(response.status, 200);
    assert.equal(status.configured, false);
    assert.deepEqual(status.modelIds, []);
  } finally {
    if (originalKey === undefined) secrets.delete("OLLAMA_API_KEY");
    else secrets.set("OLLAMA_API_KEY", originalKey);
  }
});

test("chat uses the fixed Ollama Cloud SDK route, Bearer secret, model, and quota-managed streaming", async () => {
  const requestId = "ollama_client_req_123";
  let endpointSeen = "";
  let requestHeaders;
  let upstreamBody;
  const quotaCalls = [];
  const response = await invokeWithFetch(async (url, init) => {
    endpointSeen = String(url);
    requestHeaders = new Headers(init.headers);
    upstreamBody = JSON.parse(init.body);
    assert.equal(requestHeaders.get("authorization"), `Bearer ${serverKey}`);
    assert.equal(requestHeaders.get("content-type"), "application/json");
    return new Response([
      `${JSON.stringify({ model: modelId, message: { role: "assistant", content: "Ollama " }, done: false })}\n`,
      `${JSON.stringify({ model: modelId, message: { role: "assistant", content: "respondeu." }, done: true })}\n`,
    ].join(""), { status: 200, headers: { "content-type": "application/x-ndjson" } });
  }, makeAuthorizedRequest({
    action: "chat",
    modelId,
    messages: [{ role: "user", content: "hello" }],
    systemPrompt: "Seja claro.",
    temperature: 0.4,
    provider: "untrusted-provider",
    endpoint: "https://attacker.example/chat",
    apiKey: "client-controlled-key",
  }, testUserId, requestId), async (functionName, payload, init) => {
    quotaCalls.push({ functionName, payload });
    return defaultQuotaRpc(functionName, payload, init);
  });

  assert.equal(response.status, 200);
  const stream = await response.text();
  assert.equal(endpointSeen, "https://ollama.com:443/api/chat");
  assert.deepEqual(upstreamBody, {
    model: modelId,
    messages: [
      { role: "system", content: "Seja claro." },
      { role: "user", content: "hello" },
    ],
    options: { temperature: 0.4, num_predict: 4096 },
    stream: true,
  });
  assert.equal(JSON.stringify(upstreamBody).includes(serverKey), false);
  assert.equal(JSON.stringify(upstreamBody).includes("client-controlled-key"), false);
  assert.equal(quotaCalls[0].functionName, "bloudia_reserve_daily_chat_quota");
  assert.equal(quotaCalls[0].payload.p_model_id, modelId);
  assert.match(stream, /Ollama /);
  assert.match(stream, /respondeu\./);
  assert.match(stream, /event: quota/);
  assert.match(stream, /\[DONE\]/);
  assert.equal(response.headers.get("x-request-id"), requestId);
  assert.equal(stream.includes(serverKey), false);
});

test("Ollama API 401, 402, 404, and 429 responses are surfaced safely with their exact upstream status", async (context) => {
  const scenarios = [
    { apiStatus: 401, edgeStatus: 502, code: "PROVIDER_AUTH_ERROR" },
    { apiStatus: 402, edgeStatus: 402, code: "PROVIDER_PAYMENT_REQUIRED" },
    { apiStatus: 404, edgeStatus: 503, code: "MODEL_UNAVAILABLE" },
    { apiStatus: 429, edgeStatus: 429, code: "RATE_LIMITED" },
  ];

  for (const scenario of scenarios) {
    await context.test(`HTTP ${scenario.apiStatus}`, async () => {
      const quotaCalls = [];
      const response = await invokeWithFetch(async (url, init) => {
        assert.equal(String(url), "https://ollama.com:443/api/chat");
        assert.equal(getAuthorization(init), `Bearer ${serverKey}`);
        return Response.json({ error: `private upstream detail ${serverKey}` }, { status: scenario.apiStatus });
      }, makeRequest(), async (functionName, payload, init) => {
        quotaCalls.push(functionName);
        return defaultQuotaRpc(functionName, payload, init);
      });
      const payload = await response.json();
      assert.equal(response.status, scenario.edgeStatus);
      assert.equal(payload.error.code, scenario.code);
      assert.equal(payload.error.provider, "ollama");
      assert.equal(payload.error.upstreamStatus, scenario.apiStatus);
      assert.ok(quotaCalls.includes("bloudia_reserve_daily_chat_quota"));
      assert.ok(quotaCalls.includes("bloudia_release_daily_chat_quota"));
      assert.equal(JSON.stringify(payload).includes(serverKey), false);
      assert.equal(JSON.stringify(payload).includes("private upstream detail"), false);
    });
  }
});

test("missing or malformed server credentials fail closed without quota or provider calls", async (context) => {
  await context.test("missing key", async () => {
    const originalKey = secrets.get("OLLAMA_API_KEY");
    secrets.delete("OLLAMA_API_KEY");
    let providerCalls = 0;
    let quotaCalls = 0;
    try {
      const response = await invokeWithFetch(async () => {
        providerCalls += 1;
        return Response.json({});
      }, makeRequest(), async () => {
        quotaCalls += 1;
        return Response.json({});
      });
      const payload = await response.json();
      assert.equal(response.status, 503);
      assert.equal(payload.error.code, "ASSISTANT_UNAVAILABLE");
      assert.equal(payload.error.provider, "ollama");
      assert.equal(providerCalls, 0);
      assert.equal(quotaCalls, 0);
    } finally {
      if (originalKey === undefined) secrets.delete("OLLAMA_API_KEY");
      else secrets.set("OLLAMA_API_KEY", originalKey);
    }
  });

  await context.test("invalid header characters", async () => {
    const originalKey = secrets.get("OLLAMA_API_KEY");
    secrets.set("OLLAMA_API_KEY", "bad\u0000key");
    let providerCalls = 0;
    try {
      const response = await invokeWithFetch(async () => {
        providerCalls += 1;
        return Response.json({});
      });
      const payload = await response.json();
      assert.equal(response.status, 503);
      assert.equal(payload.error.code, "ASSISTANT_CONFIGURATION_ERROR");
      assert.equal(providerCalls, 0);
      assert.equal(JSON.stringify(payload).includes("bad"), false);
    } finally {
      if (originalKey === undefined) secrets.delete("OLLAMA_API_KEY");
      else secrets.set("OLLAMA_API_KEY", originalKey);
    }
  });
});

test("retired providers and unknown models are rejected before quota reservation or upstream requests", async () => {
  const rejectedIds = ["openai/gpt-oss-20b", "gemini-3.5-flash-lite", "gemma-4-31b-it", "unknown-model"];
  for (const rejectedId of rejectedIds) {
    let upstreamCalls = 0;
    let quotaCalls = 0;
    const response = await invokeWithFetch(async () => {
      upstreamCalls += 1;
      return Response.json({});
    }, makeRequest({ modelId: rejectedId }), async () => {
      quotaCalls += 1;
      return Response.json({});
    });
    assert.equal(response.status, 400, rejectedId);
    assert.equal((await response.json()).error.code, "MODEL_NOT_ALLOWED");
    assert.equal(upstreamCalls, 0, rejectedId);
    assert.equal(quotaCalls, 0, rejectedId);
  }
});

test("usage remains scoped to the authenticated user and accepts legacy labels plus Ollama timing", async () => {
  let quotaPayload;
  const response = await invokeWithFetch(async () => assert.fail("usage lookup must not call the provider"),
    makeAuthorizedRequest({ action: "usage", userId: "attacker-controlled-user" }),
    async (functionName, payload, init) => {
      assert.equal(functionName, "bloudia_get_daily_model_response_usage");
      assert.equal(new Headers(init.headers).get("authorization"), `Bearer ${serviceRoleKey}`);
      quotaPayload = payload;
      return Response.json([
        { model_id: "glm-5.3-flash", response_count: 1, total_duration_ms: 1200 },
        { model_id: "gemini-3.5-flash-lite", response_count: 2, total_duration_ms: 4500 },
        { model_id: "deepseek-flash", response_count: 3, total_duration_ms: 9000 },
      ]);
    });

  assert.equal(response.status, 200);
  assert.deepEqual(quotaPayload, { p_user_id: testUserId });
  assert.deepEqual(await response.json(), {
    modelUsage: [
      { modelId, responseCount: 1, totalDurationMs: 1200 },
      { modelId: "gemini-3.5-flash-lite", responseCount: 2, totalDurationMs: 4500 },
    ],
  });
});

test("CORS preflight and authenticated user checks happen before provider requests", async () => {
  const preflight = await handler(new Request("https://supabase.test/functions/v1/bloudia-ai", {
    method: "OPTIONS",
    headers: { Origin: "https://app.test", "Access-Control-Request-Headers": "authorization, apikey, content-type, x-client-info" },
  }));
  assert.equal(preflight.status, 200);
  assert.equal(preflight.headers.get("access-control-allow-origin"), "*");
  assert.match(preflight.headers.get("access-control-allow-headers"), /authorization/i);

  let providerCalls = 0;
  const request = new Request("https://supabase.test/functions/v1/bloudia-ai", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: "Bearer header.e30.signature" },
    body: JSON.stringify({ action: "chat", messages: [{ role: "user", content: "hello" }] }),
  });
  const unauthorized = await invokeWithFetch(async () => {
    providerCalls += 1;
    return Response.json({});
  }, request);
  assert.equal(unauthorized.status, 401);
  assert.equal((await unauthorized.json()).error.code, "AUTH_REQUIRED");
  assert.equal(providerCalls, 0);
});
