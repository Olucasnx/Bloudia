const PRODUCTION_PROJECT_REF = "xzvuihlchawfpskumukw";
const STAGING_PROJECT_REF = "dvfuyxgvjfnxvfdhvtrh";
const ENVIRONMENT_STORAGE_KEY = "bloudia:supabase-environment:v1";

export const PRODUCTION_SUPABASE_CONFIG = Object.freeze({
  environment: "production",
  projectRef: PRODUCTION_PROJECT_REF,
  url: `https://${PRODUCTION_PROJECT_REF}.supabase.co`,
  publishableKey: "sb_publishable_FLq1NnCUGebQpKCH4kylOQ_fwQGXF2v",
});

export const STAGING_SUPABASE_CONFIG = Object.freeze({
  environment: "staging",
  projectRef: STAGING_PROJECT_REF,
  url: `https://${STAGING_PROJECT_REF}.supabase.co`,
  publishableKey: "sb_publishable_NQTL0eC0GhAuwvqkJGFslA_uuZOiTSq",
});

export function resolveSupabaseConfig({ search = "", storedEnvironment = "production" } = {}) {
  const requestedEnvironment = new URLSearchParams(search).get("supabase_env");
  const environment = requestedEnvironment ?? storedEnvironment ?? "production";
  if (environment === "production") return PRODUCTION_SUPABASE_CONFIG;
  if (environment === "staging") return STAGING_SUPABASE_CONFIG;
  throw new Error("Ambiente Supabase inválido. Use supabase_env=production ou supabase_env=staging.");
}

function loadBrowserSupabaseConfig() {
  if (typeof window === "undefined") return PRODUCTION_SUPABASE_CONFIG;

  let storedEnvironment = "production";
  try {
    storedEnvironment = window.sessionStorage.getItem(ENVIRONMENT_STORAGE_KEY) ?? "production";
  } catch {
    // Sem preferência persistida, mantém produção como padrão.
  }

  const config = resolveSupabaseConfig({
    search: window.location?.search ?? "",
    storedEnvironment,
  });
  const requestedEnvironment = new URLSearchParams(window.location?.search ?? "").get("supabase_env");
  if (requestedEnvironment) {
    try {
      window.sessionStorage.setItem(ENVIRONMENT_STORAGE_KEY, config.environment);
    } catch {
      if (config.environment === "staging") {
        throw new Error("Não foi possível guardar a seleção do Staging nesta aba. Ative o armazenamento do navegador e tente novamente.");
      }
    }
  }
  return config;
}

export const SUPABASE_CONFIG = loadBrowserSupabaseConfig();
export const SUPABASE_ENVIRONMENT = SUPABASE_CONFIG.environment;
export const SUPABASE_URL = SUPABASE_CONFIG.url;
export const SUPABASE_PUBLISHABLE_KEY = SUPABASE_CONFIG.publishableKey;
