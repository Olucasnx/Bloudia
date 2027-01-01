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

test("public catalog exposes sanitized account model catalogs without requiring a user session", async () => {
  setSecrets({ BEATAPI_API_KEY: "server-only-test-secret" });
  const calls = [];
  globalThis.fetch = async (url, init) => {
    const parsed = new URL(String(url));
    calls.push(parsed.toString());
    assert.equal(init.headers.Authorization, "Bearer server-only-test-secret");
    const mediaType = parsed.searchParams.get("media_type");
    return Response.json({ data: { data: [{
      id: `${mediaType}-model-a`, name: `${mediaType} Model A`, media_type: mediaType,
      input_modes: ["text"], input_schema: { type: "object", required: ["model", "prompt"], properties: { model: { type: "string" }, prompt: { type: "string" } } },
    }] } });
  };
  try {
    const response = await handler(request());
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("access-control-allow-origin"), "*");
    const payload = await response.json();
    assert.equal(payload.imageModels[0].id, "image-model-a");
    assert.equal(payload.videoModels[0].id, "video-model-a");
    assert.deepEqual(payload.catalogStatus, { image: "available", video: "available" });
    assert.equal(JSON.stringify(payload).includes("server-only-test-secret"), false);
    assert.equal(calls.length, 2);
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
    assert.equal((await missing.json()).error.code, "BEATAPI_CONFIGURATION_MISSING");
    const preflight = await handler(request("OPTIONS"));
    assert.equal(preflight.status, 204);
    assert.equal(calls, 0);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
