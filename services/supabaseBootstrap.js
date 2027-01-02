import { getRuntimeSupabaseEnvironment } from "./supabaseEnvironment.js";

function showBootstrapError({ title, detail, retry = false }) {
  const message = document.createElement("main");
  message.setAttribute("role", "alert");
  message.style.cssText = "max-width:40rem;margin:15vh auto;padding:2rem;font:16px/1.5 system-ui;color:#f4f4f5;background:#18181b;border-radius:1rem";
  const heading = document.createElement("h1");
  heading.textContent = title;
  const explanation = document.createElement("p");
  explanation.textContent = detail;
  message.append(heading, explanation);
  if (retry) {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = "Recarregar Bloudia";
    button.style.cssText = "min-height:44px;margin-top:1rem;padding:.65rem 1rem;border:0;border-radius:.65rem;background:#2563eb;color:white;font:inherit;font-weight:600;cursor:pointer";
    button.addEventListener("click", () => globalThis.location?.reload?.());
    message.append(button);
  }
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
    showBootstrapError({
      title: "Bloudia indisponível neste ambiente",
      detail: "A configuração segura do Supabase não pôde ser validada. Tente novamente mais tarde ou contate a equipe responsável.",
    });
    return false;
  }

  globalThis.__BLOUDIA_SUPABASE_CONFIG__ = config;
  try {
    await importApplication();
  } catch {
    showBootstrapError({
      title: "Não foi possível iniciar o Bloudia",
      detail: "O aplicativo encontrou uma falha ao carregar. Recarregue a página; se o problema continuar, contate a equipe responsável.",
      retry: true,
    });
    return false;
  }
  return true;
}

if (typeof document !== "undefined") void bootstrapBloudia();
