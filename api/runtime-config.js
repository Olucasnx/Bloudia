import { requireRequestSupabaseEnvironment } from "../services/supabaseEnvironment.js";

function setHeader(response, name, value) {
  response.setHeader?.(name, value);
}

function sendJson(response, statusCode, payload) {
  response.statusCode = statusCode;
  setHeader(response, "Content-Type", "application/json; charset=utf-8");
  setHeader(response, "Cache-Control", "no-store, max-age=0");
  response.end?.(JSON.stringify(payload));
}

export function createRuntimeConfigHandler({ env = process.env } = {}) {
  return function runtimeConfigHandler(request, response) {
    setHeader(response, "Cache-Control", "no-store, max-age=0");
    setHeader(response, "Vary", "Host");
    if (request?.method !== "GET") {
      setHeader(response, "Allow", "GET");
      sendJson(response, 405, { error: { code: "METHOD_NOT_ALLOWED", message: "Use GET." } });
      return;
    }

    try {
      const config = requireRequestSupabaseEnvironment(env, request);
      sendJson(response, 200, config);
    } catch {
      sendJson(response, 503, {
        error: {
          code: "SUPABASE_RUNTIME_CONFIGURATION_UNAVAILABLE",
          message: "A configuração deste ambiente não está disponível.",
        },
      });
    }
  };
}

export default createRuntimeConfigHandler();
