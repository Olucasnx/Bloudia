import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const source = readFileSync(new URL("../supabase/functions/bloudia-api-keys/index.ts", import.meta.url), "utf8");
const config = readFileSync(new URL("../supabase/config.toml", import.meta.url), "utf8");

test("developer key management returns the secret only at creation and stores its digest", () => {
  assert.match(source, /crypto\.getRandomValues/);
  assert.match(source, /SHA-256/);
  assert.match(source, /key_hash: await sha256\(secret\)/);
  assert.match(source, /key: secret/);
  assert.match(source, /select: "id,label,key_prefix,status,rate_limit_per_minute,created_at,last_used_at,expires_at,revoked_at"/);
});

test("developer key operations are scoped to the authenticated owner", () => {
  assert.match(source, /user_id: "eq\." \+ userId/);
  assert.match(source, /status: "revoked"/);
  assert.match(source, /revoked_at/);
  assert.match(config, /\[functions\.bloudia-api-keys\]\s*verify_jwt = true/i);
});

test("permanent key deletion is authenticated, owner-scoped, and removes only the requested key", () => {
  assert.match(source, /request\.method === "DELETE" && requestUrl\.searchParams\.get\("permanent"\) === "true"/);
  assert.match(source, /method: "DELETE"/);
  assert.match(source, /id: "eq\." \+ deleteId, user_id: "eq\." \+ userId/);
  assert.match(source, /return json\(\{ deleted: true, id: deleteId \}\)/);
  assert.match(source, /permanent_key_deletion: true/);
});

test("key management JSON body is bounded by bytes before parsing", () => {
  assert.match(source, /request\.body\?\.getReader\(\)/);
  assert.match(source, /totalBytes > 2048/);
  assert.match(source, /await reader\.cancel\(\)/);
});
