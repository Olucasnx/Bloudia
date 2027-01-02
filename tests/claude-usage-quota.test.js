import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";

const migrationPath = path.resolve("supabase/migrations/20261218170000_bloudia_claude_usage_quotas.sql");
const migrationSql = await readFile(migrationPath, "utf8");
const userA = "6f9619ff-8b86-4d11-b42d-00c04fc964ff";
const userB = "5b2c64c0-4137-4df3-8bea-90f0caed0a08";
const testPolicy = {
  window_seconds: 3600,
  max_requests_per_window: 10,
  max_tokens_per_window: 250,
  max_concurrent_requests: 1,
  max_output_tokens_per_request: 100,
  reservation_lease_seconds: 60,
};

async function fixture(t, overrides = {}) {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec(`
    CREATE ROLE anon;
    CREATE ROLE authenticated;
    CREATE ROLE service_role;
    CREATE SCHEMA auth;
    CREATE FUNCTION auth.role() RETURNS text LANGUAGE sql STABLE
      AS $$ SELECT coalesce(current_setting('request.jwt.claim.role', true), '') $$;
  `);
  await db.exec(migrationSql);
  const policy = { ...testPolicy, ...overrides };
  await db.query(`UPDATE public.bloudia_claude_usage_policies SET
    enabled = true, window_seconds = $1, max_requests_per_window = $2,
    max_tokens_per_window = $3, max_concurrent_requests = $4,
    max_output_tokens_per_request = $5, reservation_lease_seconds = $6
    WHERE provider_id = 'claude'`, [
    policy.window_seconds, policy.max_requests_per_window, policy.max_tokens_per_window,
    policy.max_concurrent_requests, policy.max_output_tokens_per_request, policy.reservation_lease_seconds,
  ]);
  await db.exec("SET request.jwt.claim.role = 'service_role'");
  return {
    db,
    async reserve(userId, requestId, inputTokens = 100, outputTokens = 100) {
      const result = await db.query(
        "SELECT public.bloudia_reserve_claude_usage($1::uuid, $2::text, $3::bigint, $4::integer) AS value",
        [userId, requestId, inputTokens, outputTokens],
      );
      return result.rows[0].value;
    },
    async settle(userId, requestId, success, inputTokens, outputTokens) {
      const result = await db.query(
        "SELECT public.bloudia_settle_claude_usage($1::uuid, $2::text, $3::boolean, $4::bigint, $5::bigint) AS value",
        [userId, requestId, success, inputTokens, outputTokens],
      );
      return result.rows[0].value;
    },
  };
}

