import assert from "node:assert/strict";
import test from "node:test";

let handler;
const serverKey = "test-groq-key-server-only";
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

const quotaLimits = {
  "openai/gpt-oss-120b": 5,
  "openai/gpt-oss-20b": 20,
  "qwen/qwen3.8-27b": 10,
};
const quotaResetAt = "2026-12-07T00:00:00.000Z";
const quotaUsageDay = "2026-12-06";

function makeQuotaRow(modelId, used = 0) {
  const dailyLimit = quotaLimits[modelId];
  return {
    model_id: modelId,
    daily_limit: dailyLimit,
    used,
    remaining: Math.max(dailyLimit - used, 0),
    reset_at: quotaResetAt,
    usage_day: quotaUsageDay,
  };
}

function makeQuotaStatus(modelId, used = 0) {
  const row = makeQuotaRow(modelId, used);
  return {
    modelId: row.model_id,
    dailyLimit: row.daily_limit,
    used: row.used,
    remaining: row.remaining,
    resetAt: row.reset_at,
    usageDay: row.usage_day,
  };
}

function defaultQuotaRpc(functionName, payload, init) {
  assert.equal(new Headers(init.headers).get("authorization"), `Bearer ${serviceRoleKey}`);
  assert.equal(new Headers(init.headers).get("apikey"), serviceRoleKey);
  if (functionName === "bloudia_get_chat_quota_status") {
    return Response.json(Object.keys(quotaLimits).map((modelId) => makeQuotaRow(modelId)));
  }
  if (functionName === "bloudia_reserve_chat_quota") {
    const modelId = payload.p_model_id;
    return Response.json([{ allowed: true, ...makeQuotaRow(modelId, 1) }]);
  }
  if (functionName === "bloudia_release_chat_quota") {
    return Response.json([makeQuotaRow(payload.p_model_id)]);
  }
  if (functionName === "bloudia_complete_chat_quota") return Response.json(true);
  return Response.json({ message: "unknown quota RPC" }, { status: 404 });
}

function makeAuthorizedRequest(body = { action: "chat", messages: [{ role: "user", content: "hello" }] }, userId = testUserId) {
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
    },
    body: JSON.stringify(body),
  });
}

function makeRequest(extra = {}, userId = testUserId) {
  return makeAuthorizedRequest({
    action: "chat",
    messages: [{ role: "user", content: "hello" }],
    ...extra,
  }, userId);
}

async function invokeWithFetch(mockFetch, request = makeRequest(), quotaRpc = defaultQuotaRpc) {
  globalThis.fetch = async (url, init) => {
    const functionName = String(url).match(/\/rest\/v1\/rpc\/([^/?]+)$/)?.[1];
    if (functionName) {
      const payload = init?.body ? JSON.parse(init.body) : {};
      return quotaRpc(functionName, payload, init);
    }
    return mockFetch(url, init);
  };
  try {
    return await handler(request);
  } finally {
    globalThis.fetch = originalFetch;
  }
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
    modelIds: ["openai/gpt-oss-120b", "openai/gpt-oss-20b", "qwen/qwen3.8-27b"],
    quotas: Object.keys(quotaLimits).map((modelId) => makeQuotaStatus(modelId)),
  });
  assert.equal(JSON.stringify(status).includes(serverKey), false);
});

test("status marks an invalid Groq credential unavailable without exposing its response", async () => {
  const response = await invokeWithFetch(async () => Response.json({
    error: { code: "invalid_api_key", message: `private ${serverKey}` },
  }, { status: 401 }), makeAuthorizedRequest({ action: "status" }));
  assert.deepEqual(await response.json(), {
    configured: false,
    modelIds: [],
    quotas: Object.keys(quotaLimits).map((modelId) => makeQuotaStatus(modelId)),
  });
});

