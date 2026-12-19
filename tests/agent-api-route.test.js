import assert from "node:assert/strict";
import test from "node:test";
import agentHandler from "../api/agent.js";
import { SUPABASE_PUBLISHABLE_KEY, SUPABASE_URL } from "../services/supabaseClient.js";
import { STAGING_SUPABASE_CONFIG } from "../services/supabaseConfig.js";

const SUPABASE_PROXY_URL = `${SUPABASE_URL}/functions/v1/bloudia-ai-proxy`;

function makeRequest({ method = "POST", body, headers = {} } = {}) {
  return {
    method,
    body,
    headers: {
      host: "bloudia.vercel.app",
      "x-forwarded-proto": "https",
      origin: "https://bloudia.vercel.app",
      "content-type": "application/json",
      authorization: "Bearer test-user-token",
      ...headers,
    },
  };
}

function makeResponse() {
  const headers = new Map();
  return {
    statusCode: 0,
    headers,
    body: "",
    headersSent: false,
    writableEnded: false,
    setHeader(name, value) { headers.set(name.toLowerCase(), String(value)); },
    write(chunk) {
      this.headersSent = true;
      this.body += Buffer.isBuffer(chunk) ? chunk.toString("utf8") : String(chunk);
      return true;
    },
    end(body = "") {
      if (body) this.body += Buffer.isBuffer(body) ? body.toString("utf8") : String(body);
      this.writableEnded = true;
    },
    once() { return this; },
    removeListener() { return this; },
    json() { return this.body ? JSON.parse(this.body) : null; },
  };
}

async function invoke(request) {
  const response = makeResponse();
  await agentHandler(request, response);
  return response;
}

async function withFetch(mock, callback) {
  const previous = globalThis.fetch;
  globalThis.fetch = mock;
  try {
    return await callback();
  } finally {
    globalThis.fetch = previous;
  }
}

test("the Vercel route forwards chat to the Supabase proxy and relays the provider stream", async () => {
  const requestBody = {
    messages: [
      { role: "user", content: "Crie um projeto responsivo." },
      { role: "assistant", content: "Claro." },
    ],
    systemPrompt: "Explique como executar.",
    temperature: 0.4,
    action: "speech",
    _route: "agent",
  };
  let requestedUrl = "";
  let requestHeaders;
  let forwardedBody;
  const upstreamStream = 'data: {"choices":[{"delta":{"content":"Projeto pronto."}}]}\n\ndata: [DONE]\n\n';

  await withFetch(async (url, init) => {
    requestedUrl = String(url);
    requestHeaders = new Headers(init.headers);
    forwardedBody = JSON.parse(init.body);
    return new Response(upstreamStream, {
      status: 200,
      headers: {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-store",
        "X-Request-Id": "req-provider-1",
        "X-Bloudia-Provider": "nvidia",
        "X-Bloudia-Handler": "bloudia-provider-chat",
      },
    });
  }, async () => {
    const response = await invoke(makeRequest({ body: requestBody }));
    assert.equal(response.statusCode, 200);
    assert.equal(response.headers.get("content-type"), "text/event-stream; charset=utf-8");
    assert.equal(response.headers.get("x-bloudia-provider"), "nvidia");
    assert.equal(response.headers.get("x-request-id"), "req-provider-1");
    assert.equal(response.body, upstreamStream);
  });

  assert.equal(requestedUrl, SUPABASE_PROXY_URL);
  assert.equal(requestHeaders.get("authorization"), "Bearer test-user-token");
  assert.equal(requestHeaders.get("apikey"), SUPABASE_PUBLISHABLE_KEY);
  assert.equal(requestHeaders.get("content-type"), "application/json");
  assert.deepEqual(forwardedBody, {
    action: "provider-chat",
    messages: requestBody.messages,
    systemPrompt: requestBody.systemPrompt,
    temperature: requestBody.temperature,
  });
  assert.equal("_route" in forwardedBody, false);
  assert.equal(JSON.stringify(forwardedBody).includes("NVIDIA_API_KEY"), false);
});

test("the authenticated GET status request is resolved by Supabase without exposing secret values", async () => {
  let forwardedBody;
  const response = await withFetch(async (url, init) => {
    assert.equal(String(url), SUPABASE_PROXY_URL);
    assert.equal(new Headers(init.headers).get("authorization"), "Bearer test-user-token");
    forwardedBody = JSON.parse(init.body);
    return Response.json({ configured: true, providers: ["nvidia", "groq", "gemini"] }, {
      headers: { "X-Request-Id": "req-status-1", "X-Bloudia-Handler": "bloudia-provider-chat" },
    });
  }, () => invoke(makeRequest({ method: "GET", body: undefined })));

  assert.deepEqual(forwardedBody, { action: "provider-status" });
  assert.equal(response.statusCode, 200);
  assert.deepEqual(response.json(), { configured: true, providers: ["nvidia", "groq", "gemini"] });
  assert.equal(response.headers.get("cache-control"), "no-store");
});