test("Claude usage migration is disabled and has no price or quota defaults", async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
      CREATE SCHEMA auth;
      CREATE FUNCTION auth.role() RETURNS text LANGUAGE sql STABLE
        AS $$ SELECT coalesce(current_setting('request.jwt.claim.role', true), '') $$;
    `);
    await db.exec(migrationSql);
    const result = await db.query("SELECT enabled, max_tokens_per_window, max_requests_per_window FROM public.bloudia_claude_usage_policies WHERE provider_id='claude'");
    assert.deepEqual(result.rows[0], { enabled: false, max_tokens_per_window: null, max_requests_per_window: null });
    assert.doesNotMatch(migrationSql, /\b(price|cost_usd|dollar|cents)\b/i);
  } finally { await db.close(); }
});

test("atomic reservations enforce per-user token budgets and idempotent settlement", async (t) => {
  const { db, reserve, settle } = await fixture(t, { max_requests_per_window: 10, max_tokens_per_window: 500 });
  const first = await reserve(userA, "request-A1", 100, 1000);
  assert.equal(first.allowed, true);
  assert.equal(first.input_tokens_reserved, 100);
  assert.equal(first.output_tokens_reserved, 100, "database clamps to the administrator's output cap");
  assert.equal((await reserve(userA, "request-A1", 100, 100)).reason, "duplicate_request");

  const completed = await settle(userA, "request-A1", true, 75, 42);
  assert.deepEqual(completed, { settled: true, status: "completed" });
  assert.equal((await settle(userA, "request-A1", true, 75, 42)).duplicate, true);
  const next = await reserve(userA, "request-A2", 200, 100);
  assert.equal(next.allowed, true, "actual usage releases only the unused reservation");
  await settle(userA, "request-A2", true, 200, 100);
  assert.equal((await reserve(userA, "request-A3", 200, 100)).reason, "token_budget_exceeded");

  assert.equal((await reserve(userB, "request-B1", 100, 100)).allowed, true, "user budgets are isolated");
  const rows = await db.query("SELECT count(*)::int AS count FROM public.bloudia_claude_usage_reservations WHERE user_id=$1::uuid", [userA]);
  assert.equal(rows.rows[0].count, 2);
});

test("concurrent reservations serialize per authenticated user and enforce in-flight limits", async (t) => {
  const { reserve } = await fixture(t, { max_concurrent_requests: 1, max_tokens_per_window: 1000 });
  const attempts = await Promise.all(Array.from({ length: 8 }, (_, index) => reserve(userA, `parallel-${index}`, 10, 10)));
  assert.equal(attempts.filter((item) => item.allowed).length, 1);
  assert.equal(attempts.filter((item) => item.reason === "concurrency_limit").length, 7);
  assert.equal((await reserve(userB, "parallel-other-user", 10, 10)).allowed, true);
});

test("uncertain failures consume the full reservation and duplicate IDs cannot retry for free", async (t) => {
  const { reserve, settle } = await fixture(t, { max_tokens_per_window: 250, max_requests_per_window: 4 });
  assert.equal((await reserve(userA, "uncertain-1", 100, 100)).allowed, true);
  assert.deepEqual(await settle(userA, "uncertain-1", false, 0, 0), { settled: true, status: "failed", charged_reserved_tokens: true });
  assert.equal((await reserve(userA, "uncertain-2", 50, 100)).reason, "token_budget_exceeded");
  assert.equal((await reserve(userA, "uncertain-1", 1, 1)).reason, "duplicate_request");
});

test("reported usage above the reservation is charged upward instead of bypassing quota", async (t) => {
  const { db, reserve, settle } = await fixture(t, { max_tokens_per_window: 250 });
  assert.equal((await reserve(userA, "usage-overrun", 100, 100)).allowed, true);
  const result = await settle(userA, "usage-overrun", true, 150, 120);
  assert.deepEqual(result, { settled: true, status: "failed", charged_reserved_tokens: true });
  const row = await db.query("SELECT reserved_input_tokens, reserved_output_tokens FROM public.bloudia_claude_usage_reservations WHERE request_id='usage-overrun'");
  assert.equal(Number(row.rows[0].reserved_input_tokens), 150);
  assert.equal(row.rows[0].reserved_output_tokens, 120);
  assert.equal((await reserve(userA, "after-overrun", 0, 100)).reason, "token_budget_exceeded");
});

test("a lost settle response leaves the reservation charged and a late retry cannot charge twice", async (t) => {
  const { db, reserve, settle } = await fixture(t, { max_tokens_per_window: 250, max_requests_per_window: 5 });
  assert.equal((await reserve(userA, "lost-settle", 100, 100)).allowed, true);
  // Simulate an unavailable settle RPC: leave the reservation untouched until its lease expires.
  await db.exec("UPDATE public.bloudia_claude_usage_reservations SET lease_expires_at = clock_timestamp() - interval '1 second' WHERE request_id='lost-settle'");
  assert.equal((await reserve(userA, "after-lost-settle", 50, 100)).reason, "token_budget_exceeded");
  assert.deepEqual(await settle(userA, "lost-settle", true, 50, 20), {
    settled: true, duplicate: true, status: "failed",
  });
  const row = await db.query("SELECT status, reserved_input_tokens, reserved_output_tokens FROM public.bloudia_claude_usage_reservations WHERE request_id='lost-settle'");
  assert.equal(row.rows[0].status, "failed");
  assert.equal(Number(row.rows[0].reserved_input_tokens), 100);
  assert.equal(row.rows[0].reserved_output_tokens, 100);
});

test("expired reservations free a concurrency slot but retain the full reserved budget", async (t) => {
  const { db, reserve } = await fixture(t, { max_tokens_per_window: 250, max_requests_per_window: 5 });
  assert.equal((await reserve(userA, "abandoned-1", 100, 100)).allowed, true);
  await db.exec("UPDATE public.bloudia_claude_usage_reservations SET lease_expires_at = clock_timestamp() - interval '1 second' WHERE request_id='abandoned-1'");
  assert.equal((await reserve(userA, "after-expiry", 50, 100)).reason, "token_budget_exceeded");
  const status = await db.query("SELECT status FROM public.bloudia_claude_usage_reservations WHERE request_id='abandoned-1'");
  assert.equal(status.rows[0].status, "failed");
});

test("request quotas count failed attempts and authenticated users cannot alter policy", async (t) => {
  const { db, reserve, settle } = await fixture(t, { max_requests_per_window: 1, max_tokens_per_window: 1000 });
  assert.equal((await reserve(userA, "one-request", 10, 10)).allowed, true);
  await settle(userA, "one-request", false, 0, 0);
  assert.equal((await reserve(userA, "second-request", 10, 10)).reason, "request_limit");
  await db.exec("RESET ROLE; SET ROLE authenticated");
  await assert.rejects(db.exec("UPDATE public.bloudia_claude_usage_policies SET max_tokens_per_window=999999 WHERE provider_id='claude'"));
});
