export const MAIN_SUPABASE_PROJECT_REF = "xzvuihlchawfpskumukw";
const VALID_ENVIRONMENTS = new Set(["development", "preview", "production"]);
const CONFIG_KEYS = new Set(["environment", "projectRef", "url", "publishableKey"]);

function configurationError(code) {
  const error = new Error("A configuração Supabase deste ambiente é inválida ou está ausente.");
  error.name = "SupabaseEnvironmentConfigError";
  error.code = code;
  return error;
}

export function resolveSupabaseEnvironment(env = {}) {
  const vercelEnvironment = typeof env.VERCEL_ENV === "string" ? env.VERCEL_ENV.trim() : "";
  const explicitEnvironment = typeof env.BLOUDIA_ENV === "string" ? env.BLOUDIA_ENV.trim() : "";
  const vercelRuntime = env.VERCEL === "1";

  if (vercelEnvironment && !vercelRuntime) throw configurationError("SUPABASE_VERCEL_IDENTITY_INVALID");
  if (!vercelEnvironment && (vercelRuntime || explicitEnvironment === "preview" || explicitEnvironment === "production")) {
    throw configurationError("SUPABASE_VERCEL_ENV_REQUIRED");
  }
  if (vercelEnvironment && explicitEnvironment && vercelEnvironment !== explicitEnvironment) {
    throw configurationError("SUPABASE_ENVIRONMENT_MISMATCH");
  }
  const environment = vercelEnvironment || explicitEnvironment || "development";
  if (!VALID_ENVIRONMENTS.has(environment)) throw configurationError("SUPABASE_ENVIRONMENT_INVALID");
  return environment;
}

function roleFromJwt(value) {
  const parts = value.split(".");
  if (parts.length !== 3 || !parts[1]) return null;
  try {
    const encoded = parts[1].replace(/-/g, "+").replace(/_/g, "/");
    const binary = atob(encoded.padEnd(Math.ceil(encoded.length / 4) * 4, "="));
    const payload = JSON.parse(new TextDecoder().decode(Uint8Array.from(binary, (character) => character.charCodeAt(0))));
    return typeof payload?.role === "string" ? payload.role : null;
  } catch {
    return null;
  }
}

function isPublicSupabaseKey(value) {
  if (typeof value !== "string" || value.length < 16 || value.length > 4096 || !/^[\x21-\x7E]+$/.test(value)) return false;
  if (/^(?:sb_secret_|service_role)/i.test(value)) return false;
  if (/^sb_publishable_[A-Za-z0-9_-]{8,}$/.test(value)) return true;
  return roleFromJwt(value) === "anon";
}

function normalizeSupabaseUrl(value, projectRef, environment) {
  if (typeof value !== "string" || !value.trim()) throw configurationError("SUPABASE_URL_REQUIRED");
  let url;
  try { url = new URL(value); } catch { throw configurationError("SUPABASE_URL_INVALID"); }
  if (url.username || url.password || url.search || url.hash || (url.pathname !== "" && url.pathname !== "/")) {
    throw configurationError("SUPABASE_URL_INVALID");
  }

  const localHost = ["localhost", "127.0.0.1"].includes(url.hostname.toLowerCase());
  if (localHost) {
    if (environment !== "development" || url.protocol !== "http:" || url.port !== "54321" || projectRef !== "local") {
      throw configurationError("SUPABASE_LOCAL_URL_NOT_ALLOWED");
    }
    return { url: url.origin, projectRef: "local" };
  }

  if (url.protocol !== "https:" || url.port || !/^[a-z0-9]{20}$/.test(projectRef)
    || url.hostname.toLowerCase() !== `${projectRef}.supabase.co`) {
    throw configurationError("SUPABASE_PROJECT_REF_MISMATCH");
  }
  return { url: url.origin, projectRef };
}

