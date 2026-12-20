import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { BLOUDIA_EXTERNAL_MODELS, BLOUDIA_PUBLIC_MODEL_IDS, getRegisteredModel, isPublicModelId } from "../supabase/functions/_shared/bloudia-model-registry.js";

const providerSource = readFileSync(new URL("../supabase/functions/bloudia-provider-chat/index.ts", import.meta.url), "utf8");
const migration = readFileSync(new URL("../supabase/migrations/20261218120000_bloudia_model_registry.sql", import.meta.url), "utf8");
const apiDocs = readFileSync(new URL("../docs/BLOUDIA_API_V1.md", import.meta.url), "utf8");

test("registry lists the upstream adapters implemented in provider-chat", () => {
  assert.deepEqual(BLOUDIA_EXTERNAL_MODELS.map((model) => model.providerId), ["nvidia", "groq", "gemini", "kimi", "claude"]);
  assert.deepEqual(BLOUDIA_EXTERNAL_MODELS.map((model) => model.upstreamModelId), [
    "nvidia/nemotron-3-ultra-550b-a55b",
    "llama-3.3-70b-versatile",
    "gemini-3.5-flash-lite",
    "kimi-k3.1-pro",
    "claude-sonnet-5-5",
  ]);
  for (const model of BLOUDIA_EXTERNAL_MODELS) {
    assert.equal(model.category, "connect");
    assert.equal(model.status, "registered");
    assert.deepEqual(model.capabilities, ["chat_completions", "streaming"]);
    assert.ok(providerSource.includes(`providerId: "${model.providerId}"`) || providerSource.includes("BLOUDIA_EXTERNAL_MODELS"));
  }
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
  for (const model of BLOUDIA_EXTERNAL_MODELS) assert.ok(migration.includes(model.upstreamModelId));
  assert.match(migration, /external_upstream_reference/);
  assert.doesNotMatch(migration, /insert into public\.bloudia_models[\s\S]*?\('bloudia-[^']+/i);
});
