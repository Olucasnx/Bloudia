import assert from "node:assert/strict";
import test from "node:test";

let handler;
const originalFetch = globalThis.fetch;
const environment = new Map([
  ["SUPABASE_URL", "https://supabase.test"],
  ["SUPABASE_SERVICE_ROLE_KEY", "service-role-test-key"],
]);
globalThis.Deno = {
  env: { get: (name) => environment.get(name) },
  serve: (callback) => {
    handler = callback;
  },
};
await import("../supabase/functions/bloudia-ai-proxy/index.ts");
assert.equal(
  typeof handler,
  "function",
  "the proxy handler should be registered",
);

function makeRequest(
  {
    method = "POST",
    body =
      '{"action":"provider-chat","messages":[{"role":"user","content":"hello"}]}',
    headers = {},
  } = {},
) {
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

function makeStreamingRequest(body) {
  return new Request("https://supabase.test/functions/v1/bloudia-ai-proxy", {
    method: "POST",
    headers: {
      Origin: "https://app.test",
      Authorization: "Bearer user-session-token",
      apikey: "sb_publishable_test",
      "Content-Type": "application/json",
      "X-Client-Info": "bloudia-web; request-id=req_proxy_2026_abc123",
    },
    body,
    duplex: "half",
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
  const response = await invoke(
    async () => {
      upstreamCalls += 1;
      assert.fail("preflight must not be forwarded");
    },
    makeRequest({
      method: "OPTIONS",
      headers: {
        Authorization: "",
        "Access-Control-Request-Method": "POST",
        "Access-Control-Request-Headers":
          "authorization, apikey, content-type, x-client-info",
      },
    }),
  );

  assert.equal(response.status, 204);
  assert.equal(response.headers.get("access-control-allow-origin"), "*");
  assert.match(
    response.headers.get("access-control-allow-headers"),
    /x-client-info/i,
  );
  assert.equal(response.headers.get("x-bloudia-proxy"), "bloudia-ai-proxy");
  assert.equal(upstreamCalls, 0);
});

test("proxy forwards the authenticated hosted chat to the dedicated JWT-verified function", async () => {
  const requestId = "req_proxy_2026_abc123";
  const requestBody = {
    action: "provider-chat",
    messages: [{ role: "user", content: "hello" }],
  };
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
        "X-Bloudia-Handler": "bloudia-provider-chat",
        "sb-request-id": "sb-main-response-123",
        "X-Bloudia-Provider": "nvidia",
        "X-Chat-Quota-Remaining-Milliseconds": "18000000",
      },
    });
  }, makeRequest({ body: JSON.stringify(requestBody) }));

  assert.equal(
    upstreamUrl,
    "https://supabase.test/functions/v1/bloudia-provider-chat",
  );
  assert.equal(
    upstreamHeaders.get("authorization"),
    "Bearer user-session-token",
  );
  assert.equal(upstreamHeaders.get("apikey"), "sb_publishable_test");
  assert.equal(upstreamHeaders.get("content-type"), "application/json");
  assert.equal(upstreamHeaders.get("x-client-request-id"), requestId);
  assert.equal(upstreamHeaders.get("origin"), null);
  assert.deepEqual(upstreamBody, requestBody);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("access-control-allow-origin"), "*");
  assert.equal(response.headers.get("x-bloudia-proxy"), "bloudia-ai-proxy");
  assert.equal(
    response.headers.get("x-bloudia-handler"),
    "bloudia-provider-chat",
  );
  assert.equal(response.headers.get("sb-request-id"), "sb-main-response-123");
  assert.equal(response.headers.get("x-bloudia-provider"), "nvidia");
  assert.match(
    response.headers.get("access-control-expose-headers"),
    /x-bloudia-provider/i,
  );
  assert.match(
    response.headers.get("access-control-expose-headers"),
    /x-request-id/i,
  );
  assert.match(
    response.headers.get("access-control-expose-headers"),
    /x-bloudia-handler/i,
  );
  assert.equal(response.headers.get("x-request-id"), requestId);
  assert.equal(
    response.headers.get("x-chat-quota-remaining-milliseconds"),
    "18000000",
  );
  assert.match(await response.text(), /\[DONE\]/);
});