export function validateSupabaseEnvironment(config, { allowProduction = true } = {}) {
  if (!config || typeof config !== "object" || Array.isArray(config)) throw configurationError("SUPABASE_CONFIG_REQUIRED");
  if (Object.keys(config).some((key) => !CONFIG_KEYS.has(key))) throw configurationError("SUPABASE_CONFIG_FIELDS_INVALID");
  const environment = config.environment;
  if (!VALID_ENVIRONMENTS.has(environment) || (!allowProduction && environment === "production")) {
    throw configurationError("SUPABASE_ENVIRONMENT_INVALID");
  }
  const projectRef = typeof config.projectRef === "string" ? config.projectRef.trim().toLowerCase() : "";
  const { url, projectRef: normalizedRef } = normalizeSupabaseUrl(config.url, projectRef, environment);
  const publishableKey = config.publishableKey;
  if (!isPublicSupabaseKey(publishableKey)) throw configurationError("SUPABASE_PUBLIC_KEY_INVALID");

  if (environment === "production" && normalizedRef !== MAIN_SUPABASE_PROJECT_REF) {
    throw configurationError("SUPABASE_PRODUCTION_REF_MISMATCH");
  }
  if (environment !== "production" && normalizedRef === MAIN_SUPABASE_PROJECT_REF) {
    throw configurationError("SUPABASE_NON_PRODUCTION_POINTS_TO_PRODUCTION");
  }
  return Object.freeze({ environment, projectRef: normalizedRef, url, publishableKey });
}

export function requireSupabaseEnvironment(env = {}, options = {}) {
  const environment = resolveSupabaseEnvironment(env);
  const publishableKey = typeof env.SUPABASE_PUBLISHABLE_KEY === "string" ? env.SUPABASE_PUBLISHABLE_KEY.trim() : "";
  const anonKey = typeof env.SUPABASE_ANON_KEY === "string" ? env.SUPABASE_ANON_KEY.trim() : "";
  if (publishableKey && anonKey && publishableKey !== anonKey) {
    throw configurationError("SUPABASE_PUBLIC_KEYS_CONFLICT");
  }
  return validateSupabaseEnvironment({
    environment,
    projectRef: env.SUPABASE_PROJECT_REF,
    url: env.SUPABASE_URL,
    publishableKey: publishableKey || anonKey,
  }, options);
}

export function getRuntimeSupabaseEnvironment(runtimeConfig = globalThis.__BLOUDIA_SUPABASE_CONFIG__) {
  if (!runtimeConfig) throw configurationError("SUPABASE_RUNTIME_CONFIG_REQUIRED");
  return validateSupabaseEnvironment(runtimeConfig);
}

function hostName(value) {
  if (typeof value !== "string" || !value.trim() || /[\s/@]/.test(value)) return "";
  if (value.trim() === "::1") return "::1";
  try {
    const hostname = new URL(`https://${value.trim()}`).hostname.toLowerCase();
    return hostname.startsWith("[") && hostname.endsWith("]") ? hostname.slice(1, -1) : hostname;
  } catch { return ""; }
}

function requestHost(request) {
  const headers = request?.headers;
  const value = typeof headers?.get === "function"
    ? headers.get("host")
    : headers?.host ?? headers?.Host ?? "";
  return hostName(typeof value === "string" ? value : "");
}

function commaSeparatedHosts(value) {
  return typeof value === "string"
    ? value.split(",").map(hostName).filter(Boolean)
    : [];
}

/**
 * Validate both the Supabase target and the actual HTTP host serving this request.
 * Static build metadata is deliberately not accepted as deployment identity.
 */
export function requireRequestSupabaseEnvironment(env = {}, request) {
  const config = requireSupabaseEnvironment(env);
  const host = requestHost(request);
  if (!host) throw configurationError("SUPABASE_DEPLOYMENT_HOST_REQUIRED");

  const productionHosts = new Set([
    "bloudia.vercel.app",
    ...commaSeparatedHosts(env.VERCEL_PROJECT_PRODUCTION_URL),
    ...commaSeparatedHosts(env.BLOUDIA_PRODUCTION_HOSTS),
  ]);
  const deploymentHosts = new Set([
    ...commaSeparatedHosts(env.VERCEL_URL),
    ...commaSeparatedHosts(env.VERCEL_BRANCH_URL),
  ]);
  const localHosts = new Set(["localhost", "127.0.0.1", "::1"]);
  const allowed = config.environment === "production"
    ? productionHosts.has(host)
    : config.environment === "preview"
      ? deploymentHosts.has(host) && !productionHosts.has(host)
      : localHosts.has(host);

  if (!allowed) throw configurationError("SUPABASE_DEPLOYMENT_HOST_MISMATCH");
  return config;
}
