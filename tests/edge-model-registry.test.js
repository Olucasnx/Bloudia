import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";

let handler;
const env = new Map([
  ["SUPABASE_URL", "https://supabase.test"],
  ["SUPABASE_SERVICE_ROLE_KEY", "service-role-test-secret"],
  ["SUPABASE_ANON_KEY", "anon-test-key"],
]);
const userId = "11111111-1111-4111-8111-111111111111";
const originalFetch = globalThis.fetch;
const nativeFetch = globalThis.fetch;
globalThis.Deno = { env: { get: (key) => env.get(key) }, serve: (callback) => { handler = callback; } };
await import("../supabase/functions/bloudia-model-registry/index.ts");
assert.equal(typeof handler, "function");

function installFetch({ user = { id: userId }, calls = [], operational = { passed: false } } = {}) {
  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(String(input));
    calls.push({ url, init });
    if (url.pathname.endsWith("/auth/v1/user")) {
      if (new Headers(init.headers).get("authorization") !== "Bearer user-session-token") return Response.json({ message: "invalid token" }, { status: 401 });
      return Response.json(user);
    }
    if (url.pathname.endsWith("/rest/v1/rpc/bloudia_registry_create_model")) {
      const args = JSON.parse(init.body);
      return Response.json({ id: args.p_model.id, status: "registered", provider_id: args.p_model.provider_id });
    }
    if (url.pathname.endsWith("/rest/v1/rpc/bloudia_registry_update_model")) {
      const args = JSON.parse(init.body);
      return Response.json({ id: args.p_model_id, ...args.p_patch });
    }
    if (url.pathname.endsWith("/rest/v1/rpc/bloudia_registry_set_model_status")) {
      const args = JSON.parse(init.body);
      return Response.json({ id: args.p_model_id, status: args.p_status });
    }
    if (url.pathname.endsWith("/rest/v1/rpc/bloudia_registry_record_verification")) {
      return Response.json({ id: "verification-1", result: "passed" }, { status: 201 });
    }
    if (url.pathname.endsWith("/rest/v1/bloudia_model_verifications")) {
      return Response.json(operational.passed ? [{ id: "verification-1" }] : []);
    }
    if (url.pathname.endsWith("/rest/v1/bloudia_models")) {
      if (url.searchParams.has("status")) return Response.json(operational.passed ? [{ id: "groq/test", provider_id: "groq" }] : []);
      return Response.json([{ id: "nvidia/test", status: "registered" }]);
    }
    if (url.pathname.endsWith("/rest/v1/bloudia_model_providers")) {
      return Response.json([{ id: "groq", display_name: "Groq" }]);
    }
    throw new Error(`Unexpected fetch: ${url.pathname}`);
  };
  return calls;
}

