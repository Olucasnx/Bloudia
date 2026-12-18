import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";

const db = new PGlite();
const migrations = [
  new URL("../supabase/migrations/20261218120000_bloudia_model_registry.sql", import.meta.url),
  new URL("../supabase/migrations/20261218130000_bloudia_mlops_metadata.sql", import.meta.url),
  new URL("../supabase/migrations/20261218140000_bloudia_model_registry_operations.sql", import.meta.url),
];
const actorId = "11111111-1111-4111-8111-111111111111";
const modelId = "groq/llama-3.3-70b-versatile";
const version = "test-candidate-v2";
const digest = "a".repeat(64);

before(async () => {
  // Disposable PostgreSQL WASM instance. Supabase-owned roles/schema are emulated;
  // no project credentials, remote DB, migrations, or data are accessed.
  await db.exec(`
    create role anon nologin;
    create role authenticated nologin;
    create role service_role nologin bypassrls;
    create schema auth;
    create table auth.users (id uuid primary key);
    insert into auth.users (id) values ('${actorId}');
  `);
  for (const migration of migrations) await db.exec(await readFile(migration, "utf8"));
});

after(async () => { await db.close(); });

async function expectPgError(promise, code) {
  await assert.rejects(promise, (error) => error.code === code);
}

test("all three versioned migrations apply to clean PostgreSQL and create the expected relational schema", async () => {
  const result = await db.query(`
    select table_name from information_schema.tables
     where table_schema = 'public' and table_name like 'bloudia_%'
     order by table_name
  `);
  assert.deepEqual(result.rows.map((row) => row.table_name), [
    "bloudia_benchmark_results",
    "bloudia_benchmark_runs",
    "bloudia_datasets",
    "bloudia_evolution_events",
    "bloudia_model_capabilities",
    "bloudia_model_deployments",
    "bloudia_model_evaluations",
    "bloudia_model_providers",
    "bloudia_model_registry_history",
    "bloudia_model_verifications",
    "bloudia_model_versions",
    "bloudia_models",
    "bloudia_training_runs",
  ]);
  assert.equal((await db.query("select count(*)::int as count from public.bloudia_models")).rows[0].count, 3);
});

test("registry supports authorized CRUD, referential integrity, and denies browser-role access", async () => {
  await db.exec("set role service_role");
  await db.query(`insert into public.bloudia_model_providers (id, display_name, provider_kind) values ('test-provider', 'Test Provider', 'external')`);
  await db.query(`insert into public.bloudia_models (id, provider_id, display_name, family, category, model_type, upstream_model_id) values ('test/example', 'test-provider', 'Example', 'Test', 'connect', 'chat_completion', 'example-v1')`);
  await db.query(`insert into public.bloudia_model_versions (model_id, version, source_checkpoint) values ('test/example', 'v1', 'test/example')`);
  await db.query(`insert into public.bloudia_model_capabilities (model_id, capability, supported, evidence) values ('test/example', 'streaming', true, 'adapter test')`);
  const inserted = await db.query(`select display_name from public.bloudia_models where id = 'test/example'`);
  assert.equal(inserted.rows[0].display_name, "Example");
  await db.query(`update public.bloudia_models set display_name = 'Updated Example', status = 'disabled' where id = 'test/example'`);
  const updated = await db.query(`select display_name, status from public.bloudia_models where id = 'test/example'`);
  assert.deepEqual(updated.rows[0], { display_name: "Updated Example", status: "disabled" });

  await expectPgError(
    db.query(`insert into public.bloudia_models (id, provider_id, display_name, family, category, model_type, upstream_model_id) values ('test/bad-fk', 'missing-provider', 'Bad', 'Test', 'connect', 'chat_completion', 'bad')`),
    "23503",
  );

  await db.query(`delete from public.bloudia_models where id = 'test/example'`);
  assert.equal((await db.query(`select count(*)::int as count from public.bloudia_model_versions where model_id = 'test/example'`)).rows[0].count, 0);
  await db.query(`delete from public.bloudia_model_providers where id = 'test-provider'`);
  await db.exec("reset role");

  await db.exec("set role authenticated");
  await expectPgError(db.query("select * from public.bloudia_models"), "42501");
  await db.exec("reset role");
});