test("proxy routes hosted provider chat and status to the dedicated JWT-verified provider Edge Function", async () => {
  const requestBody = {
    action: "provider-chat",
    messages: [{ role: "user", content: "Olá" }],
  };
  let upstreamUrl = "";
  let forwardedBody;
  const response = await invoke(async (url, init) => {
    upstreamUrl = String(url);
    forwardedBody = JSON.parse(new TextDecoder().decode(init.body));
    return Response.json({ reply: "Olá!", providerUsed: "nvidia" }, {
      headers: {
        "X-Bloudia-Handler": "bloudia-provider-chat",
        "X-Bloudia-Provider": "nvidia",
      },
    });
  }, makeRequest({ body: JSON.stringify(requestBody) }));

  assert.equal(
    upstreamUrl,
    "https://supabase.test/functions/v1/bloudia-provider-chat",
  );
  assert.deepEqual(forwardedBody, requestBody);
  assert.equal(response.status, 200);
  assert.equal(
    response.headers.get("x-bloudia-handler"),
    "bloudia-provider-chat",
  );
  assert.equal(response.headers.get("x-bloudia-provider"), "nvidia");
  assert.deepEqual(await response.json(), {
    reply: "Olá!",
    providerUsed: "nvidia",
  });

  let statusUpstreamUrl = "";
  const statusBody = { action: "provider-status" };
  const status = await invoke(async (url, init) => {
    statusUpstreamUrl = String(url);
    assert.deepEqual(
      JSON.parse(new TextDecoder().decode(init.body)),
      statusBody,
    );
    return Response.json({
      configured: true,
      providers: ["nvidia"],
      invalidProviders: [],
    }, {
      headers: { "X-Bloudia-Handler": "bloudia-provider-chat" },
    });
  }, makeRequest({ body: JSON.stringify(statusBody) }));
  assert.equal(
    statusUpstreamUrl,
    "https://supabase.test/functions/v1/bloudia-provider-chat",
  );
  assert.equal(
    status.headers.get("x-bloudia-handler"),
    "bloudia-provider-chat",
  );
  assert.deepEqual(await status.json(), {
    configured: true,
    providers: ["nvidia"],
    invalidProviders: [],
  });
});

test("proxy retains historical usage lookup but rejects the retired chat route", async () => {
  let usageUrl = "";
  const usage = await invoke(async (url, init) => {
    usageUrl = String(url);
    assert.deepEqual(JSON.parse(new TextDecoder().decode(init.body)), {
      action: "usage",
    });
    return Response.json({ modelUsage: [] }, {
      headers: { "X-Bloudia-Handler": "bloudia-ai" },
    });
  }, makeRequest({ body: JSON.stringify({ action: "usage" }) }));
  assert.equal(usageUrl, "https://supabase.test/functions/v1/bloudia-ai");
  assert.equal(usage.status, 200);
  assert.equal(usage.headers.get("x-bloudia-handler"), "bloudia-ai");

  let retiredRouteCalls = 0;
  const retired = await invoke(
    async () => {
      retiredRouteCalls += 1;
      assert.fail("retired chat requests must not reach the legacy handler");
    },
    makeRequest({
      body: JSON.stringify({
        action: "chat",
        messages: [{ role: "user", content: "hello" }],
      }),
    }),
  );
  assert.equal(retired.status, 410);
  assert.equal((await retired.json()).error.code, "LEGACY_CHAT_DISABLED");
  assert.equal(retiredRouteCalls, 0);
});

test("proxy routes authenticated speech requests to the JWT-verified Gemini TTS function", async () => {
  const requestId = "req_speech_2026_abc123";
  const requestBody = { action: "speech", text: "Olá, mundo." };
  let upstreamUrl = "";
  let upstreamHeaders;
  let forwardedBody;
  const audio = Uint8Array.from([82, 73, 70, 70, 0, 0, 0, 0]);
  const response = await invoke(
    async (url, init) => {
      upstreamUrl = String(url);
      upstreamHeaders = new Headers(init.headers);
      forwardedBody = JSON.parse(new TextDecoder().decode(init.body));
      return new Response(audio, {
        status: 200,
        headers: {
          "Content-Type": "audio/wav",
          "Cache-Control": "no-store",
          "X-Request-Id": requestId,
          "X-Bloudia-Handler": "bloudia-speech",
        },
      });
    },
    makeRequest({
      body: JSON.stringify(requestBody),
      headers: { "X-Client-Info": `bloudia-web; request-id=${requestId}` },
    }),
  );

  assert.equal(
    upstreamUrl,
    "https://supabase.test/functions/v1/bloudia-speech",
  );
  assert.equal(
    upstreamHeaders.get("authorization"),
    "Bearer user-session-token",
  );
  assert.equal(upstreamHeaders.get("x-client-request-id"), requestId);
  assert.deepEqual(forwardedBody, requestBody);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("content-type"), "audio/wav");
  assert.equal(response.headers.get("x-bloudia-handler"), "bloudia-speech");
  assert.equal(response.headers.get("x-bloudia-proxy"), "bloudia-ai-proxy");
  assert.deepEqual(new Uint8Array(await response.arrayBuffer()), audio);
});

