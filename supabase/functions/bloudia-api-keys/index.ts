const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
  "Access-Control-Max-Age": "86400",
};
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function json(payload: unknown, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { ...CORS, "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
  });
}
function userIdFromVerifiedJwt(request: Request): string | null {
  const authorization = request.headers.get("Authorization") ?? "";
  const token = authorization.toLowerCase().startsWith("bearer ") ? authorization.slice(7).trim() : "";
  const segment = token.split(".")[1];
  if (!segment) return null;
  try {
    const base64 = segment.replace(/-/g, "+").replace(/_/g, "/");
    const binary = atob(base64.padEnd(Math.ceil(base64.length / 4) * 4, "="));
    const payload = JSON.parse(new TextDecoder().decode(Uint8Array.from(binary, (character) => character.charCodeAt(0))));
    return typeof payload?.sub === "string" && UUID.test(payload.sub) ? payload.sub : null;
  } catch { return null; }
}
function config() {
  const url = (Deno.env.get("SUPABASE_URL") ?? "").replace(/\/+$/, "");
  const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")?.trim() ?? "";
  if (!url || !key) throw new Error("configuration_missing");
  return { url, key };
}
async function rest(path: string, init: RequestInit = {}) {
  const { url, key } = config();
  const headers = new Headers(init.headers);
  headers.set("apikey", key);
  headers.set("Authorization", "Bearer " + key);
  headers.set("Content-Type", "application/json");
  headers.set("Accept", "application/json");
  headers.set("Accept-Encoding", "identity");
  return await fetch(url + "/rest/v1/" + path, { ...init, headers });
}
function randomKey() {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return "bld_live_" + [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}
async function sha256(value: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}
async function readJson(request: Request) {
  const reader = request.body?.getReader();
  if (!reader) return null;
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      totalBytes += value.byteLength;
      if (totalBytes > 2048) {
        await reader.cancel();
        return null;
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  try {
    const value = JSON.parse(new TextDecoder().decode(bytes));
    return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
  } catch { return null; }
}
async function getUsage(userId: string) {
  const since = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();
  const query = new URLSearchParams({
    user_id: "eq." + userId,
    created_at: "gte." + since,
    select: "api_key_id,request_id,endpoint,status_code,input_tokens,output_tokens,total_tokens,latency_ms,created_at",
    order: "created_at.desc",
    limit: "1000",
  });
  const response = await rest("bloudia_api_usage?" + query.toString());
  if (!response.ok) throw new Error("usage_list_failed");
  const events = await response.json();
  if (!Array.isArray(events)) throw new Error("usage_list_invalid");
  const successful = events.filter((event) => event.status_code >= 200 && event.status_code < 400).length;
  const measured = events.filter((event) => Number.isInteger(event.input_tokens) && Number.isInteger(event.output_tokens) && Number.isInteger(event.total_tokens));
  const inputTokens = measured.reduce((sum, event) => sum + event.input_tokens, 0);
  const outputTokens = measured.reduce((sum, event) => sum + event.output_tokens, 0);
  const totalTokens = measured.reduce((sum, event) => sum + event.total_tokens, 0);
  const latencyTotal = events.reduce((sum, event) => sum + (Number(event.latency_ms) || 0), 0);
  return {
    period: "last_30_days",
    summary: {
      requests: events.length,
      successful_requests: successful,
      failed_requests: events.length - successful,
      average_latency_ms: events.length ? Math.round(latencyTotal / events.length) : 0,
      token_counts_measured_requests: measured.length,
      input_tokens: inputTokens,
      output_tokens: outputTokens,
      total_tokens: totalTokens,
    },
    data: events,
    truncated: events.length === 1000,
  };
}

Deno.serve(async (request: Request) => {
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
  if (!["GET", "POST", "DELETE"].includes(request.method)) return json({ error: { code: "method_not_allowed", message: "Método não permitido." } }, 405);
  const userId = userIdFromVerifiedJwt(request);
  if (!userId) return json({ error: { code: "unauthorized", message: "Entre na sua conta do Bloudia." } }, 401);

  try {
    if (request.method === "GET") {
      const url = new URL(request.url);
      if (url.searchParams.get("view") === "usage") return json(await getUsage(userId));
      if (url.searchParams.get("view") === "features") {
        return json({ features: { permanent_key_deletion: true } });
      }
      const query = new URLSearchParams({
        user_id: "eq." + userId,
        select: "id,label,key_prefix,status,rate_limit_per_minute,created_at,last_used_at,expires_at,revoked_at",
        order: "created_at.desc",
        limit: "100",
      });
      const response = await rest("bloudia_api_keys?" + query.toString());
      if (!response.ok) throw new Error("list_failed");
      return json({ data: await response.json() });
    }

    if (request.method === "POST") {
      const input = await readJson(request);
      const label = typeof input?.label === "string" ? input.label.trim() : "";
      if (!label || label.length > 64) return json({ error: { code: "invalid_label", message: "O nome da chave deve ter entre 1 e 64 caracteres." } }, 400);
      const secret = randomKey();
      const response = await rest("bloudia_api_keys?select=id,label,key_prefix,status,rate_limit_per_minute,created_at", {
        method: "POST",
        headers: { Prefer: "return=representation" },
        body: JSON.stringify({ user_id: userId, label, key_prefix: secret.slice(0, 16), key_hash: await sha256(secret), status: "active", rate_limit_per_minute: 30 }),
      });
      if (!response.ok) throw new Error("create_failed");
      const rows = await response.json();
      if (!Array.isArray(rows) || rows.length !== 1) throw new Error("create_failed");
      return json({ data: rows[0], key: secret }, 201);
    }

    const requestUrl = new URL(request.url);
    if (request.method === "DELETE" && requestUrl.searchParams.get("permanent") === "true") {
      const deleteId = requestUrl.searchParams.get("id") ?? "";
      if (!UUID.test(deleteId)) return json({ error: { code: "invalid_key_id", message: "Identificador de chave inválido." } }, 400);
      const deleteQuery = new URLSearchParams({ id: "eq." + deleteId, user_id: "eq." + userId, select: "id" });
      const deleteResponse = await rest("bloudia_api_keys?" + deleteQuery.toString(), {
        method: "DELETE",
        headers: { Prefer: "return=representation" },
      });
      if (!deleteResponse.ok) throw new Error("delete_failed");
      const deletedRows = await deleteResponse.json();
      if (!Array.isArray(deletedRows) || deletedRows.length !== 1) {
        return json({ error: { code: "key_not_found", message: "Chave não encontrada." } }, 404);
      }
      return json({ deleted: true, id: deleteId });
    }

    const id = requestUrl.searchParams.get("id") ?? "";
    if (!UUID.test(id)) return json({ error: { code: "invalid_key_id", message: "Identificador de chave inválido." } }, 400);
    const query = new URLSearchParams({ id: "eq." + id, user_id: "eq." + userId, status: "eq.active", select: "id" });
    const response = await rest("bloudia_api_keys?" + query.toString(), {
      method: "PATCH",
      headers: { Prefer: "return=representation" },
      body: JSON.stringify({ status: "revoked", revoked_at: new Date().toISOString() }),
    });
    if (!response.ok) throw new Error("revoke_failed");
    const rows = await response.json();
    if (!Array.isArray(rows) || rows.length !== 1) return json({ error: { code: "key_not_found", message: "Chave não encontrada ou já revogada." } }, 404);
    return json({ revoked: true, id });
  } catch {
    return json({ error: { code: "key_management_unavailable", message: "Não foi possível gerenciar a API agora." } }, 503);
  }
});
