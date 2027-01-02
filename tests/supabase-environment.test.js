import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import {
  MAIN_SUPABASE_PROJECT_REF,
  requireRequestSupabaseEnvironment,
  requireSupabaseEnvironment,
  validateSupabaseEnvironment,
} from "../services/supabaseEnvironment.js";
import { createRuntimeConfigHandler } from "../api/runtime-config.js";
import { buildWeb } from "../scripts/build-web.mjs";
import { createDevRequestHandler, loadLocalEnv } from "../scripts/dev-server.mjs";
import { bootstrapBloudia } from "../services/supabaseBootstrap.js";
import { TEST_SUPABASE_PROJECT_REF, TEST_SUPABASE_URL, TEST_SUPABASE_PUBLISHABLE_KEY } from "./helpers/test-supabase-config.js";

const productionHost = "bloudia.vercel.app";
const previewHost = "bloudia-git-stage-a1b2c3.vercel.app";
const valid = (environment = "preview", overrides = {}) => ({
  environment, projectRef: TEST_SUPABASE_PROJECT_REF, url: TEST_SUPABASE_URL,
  publishableKey: TEST_SUPABASE_PUBLISHABLE_KEY, ...overrides,
});
const previewEnv = (overrides = {}) => ({
  VERCEL: "1", VERCEL_ENV: "preview", VERCEL_URL: previewHost,
  SUPABASE_PROJECT_REF: TEST_SUPABASE_PROJECT_REF, SUPABASE_URL: TEST_SUPABASE_URL,
  SUPABASE_PUBLISHABLE_KEY: TEST_SUPABASE_PUBLISHABLE_KEY, ...overrides,
});
const productionEnv = (overrides = {}) => ({
  VERCEL: "1", VERCEL_ENV: "production", VERCEL_PROJECT_PRODUCTION_URL: productionHost,
  SUPABASE_PROJECT_REF: MAIN_SUPABASE_PROJECT_REF,
  SUPABASE_URL: `https://${MAIN_SUPABASE_PROJECT_REF}.supabase.co`,
  SUPABASE_PUBLISHABLE_KEY: TEST_SUPABASE_PUBLISHABLE_KEY, ...overrides,
});

function mockResponse() {
  return {
    statusCode: 0, headers: new Map(), body: "",
    setHeader(name, value) { this.headers.set(name.toLowerCase(), String(value)); },
    writeHead(status, headers = {}) {
      this.statusCode = status;
      for (const [name, value] of Object.entries(headers)) this.headers.set(name.toLowerCase(), String(value));
    },
    end(body = "") { this.body = Buffer.isBuffer(body) ? body.toString("utf8") : String(body); },
    json() { return this.body ? JSON.parse(this.body) : null; },
  };
}
function request(method, host) { return { method, headers: { host } }; }
async function getRuntimeConfig(env, host, extraHeaders = {}) {
  const response = mockResponse();
  createRuntimeConfigHandler({ env })(
    { ...request("GET", host), headers: { host, ...extraHeaders } },
    response,
  );
  return response;
}

test("Development accepts only an isolated project and loopback request host", () => {
  const env = {
    BLOUDIA_ENV: "development", SUPABASE_PROJECT_REF: TEST_SUPABASE_PROJECT_REF,
    SUPABASE_URL: TEST_SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY: TEST_SUPABASE_PUBLISHABLE_KEY,
  };
  assert.equal(requireRequestSupabaseEnvironment(env, request("GET", "localhost:4173")).projectRef, TEST_SUPABASE_PROJECT_REF);
  assert.throws(() => requireSupabaseEnvironment({ ...env, SUPABASE_PROJECT_REF: MAIN_SUPABASE_PROJECT_REF, SUPABASE_URL: `https://${MAIN_SUPABASE_PROJECT_REF}.supabase.co` }), { code: "SUPABASE_NON_PRODUCTION_POINTS_TO_PRODUCTION" });
  assert.throws(() => requireRequestSupabaseEnvironment(env, request("GET", productionHost)), { code: "SUPABASE_DEPLOYMENT_HOST_MISMATCH" });
});

