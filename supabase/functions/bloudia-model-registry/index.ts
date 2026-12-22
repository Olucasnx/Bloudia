import { BLOUDIA_EXTERNAL_MODELS, BLOUDIA_EXTERNAL_PROVIDERS } from "../_shared/bloudia-model-registry.js";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "GET, POST, PATCH, OPTIONS",
  "Access-Control-Max-Age": "86400",
};
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const MODEL_FIELDS = "id,provider_id,display_name,description,family,category,model_type,status,upstream_model_id,context_window,max_output_tokens,created_at,updated_at";
const CAPABILITIES = new Set(["chat_completions", "streaming", "tool_calling", "json_schema", "vision", "audio_input", "audio_output", "embeddings"]);
const MODEL_TYPES = new Set(["chat_completion", "embedding", "reranker", "speech", "other"]);
const CATEGORIES = new Set(["native", "connect", "adapted"]);
const INFERENCE_KEYS = new Set(["temperature", "top_p", "max_output_tokens", "stop"]);

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS, "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
  });
}
function failure(code: string, message: string, status: number) {
  return json({ error: { code, message } }, status);
}
function serviceConfig() {
  const url = (Deno.env.get("SUPABASE_URL") ?? "").replace(/\/+$/, "");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")?.trim() ?? "";
  if (!url || !serviceKey) throw new Error("registry_service_configuration_missing");
  return { url, serviceKey };
}
async function rest(path: string, init: RequestInit = {}) {
  const { url, serviceKey } = serviceConfig();
  const headers = new Headers(init.headers);
  headers.set("apikey", serviceKey);
  headers.set("Authorization", `Bearer ${serviceKey}`);
  headers.set("Accept", "application/json");
  headers.set("Content-Type", "application/json");
  headers.set("Accept-Encoding", "identity");
  return await fetch(`${url}/rest/v1/${path}`, { ...init, headers });
}
async function rpc(name: string, args: Record<string, unknown>) {
  const response = await rest(`rpc/${name}`, { method: "POST", body: JSON.stringify(args) });
  if (!response.ok) {
    const error = new Error(`registry_rpc_${name}_failed`);
    (error as Error & { status?: number }).status = response.status;
    throw error;
  }
  const value = await response.json();
  return Array.isArray(value) ? value[0] ?? null : value;
}
async function readJson(request: Request): Promise<Record<string, unknown> | null> {
  const reader = request.body?.getReader();
  if (!reader) return null;
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > 16_384) {
        await reader.cancel();
        return null;
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  try {
    const parsed = JSON.parse(new TextDecoder().decode(bytes));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed as Record<string, unknown> : null;
  } catch { return null; }
}
function bearer(request: Request) {
  const value = request.headers.get("authorization") ?? "";
  return value.toLowerCase().startsWith("bearer ") ? value.slice(7).trim() : "";
}
async function adminUserId(request: Request): Promise<string> {
  const token = bearer(request);
  if (!token) throw Object.assign(new Error("unauthorized"), { status: 401 });
  const { url } = serviceConfig();
  const publicKey = Deno.env.get("SUPABASE_ANON_KEY")?.trim()
    ?? Deno.env.get("SUPABASE_PUBLISHABLE_KEY")?.trim()
    ?? "";
  if (!publicKey) throw Object.assign(new Error("auth_verification_unavailable"), { status: 503 });
  let response: Response;
  try {
    response = await fetch(`${url}/auth/v1/user`, {
      headers: { apikey: publicKey, Authorization: `Bearer ${token}`, Accept: "application/json" },
    });
  } catch {
    throw Object.assign(new Error("auth_verification_unavailable"), { status: 503 });
  }
  if (!response.ok) throw Object.assign(new Error("unauthorized"), { status: 401 });
  const user = await response.json().catch(() => null);
  const userId = typeof user?.id === "string" ? user.id : "";
  if (!UUID.test(userId)) throw Object.assign(new Error("unauthorized"), { status: 401 });
  const configured = Deno.env.get("BLOUDIA_MODEL_REGISTRY_ADMIN_USER_IDS") ?? "";
  const admins = new Set(configured.split(/[\s,]+/).map((id) => id.trim().toLowerCase()).filter(Boolean));
  if (admins.size === 0) throw Object.assign(new Error("admin_allowlist_not_configured"), { status: 503 });
  if (!admins.has(userId.toLowerCase())) throw Object.assign(new Error("forbidden"), { status: 403 });
  return userId;
}
async function publicRouterModel() {
  const configuredProviders = new Set([...BLOUDIA_EXTERNAL_MODELS, ...BLOUDIA_EXTERNAL_PROVIDERS]
    .filter((entry) => (entry.providerId !== "claude" || Deno.env.get("CLAUDE_API_ENABLED")?.trim().toLowerCase() === "true")
      && /^[\x21-\x7E]+$/.test(Deno.env.get(entry.credentialName)?.trim() ?? ""))
    .map((entry) => entry.providerId));
  if (!configuredProviders.size) return [];
  try {
    const modelsQuery = new URLSearchParams({
      select: "id,provider_id",
      status: "eq.available",
      model_type: "eq.chat_completion",
      limit: "100",
    });
    const modelsResponse = await rest(`bloudia_models?${modelsQuery}`);
    if (!modelsResponse.ok) return [];
    const models = await modelsResponse.json();
    const cutoff = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();
    for (const model of Array.isArray(models) ? models : []) {
      if (!configuredProviders.has(model.provider_id) || typeof model.id !== "string") continue;
      const verificationQuery = new URLSearchParams({
        select: "id",
        model_id: `eq.${model.id}`,
        result: "eq.passed",
        method: "in.(provider_smoke_test,deployment_health)",
        verified_at: `gte.${cutoff}`,
        limit: "1",
      });
      const verificationResponse = await rest(`bloudia_model_verifications?${verificationQuery}`);
      if (verificationResponse.ok && (await verificationResponse.json()).length) {
        return [{ id: "bloudia", object: "model", created: 0, owned_by: "bloudia" }];
      }
    }
  } catch {
    // Public discovery fails closed if registry verification cannot be confirmed.
  }
  return [];
}
function cleanInferenceConfig(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const entries = Object.entries(value as Record<string, unknown>);
  if (entries.some(([key]) => !INFERENCE_KEYS.has(key))) return null;
  for (const [key, entry] of entries) {
    if (key === "temperature" || key === "top_p") {
      if (typeof entry !== "number" || !Number.isFinite(entry) || entry < 0 || entry > 2) return null;
    } else if (key === "max_output_tokens") {
      if (!Number.isSafeInteger(entry) || (entry as number) < 1 || (entry as number) > 65_536) return null;
    } else if (key === "stop") {
      if (!Array.isArray(entry) || entry.length > 8 || entry.some((item) => typeof item !== "string" || item.length > 128)) return null;
    }
  }
  return value as Record<string, unknown>;
}
function validateCreate(input: Record<string, unknown>): Record<string, unknown> | null {
  const id = typeof input.id === "string" ? input.id.trim() : "";
  const providerId = typeof input.provider_id === "string" ? input.provider_id : "";
  const displayName = typeof input.display_name === "string" ? input.display_name.trim() : "";
  const family = typeof input.family === "string" ? input.family.trim() : "";
  const upstreamModelId = typeof input.upstream_model_id === "string" ? input.upstream_model_id.trim() : "";
  const description = typeof input.description === "string" ? input.description : "";
  const inferenceConfig = input.inference_config === undefined ? {} : cleanInferenceConfig(input.inference_config);
  if (!/^[A-Za-z0-9][A-Za-z0-9._/-]{0,159}$/.test(id)
    || ![...BLOUDIA_EXTERNAL_MODELS, ...BLOUDIA_EXTERNAL_PROVIDERS].some((model) => model.providerId === providerId)
    || !displayName || displayName.length > 120
    || description.length > 1000
    || !family || family.length > 80
    || !CATEGORIES.has(String(input.category))
    || !MODEL_TYPES.has(String(input.model_type))
    || !upstreamModelId || upstreamModelId.length > 160
    || inferenceConfig === null
    || (input.context_window !== undefined && input.context_window !== null && (!Number.isSafeInteger(input.context_window) || (input.context_window as number) < 1 || (input.context_window as number) > 2_000_000))
    || (input.max_output_tokens !== undefined && input.max_output_tokens !== null && (!Number.isSafeInteger(input.max_output_tokens) || (input.max_output_tokens as number) < 1 || (input.max_output_tokens as number) > 65_536))) return null;
  return {
    id,
    provider_id: providerId,
    display_name: displayName,
    description,
    family,
    category: input.category,
    model_type: input.model_type,
    upstream_model_id: upstreamModelId,
    context_window: input.context_window ?? null,
    max_output_tokens: input.max_output_tokens ?? null,
    inference_config: inferenceConfig,
  };
}
function validatePatch(input: Record<string, unknown>): Record<string, unknown> | null {
  const allowed = new Set(["display_name", "description", "family", "category", "model_type", "upstream_model_id", "context_window", "max_output_tokens", "inference_config"]);
  if (!Object.keys(input).length || Object.keys(input).some((key) => !allowed.has(key))) return null;
  if (input.display_name !== undefined && (typeof input.display_name !== "string" || !input.display_name.trim() || input.display_name.trim().length > 120)) return null;
  if (input.description !== undefined && (typeof input.description !== "string" || input.description.length > 1000)) return null;
  if (input.family !== undefined && (typeof input.family !== "string" || !input.family.trim() || input.family.trim().length > 80)) return null;
  if (input.category !== undefined && !CATEGORIES.has(String(input.category))) return null;
  if (input.model_type !== undefined && !MODEL_TYPES.has(String(input.model_type))) return null;
  if (input.upstream_model_id !== undefined && (typeof input.upstream_model_id !== "string" || !input.upstream_model_id.trim() || input.upstream_model_id.length > 160)) return null;
  for (const field of ["context_window", "max_output_tokens"]) {
    const value = input[field];
    const maximum = field === "context_window" ? 2_000_000 : 65_536;
    if (value !== undefined && value !== null && (!Number.isSafeInteger(value) || (value as number) < 1 || (value as number) > maximum)) return null;
  }
  if (input.inference_config !== undefined && cleanInferenceConfig(input.inference_config) === null) return null;
  return input;
}
function mapError(error: unknown) {
  const status = Number((error as { status?: number })?.status) || 503;
  if (status === 400) return failure("invalid_registry_request", "Os dados do registro são inválidos.", 400);
  if (status === 401) return failure("unauthorized", "Entre na sua conta do Bloudia.", 401);
  if (status === 403) return failure("forbidden", "Você não tem permissão para administrar o catálogo.", 403);
  if (status === 404) return failure("not_found", "Registro não encontrado.", 404);
  if (status === 409) return failure("conflict", "O registro não pode ser ativado com as verificações atuais.", 409);
  if (status === 503) return failure("registry_unavailable", "O catálogo administrativo não está configurado ou disponível.", 503);
  return failure("registry_unavailable", "Não foi possível concluir a operação do catálogo.", 503);
}

