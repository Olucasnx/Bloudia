import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const migration = readFileSync(
  new URL("../supabase/migrations/20261217125944_bloudia_api_v1_foundation.sql", import.meta.url),
  "utf8",
);
const usageMigration = readFileSync(
  new URL("../supabase/migrations/20261217130006_bloudia_api_nullable_token_usage.sql", import.meta.url),
  "utf8",
);
const endpointUsageMigration = readFileSync(
  new URL("../supabase/migrations/20261218150000_bloudia_api_models_usage_endpoint.sql", import.meta.url),
  "utf8",
);
const usageReport = readFileSync(
  new URL("../supabase/functions/bloudia-api-keys/index.ts", import.meta.url),
  "utf8",
);
const docs = readFileSync(
  new URL("../docs/BLOUDIA_API_V1.md", import.meta.url),
  "utf8",
);

test("developer API keys are hashed, owner-scoped, and server-only", () => {
  assert.match(migration, /key_hash text not null unique check \(key_hash ~ '\^\[0-9a-f\]\{64\}\$'\)/);
  assert.match(migration, /user_id uuid not null references auth\.users\(id\) on delete cascade/);
  assert.match(migration, /alter table public\.bloudia_api_keys enable row level security/i);
  assert.match(migration, /revoke all on table public\.bloudia_api_keys from public, anon, authenticated/i);
  assert.match(migration, /security invoker/i);
  assert.match(migration, /revoke all on function public\.bloudia_validate_api_key\(text\) from public, anon, authenticated/i);
  assert.match(migration, /grant execute on function public\.bloudia_validate_api_key\(text\) to service_role/i);
  assert.doesNotMatch(migration, /grant .* to anon|grant .* to authenticated/i);
});

test("usage records contain metadata fields but no prompt or completion columns", () => {
  const usageSchema = `${migration}\n${usageMigration}`;
  assert.match(usageSchema, /create table if not exists public\.bloudia_api_usage/i);
  assert.match(usageSchema, /input_tokens integer/i);
  assert.match(usageSchema, /output_tokens integer/i);
  assert.match(usageSchema, /total_tokens integer/i);
  assert.doesNotMatch(usageSchema, /prompt text|completion text|raw_api_key/i);
});

test("usage telemetry distinguishes model catalog calls without changing existing report summaries", () => {
  assert.match(endpointUsageMigration, /drop constraint if exists bloudia_api_usage_endpoint_check/i);
  assert.match(endpointUsageMigration, /check \(endpoint in \('\/v1\/chat\/completions', '\/v1\/models'\)\)/i);
  assert.match(usageReport, /select: "api_key_id,request_id,endpoint,status_code,input_tokens,output_tokens,total_tokens,latency_ms,created_at"/);
  assert.match(usageReport, /requests: events\.length/);
  assert.match(usageReport, /successful_requests: successful/);
  assert.match(usageReport, /failed_requests: events\.length - successful/);
});

test("API contract keeps provider selection private and does not claim launch", () => {
  assert.match(docs, /OpenAI compatibility describes the HTTP contract/i);
  assert.match(docs, /provider selection remains an internal Core decision/i);
  assert.match(docs, /does not enable public API traffic/i);
  assert.match(docs, /bld_live_/);
});
