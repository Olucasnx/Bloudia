import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const gateway = readFileSync(new URL("../supabase/functions/bloudia-api-v1/index.ts", import.meta.url), "utf8");
const provider = readFileSync(new URL("../supabase/functions/bloudia-provider-chat/index.ts", import.meta.url), "utf8");
const config = readFileSync(new URL("../supabase/config.toml", import.meta.url), "utf8");

test("gateway validates hashed keys and exposes only the Bloudia model alias", () => {
  assert.ok(gateway.includes("bloudia_validate_api_key"));
  assert.ok(gateway.includes("SHA-256"));
  assert.ok(gateway.includes("max_tokens ainda não está disponível"));
  assert.ok(gateway.includes('type.includes("application/json")'));
  assert.ok(gateway.includes('input.model!=="bloudia"'));
  assert.ok(gateway.includes('model:"bloudia"'));
  assert.doesNotMatch(gateway, /gemini|groq|nvidia/i);
});

test("gateway signs API owner context for the existing Core adapter", () => {
  assert.ok(gateway.includes("x-bloudia-api-signature"));
  assert.ok(gateway.includes("bloudia-provider-chat"));
  assert.ok(provider.includes('crypto.subtle.verify("HMAC"'));
});

test("only the public API route disables JWT verification", () => {
  assert.ok(config.includes("[functions.bloudia-api-v1]\nverify_jwt = false"));
  assert.ok(config.includes("[functions.bloudia-provider-chat]\nverify_jwt = true"));
});