test("proxy routes app-connection requests only to the JWT-verified integrations function", async () => {
  const requestId = "req_integration_2026_abc123";
  const requestBody = { _route: "integrations", action: "status" };
  let upstreamUrl = "";
  let forwardedBody;
  const response = await invoke(async (url, init) => {
    upstreamUrl = String(url);
    forwardedBody = JSON.parse(new TextDecoder().decode(init.body));
    return Response.json({
      connections: {
        gmail: { connected: false },
        github: { connected: false },
      },
    }, {
      status: 200,
      headers: {
        "X-Bloudia-Handler": "bloudia-integrations",
        "X-Request-Id": requestId,
      },
    });
  }, makeRequest({ body: JSON.stringify(requestBody) }));

  assert.equal(
    upstreamUrl,
    "https://supabase.test/functions/v1/bloudia-integrations",
  );
  assert.deepEqual(forwardedBody, requestBody);
  assert.equal(response.status, 200);
  assert.equal(
    response.headers.get("x-bloudia-handler"),
    "bloudia-integrations",
  );
  assert.equal(response.headers.get("x-bloudia-proxy"), "bloudia-ai-proxy");
  assert.deepEqual(await response.json(), {
    connections: { gmail: { connected: false }, github: { connected: false } },
  });
});

test("proxy routes agent requests to the JWT-verified tool runner", async () => {
  const requestBody = {
    _route: "agent",
    action: "run",
    messages: [{ role: "user", content: "list my repos" }],
  };
  let upstreamUrl = "";
  const response = await invoke(async (url) => {
    upstreamUrl = String(url);
    return Response.json({
      text: "Não há repositórios conectados.",
      pendingActions: [],
    }, {
      headers: { "X-Bloudia-Handler": "bloudia-agent" },
    });
  }, makeRequest({ body: JSON.stringify(requestBody) }));

  assert.equal(upstreamUrl, "https://supabase.test/functions/v1/bloudia-agent");
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("x-bloudia-handler"), "bloudia-agent");
  assert.deepEqual(await response.json(), {
    text: "Não há repositórios conectados.",
    pendingActions: [],
  });
});

test("proxy returns a safe JSON 500 for unexpected request-handler initialization failures", async () => {
  const originalConsoleError = console.error;
  const logEntries = [];
  const request = new Proxy(
    makeRequest({
      body: JSON.stringify({
        _route: "agent",
        action: "run",
        messages: [{
          role: "user",
          content: "Private prompt must stay private.",
        }],
      }),
    }),
    {
      get(target, property) {
        if (property === "headers") {
          throw new Error(
            "private bootstrap token and payload",
          );
        }
        return Reflect.get(target, property, target);
      },
    },
  );
  console.error = (...args) => logEntries.push(args);
  let response;
  try {
    response = await invoke(
      async () =>
        assert.fail("an initialization error must not reach the upstream"),
      request,
    );
  } finally {
    console.error = originalConsoleError;
  }

  assert.equal(response.status, 500);
  assert.equal(response.headers.get("access-control-allow-origin"), "*");
  assert.match(response.headers.get("content-type"), /application\/json/i);
  const payload = await response.json();
  assert.equal(payload.error.code, "INTERNAL_ERROR");
  assert.match(payload.error.message, /não foi possível processar/i);
  assert.equal(
    JSON.stringify(payload).includes("private bootstrap token"),
    false,
  );
  assert.equal(JSON.stringify(payload).includes("Private prompt"), false);
  assert.equal(
    JSON.stringify(logEntries).includes("private bootstrap token"),
    false,
  );
  assert.equal(logEntries[0][1].errorType, "Error");
});