test("Preview requires its exact deployment host and cannot target the main project", () => {
  assert.equal(requireRequestSupabaseEnvironment(previewEnv(), request("GET", previewHost)).environment, "preview");
  assert.throws(() => requireRequestSupabaseEnvironment(previewEnv({
    SUPABASE_PROJECT_REF: MAIN_SUPABASE_PROJECT_REF, SUPABASE_URL: `https://${MAIN_SUPABASE_PROJECT_REF}.supabase.co`,
  }), request("GET", previewHost)), { code: "SUPABASE_NON_PRODUCTION_POINTS_TO_PRODUCTION" });
  assert.throws(() => requireRequestSupabaseEnvironment(previewEnv(), request("GET", productionHost)), { code: "SUPABASE_DEPLOYMENT_HOST_MISMATCH" });
});

test("Production requires explicit main-project values and the approved Production host", () => {
  assert.equal(requireRequestSupabaseEnvironment(productionEnv(), request("GET", productionHost)).projectRef, MAIN_SUPABASE_PROJECT_REF);
  assert.throws(() => requireSupabaseEnvironment({ ...productionEnv(), SUPABASE_PROJECT_REF: TEST_SUPABASE_PROJECT_REF, SUPABASE_URL: TEST_SUPABASE_URL }), { code: "SUPABASE_PRODUCTION_REF_MISMATCH" });
  assert.throws(() => requireRequestSupabaseEnvironment(productionEnv(), request("GET", previewHost)), { code: "SUPABASE_DEPLOYMENT_HOST_MISMATCH" });
});

test("missing values, conflicting selectors, invalid URL/ref, and secret keys fail closed", () => {
  assert.throws(() => requireSupabaseEnvironment({ VERCEL: "1", VERCEL_ENV: "preview" }), { code: "SUPABASE_URL_REQUIRED" });
  assert.throws(() => requireSupabaseEnvironment({ BLOUDIA_ENV: "production", ...productionEnv(), VERCEL_ENV: undefined }), { code: "SUPABASE_VERCEL_ENV_REQUIRED" });
  assert.throws(() => requireSupabaseEnvironment({ ...productionEnv(), VERCEL: undefined }), { code: "SUPABASE_VERCEL_IDENTITY_INVALID" });
  assert.throws(() => requireSupabaseEnvironment({ ...previewEnv(), BLOUDIA_ENV: "production" }), { code: "SUPABASE_ENVIRONMENT_MISMATCH" });
  assert.throws(() => validateSupabaseEnvironment(valid("preview", { url: "not a URL" })), { code: "SUPABASE_URL_INVALID" });
  assert.throws(() => validateSupabaseEnvironment(valid("preview", { projectRef: "zyxwvutsrqponmlkjihg" })), { code: "SUPABASE_PROJECT_REF_MISMATCH" });
  assert.throws(() => validateSupabaseEnvironment(valid("preview", { publishableKey: "sb_secret_test_key_for_unit_tests" })), { code: "SUPABASE_PUBLIC_KEY_INVALID" });
  assert.throws(() => validateSupabaseEnvironment(valid("preview", { publishableKey: "service_role_test_key" })), { code: "SUPABASE_PUBLIC_KEY_INVALID" });
  const serviceRoleJwt = `e30.${Buffer.from(JSON.stringify({ role: "service_role" })).toString("base64url")}.signature`;
  assert.throws(() => validateSupabaseEnvironment(valid("preview", { publishableKey: serviceRoleJwt })), { code: "SUPABASE_PUBLIC_KEY_INVALID" });
  const anonJwt = `e30.${Buffer.from(JSON.stringify({ role: "anon" })).toString("base64url")}.signature`;
  assert.equal(validateSupabaseEnvironment(valid("preview", { publishableKey: anonJwt })).publishableKey, anonJwt);
  assert.throws(() => validateSupabaseEnvironment(valid("preview", { serviceRoleKey: "never-allowed" })), { code: "SUPABASE_CONFIG_FIELDS_INVALID" });
});