test("preflight and invalid requests are handled before calling Supabase", async () => {
  let calls = 0;
  await withFetch(async () => { calls += 1; return Response.json({}); }, async () => {
    const preflight = await invoke(makeRequest({ method: "OPTIONS", body: undefined }));
    assert.equal(preflight.statusCode, 204);
    assert.equal(preflight.headers.get("access-control-allow-origin"), "https://bloudia.vercel.app");
    assert.equal(preflight.headers.get("access-control-allow-methods"), "GET, POST, OPTIONS");
    assert.equal(preflight.headers.get("access-control-allow-headers"), "Authorization, Content-Type, X-Bloudia-Supabase-Environment");

    const missingAuth = await invoke(makeRequest({ headers: { authorization: "" } }));
    assert.equal(missingAuth.statusCode, 401);
    assert.match(missingAuth.json().error.message, /Entre na sua conta/i);

    const forbiddenOrigin = await invoke(makeRequest({
      headers: { origin: "https://attacker.example" },
    }));
    assert.equal(forbiddenOrigin.statusCode, 403);
    assert.match(forbiddenOrigin.json().error.message, /origem/i);

    const invalidType = await invoke(makeRequest({ headers: { "content-type": "text/plain" }, body: "hello" }));
    assert.equal(invalidType.statusCode, 415);
    assert.match(invalidType.json().error.message, /application\/json/i);

    const invalidJson = await invoke(makeRequest({ body: "not-json" }));
    assert.equal(invalidJson.statusCode, 400);
    assert.equal(calls, 0);
  });
});

test("the route sends staging sessions only to the staging Supabase project", async () => {
  let requestedUrl = "";
  let requestHeaders;
  const response = await withFetch(async (url, init) => {
    requestedUrl = String(url);
    requestHeaders = new Headers(init.headers);
    return Response.json({ configured: false, providers: [] });
  }, () => invoke(makeRequest({
    body: { prompt: "Teste isolado" },
    headers: { "x-bloudia-supabase-environment": "staging" },
  })));

  assert.equal(requestedUrl, `${STAGING_SUPABASE_CONFIG.url}/functions/v1/bloudia-ai-proxy`);
  assert.equal(requestHeaders.get("apikey"), STAGING_SUPABASE_CONFIG.publishableKey);
  assert.equal(requestHeaders.get("authorization"), "Bearer test-user-token");
  assert.equal(response.statusCode, 200);
  assert.deepEqual(response.json(), { configured: false, providers: [] });
});

test("the route rejects unknown Supabase environments before making an upstream request", async () => {
  let upstreamCalls = 0;
  const response = await withFetch(async () => {
    upstreamCalls += 1;
    return Response.json({});
  }, () => invoke(makeRequest({
    body: { prompt: "Não deve ser encaminhado" },
    headers: { "x-bloudia-supabase-environment": "preview" },
  })));
  assert.equal(response.statusCode, 400);
  assert.equal(response.json().error.code, "INVALID_SUPABASE_ENVIRONMENT");
  assert.equal(upstreamCalls, 0);
});

test("the route rejects unsupported methods and sanitizes Supabase connection failures", async () => {
  const method = await invoke(makeRequest({ method: "DELETE", body: undefined }));
  assert.equal(method.statusCode, 405);
  assert.equal(method.headers.get("allow"), "GET, POST, OPTIONS");

  const originalConsoleError = console.error;
  const entries = [];
  console.error = (...args) => entries.push(args);
  try {
    await withFetch(async () => { throw new TypeError("private network credential detail"); }, async () => {
      const response = await invoke(makeRequest({ body: { prompt: "Olá" } }));
      assert.equal(response.statusCode, 502);
      assert.equal(response.json().error.code, "EDGE_UPSTREAM_UNAVAILABLE");
      assert.equal(response.body.includes("private network credential detail"), false);
    });
  } finally {
    console.error = originalConsoleError;
  }
  assert.equal(entries.length, 1);
  assert.equal(entries[0][0], "[api/agent] Supabase proxy request failed");
  assert.equal(entries[0][1].action, "provider-chat");
  assert.equal(entries[0][1].phase, "supabase_proxy");
  assert.equal(entries[0][1].errorType, "TypeError");
  assert.equal(typeof entries[0][1].requestId, "string");
  assert.equal(JSON.stringify(entries).includes("private network credential detail"), false);
});