Deno.serve(async (request: Request) => {
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
  if (!["GET", "POST", "PATCH"].includes(request.method)) return failure("method_not_allowed", "Método não permitido.", 405);
  const marker = "/bloudia-model-registry";
  const path = new URL(request.url).pathname.replace(/\/+$/, "");
  const markerIndex = path.indexOf(marker);
  const suffix = markerIndex >= 0 ? path.slice(markerIndex + marker.length) : path;
  let segments: string[];
  try { segments = suffix.split("/").filter(Boolean).map((segment) => decodeURIComponent(segment)); }
  catch { return failure("invalid_path", "Caminho inválido.", 400); }
  const isAdminRoute = segments[0] === "admin";
  let actorId = "";
  if (isAdminRoute) {
    try { actorId = await adminUserId(request); }
    catch (error) { return mapError(error); }
  }
  try {
    if (request.method === "GET" && !isAdminRoute && segments.length === 1 && segments[0] === "models") {
      return json({ object: "list", data: await publicRouterModel() });
    }
    if (request.method === "GET" && !isAdminRoute && segments.length === 2 && segments[0] === "models" && segments[1] === "bloudia") {
      const models = await publicRouterModel();
      if (!models.length) return failure("model_not_found", "Nenhum modelo está configurado para a API.", 404);
      return json(models[0]);
    }
    if (request.method === "GET" && !isAdminRoute && segments.length === 3 && segments[0] === "models" && segments[1] === "bloudia" && segments[2] === "capabilities") {
      if (!(await publicRouterModel()).length) return failure("model_not_found", "Nenhum modelo está configurado para a API.", 404);
      return json({ model_id: "bloudia", capabilities: {
        chat_completions: true,
        streaming: true,
        tool_calling: false,
        json_schema: false,
        vision: false,
        audio_input: false,
        audio_output: false,
      } });
    }
    if (!isAdminRoute && segments[0] === "models") return failure("not_found", "Modelos ou recursos de versão não encontrados.", 404);

    if (isAdminRoute && request.method === "GET" && segments.length === 2 && segments[1] === "providers") {
      const query = new URLSearchParams({ select: "id,display_name,provider_kind,integration_status,endpoint,created_at,updated_at", order: "display_name.asc" });
      const response = await rest(`bloudia_model_providers?${query}`);
      if (!response.ok) throw new Error("provider_list_failed");
      return json({ data: await response.json() });
    }
    if (isAdminRoute && request.method === "GET" && segments.length === 2 && segments[1] === "models") {
      const query = new URLSearchParams({ select: MODEL_FIELDS, order: "id.asc" });
      const response = await rest(`bloudia_models?${query}`);
      if (!response.ok) throw new Error("model_list_failed");
      return json({ data: await response.json() });
    }
    if (isAdminRoute && segments[1] === "models" && segments.length >= 3) {
      const modelId = segments[2];
      const modelQuery = new URLSearchParams({ id: `eq.${modelId}`, select: MODEL_FIELDS, limit: "1" });
      if (request.method === "GET" && segments.length === 3) {
        const response = await rest(`bloudia_models?${modelQuery}`);
        if (!response.ok) throw new Error("model_get_failed");
        const rows = await response.json();
        return Array.isArray(rows) && rows.length ? json(rows[0]) : failure("not_found", "Modelo não encontrado.", 404);
      }
      if (request.method === "GET" && segments.length === 4 && ["versions", "capabilities", "history", "verifications"].includes(segments[3])) {
        const resource = segments[3];
        const table = resource === "versions" ? "bloudia_model_versions"
          : resource === "capabilities" ? "bloudia_model_capabilities"
          : resource === "history" ? "bloudia_model_registry_history"
          : "bloudia_model_verifications";
        const fields = resource === "versions" ? "model_id,version,source_checkpoint,artifact_uri,artifact_sha256,license,provenance,status,training_run_id,created_at"
          : resource === "capabilities" ? "model_id,capability,supported,evidence,verified_at"
          : resource === "history" ? "id,model_id,actor_user_id,event_type,old_record,new_record,created_at"
          : "id,model_id,verified_by,method,result,evidence_ref,verified_at,created_at";
        const query = new URLSearchParams({ model_id: `eq.${modelId}`, select: fields, order: resource === "capabilities" ? "capability.asc" : "created_at.desc", limit: "500" });
        const exists = await rest(`bloudia_models?${modelQuery}`);
        if (!exists.ok) throw new Error("model_get_failed");
        if (!(await exists.json()).length) return failure("not_found", "Modelo não encontrado.", 404);
        const response = await rest(`${table}?${query}`);
        if (!response.ok) throw new Error("model_resource_list_failed");
        return json({ data: await response.json() });
      }
      if (request.method === "POST" && segments.length === 4 && segments[3] === "verifications") {
        const input = await readJson(request);
        const allowedMethods = new Set(["provider_smoke_test", "benchmark_gate", "deployment_health"]);
        if (!input || !allowedMethods.has(String(input.method)) || input.result !== "passed" && input.result !== "failed"
          || typeof input.evidence_ref !== "string" || !/^https:\/\//i.test(input.evidence_ref) || input.evidence_ref.length > 512) {
          return failure("invalid_verification", "Informe método, resultado e URL HTTPS da evidência.", 400);
        }
        const verified = await rpc("bloudia_registry_record_verification", {
          p_actor_user_id: actorId,
          p_model_id: modelId,
          p_method: input.method,
          p_result: input.result,
          p_evidence_ref: input.evidence_ref,
        });
        if (!verified) return failure("not_found", "Modelo não encontrado.", 404);
        return json({ data: verified }, 201);
      }
      if (request.method === "PATCH" && segments.length === 3) {
        const input = await readJson(request);
        if (!input) return failure("invalid_json", "Envie um objeto JSON válido de até 16 KB.", 400);
        if (Object.keys(input).length === 1 && typeof input.status === "string") {
          const result = await rpc("bloudia_registry_set_model_status", { p_actor_user_id: actorId, p_model_id: modelId, p_status: input.status });
          if (!result) return failure("not_found", "Modelo não encontrado.", 404);
          return json({ data: result });
        }
        const patch = validatePatch(input);
        if (!patch) return failure("invalid_model_patch", "Atualização inválida ou contém campo não permitido.", 400);
        const result = await rpc("bloudia_registry_update_model", { p_actor_user_id: actorId, p_model_id: modelId, p_patch: patch });
        return result ? json({ data: result }) : failure("not_found", "Modelo não encontrado.", 404);
      }
    }
    if (isAdminRoute && request.method === "POST" && segments.length === 2 && segments[1] === "models") {
      const input = await readJson(request);
      const model = input && validateCreate(input);
      if (!model) return failure("invalid_model", "Metadados inválidos. Novos registros começam como registered.", 400);
      const result = await rpc("bloudia_registry_create_model", { p_actor_user_id: actorId, p_model: model });
      return json({ data: result }, 201);
    }
    if (isAdminRoute) return failure("not_found", "Rota administrativa não encontrada.", 404);
    return failure("not_found", "Rota não encontrada.", 404);
  } catch (error) {
    const status = Number((error as { status?: number })?.status) || 503;
    if (status === 400) return failure("invalid_registry_operation", "A alteração viola as regras do catálogo ou contém dados inválidos.", 400);
    if (status === 404) return failure("not_found", "Registro não encontrado.", 404);
    if (status === 409) return failure("conflict", "O registro conflita com um item existente ou não pode ser ativado.", 409);
    console.error("[bloudia-model-registry] operation failed", { method: request.method, status });
    return failure("registry_unavailable", "Não foi possível concluir a operação do catálogo.", 503);
  }
});