test("runtime config is generated per request, does not trust static artifact identity, and prevents cross-environment promotion", async () => {
  const preview = await getRuntimeConfig(previewEnv(), previewHost);
  assert.equal(preview.statusCode, 200);
  assert.equal(preview.json().environment, "preview");
  assert.equal(preview.json().projectRef, TEST_SUPABASE_PROJECT_REF);
  assert.equal(preview.headers.get("cache-control"), "no-store, max-age=0");
  assert.equal(preview.headers.get("vary"), "Host");
  const spoofedForwardedHost = await getRuntimeConfig(previewEnv(), previewHost, { "x-forwarded-host": productionHost });
  assert.equal(spoofedForwardedHost.statusCode, 200);
  assert.equal(spoofedForwardedHost.json().environment, "preview", "forwarded host cannot select a different environment");
  const clientSpoofedProductionHost = await getRuntimeConfig(previewEnv(), productionHost, { "x-forwarded-host": previewHost });
  assert.equal(clientSpoofedProductionHost.statusCode, 503);
  const previewArtifactAtProduction = await getRuntimeConfig(previewEnv(), productionHost);
  assert.equal(previewArtifactAtProduction.statusCode, 503);
  assert.equal(JSON.stringify(previewArtifactAtProduction.json()).includes(TEST_SUPABASE_PUBLISHABLE_KEY), false);
  const productionArtifactAtPreview = await getRuntimeConfig(productionEnv(), previewHost);
  assert.equal(productionArtifactAtPreview.statusCode, 503);
  const production = await getRuntimeConfig(productionEnv(), productionHost);
  assert.equal(production.statusCode, 200);
  assert.equal(production.json().environment, "production");
  assert.equal(production.json().projectRef, MAIN_SUPABASE_PROJECT_REF);
});

test("runtime config fails closed when variables are absent and never serializes service-role credentials", async () => {
  const absent = await getRuntimeConfig({ VERCEL: "1", VERCEL_ENV: "preview", VERCEL_URL: previewHost }, previewHost);
  assert.equal(absent.statusCode, 503);
  assert.doesNotMatch(absent.body, /service_role|SUPABASE_SERVICE_ROLE_KEY|publishableKey/i);
  const response = await getRuntimeConfig(previewEnv({ SUPABASE_SERVICE_ROLE_KEY: "server-only-test-secret" }), previewHost);
  assert.equal(response.statusCode, 200);
  assert.doesNotMatch(response.body, /server-only-test-secret|SUPABASE_SERVICE_ROLE_KEY/);
  assert.deepEqual(Object.keys(response.json()).sort(), ["environment", "projectRef", "publishableKey", "url"]);
});

test("runtime requests for independent deployments remain isolated under concurrent invocation", async () => {
  const [preview, production] = await Promise.all([
    getRuntimeConfig(previewEnv(), previewHost), getRuntimeConfig(productionEnv(), productionHost),
  ]);
  assert.equal(preview.json().projectRef, TEST_SUPABASE_PROJECT_REF);
  assert.equal(production.json().projectRef, MAIN_SUPABASE_PROJECT_REF);
  assert.notEqual(preview.json().url, production.json().url);
});

test("environment-neutral builds work without Supabase variables, clean stale artifacts, and emit no runtime config", async () => {
  const temp = await mkdtemp(path.join(tmpdir(), "bloudia-static-build-"));
  try {
    const out = path.join(temp, "output");
    await mkdir(out, { recursive: true });
    await writeFile(path.join(out, "stale-production-runtime-config.js"), "must not survive a fresh build");
    await buildWeb({ rootDir: process.cwd(), outDir: out });
    await assert.rejects(readFile(path.join(out, "stale-production-runtime-config.js")), { code: "ENOENT" });
    assert.match(await readFile(path.join(out, "index.html"), "utf8"), /supabaseBootstrap/);
    await assert.rejects(readFile(path.join(out, "supabase-runtime-config.js")), { code: "ENOENT" });
    const outputEntries = await readdir(out);
    assert.equal(outputEntries.includes("api"), false);
    assert.equal(outputEntries.includes(".env"), false);
    const publicSource = await readFile(path.join(out, "services/supabaseEnvironment.js"), "utf8");
    assert.doesNotMatch(publicSource, /SUPABASE_SERVICE_ROLE_KEY|CLAUDE_API_KEY|sb_publishable_[A-Za-z0-9_-]{12,}/);
  } finally { await rm(temp, { recursive: true, force: true }); }
});

