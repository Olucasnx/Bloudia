import test from "node:test";
import assert from "node:assert/strict";
import {
  resolveSupabaseEnvironment,
  validateSupabaseEnvironment,
  requireRequestSupabaseEnvironment,
} from "../services/supabaseEnvironment.js";

const staging = {
  environment: "preview",
  projectRef: "dvfuyxgvjfnxvfdhvtrh",
  url: "https://dvfuyxgvjfnxvfdhvtrh.supabase.co",
  publishableKey: "sb_publishable_NQTL0eC0GhAuwvqkJGFslA_uuZOiTSq",
};

test("preview runtime identity must agree with the explicit Bloudia environment", () => {
  assert.equal(resolveSupabaseEnvironment({ VERCEL: "1", VERCEL_ENV: "preview", BLOUDIA_ENV: "preview" }), "preview");
  assert.throws(() => resolveSupabaseEnvironment({ VERCEL: "1", VERCEL_ENV: "preview", BLOUDIA_ENV: "production" }), /inválida|ausente/i);
});

test("preview Supabase config accepts staging and rejects the production project", () => {
  assert.equal(validateSupabaseEnvironment(staging).projectRef, "dvfuyxgvjfnxvfdhvtrh");
  assert.throws(() => validateSupabaseEnvironment({
    ...staging,
    projectRef: "xzvuihlchawfpskumukw",
    url: "https://xzvuihlchawfpskumukw.supabase.co",
  }), /inválida|ausente/i);
});

test("runtime config is bound to the actual non-production deployment host", () => {
  const env = {
    VERCEL: "1",
    VERCEL_ENV: "preview",
    BLOUDIA_ENV: "preview",
    SUPABASE_URL: staging.url,
    SUPABASE_PROJECT_REF: staging.projectRef,
    SUPABASE_PUBLISHABLE_KEY: staging.publishableKey,
    VERCEL_URL: "bloudia-preview.vercel.app",
  };
  const config = requireRequestSupabaseEnvironment(env, { headers: { host: "bloudia-preview.vercel.app" } });
  assert.equal(config.environment, "preview");
  assert.throws(() => requireRequestSupabaseEnvironment(env, { headers: { host: "bloudia.vercel.app" } }), /inválida|ausente/i);
});
