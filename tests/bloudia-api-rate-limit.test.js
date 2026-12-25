import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const migration = readFileSync(new URL("../supabase/migrations/20261217130002_bloudia_api_rate_limits.sql", import.meta.url), "utf8");
const gateway = readFileSync(new URL("../supabase/functions/bloudia-api-v1/index.ts", import.meta.url), "utf8");

test("rate limit storage is private and the RPC is server-role only", () => {
  assert.match(migration, /bloudia_api_rate_windows/);
  assert.match(migration, /security invoker/i);
  assert.match(migration, /revoke all on table public\.bloudia_api_rate_windows from public, anon, authenticated/i);
  assert.match(migration, /grant execute on function public\.bloudia_consume_api_rate_limit\(uuid, integer\) to service_role/i);
});

test("rate limiting uses an atomic upsert and is enforced before Core execution", () => {
  assert.match(migration, /on conflict \(api_key_id\) do update/i);
  assert.match(gateway, /bloudia_consume_api_rate_limit/);
  assert.ok(gateway.indexOf("bloudia_consume_api_rate_limit") < gateway.indexOf("/functions/v1/bloudia-provider-chat"));
});
