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
  serve: (callback) => { handler = callback; },
};
await import("../supabase/functions/bloudia-ai-proxy/index.ts");

function makeRequest(action) {
  return new Request("https://supabase.test/functions/v1/bloudia-ai-proxy", {
    method: "POST",
    headers: {
      Origin: "https://app.test",
      Authorization: "Bearer user-session-token",
      apikey: "public-test-key",
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ action, mediaType: "image", taskId: "task_7Qm2Xc9LpR4vT8sKa1Nf6YbH3eWdJ0uZ" }),
  });
}

async function invoke(mockFetch, action) {
  globalThis.fetch = mockFetch;
  try { return await handler(makeRequest(action)); }
  finally { globalThis.fetch = originalFetch; }
}

test("AI proxy routes BeatAPI text and media actions to the JWT-verified provider Edge Function", async () => {
  for (const action of ["provider-status", "beat-media-models", "beat-media-create", "beat-media-task"]) {
    let upstreamUrl = "";
    const response = await invoke(async (url, init) => {
      upstreamUrl = String(url);
      const payload = JSON.parse(new TextDecoder().decode(init.body));
      assert.equal(payload.action, action);
      assert.equal(init.headers.get("authorization"), "Bearer user-session-token");
      return Response.json({ ok: true });
    }, action);
    assert.equal(upstreamUrl, "https://supabase.test/functions/v1/bloudia-provider-chat");
    assert.equal(response.status, 200, await response.clone().text());
    assert.deepEqual(await response.json(), { ok: true });
  }
});