test("proxy rejects a POST without a bearer token with a CORS-readable error", async () => {
  let upstreamCalls = 0;
  const response = await invoke(async () => {
    upstreamCalls += 1;
    assert.fail("requests without a bearer token must not be forwarded");
  }, makeRequest({ headers: { Authorization: "" } }));

  assert.equal(response.status, 401);
  assert.equal(response.headers.get("access-control-allow-origin"), "*");
  assert.equal(response.headers.get("x-bloudia-proxy"), "bloudia-ai-proxy");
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
  assert.equal(response.headers.get("x-bloudia-proxy"), "bloudia-ai-proxy");
  assert.equal(response.headers.get("x-request-id"), requestId);
  assert.equal(payload.error.code, "EDGE_UPSTREAM_UNAVAILABLE");
  assert.equal(payload.error.requestId, requestId);
  assert.equal(
    JSON.stringify(payload).includes("private network detail"),
    false,
  );
});

test("proxy logs only safe correlation and routing fields for an upstream 503", async () => {
  const requestId = "req_proxy_2026_abc123";
  const originalConsoleError = console.error;
  const logEntries = [];
  console.error = (...args) => logEntries.push(args);
  let response;
  try {
    response = await invoke(async () =>
      Response.json({
        error: {
          code: "GATEWAY_UNAVAILABLE",
          message: "private prompt or credential detail",
        },
      }, {
        status: 503,
        headers: { "sb-request-id": "sb-gateway-123" },
      }), makeRequest());
  } finally {
    console.error = originalConsoleError;
  }

  assert.equal(response.status, 503);
  assert.equal(response.headers.get("x-bloudia-proxy"), "bloudia-ai-proxy");
  assert.equal(response.headers.get("x-bloudia-handler"), null);
  assert.equal(logEntries.length, 1);
  assert.equal(
    logEntries[0][0],
    "[bloudia-ai-proxy] upstream returned non-success",
  );
  assert.equal(logEntries[0][1].requestId, requestId);
  assert.equal(logEntries[0][1].status, 503);
  assert.equal(logEntries[0][1].handlerReached, false);
  assert.equal(logEntries[0][1].supabaseRequestId, "sb-gateway-123");
  assert.equal(
    JSON.stringify(logEntries).includes("private prompt or credential detail"),
    false,
  );
  assert.equal(
    JSON.stringify(logEntries).includes("user-session-token"),
    false,
  );
});

test("proxy persists safe Agent diagnostics when the gateway fails before the handler", async () => {
  const requestBody = {
    _route: "agent",
    action: "run",
    messages: [{ role: "user", content: "private prompt must not be stored" }],
  };
  const diagnosticRows = [];
  const originalConsoleError = console.error;
  const logEntries = [];
  console.error = (...args) => logEntries.push(args);
  let response;
  try {
    response = await invoke(async (input, init) => {
      const url = new URL(String(input));
      if (url.pathname === "/rest/v1/bloudia_agent_failure_diagnostics") {
        assert.equal(
          new Headers(init.headers).get("authorization"),
          "Bearer service-role-test-key",
        );
        diagnosticRows.push(JSON.parse(String(init.body)));
        return new Response(null, { status: 204 });
      }
      assert.equal(url.pathname, "/functions/v1/bloudia-agent");
      return Response.json({
        error: {
          code: "FUNCTION_BOOT_FAILED",
          message: "private prompt or token detail",
        },
      }, {
        status: 503,
        headers: {
          "sb-request-id": "safe-gateway-id",
          "X-Request-Id": "req_proxy_2026_abc123",
        },
      });
    }, makeRequest({ body: JSON.stringify(requestBody) }));
  } finally {
    console.error = originalConsoleError;
  }

  assert.equal(response.status, 503);
  assert.equal(response.headers.get("x-bloudia-handler"), null);
  assert.equal(response.headers.get("x-bloudia-diagnostic-store"), "stored");
  assert.match(
    response.headers.get("access-control-expose-headers"),
    /x-bloudia-diagnostic-store/i,
  );
  assert.equal(diagnosticRows.length, 1);
  assert.deepEqual(
    Object.keys(diagnosticRows[0]).sort(),
    [
      "action",
      "error_kind",
      "error_type",
      "failure_code",
      "http_status",
      "occurred_at",
      "provider",
      "singleton",
      "source",
      "stage",
    ].sort(),
  );
  assert.equal(diagnosticRows[0].source, "proxy");
  assert.equal(diagnosticRows[0].action, "run");
  assert.equal(diagnosticRows[0].failure_code, "FUNCTION_BOOT_FAILED");
  assert.equal(diagnosticRows[0].stage, "proxy.agent_upstream_unreached");
  assert.equal(diagnosticRows[0].provider, null);
  assert.equal(diagnosticRows[0].error_type, "ResponseError");
  assert.equal(diagnosticRows[0].error_kind, "edge_gateway_http");
  assert.equal(diagnosticRows[0].http_status, 503);
  assert.equal(
    JSON.stringify(diagnosticRows).includes(
      "private prompt must not be stored",
    ),
    false,
  );
  assert.equal(
    JSON.stringify(diagnosticRows).includes("private prompt or token detail"),
    false,
  );
  assert.equal(JSON.stringify(logEntries).includes("private prompt"), false);
  assert.equal(
    JSON.stringify(logEntries).includes("private prompt or token detail"),
    false,
  );
});

