import assert from "node:assert/strict";
import test from "node:test";

let handler;
const originalFetch = globalThis.fetch;
const environment = new Map([["SUPABASE_URL", "https://supabase.test"]]);
globalThis.Deno = {
  env: { get: (name) => environment.get(name) },
  serve: (callback) => { handler = callback; },
};
await import("../supabase/functions/bloudia-ai-proxy/index.ts");
assert.equal(typeof handler, "function", "the proxy handler should be registered");

function makeRequest({ method = "POST", body = "{\"action\":\"chat\"}", headers = {} } = {}) {
  return new Request("https://supabase.test/functions/v1/bloudia-ai-proxy", {
    method,
    headers: {
      Origin: "https://app.test",
      Authorization: "Bearer user-session-token",
      apikey: "sb_publishable_test",
      "Content-Type": "application/json",
      "X-Client-Info": "bloudia-web; request-id=req_proxy_2026_abc123",
      ...headers,
    },
    ...(method === "POST" ? { body } : {}),
  });
}

async function invoke(mockFetch, request) {
  globalThis.fetch = mockFetch;
  try {
    return await handler(request);
  } finally {
    globalThis.fetch = originalFetch;
  }
}

test("proxy answers browser preflight before requiring an authorization header", async () => {
  let upstreamCalls = 0;
  const response = await invoke(async () => {
    upstreamCalls += 1;
    assert.fail("preflight must not be forwarded");
  }, makeRequest({
    method: "OPTIONS",
    headers: {
      Authorization: "",
      "Access-Control-Request-Method": "POST",
      "Access-Control-Request-Headers": "authorization, apikey, content-type, x-client-info",
    },
  }));

  assert.equal(response.status, 204);
  assert.equal(response.headers.get("access-control-allow-origin"), "*");
  assert.match(response.headers.get("access-control-allow-headers"), /x-client-info/i);
  assert.equal(upstreamCalls, 0);
});

test("proxy forwards the authenticated chat to the fixed JWT-verified function and relays its stream", async () => {
  const requestId = "req_proxy_2026_abc123";
  const requestBody = { action: "chat", messages: [{ role: "user", content: "hello" }] };
  let upstreamUrl = "";
  let upstreamHeaders;
  let upstreamBody;
  const response = await invoke(async (url, init) => {
    upstreamUrl = String(url);
    upstreamHeaders = new Headers(init.headers);
    upstreamBody = JSON.parse(new TextDecoder().decode(init.body));
    return new Response("data: [DONE]\n\n", {
      status: 200,
      headers: {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-store",
        "X-Request-Id": requestId,
        "X-Chat-Quota-Remaining-Milliseconds": "18000000",
      },
    });
  }, makeRequest({ body: JSON.stringify(requestBody) }));

  assert.equal(upstreamUrl, "https://supabase.test/functions/v1/bloudia-ai");
  assert.equal(upstreamHeaders.get("authorization"), "Bearer user-session-token");
  assert.equal(upstreamHeaders.get("apikey"), "sb_publishable_test");
  assert.equal(upstreamHeaders.get("content-type"), "application/json");
  assert.equal(upstreamHeaders.get("x-client-request-id"), requestId);
  assert.equal(upstreamHeaders.get("origin"), null);
  assert.deepEqual(upstreamBody, requestBody);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("access-control-allow-origin"), "*");
  assert.match(response.headers.get("access-control-expose-headers"), /x-request-id/i);
  assert.equal(response.headers.get("x-request-id"), requestId);
  assert.equal(response.headers.get("x-chat-quota-remaining-milliseconds"), "18000000");
  assert.match(await response.text(), /\[DONE\]/);
});

test("proxy rejects a POST without a bearer token with a CORS-readable error", async () => {
  let upstreamCalls = 0;
  const response = await invoke(async () => {
    upstreamCalls += 1;
    assert.fail("requests without a bearer token must not be forwarded");
  }, makeRequest({ headers: { Authorization: "" } }));

  assert.equal(response.status, 401);
  assert.equal(response.headers.get("access-control-allow-origin"), "*");
  assert.equal((await response.json()).error.code, "AUTH_REQUIRED");
  assert.equal(upstreamCalls, 0);
});

test("proxy returns safe CORS-readable diagnostics when the upstream gateway is unreachable", async () => {
  const requestId = "req_proxy_2026_abc123";
  const response = await invoke(async () => {
    throw new TypeError("private network detail");
  }, makeRequest());
  const payload = await response.json();

  assert.equal(response.status, 502);
  assert.equal(response.headers.get("access-control-allow-origin"), "*");
  assert.equal(response.headers.get("x-request-id"), requestId);
  assert.equal(payload.error.code, "EDGE_UPSTREAM_UNAVAILABLE");
  assert.equal(payload.error.requestId, requestId);
  assert.equal(JSON.stringify(payload).includes("private network detail"), false);
});

test("proxy rejects oversized requests before contacting the chat function", async () => {
  let upstreamCalls = 0;
  const response = await invoke(async () => {
    upstreamCalls += 1;
    assert.fail("oversized requests must not be forwarded");
  }, makeRequest({ body: "x".repeat(700001) }));

  assert.equal(response.status, 413);
  assert.equal(response.headers.get("access-control-allow-origin"), "*");
  assert.equal((await response.json()).error.code, "REQUEST_TOO_LARGE");
  assert.equal(upstreamCalls, 0);
});