test("parallel static builds do not race on environment configuration", async () => {
  const temp = await mkdtemp(path.join(tmpdir(), "bloudia-parallel-build-"));
  try {
    const outputs = [path.join(temp, "preview"), path.join(temp, "production")];
    const sharedOutput = path.join(temp, "shared");
    await Promise.all([
      ...outputs.map((outDir) => buildWeb({ rootDir: process.cwd(), outDir })),
      buildWeb({ rootDir: process.cwd(), outDir: sharedOutput }),
      buildWeb({ rootDir: process.cwd(), outDir: sharedOutput }),
    ]);
    const [previewIndex, productionIndex] = await Promise.all(outputs.map((outDir) => readFile(path.join(outDir, "index.html"), "utf8")));
    assert.equal(previewIndex, productionIndex);
    for (const outDir of [...outputs, sharedOutput]) assert.equal((await readdir(outDir)).includes("supabase-runtime-config.js"), false);
  } finally { await rm(temp, { recursive: true, force: true }); }
});

test("local .env loader supports documented values without overwriting process environment", async () => {
  const temp = await mkdtemp(path.join(tmpdir(), "bloudia-env-file-"));
  try {
    const envFile = path.join(temp, ".env");
    await writeFile(envFile, "# local only\nBLOUDIA_ENV=development\nSUPABASE_URL=\"http://127.0.0.1:54321\"\nSUPABASE_PUBLISHABLE_KEY=local-key\n");
    const env = { SUPABASE_PUBLISHABLE_KEY: "inherited-value" };
    await loadLocalEnv(env, envFile);
    assert.equal(env.BLOUDIA_ENV, "development");
    assert.equal(env.SUPABASE_URL, "http://127.0.0.1:54321");
    assert.equal(env.SUPABASE_PUBLISHABLE_KEY, "inherited-value");
  } finally { await rm(temp, { recursive: true, force: true }); }
});

test("browser bootstrap keeps the isolated staging config without showing a staging notice", async () => {
  let imported = false;
  const previousDocument = globalThis.document;
  globalThis.document = { documentElement: { dataset: {} } };
  try {
    const started = await bootstrapBloudia({
      fetchImpl: async (_url, options) => {
        assert.equal(options.cache, "no-store");
        assert.equal(options.credentials, "same-origin");
        return Response.json(valid("preview"));
      },
      importApplication: async () => { imported = true; },
    });
    assert.equal(started, true);
    assert.equal(imported, true);
    assert.equal(globalThis.__BLOUDIA_SUPABASE_CONFIG__.environment, "preview");
    assert.equal(globalThis.__BLOUDIA_SUPABASE_CONFIG__.projectRef, TEST_SUPABASE_PROJECT_REF);
    assert.equal(globalThis.document.documentElement.dataset.environmentBanner, undefined);

    await bootstrapBloudia({
      fetchImpl: async () => Response.json(valid("production", {
        projectRef: MAIN_SUPABASE_PROJECT_REF,
        url: `https://${MAIN_SUPABASE_PROJECT_REF}.supabase.co`,
      })),
      importApplication: async () => {},
    });
    assert.equal(globalThis.__BLOUDIA_SUPABASE_CONFIG__.environment, "production");
    assert.equal(globalThis.document.documentElement.dataset.environmentBanner, undefined);
  } finally {
    if (previousDocument === undefined) delete globalThis.document;
    else globalThis.document = previousDocument;
  }
});

