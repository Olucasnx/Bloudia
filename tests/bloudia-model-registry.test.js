import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { BLOUDIA_EXTERNAL_MODELS, BLOUDIA_EXTERNAL_PROVIDERS, BLOUDIA_PUBLIC_MODEL_IDS, discoverExternalModels, getRegisteredModel, isPublicModelId } from "../supabase/functions/_shared/bloudia-model-registry.js";

const providerSource = readFileSync(new URL("../supabase/functions/bloudia-provider-chat/index.ts", import.meta.url), "utf8");
const registrySource = readFileSync(new URL("../supabase/functions/_shared/bloudia-model-registry.js", import.meta.url), "utf8");
const registryHandlerSource = readFileSync(new URL("../supabase/functions/bloudia-model-registry/index.ts", import.meta.url), "utf8");
const apiV1Source = readFileSync(new URL("../supabase/functions/bloudia-api-v1/index.ts", import.meta.url), "utf8");
const migration = readFileSync(new URL("../supabase/migrations/20261218120000_bloudia_model_registry.sql", import.meta.url), "utf8");
const claudeMigration = readFileSync(new URL("../supabase/migrations/20261218160000_bloudia_claude_provider_registry.sql", import.meta.url), "utf8");
const apiDocs = readFileSync(new URL("../docs/BLOUDIA_API_V1.md", import.meta.url), "utf8");

test("registry lists implemented NVIDIA, Groq, Gemini and Claude adapters", () => {
  assert.deepEqual(BLOUDIA_EXTERNAL_MODELS.map((model) => model.providerId), ["nvidia", "groq", "gemini", "claude"]);
  assert.deepEqual(BLOUDIA_EXTERNAL_MODELS.map((model) => model.upstreamModelId), [
    "nvidia/nemotron-3-ultra-550b-a55b",
    "llama-3.3-70b-versatile",
    "gemini-3.5-flash-lite",
    "claude-sonnet-4-5",
  ]);
  for (const model of BLOUDIA_EXTERNAL_MODELS) {
    assert.equal(model.category, "connect");
    assert.equal(model.status, "registered");
    assert.deepEqual(model.capabilities, ["chat_completions", "streaming"]);
    assert.ok(providerSource.includes(`providerId: "${model.providerId}"`) || providerSource.includes("BLOUDIA_EXTERNAL_MODELS"));
  }
});

test("Arena is registered as a provider integration without inventing a discovered model ID", () => {
  assert.deepEqual(BLOUDIA_EXTERNAL_PROVIDERS.map(({ providerId, credentialName, endpoint }) => ({ providerId, credentialName, endpoint })), [{
    providerId: "arena",
    credentialName: "ARENA_API_KEY",
    endpoint: "https://api.arena.ai/v1",
  }]);
  assert.equal(BLOUDIA_EXTERNAL_MODELS.some((model) => model.providerId === "arena"), false);
});

test("shared Model Registry discovers Arena IDs and metadata through its adapter abstraction", async () => {
  let authHeader;
  const result = await discoverExternalModels("arena", "mock-registry-key", {
    cache: false,
    fetchImpl: async (_url, init) => {
      authHeader = init.headers.Authorization;
      return Response.json({ data: [{ id: "mock-arena/model-original", owned_by: "fixture", context_length: 2048 }] });
    },
  });
  assert.equal(authHeader, "Bearer mock-registry-key");
  assert.deepEqual(result.data[0], { id: "mock-arena/model-original", owned_by: "fixture", context_length: 2048 });
  await assert.rejects(discoverExternalModels("other", "mock-key"), /not implemented/);
});

test("public v1 model aliases do not expose upstream provider IDs", () => {
  assert.deepEqual(BLOUDIA_PUBLIC_MODEL_IDS, ["bloudia"]);
  assert.equal(isPublicModelId("bloudia"), true);
  assert.equal(isPublicModelId("nvidia/nemotron-3-ultra-550b-a55b"), false);
  assert.equal(getRegisteredModel("groq/llama-3.3-70b-versatile").providerId, "groq");
  assert.equal(getRegisteredModel("not-a-registered-model"), null);
  assert.match(apiDocs, /only public model alias is `bloudia`/i);
});

test("registry migration stores metadata only and denies direct browser-role access", () => {
  for (const table of ["bloudia_model_providers", "bloudia_models", "bloudia_model_versions", "bloudia_model_capabilities"]) {
    assert.match(migration, new RegExp(`alter table public\\.${table} enable row level security`, "i"));
    assert.match(migration, new RegExp(`revoke all on table public\\.${table} from public, anon, authenticated`, "i"));
  }
  assert.match(migration, /artifact_uri text/);
  assert.match(migration, /artifact_sha256 text/);
  assert.match(migration, /license text/);
  assert.match(migration, /category in \('native', 'connect', 'adapted'\)/);
  assert.doesNotMatch(migration, /create table[^;]*(weights|checkpoint_blob|bytea)/i);
  for (const model of BLOUDIA_EXTERNAL_MODELS.filter((entry) => entry.providerId !== "claude")) assert.ok(migration.includes(model.upstreamModelId));
  const claude = getRegisteredModel("anthropic/claude-sonnet-4-5");
  assert.equal(claude.providerId, "claude");
  assert.equal(claude.credentialName, "CLAUDE_API_KEY");
  assert.equal(claude.status, "registered");
  assert.deepEqual(claude.capabilities, ["chat_completions", "streaming"]);
  assert.match(providerSource, /CLAUDE_API_ENABLED/);
  assert.match(providerSource, /CLAUDE_MODEL_ID/);
  assert.match(providerSource, /CLAUDE_MODEL_NAME/);
  assert.match(providerSource, /countClaudeInputTokens/);
  assert.match(registryHandlerSource, /CLAUDE_API_ENABLED/);
  assert.match(apiV1Source, /CLAUDE_API_ENABLED/);
  assert.match(registrySource, /credentialName: "CLAUDE_API_KEY"/);
  assert.match(claudeMigration, /'anthropic\/claude-sonnet-4-5'/);
  assert.match(claudeMigration, /'registered'/);
  assert.doesNotMatch(claudeMigration, /CLAUDE_API_KEY|SUPABASE_SERVICE_ROLE_KEY|api[_-]?key\s*=/i);
  assert.match(migration, /external_upstream_reference/);
  assert.doesNotMatch(migration, /insert into public\.bloudia_models[\s\S]*?\('bloudia-[^']+/i);
});
