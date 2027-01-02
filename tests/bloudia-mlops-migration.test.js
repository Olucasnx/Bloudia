import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const sql = readFileSync(new URL("../supabase/migrations/20261218130000_bloudia_mlops_metadata.sql", import.meta.url), "utf8");

const tables = [
  "bloudia_datasets",
  "bloudia_benchmark_runs",
  "bloudia_benchmark_results",
  "bloudia_training_runs",
  "bloudia_model_evaluations",
  "bloudia_model_deployments",
  "bloudia_evolution_events",
];

test("ML metadata migration creates versioned data and evaluation entities with RLS and server-only grants", () => {
  for (const table of tables) {
    assert.match(sql, new RegExp(`create table if not exists public\\.${table}`, "i"));
    assert.match(sql, new RegExp(`alter table public\\.${table} enable row level security`, "i"));
    assert.match(sql, new RegExp(`revoke all on table public\\.${table} from public, anon, authenticated`, "i"));
    assert.match(sql, new RegExp(`grant select, insert, update, delete on table public\\.${table} to service_role`, "i"));
  }
  assert.match(sql, /content_sha256/);
  assert.match(sql, /dataset_sha256/);
  assert.match(sql, /checkpoint_sha256/);
  assert.match(sql, /storage_uri text not null/);
  assert.doesNotMatch(sql, /checkpoint_blob|weights bytea|dataset_content jsonb/i);
});

test("stable model/deployment states are blocked absent a completed benchmark and human approval", () => {
  assert.match(sql, /decision <> 'approved' or coalesce\(gate_report ->> 'passed', 'false'\) = 'true'/i);
  assert.match(sql, /reviewed_by is not null/i);
  assert.match(sql, /benchmark\.status = 'completed'/i);
  assert.match(sql, /create trigger bloudia_model_version_promotion_guard/i);
  assert.match(sql, /create trigger bloudia_model_deployment_promotion_guard/i);
  assert.match(sql, /grant execute on function public\.bloudia_guard_model_version_promotion\(\) to service_role/i);
  assert.match(sql, /grant execute on function public\.bloudia_guard_model_deployment_promotion\(\) to service_role/i);
  assert.match(sql, /raise exception 'model version requires a completed benchmark/i);
  assert.match(sql, /raise exception 'stable deployment requires/i);
});
