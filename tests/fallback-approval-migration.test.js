import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const migration = readFileSync(
  new URL("../supabase/migrations/20261216175118_bloudia_one_time_fallback_approval.sql", import.meta.url),
  "utf8",
);

test("fallback approvals are private, short-lived, request-bound, and atomically single-use", () => {
  assert.match(migration, /token_hash text primary key/);
  assert.match(migration, /user_id uuid not null references auth\.users\(id\) on delete cascade/);
  assert.match(migration, /provider in \('gemini', 'groq'\)/);
  assert.match(migration, /task in \('agent', 'site'\)/);
  assert.match(migration, /request_hash text not null/);
  assert.match(migration, /expires_at timestamptz not null/);
  assert.match(migration, /consumed_at timestamptz/);
  assert.match(migration, /security invoker/i);
  assert.match(migration, /set consumed_at = now\(\)/i);
  assert.match(migration, /and consumed_at is null/i);
  assert.match(migration, /and expires_at > now\(\)/i);
  assert.match(migration, /and user_id = p_user_id/i);
  assert.match(migration, /and request_hash = p_request_hash/i);
  assert.match(migration, /and task = p_task/i);
  assert.match(migration, /alter table public\.bloudia_model_fallback_approvals enable row level security/i);
  assert.match(migration, /revoke all on table public\.bloudia_model_fallback_approvals from anon, authenticated/i);
  assert.match(migration, /grant execute on function public\.bloudia_consume_model_fallback_approval/i);
  assert.doesNotMatch(migration, /grant .* to anon|grant .* to authenticated/i);
});