test("proxy persists safe Agent diagnostics when the upstream fetch fails", async () => {
  const requestBody = {
    _route: "agent",
    action: "run",
    messages: [{ role: "user", content: "private prompt" }],
  };
  const diagnosticRows = [];
  const response = await invoke(async (input, init) => {
    const url = new URL(String(input));
    if (url.pathname === "/rest/v1/bloudia_agent_failure_diagnostics") {
      diagnosticRows.push(JSON.parse(String(init.body)));
      return new Response(null, { status: 204 });
    }
    throw new TypeError("private upstream network detail");
  }, makeRequest({ body: JSON.stringify(requestBody) }));
  const payload = await response.json();

  assert.equal(response.status, 502);
  assert.equal(payload.error.code, "EDGE_UPSTREAM_UNAVAILABLE");
  assert.equal(response.headers.get("x-bloudia-diagnostic-store"), "stored");
  assert.equal(diagnosticRows.length, 1);
  assert.equal(diagnosticRows[0].source, "proxy");
  assert.equal(diagnosticRows[0].stage, "proxy.agent_upstream_fetch");
  assert.equal(diagnosticRows[0].error_type, "TypeError");
  assert.equal(diagnosticRows[0].error_kind, "upstream_fetch_failed");
  assert.equal(diagnosticRows[0].http_status, null);
  assert.equal(
    JSON.stringify(diagnosticRows).includes("private prompt"),
    false,
  );
  assert.equal(
    JSON.stringify(diagnosticRows).includes("private upstream network detail"),
    false,
  );
});

test("proxy exposes only the diagnostic write status when PostgREST rejects a safe row", async () => {
  const originalConsoleError = console.error;
  const logEntries = [];
  console.error = (...args) => logEntries.push(args);
  let response;
  try {
    response = await invoke(
      async (input) => {
        const url = new URL(String(input));
        if (url.pathname === "/rest/v1/bloudia_agent_failure_diagnostics") {
          return Response.json({ message: "private database detail" }, {
            status: 400,
          });
        }
        return Response.json({
          error: { code: "AGENT_UNAVAILABLE", message: "safe generic error" },
        }, {
          status: 502,
          headers: { "X-Bloudia-Handler": "bloudia-agent" },
        });
      },
      makeRequest({
        body: JSON.stringify({
          _route: "agent",
          action: "run",
          messages: [{ role: "user", content: "private prompt" }],
        }),
      }),
    );
  } finally {
    console.error = originalConsoleError;
  }

  assert.equal(response.status, 502);
  assert.equal(response.headers.get("x-bloudia-diagnostic-store"), "http_400");
  assert.equal(
    JSON.stringify(logEntries).includes("private database detail"),
    false,
  );
  assert.equal(JSON.stringify(logEntries).includes("private prompt"), false);
});