function request(path, method = "GET", body = undefined, authorization = "") {
  return new Request(`https://supabase.test/functions/v1/bloudia-model-registry${path}`, {
    method,
    headers: {
      ...(authorization ? { Authorization: authorization } : {}),
      ...(body === undefined ? {} : { "Content-Type": "application/json" }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

test("public registry exposes the stable alias only for a configured integration with a recent passing verification", async () => {
  const operational = { passed: false };
  const calls = installFetch({ operational });
  try {
    const empty = await handler(request("/models"));
    assert.equal(empty.status, 200);
    assert.deepEqual((await empty.json()).data, []);
    env.set("GROQ_API_KEY", "configured-test-secret");
    const unverified = await handler(request("/models"));
    assert.equal(unverified.status, 200);
    assert.deepEqual((await unverified.json()).data, []);
    operational.passed = true;
    const visible = await handler(request("/models"));
    assert.equal(visible.status, 200);
    const payload = await visible.json();
    assert.deepEqual(payload.data.map((model) => model.id), ["bloudia"]);
    const verificationQuery = calls.find((call) => call.url.pathname.endsWith("/rest/v1/bloudia_model_verifications"));
    assert.equal(verificationQuery.url.searchParams.get("method"), "in.(provider_smoke_test,deployment_health)");
    assert.equal(JSON.stringify(payload).includes("groq"), false);
    assert.equal(JSON.stringify(payload).includes("configured-test-secret"), false);
    const caps = await handler(request("/models/bloudia/capabilities"));
    assert.equal((await caps.json()).capabilities.tool_calling, false);
  } finally {
    env.delete("GROQ_API_KEY");
    globalThis.fetch = originalFetch;
  }
});

test("local HTTP transport covers public list/detail, CORS, and admin denial with mocked Supabase dependencies", async () => {
  const operational = { passed: false };
  const previousFetch = globalThis.fetch;
  installFetch({ operational });
  env.set("GROQ_API_KEY", "local-http-only-test-secret");
  const server = createServer(async (incoming, outgoing) => {
    try {
      const chunks = [];
      for await (const chunk of incoming) chunks.push(chunk);
      const body = chunks.length ? Buffer.concat(chunks).toString("utf8") : undefined;
      const request = new Request(`http://127.0.0.1${incoming.url}`, {
        method: incoming.method,
        headers: incoming.headers,
        ...(body === undefined ? {} : { body }),
      });
      const response = await handler(request);
      outgoing.statusCode = response.status;
      response.headers.forEach((value, name) => outgoing.setHeader(name, value));
      if (response.body) {
        const reader = response.body.getReader();
        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          outgoing.write(value);
        }
      }
      outgoing.end();
    } catch {
      outgoing.statusCode = 500;
      outgoing.end();
    }
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  const base = `http://127.0.0.1:${address.port}/functions/v1/bloudia-model-registry`;
  try {
    const unavailable = await nativeFetch(`${base}/models`);
    assert.equal(unavailable.status, 200);
    assert.equal(unavailable.headers.get("access-control-allow-origin"), "*");
    assert.deepEqual((await unavailable.json()).data, []);

    operational.passed = true;
    const list = await nativeFetch(`${base}/models`);
    assert.deepEqual((await list.json()).data.map((item) => item.id), ["bloudia"]);
    const detail = await nativeFetch(`${base}/models/bloudia`);
    assert.equal(detail.status, 200);
    assert.equal((await detail.json()).id, "bloudia");
    const denied = await nativeFetch(`${base}/admin/models`);
    assert.equal(denied.status, 401);

    env.set("BLOUDIA_MODEL_REGISTRY_ADMIN_USER_IDS", userId);
    const adminHeaders = { Authorization: "Bearer user-session-token" };
    const adminList = await nativeFetch(`${base}/admin/models`, { headers: adminHeaders });
    assert.equal(adminList.status, 200);
    assert.deepEqual((await adminList.json()).data.map((item) => item.id), ["nvidia/test"]);
    const newModel = {
      id: "groq/local-http-model",
      provider_id: "groq",
      display_name: "Local HTTP fixture",
      description: "Only a mocked route test.",
      family: "Test",
      category: "connect",
      model_type: "chat_completion",
      upstream_model_id: "local-http-upstream",
      inference_config: { temperature: 0.2 },
    };
    const created = await nativeFetch(`${base}/admin/models`, {
      method: "POST",
      headers: { ...adminHeaders, "Content-Type": "application/json" },
      body: JSON.stringify(newModel),
    });
    assert.equal(created.status, 201);
    assert.equal((await created.json()).data.id, newModel.id);
    const updated = await nativeFetch(`${base}/admin/models/${encodeURIComponent(newModel.id)}`, {
      method: "PATCH",
      headers: { ...adminHeaders, "Content-Type": "application/json" },
      body: JSON.stringify({ description: "Updated over local HTTP." }),
    });
    assert.equal(updated.status, 200);
    assert.equal((await updated.json()).data.description, "Updated over local HTTP.");
  } finally {
    env.delete("BLOUDIA_MODEL_REGISTRY_ADMIN_USER_IDS");
    env.delete("GROQ_API_KEY");
    globalThis.fetch = previousFetch;
    await new Promise((resolve) => server.close(resolve));
  }
});

test("administrative reads and mutations require a verified allowlisted user", async () => {
  const calls = installFetch();
  try {
    const noToken = await handler(request("/admin/models"));
    assert.equal(noToken.status, 401);
    const badToken = await handler(request("/admin/models", "GET", undefined, "Bearer wrong-token"));
    assert.equal(badToken.status, 401);
    env.set("BLOUDIA_MODEL_REGISTRY_ADMIN_USER_IDS", "22222222-2222-4222-8222-222222222222");
    const notAllowed = await handler(request("/admin/models", "GET", undefined, "Bearer user-session-token"));
    assert.equal(notAllowed.status, 403);
    env.set("BLOUDIA_MODEL_REGISTRY_ADMIN_USER_IDS", userId);
    const listed = await handler(request("/admin/models", "GET", undefined, "Bearer user-session-token"));
    assert.equal(listed.status, 200);
    assert.deepEqual((await listed.json()).data.map((model) => model.id), ["nvidia/test"]);
    const restCall = calls.find((call) => call.url.pathname.endsWith("/rest/v1/bloudia_models"));
    assert.equal(new Headers(restCall.init.headers).get("authorization"), "Bearer service-role-test-secret");
  } finally {
    env.delete("BLOUDIA_MODEL_REGISTRY_ADMIN_USER_IDS");
    globalThis.fetch = originalFetch;
  }
});

test("administrative create/update/verify/status routes validate fields and use audited RPCs", async () => {
  const calls = installFetch();
  env.set("BLOUDIA_MODEL_REGISTRY_ADMIN_USER_IDS", userId);
  const auth = "Bearer user-session-token";
  const body = {
    id: "groq/custom-test",
    provider_id: "groq",
    display_name: "Custom test model",
    description: "Internal model registry test.",
    family: "Test family",
    category: "connect",
    model_type: "chat_completion",
    upstream_model_id: "custom-upstream-id",
    inference_config: { temperature: 0.3 },
  };
  try {
    const bad = await handler(request("/admin/models", "POST", { ...body, inference_config: { api_key: "must-not-be-recorded" } }, auth));
    assert.equal(bad.status, 400);
    assert.equal(calls.some((call) => call.url.pathname.endsWith("/rpc/bloudia_registry_create_model")), false);

    const created = await handler(request("/admin/models", "POST", body, auth));
    assert.equal(created.status, 201);
    assert.deepEqual(await created.json(), { data: { id: body.id, status: "registered", provider_id: "groq" } });
    const createCall = calls.find((call) => call.url.pathname.endsWith("/rpc/bloudia_registry_create_model"));
    const createArgs = JSON.parse(createCall.init.body);
    assert.equal(createArgs.p_actor_user_id, userId);
    assert.equal(createArgs.p_model.status, undefined);

    const updated = await handler(request(`/admin/models/${encodeURIComponent(body.id)}`, "PATCH", { description: "Changed safely" }, auth));
    assert.equal(updated.status, 200);
    const updateCall = calls.find((call) => call.url.pathname.endsWith("/rpc/bloudia_registry_update_model"));
    assert.equal(JSON.parse(updateCall.init.body).p_model_id, body.id);

    const verification = await handler(request(`/admin/models/${encodeURIComponent(body.id)}/verifications`, "POST", {
      method: "provider_smoke_test", result: "passed", evidence_ref: "https://evidence.example/run/17",
    }, auth));
    assert.equal(verification.status, 201);
    const enabled = await handler(request(`/admin/models/${encodeURIComponent(body.id)}`, "PATCH", { status: "available" }, auth));
    assert.equal(enabled.status, 200);
    assert.equal((await enabled.json()).data.status, "available");
  } finally {
    env.delete("BLOUDIA_MODEL_REGISTRY_ADMIN_USER_IDS");
    globalThis.fetch = originalFetch;
  }
});