test("registry RPCs validate actors, record immutable history, and gate availability on recent verification", async () => {
  await db.exec("set role service_role");
  const newModel = {
    id: "test/registry-admin",
    provider_id: "groq",
    display_name: "Admin test model",
    description: "RPC fixture",
    family: "Test",
    category: "connect",
    model_type: "chat_completion",
    upstream_model_id: "upstream-test",
    context_window: 4096,
    max_output_tokens: 512,
    inference_config: { temperature: 0.2 },
  };
  const created = await db.query(
    "select public.bloudia_registry_create_model($1::uuid, $2::jsonb) as model",
    [actorId, JSON.stringify(newModel)],
  );
  assert.equal(created.rows[0].model.status, "registered");
  assert.equal(created.rows[0].model.id, newModel.id);

  await db.query(
    "select public.bloudia_registry_update_model($1::uuid, $2::text, $3::jsonb)",
    [actorId, newModel.id, JSON.stringify({ description: "Updated description" })],
  );
  await expectPgError(db.query(
    "select public.bloudia_registry_update_model($1::uuid, $2::text, $3::jsonb)",
    [actorId, newModel.id, JSON.stringify({ status: "available" })],
  ), "P0001");
  await expectPgError(db.query(
    "select public.bloudia_registry_create_model($1::uuid, $2::jsonb)",
    ["22222222-2222-4222-8222-222222222222", JSON.stringify({ ...newModel, id: "test/forged-actor" })],
  ), "P0001");
  await expectPgError(db.query(
    "select public.bloudia_registry_set_model_status($1::uuid, $2::text, $3::text)",
    [actorId, newModel.id, "available"],
  ), "P0001");

  await db.query(
    "select public.bloudia_registry_record_verification($1::uuid, $2::text, $3::text, $4::text, $5::text)",
    [actorId, newModel.id, "benchmark_gate", "passed", "https://evidence.example/run/16"],
  );
  await expectPgError(db.query(
    "select public.bloudia_registry_set_model_status($1::uuid, $2::text, $3::text)",
    [actorId, newModel.id, "available"],
  ), "P0001");
  await db.query(
    "select public.bloudia_registry_record_verification($1::uuid, $2::text, $3::text, $4::text, $5::text)",
    [actorId, newModel.id, "provider_smoke_test", "passed", "https://evidence.example/run/17"],
  );
  await db.query(
    "select public.bloudia_registry_set_model_status($1::uuid, $2::text, $3::text)",
    [actorId, newModel.id, "available"],
  );
  const history = await db.query(
    "select event_type, actor_user_id, old_record, new_record from public.bloudia_model_registry_history where model_id = $1 order by id",
    [newModel.id],
  );
  assert.deepEqual(history.rows.map((row) => row.event_type), ["created", "metadata_updated", "status_changed"]);
  assert.ok(history.rows.every((row) => row.actor_user_id === actorId));
  assert.equal(history.rows[0].new_record.status, "registered");
  assert.equal(history.rows[2].new_record.status, "available");
  await db.exec("reset role");
});

test("integrity constraints reject unreviewed datasets and incomplete benchmark runs", async () => {
  await db.exec("set role service_role");
  await expectPgError(db.query(`
    insert into public.bloudia_datasets
      (dataset_key, version, format, rights_status, content_sha256, row_count, storage_uri, status)
    values ('unreviewed', 'v1', 'benchmark', 'pending_review', '${digest}', 1, 's3://test/data', 'approved')
  `), "23514");
  await db.query(`
    insert into public.bloudia_datasets
      (dataset_key, version, format, rights_status, content_sha256, row_count, storage_uri, status)
    values ('valid-fixture', 'v1', 'benchmark', 'synthetic', '${digest}', 1, 's3://test/fixture', 'approved')
  `);
  const datasetId = (await db.query(`select id from public.bloudia_datasets where dataset_key = 'valid-fixture'`)).rows[0].id;
  await expectPgError(db.query(`
    insert into public.bloudia_benchmark_runs
      (run_key, dataset_id, dataset_sha256, harness_version, seed, status, expected_samples, completed_samples)
    values ('incomplete-run', '${datasetId}', '${digest}', 'test', 1, 'completed', 2, 1)
  `), "23514");
  await db.exec("reset role");
});

test("model versions and deployments cannot become stable without completed passing human approval", async () => {
  await db.exec("set role service_role");
  await db.query(`
    insert into public.bloudia_model_versions (model_id, version, source_checkpoint, status)
    values ('${modelId}', '${version}', 'upstream/test', 'candidate')
  `);
  await expectPgError(db.query(`
    update public.bloudia_model_versions set status = 'stable'
     where model_id = '${modelId}' and version = '${version}'
  `), "P0001");
  await expectPgError(db.query(`
    insert into public.bloudia_model_deployments
      (model_id, model_version, environment, state, traffic_percent)
    values ('${modelId}', '${version}', 'production', 'stable', 100)
  `), "P0001");

  const datasetId = (await db.query(`select id from public.bloudia_datasets where dataset_key = 'valid-fixture'`)).rows[0].id;
  const runId = (await db.query(`
    insert into public.bloudia_benchmark_runs
      (run_key, dataset_id, dataset_sha256, harness_version, seed, status, expected_samples, completed_samples, started_at, completed_at)
    values ('passing-run', '${datasetId}', '${digest}', 'test-harness-1', 2, 'completed', 1, 1, now(), now())
    returning id
  `)).rows[0].id;
  await db.query(`
    insert into public.bloudia_model_evaluations
      (model_id, model_version, benchmark_run_id, decision, gate_report, reviewed_by, reviewed_at)
    values ('${modelId}', '${version}', '${runId}', 'approved', '{"passed":true}'::jsonb, '${actorId}', now())
  `);
  await db.query(`update public.bloudia_model_versions set status = 'stable' where model_id = '${modelId}' and version = '${version}'`);
  await db.query(`
    insert into public.bloudia_model_deployments
      (model_id, model_version, environment, state, traffic_percent, deployed_at)
    values ('${modelId}', '${version}', 'production', 'stable', 10, now())
  `);
  assert.equal((await db.query(`select count(*)::int as count from public.bloudia_model_deployments where model_id = '${modelId}' and state = 'stable'`)).rows[0].count, 1);
  await db.exec("reset role");
});
