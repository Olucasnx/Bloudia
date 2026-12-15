import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const migration = await readFile(new URL("../supabase/migrations/20261210130000_add_user_app_integrations.sql", import.meta.url), "utf8");
const config = await readFile(new URL("../supabase/config.toml", import.meta.url), "utf8");

 test("app integration credential tables are private to trusted server functions", () => {
  for (const table of ["bloudia_user_integrations", "bloudia_integration_oauth_states", "bloudia_pending_agent_actions"]) {
    assert.match(migration, new RegExp(`ALTER TABLE public\\.${table} ENABLE ROW LEVEL SECURITY`, "i"));
    assert.match(migration, new RegExp(`REVOKE ALL ON TABLE public\\.${table} FROM anon, authenticated`, "i"));
    assert.match(migration, new RegExp(`GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public\\.${table} TO service_role`, "i"));
  }
  assert.match(migration, /access_token_ciphertext text/);
  assert.match(migration, /refresh_token_ciphertext text/);
  assert.match(migration, /state_hash text primary key/);
  assert.match(migration, /consumed_at timestamptz/);
  assert.match(migration, /status text not null default 'pending'/);
  assert.match(migration, /expires_at timestamptz not null/);
  assert.doesNotMatch(migration, /CREATE POLICY[\s\S]*?ON public\.bloudia_user_integrations/i);
});

test("OAuth callback is public only for one-time state validation; authenticated integration APIs require JWTs", () => {
  assert.match(config, /\[functions\.bloudia-integrations\][\s\S]*?verify_jwt = true/);
  assert.match(config, /\[functions\.bloudia-agent\][\s\S]*?verify_jwt = true/);
  assert.match(config, /\[functions\.bloudia-oauth-callback\][\s\S]*?verify_jwt = false/);
});
