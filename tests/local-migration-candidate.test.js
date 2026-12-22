import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";

const migrations = path.resolve("supabase/migrations");
const readMigration = (name) => readFile(path.join(migrations, name), "utf8");

async function closeAfter(db, t) {
  t.after(() => db.close());
  return db;
}

test("API usage endpoint migration accepts chat and model reads, rejects other endpoints, and reruns safely", async (t) => {
  const db = await closeAfter(new PGlite(), t);
  await db.exec(`
    CREATE TABLE public.bloudia_api_usage (
      endpoint text NOT NULL CONSTRAINT bloudia_api_usage_endpoint_check
        CHECK (endpoint IN ('/v1/chat/completions'))
    );
  `);
  const sql = await readMigration("20261218150000_bloudia_api_models_usage_endpoint.sql");
  await db.exec(sql);
  await db.exec(sql);
  await db.query("INSERT INTO public.bloudia_api_usage(endpoint) VALUES ($1), ($2)", ["/v1/chat/completions", "/v1/models"]);
  await assert.rejects(
    db.query("INSERT INTO public.bloudia_api_usage(endpoint) VALUES ($1)", ["/v1/unknown"]),
    /check constraint/i,
  );
  const constraint = await db.query(`
    SELECT pg_get_constraintdef(oid) AS definition
    FROM pg_constraint
    WHERE conrelid = 'public.bloudia_api_usage'::regclass
      AND conname = 'bloudia_api_usage_endpoint_check'
  `);
  assert.match(constraint.rows[0].definition, /\/v1\/models/);
  assert.match(constraint.rows[0].definition, /\/v1\/chat\/completions/);
});

test("Claude registry migration reruns without re-enabling an operator-disabled model", async (t) => {
  const db = await closeAfter(new PGlite(), t);
  await db.exec("CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;");
  await db.exec(await readMigration("20261218120000_bloudia_model_registry.sql"));
  const claudeMigration = await readMigration("20261218160000_bloudia_claude_provider_registry.sql");
  await db.exec(claudeMigration);
  await db.exec(`
    UPDATE public.bloudia_models SET status = 'disabled'
    WHERE id = 'anthropic/claude-sonnet-4-5';
    UPDATE public.bloudia_model_providers SET integration_status = 'disabled'
    WHERE id = 'claude';
  `);
  await db.exec(claudeMigration);
  const result = await db.query(`
    SELECT model.status, provider.integration_status
    FROM public.bloudia_models AS model
    JOIN public.bloudia_model_providers AS provider ON provider.id = model.provider_id
    WHERE model.id = 'anthropic/claude-sonnet-4-5'
  `);
  assert.deepEqual(result.rows[0], { status: "disabled", integration_status: "disabled" });
  const capabilityCount = await db.query(`
    SELECT count(*)::int AS count FROM public.bloudia_model_capabilities
    WHERE model_id = 'anthropic/claude-sonnet-4-5'
  `);
  assert.equal(capabilityCount.rows[0].count, 2);
});

test("Claude quotas migration remains disabled and safely reruns", async (t) => {
  const db = await closeAfter(new PGlite(), t);
  await db.exec(`
    CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
    CREATE SCHEMA auth;
    CREATE FUNCTION auth.role() RETURNS text LANGUAGE sql STABLE
      AS $$ SELECT coalesce(current_setting('request.jwt.claim.role', true), '') $$;
  `);
  const sql = await readMigration("20261218170000_bloudia_claude_usage_quotas.sql");
  await db.exec(sql);
  await db.exec(sql);
  const policy = await db.query(`
    SELECT enabled, window_seconds, max_requests_per_window, max_tokens_per_window,
      max_concurrent_requests, max_output_tokens_per_request, reservation_lease_seconds
    FROM public.bloudia_claude_usage_policies WHERE provider_id = 'claude'
  `);
  assert.deepEqual(policy.rows[0], {
    enabled: false,
    window_seconds: null,
    max_requests_per_window: null,
    max_tokens_per_window: null,
    max_concurrent_requests: null,
    max_output_tokens_per_request: null,
    reservation_lease_seconds: null,
  });
  const grants = await db.query(`
    SELECT has_function_privilege('anon', 'public.bloudia_reserve_claude_usage(uuid,text,bigint,integer)', 'EXECUTE') AS anon_can_reserve,
      has_function_privilege('authenticated', 'public.bloudia_settle_claude_usage(uuid,text,boolean,bigint,bigint)', 'EXECUTE') AS authenticated_can_settle,
      has_function_privilege('service_role', 'public.bloudia_reserve_claude_usage(uuid,text,bigint,integer)', 'EXECUTE') AS service_role_can_reserve
  `);
  assert.deepEqual(grants.rows[0], {
    anon_can_reserve: false,
    authenticated_can_settle: false,
    service_role_can_reserve: true,
  });
});
