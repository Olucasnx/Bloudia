import assert from "node:assert/strict";
import test from "node:test";

let handler;
const secrets = new Map();
const originalFetch = globalThis.fetch;
globalThis.Deno = {
  env: { get: (name) => secrets.get(name) },
  serve: (callback) => { handler = callback; },
};
await import("../supabase/functions/bloudia-public-model-catalog/index.ts");

function setSecrets(values = {}) {
  secrets.clear();
  for (const [name, value] of Object.entries(values)) secrets.set(name, value);
}

function request(method = "GET") {
  return new Request("https://supabase.test/functions/v1/bloudia-public-model-catalog", { method });
}

test("public catalog exposes chat and media catalogs without requiring a user session", async () => {
  setSecrets({ BEATAPI_API_KEY: "server-only-beatapi-secret", BLOUDIA_API_KEY: "server-only-nightrouter-secret" });
  const calls = [];
  globalThis.fetch = async (url, init) => {
    const parsed = new URL(String(url));
    calls.push(parsed.toString());
    assert.match(init.headers.Authorization, /^Bearer server-only-(?:beatapi|nightrouter)-secret$/);
    if (parsed.hostname === "api.nightrouter.ai") return Response.json({ data: [{
      id: "night/chat-model", name: "Night Chat Model", owned_by: "Provider A", endpoints: ["/v1/chat/completions"],
    }] });
    if (parsed.hostname === "direct.beatapi.io") return Response.json({ data: [{
      id: "beat/chat-model", name: "Beat Chat Model", provider: "Provider B",
    }] });
    const mediaType = parsed.searchParams.get("media_type");
    return Response.json({ data: { data: [{
      id: `${mediaType}-model-a`, name: `${mediaType} Model A`, media_type: mediaType, provider: "Acme Labs",
      input_modes: ["text"], input_schema: { type: "object", required: ["model", "prompt"], properties: { model: { type: "string" }, prompt: { type: "string" } } },
    }] } });
  };
  try {
    const response = await handler(request());
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("access-control-allow-origin"), "*");
    const payload = await response.json();
    assert.deepEqual(payload.chatModels.map((model) => model.id), ["night/chat-model", "beat/chat-model"]);
    assert.equal(payload.chatModels[0].providerId, "nightrouter");
    assert.equal(payload.chatModels[1].providerId, "beatapi");
    assert.equal(payload.chatModels[1].providerName, "Provider B");
    assert.equal(payload.imageModels[0].id, "image-model-a");
    assert.equal(payload.imageModels[0].providerName, "Acme Labs");
    assert.equal(payload.videoModels[0].id, "video-model-a");
    assert.deepEqual(payload.catalogStatus, {
      chat: { nightrouter: "available", beatapi: "available" }, image: "available", video: "available",
    });
    assert.equal(JSON.stringify(payload).includes("server-only-beatapi-secret"), false);
    assert.equal(JSON.stringify(payload).includes("server-only-nightrouter-secret"), false);
    assert.equal(calls.length, 4);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("public catalog stays closed when the server-side key is missing and supports preflight", async () => {
  setSecrets({});
  let calls = 0;
  globalThis.fetch = async () => { calls += 1; return Response.json({}); };
  try {
    const missing = await handler(request());
    assert.equal(missing.status, 503);
    assert.equal((await missing.json()).error.code, "MODEL_CATALOG_CONFIGURATION_MISSING");
    const preflight = await handler(request("OPTIONS"));
    assert.equal(preflight.status, 204);
    assert.equal(calls, 0);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