test("proxy records safe Agent HTTP diagnostics even when the Agent handler returns a 5xx", async () => {
  const requestBody = {
    _route: "agent",
    action: "run",
    messages: [{ role: "user", content: "hello" }],
  };
  const diagnosticRows = [];
  const response = await invoke(async (input, init) => {
    const url = new URL(String(input));
    if (url.pathname === "/rest/v1/bloudia_agent_failure_diagnostics") {
      diagnosticRows.push(JSON.parse(String(init.body)));
      return new Response(null, { status: 204 });
    }
    return Response.json({
      error: { code: "AGENT_UNAVAILABLE", message: "safe generic error" },
    }, {
      status: 502,
      headers: { "X-Bloudia-Handler": "bloudia-agent" },
    });
  }, makeRequest({ body: JSON.stringify(requestBody) }));

  assert.equal(response.status, 502);
  assert.equal(response.headers.get("x-bloudia-handler"), "bloudia-agent");
  assert.equal(diagnosticRows.length, 1);
  assert.equal(diagnosticRows[0].source, "proxy");
  assert.equal(diagnosticRows[0].stage, "proxy.agent_handler_http");
  assert.equal(diagnosticRows[0].failure_code, "AGENT_UNAVAILABLE");
  assert.equal(diagnosticRows[0].error_kind, "agent_http_failure");
  assert.equal(diagnosticRows[0].http_status, 502);
});

test("proxy stores only a safe error code for Agent responses below 500", async () => {
  const diagnosticRows = [];
  const response = await invoke(
    async (input, init) => {
      const url = new URL(String(input));
      if (url.pathname === "/rest/v1/bloudia_agent_failure_diagnostics") {
        diagnosticRows.push(JSON.parse(String(init.body)));
        return new Response(null, { status: 204 });
      }
      return Response.json({
        error: {
          code: "MODEL_RATE_LIMITED",
          message: "private provider message and prompt detail",
        },
      }, {
        status: 429,
        headers: { "X-Bloudia-Handler": "bloudia-agent" },
      });
    },
    makeRequest({
      body: JSON.stringify({
        _route: "agent",
        action: "run",
        messages: [{ role: "user", content: "private prompt" }],
      }),
    }),
  );

  assert.equal(response.status, 429);
  assert.equal(response.headers.get("x-bloudia-diagnostic-store"), "stored");
  assert.equal(diagnosticRows.length, 1);
  assert.equal(diagnosticRows[0].failure_code, "MODEL_RATE_LIMITED");
  assert.equal(diagnosticRows[0].http_status, 429);
  assert.equal(
    JSON.stringify(diagnosticRows).includes("private provider message"),
    false,
  );
  assert.equal(
    JSON.stringify(diagnosticRows).includes("private prompt"),
    false,
  );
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

test("proxy still forwards a valid body exactly at the byte limit", async () => {
  const prefix = '{"action":"provider-chat","prompt":"';
  const suffix = '"}';
  const body = `${prefix}${
    "x".repeat(700_000 - prefix.length - suffix.length)
  }${suffix}`;
  assert.equal(new TextEncoder().encode(body).byteLength, 700_000);

  let forwardedBody = "";
  const response = await invoke(async (_url, init) => {
    forwardedBody = new TextDecoder().decode(init.body);
    return Response.json({ ok: true });
  }, makeRequest({ body }));

  assert.equal(response.status, 200);
  assert.equal(forwardedBody, body);
});

test("proxy cancels an oversized streamed body as soon as the byte limit is crossed", async () => {
  const chunk = new Uint8Array(100_000);
  let producedBytes = 0;
  let cancelled = false;
  let chunksProduced = 0;
  const request = makeStreamingRequest(
    new ReadableStream({
      pull(controller) {
        if (chunksProduced >= 20) {
          controller.close();
          return;
        }
        chunksProduced += 1;
        producedBytes += chunk.byteLength;
        controller.enqueue(chunk);
      },
      cancel() {
        cancelled = true;
      },
    }),
  );
  assert.equal(request.headers.get("content-length"), null);

  let upstreamCalls = 0;
  const response = await invoke(async () => {
    upstreamCalls += 1;
    assert.fail("oversized streamed requests must not be forwarded");
  }, request);

  assert.equal(response.status, 413);
  assert.equal((await response.json()).error.code, "REQUEST_TOO_LARGE");
  assert.equal(cancelled, true);
  assert.ok(
    producedBytes < 2_000_000,
    `read ${producedBytes} bytes from a 2,000,000-byte stream`,
  );
  assert.ok(chunksProduced < 20);
  assert.equal(upstreamCalls, 0);
});
