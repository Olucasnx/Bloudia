export const TEST_SUPABASE_PROJECT_REF = "abcdefghijklmnopqrst";
export const TEST_SUPABASE_URL = `https://${TEST_SUPABASE_PROJECT_REF}.supabase.co`;
export const TEST_SUPABASE_PUBLISHABLE_KEY = "sb_publishable_test_key_for_unit_tests";

export function installRuntimeSupabaseConfig() {
  globalThis.__BLOUDIA_SUPABASE_CONFIG__ = {
    environment: "development",
    projectRef: TEST_SUPABASE_PROJECT_REF,
    url: TEST_SUPABASE_URL,
    publishableKey: TEST_SUPABASE_PUBLISHABLE_KEY,
  };
}

export function installNodeSupabaseConfig() {
  process.env.VERCEL = "1";
  process.env.VERCEL_ENV = "preview";
  process.env.VERCEL_URL = "bloudia-git-test.vercel.app";
  process.env.VERCEL_PROJECT_PRODUCTION_URL = "bloudia.vercel.app";
  process.env.SUPABASE_PROJECT_REF = TEST_SUPABASE_PROJECT_REF;
  process.env.SUPABASE_URL = TEST_SUPABASE_URL;
  process.env.SUPABASE_PUBLISHABLE_KEY = TEST_SUPABASE_PUBLISHABLE_KEY;
  delete process.env.SUPABASE_ANON_KEY;
  delete process.env.BLOUDIA_ENV;
}
