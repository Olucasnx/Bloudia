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
  const auth = request.headers.get("Authorization") ?? "";
  const token = auth.toLowerCase().startsWith("bearer ") ? auth.slice(7).trim() : "";
  const segment = token.split(".")[1];
  if (!segment) return null;
  try {
    const base64 = segment.replace(/-/g, "+").replace(/_/g, "/");
    const binary = atob(base64.padEnd(Math.ceil(base64.length / 4) * 4, "="));
    const payload = JSON.parse(new TextDecoder().decode(Uint8Array.from(binary, (c) => c.charCodeAt(0))));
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
  const text = await request.text();
  if (text.length > 2048) return null;
  try { const value = JSON.parse(text); return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null; }
  catch { return null; }
}

Deno.serve(async (request: Request) => {
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
  if (!["GET", "POST", "DELETE"].includes(request.method)) return json({ error: { code: "method_not_allowed", message: "Método não permitido." } }, 405);
  const userId = userIdFromVerifiedJwt(request);
  if (!userId) return json({ error: { code: "unauthorized", message: "Entre na sua conta do Bloudia." } }, 401);

  try {
    if (request.method === "GET") {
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

    const id = new URL(request.url).searchParams.get("id") ?? "";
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
    return json({ error: { code: "key_management_unavailable", message: "Não foi possível gerenciar as chaves agora." } }, 503);
  }
});
