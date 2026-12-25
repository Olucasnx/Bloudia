import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const migration = readFileSync(
  new URL("../supabase/migrations/20261216100354_bloudia_persistent_memory.sql", import.meta.url),
  "utf8",
);

test("persistent memory schema is private, opt-in, and scoped to auth users", () => {
  assert.match(migration, /user_id uuid primary key references auth\.users\(id\) on delete cascade/);
  assert.match(migration, /enabled boolean not null default false/);
  assert.match(migration, /consented_at timestamptz/);
  assert.match(migration, /char_length\(content\) between 1 and 1200/);
  assert.match(migration, /alter table public\.bloudia_user_memory_settings enable row level security/i);
  assert.match(migration, /alter table public\.bloudia_user_memories enable row level security/i);
  assert.match(migration, /revoke all on table public\.bloudia_user_memories from anon, authenticated/i);
  assert.match(migration, /grant select, insert, update, delete on table public\.bloudia_user_memories to service_role/i);
  assert.doesNotMatch(migration, /grant .* to anon|grant .* to authenticated/i);
});