test("server credential whitespace is removed before building the Authorization header", async () => {
  const originalKey = secrets.get("GROQ_API_KEY_1");
  secrets.set("GROQ_API_KEY_1", ` ${serverKey.slice(0, 8)}\r\n${serverKey.slice(8)} `);
  let authorization = "";
  try {
    const response = await invokeWithFetch(async (_url, init) => {
      authorization = getAuthorization(init);
      return new Response("data: [DONE]\\n\\n", { status: 200, headers: { "content-type": "text/event-stream" } });
    });
    assert.equal(response.status, 200);
    assert.equal(authorization, `Bearer ${serverKey}`);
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
    assert.equal(functionName, "bloudia_get_chat_quota_status");
    return Response.json({ message: "private database detail" }, { status: 503 });
  });
  assert.deepEqual(await response.json(), {
    configured: true,
    modelIds: ["openai/gpt-oss-120b", "openai/gpt-oss-20b"],
    quotas: [],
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
      quotas: Object.keys(quotaLimits).map((modelId) => makeQuotaStatus(modelId)),
    });
  });

  await context.test("upstream server error", async () => {
    const response = await invokeWithFetch(async () => Response.json({
      error: { message: `private ${serverKey}` },
    }, { status: 503 }), makeAuthorizedRequest({ action: "status" }));
    assert.deepEqual(await response.json(), {
      configured: false,
      modelIds: [],
      quotas: Object.keys(quotaLimits).map((modelId) => makeQuotaStatus(modelId)),
    });
  });

  await context.test("malformed successful response", async () => {
    const response = await invokeWithFetch(async () => new Response("not json", { status: 200 }), makeAuthorizedRequest({ action: "status" }));
    assert.deepEqual(await response.json(), {
      configured: false,
      modelIds: [],
      quotas: Object.keys(quotaLimits).map((modelId) => makeQuotaStatus(modelId)),
    });
  });
});

test("CORS preflight is handled before the user authorization check", async () => {
  const response = await handler(new Request("https://supabase.test/functions/v1/bloudia-ai", {
    method: "OPTIONS",
    headers: { Origin: "https://app.test", "Access-Control-Request-Headers": "authorization, apikey, content-type" },
  }));
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("access-control-allow-origin"), "*");
  assert.match(response.headers.get("access-control-allow-headers"), /authorization/i);
  assert.match(response.headers.get("access-control-allow-headers"), /apikey/i);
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
  assert.equal(response.headers.get("content-type"), "text/event-stream");
  assert.match(await response.text(), /fixed route/);
});

test("chat reserves a quota for the authenticated user and completes it after a successful provider response", async () => {
  const calls = [];
  const response = await invokeWithFetch(async (_url, init) => {
    assert.equal(JSON.parse(init.body).model, "openai/gpt-oss-20b");
    return new Response("data: [DONE]\\n\\n", { status: 200, headers: { "content-type": "text/event-stream" } });
  }, makeRequest({ modelId: "openai/gpt-oss-20b" }), async (functionName, payload, init) => {
    calls.push({ functionName, payload });
    assert.equal(new Headers(init.headers).get("authorization"), `Bearer ${serviceRoleKey}`);
    if (functionName === "bloudia_reserve_chat_quota") {
      assert.equal(payload.p_user_id, testUserId);
      assert.equal(payload.p_model_id, "openai/gpt-oss-20b");
      assert.match(payload.p_request_id, /^[a-f0-9-]{36}$/i);
      return Response.json([{ allowed: true, ...makeQuotaRow(payload.p_model_id, 1) }]);
    }
    if (functionName === "bloudia_complete_chat_quota") {
      assert.equal(payload.p_user_id, testUserId);
      assert.equal(payload.p_request_id, calls[0].payload.p_request_id);
      return Response.json(true);
    }
    return Response.json({ message: "unexpected quota RPC" }, { status: 404 });
  });

  assert.equal(response.status, 200);
  assert.deepEqual(calls.map(({ functionName }) => functionName), [
    "bloudia_reserve_chat_quota",
    "bloudia_complete_chat_quota",
  ]);
  assert.equal(response.headers.get("x-chat-quota-model"), "openai/gpt-oss-20b");
  assert.equal(response.headers.get("x-chat-quota-limit"), "20");
  assert.equal(response.headers.get("x-chat-quota-used"), "1");
  assert.equal(response.headers.get("x-chat-quota-remaining"), "19");
  assert.equal(response.headers.get("x-chat-quota-reset"), quotaResetAt);
  assert.equal(response.headers.get("x-chat-quota-day"), quotaUsageDay);
  assert.match(response.headers.get("access-control-expose-headers"), /x-chat-quota-day/i);
});