test("browser bootstrap renders a recoverable safe error when the application module fails to load", async () => {
  const previousDocument = globalThis.document;
  const previousLocation = globalThis.location;
  const nodes = [];
  let reloads = 0;
  globalThis.document = {
    createElement: (tag) => ({
      tag,
      style: { cssText: "" },
      children: [],
      attributes: {},
      setAttribute(name, value) { this.attributes[name] = value; },
      append(...children) { this.children.push(...children); },
      addEventListener(name, handler) { this.handlers ??= {}; this.handlers[name] = handler; },
    }),
    body: { replaceChildren: (...children) => nodes.push(...children) },
  };
  globalThis.location = { reload: () => { reloads += 1; } };
  try {
    const started = await bootstrapBloudia({
      fetchImpl: async () => Response.json(valid("preview")),
      importApplication: async () => { throw new Error("internal module diagnostic must stay private"); },
    });
    assert.equal(started, false);
    assert.equal(nodes.length, 1);
    assert.equal(nodes[0].attributes.role, "alert");
    assert.equal(nodes[0].children[0].textContent, "Não foi possível iniciar o Bloudia");
    assert.doesNotMatch(nodes[0].children[1].textContent, /internal module diagnostic/);
    assert.equal(nodes[0].children[2].textContent, "Recarregar Bloudia");
    nodes[0].children[2].handlers.click();
    assert.equal(reloads, 1);
  } finally {
    if (previousDocument === undefined) delete globalThis.document;
    else globalThis.document = previousDocument;
    if (previousLocation === undefined) delete globalThis.location;
    else globalThis.location = previousLocation;
  }
});

test("Vercel runtime config rejects methods other than GET", () => {
  const response = mockResponse();
  createRuntimeConfigHandler({ env: previewEnv() })(request("POST", previewHost), response);
  assert.equal(response.statusCode, 405);
  assert.equal(response.headers.get("cache-control"), "no-store, max-age=0");
});

test("local dev server answers runtime config securely and rejects production ref", async () => {
  const devEnv = {
    BLOUDIA_ENV: "development", SUPABASE_PROJECT_REF: TEST_SUPABASE_PROJECT_REF,
    SUPABASE_URL: TEST_SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY: TEST_SUPABASE_PUBLISHABLE_KEY,
  };
  const handler = createDevRequestHandler({ env: devEnv, rootDir: process.cwd() });
  const response = mockResponse();
  await handler({ method: "GET", url: "/api/runtime-config", headers: { host: "localhost:4173" } }, response);
  assert.equal(response.statusCode, 200);
  assert.equal(response.headers.get("cache-control"), "no-store, max-age=0");
  const production = mockResponse();
  await createDevRequestHandler({ env: productionEnv(), rootDir: process.cwd() })(
    { method: "GET", url: "/api/runtime-config", headers: { host: "localhost:4173" } }, production,
  );
  assert.equal(production.statusCode, 503);
});

test("local static server exposes only allowlisted files and rejects dotfiles and API source", async () => {
  const temp = await mkdtemp(path.join(tmpdir(), "bloudia-dev-static-"));
  try {
    await mkdir(path.join(temp, "services"), { recursive: true });
    await writeFile(path.join(temp, "index.html"), "safe index");
    await writeFile(path.join(temp, ".env"), "test-secret");
    await mkdir(path.join(temp, "api"), { recursive: true });
    await writeFile(path.join(temp, "api", "agent.js"), "server source");
    const handler = createDevRequestHandler({ env: {}, rootDir: temp });
    const serve = async (url) => {
      const response = mockResponse();
      await handler({ method: "GET", url, headers: { host: "localhost:4173" } }, response);
      return response;
    };
    assert.equal((await serve("/")).body, "safe index");
    assert.equal((await serve("/.env")).statusCode, 404);
    assert.equal((await serve("/api/agent.js")).statusCode, 404);
    assert.equal((await serve("/%2e%2e/.env")).statusCode, 404);
  } finally { await rm(temp, { recursive: true, force: true }); }
});
