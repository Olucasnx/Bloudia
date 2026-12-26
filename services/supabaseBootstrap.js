import { getRuntimeSupabaseEnvironment } from "./supabaseEnvironment.js";

function showConfigurationError() {
  const message = document.createElement("main");
  message.setAttribute("role", "alert");
  message.style.cssText = "max-width:40rem;margin:15vh auto;padding:2rem;font:16px/1.5 system-ui;color:#f4f4f5;background:#18181b;border-radius:1rem";
  const heading = document.createElement("h1");
  heading.textContent = "Bloudia indisponível neste ambiente";
  const detail = document.createElement("p");
  detail.textContent = "A configuração segura do Supabase não pôde ser validada. Tente novamente mais tarde ou contate a equipe responsável.";
  message.append(heading, detail);
  document.body.replaceChildren(message);
}

export async function bootstrapBloudia({ fetchImpl = globalThis.fetch, importApplication = () => import("../app.js?v=1") } = {}) {
  let response;
  let config;
  try {
    response = await fetchImpl("/api/runtime-config", {
      method: "GET",
      cache: "no-store",
      credentials: "same-origin",
      headers: { Accept: "application/json" },
    });
    if (!response?.ok) throw new Error("Runtime configuration unavailable");
    config = getRuntimeSupabaseEnvironment(await response.json());
  } catch {
    showConfigurationError();
    return false;
  }

  globalThis.__BLOUDIA_SUPABASE_CONFIG__ = config;
  await importApplication();
  return true;
}

if (typeof document !== "undefined") void bootstrapBloudia();
