import assert from "node:assert/strict";
import test from "node:test";
import { getSupabaseSessionStorageKey } from "../services/supabaseClient.js";
import {
  PRODUCTION_SUPABASE_CONFIG,
  STAGING_SUPABASE_CONFIG,
  resolveSupabaseConfig,
} from "../services/supabaseConfig.js";

test("Supabase uses production when no explicit environment is selected", () => {
  assert.equal(resolveSupabaseConfig().environment, "production");
  assert.equal(PRODUCTION_SUPABASE_CONFIG.projectRef, "xzvuihlchawfpskumukw");
});

test("an explicit staging selector uses only the staging URL and publishable key", () => {
  const config = resolveSupabaseConfig({ search: "?supabase_env=staging" });
  assert.equal(config.environment, "staging");
  assert.equal(config.projectRef, "dvfuyxgvjfnxvfdhvtrh");
  assert.equal(config.url, "https://dvfuyxgvjfnxvfdhvtrh.supabase.co");
  assert.match(config.publishableKey, /^sb_publishable_/);
  assert.notEqual(config.publishableKey, PRODUCTION_SUPABASE_CONFIG.publishableKey);
  assert.equal(config, STAGING_SUPABASE_CONFIG);
});

test("the selected environment survives an OAuth redirect through tab session storage", () => {
  assert.equal(resolveSupabaseConfig({ storedEnvironment: "staging" }).environment, "staging");
  assert.equal(resolveSupabaseConfig({ search: "?supabase_env=production", storedEnvironment: "staging" }).environment, "production");
});

test("production and staging never share browser auth session storage", () => {
  assert.equal(getSupabaseSessionStorageKey("production"), "bloudia:supabase-session:v1");
  assert.equal(getSupabaseSessionStorageKey("staging"), "bloudia:supabase-session:staging:v1");
  assert.throws(() => getSupabaseSessionStorageKey("preview"), /Ambiente Supabase inválido/);
});

test("unknown Supabase environments fail closed instead of silently using production", () => {
  assert.throws(
    () => resolveSupabaseConfig({ search: "?supabase_env=preview" }),
    /Ambiente Supabase inválido/,
  );
  assert.throws(
    () => resolveSupabaseConfig({ storedEnvironment: "preview" }),
    /Ambiente Supabase inválido/,
  );
});