test("exhausted per-model quota rejects before Groq and reports that model's daily limit", async () => {
  let upstreamCalls = 0;
  const response = await invokeWithFetch(async () => {
    upstreamCalls += 1;
    return Response.json({});
  }, makeRequest({ modelId: "openai/gpt-oss-120b" }), async (functionName, payload) => {
    assert.equal(functionName, "bloudia_reserve_chat_quota");
    assert.equal(payload.p_user_id, testUserId);
    assert.equal(payload.p_model_id, "openai/gpt-oss-120b");
    return Response.json([{ allowed: false, ...makeQuotaRow(payload.p_model_id, 5) }]);
  });
  const payload = await response.json();
  assert.equal(response.status, 429);
  assert.equal(payload.error.code, "MODEL_QUOTA_EXCEEDED");
  assert.equal(payload.error.modelId, "openai/gpt-oss-120b");
  assert.equal(payload.error.dailyLimit, 5);
  assert.equal(payload.error.used, 5);
  assert.equal(payload.error.remaining, 0);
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
    if (functionName === "bloudia_reserve_chat_quota") {
      return Response.json({ message: "RPC response lost after commit" }, { status: 503 });
    }
    if (functionName === "bloudia_release_chat_quota") {
      assert.equal(payload.p_user_id, testUserId);
      assert.equal(payload.p_request_id, calls[0].payload.p_request_id);
      return Response.json([makeQuotaRow(payload.p_model_id)]);
    }
    return Response.json({ message: "unexpected quota RPC" }, { status: 404 });
  });
  const payload = await response.json();
  assert.equal(response.status, 503);
  assert.equal(payload.error.code, "QUOTA_SERVICE_UNAVAILABLE");
  assert.equal(payload.error.remaining, 5);
  assert.deepEqual(calls.map(({ functionName }) => functionName), [
    "bloudia_reserve_chat_quota",
    "bloudia_release_chat_quota",
  ]);
  assert.equal(upstreamCalls, 0);
});

test("legacy clients default to GPT-OSS 120B using a low-reasoning response budget", async () => {
  let upstreamBody;
  const response = await invokeWithFetch(async (_url, init) => {
    upstreamBody = JSON.parse(init.body);
    return new Response("data: [DONE]\\n\\n", { status: 200, headers: { "content-type": "text/event-stream" } });
  });
  assert.equal(response.status, 200);
  assert.equal(upstreamBody.model, "openai/gpt-oss-120b");
  assert.equal(upstreamBody.max_completion_tokens, 4096);
  assert.equal(upstreamBody.reasoning_effort, "low");
  assert.equal(upstreamBody.include_reasoning, false);
});

test("the Qwen preview model gets only its supported reasoning settings", async () => {
  let upstreamBody;
  const response = await invokeWithFetch(async (_url, init) => {
    upstreamBody = JSON.parse(init.body);
    return new Response("data: [DONE]\\n\\n", { status: 200, headers: { "content-type": "text/event-stream" } });
  }, makeRequest({ modelId: "qwen/qwen3.8-27b" }));
  assert.equal(response.status, 200);
  assert.equal(upstreamBody.model, "qwen/qwen3.8-27b");
  assert.equal(upstreamBody.reasoning_effort, "none");
  assert.equal("include_reasoning" in upstreamBody, false);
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
    if (functionName === "bloudia_reserve_chat_quota") {
      return Response.json([{ allowed: true, ...makeQuotaRow(payload.p_model_id, 1) }]);
    }
    if (functionName === "bloudia_release_chat_quota") {
      assert.equal(payload.p_user_id, testUserId);
      assert.equal(payload.p_request_id, calls[0].payload.p_request_id);
      return Response.json([makeQuotaRow(payload.p_model_id, 0)]);
    }
    return Response.json({ message: "unexpected quota RPC" }, { status: 404 });
  });
  assert.equal(response.status, 502);
  assert.deepEqual(calls.map(({ functionName }) => functionName), [
    "bloudia_reserve_chat_quota",
    "bloudia_release_chat_quota",
  ]);
  assert.equal((await response.json()).error.remaining, 5);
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
    assert.deepEqual(await status.json(), { configured: false, modelIds: [], quotas: [] });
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
