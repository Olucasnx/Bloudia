import {
  allowedReturnOrigin,
  asIntegrationProvider,
  CORS_HEADERS,
  createGooglePkce,
  getAuthenticatedUserId,
  createGitHubAppJwt,
  decryptIntegrationSecret,
  INTEGRATION_SCOPES,
  jsonResponse,
  randomToken,
  sha256Hex,
  supabaseRequest,
} from "../_shared/integrations.ts";

type IntegrationRow = {
  provider: "gmail" | "github";
  account_id: string;
  account_label: string;
  scopes: string[];
  connected_at: string;
};

function errorResponse(code: string, message: string, status = 400): Response {
  return jsonResponse({ error: { code, message } }, status);
}

function callbackUrl(): string {
  const baseUrl = (Deno.env.get("SUPABASE_URL") || "").replace(/\/+$/, "");
  if (!baseUrl) throw new Error("SUPABASE_URL is not configured");
  return `${baseUrl}/functions/v1/bloudia-oauth-callback`;
}

function makeGoogleAuthorizationUrl(state: string, verifier: string): string {
  const clientId = Deno.env.get("GOOGLE_OAUTH_CLIENT_ID")?.trim();
  if (!clientId) throw new Error("GOOGLE_OAUTH_CLIENT_ID is not configured");
  const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  url.searchParams.set("client_id", clientId);
  url.searchParams.set("redirect_uri", callbackUrl());
  url.searchParams.set("response_type", "code");
  url.searchParams.set("scope", INTEGRATION_SCOPES.gmail.join(" "));
  url.searchParams.set("state", state);
  url.searchParams.set("code_challenge", verifier);
  url.searchParams.set("code_challenge_method", "S256");
  url.searchParams.set("access_type", "offline");
  url.searchParams.set("include_granted_scopes", "true");
  url.searchParams.set("prompt", "consent");
  return url.toString();
}

function makeGitHubInstallationUrl(state: string): string {
  const slug = Deno.env.get("GITHUB_APP_SLUG")?.trim();
  if (!slug || !/^[a-zA-Z0-9-]{1,100}$/.test(slug)) {
    throw new Error("GITHUB_APP_SLUG is not configured");
  }
  const url = new URL(`https://github.com/apps/${slug}/installations/new`);
  url.searchParams.set("state", state);
  return url.toString();
}

async function loadConnections(userId: string): Promise<IntegrationRow[]> {
  const query = new URLSearchParams({
    select: "provider,account_id,account_label,scopes,connected_at",
    user_id: `eq.${userId}`,
    order: "provider.asc",
  });
  return await supabaseRequest<IntegrationRow[]>(`bloudia_user_integrations?${query.toString()}`);
}

async function connectionStatus(userId: string): Promise<Response> {
  const rows = await loadConnections(userId);
  const connections = Object.fromEntries(["gmail", "github"].map((provider) => {
    const row = rows.find((item) => item.provider === provider);
    return [provider, row ? {
      connected: true,
      accountLabel: row.account_label,
      connectedAt: row.connected_at,
      scopes: row.scopes,
    } : { connected: false, accountLabel: "", connectedAt: "", scopes: [] }];
  }));
  return jsonResponse({ connections });
}

async function beginConnect(userId: string, provider: "gmail" | "github", originValue: unknown): Promise<Response> {
  const returnOrigin = allowedReturnOrigin(originValue);
  if (!returnOrigin) return errorResponse("UNTRUSTED_RETURN_ORIGIN", "Este endereço não está autorizado para concluir a conexão.", 400);

  const expiredStatesQuery = new URLSearchParams({ expires_at: `lt.${new Date().toISOString()}` });
  await supabaseRequest(`bloudia_integration_oauth_states?${expiredStatesQuery.toString()}`, { method: "DELETE" });

  const state = randomToken(32);
  const stateHash = await sha256Hex(state);
  const pkce = provider === "gmail" ? await createGooglePkce() : null;
  const expiresAt = new Date(Date.now() + 10 * 60 * 1000).toISOString();
  const query = new URLSearchParams({ on_conflict: "state_hash" });
  await supabaseRequest(`bloudia_integration_oauth_states?${query.toString()}`, {
    method: "POST",
    headers: { Prefer: "resolution=ignore-duplicates,return=minimal" },
    body: JSON.stringify({
      state_hash: stateHash,
      user_id: userId,
      provider,
      return_origin: returnOrigin,
      code_verifier: pkce?.verifier ?? null,
      expires_at: expiresAt,
    }),
  });

  const authorizationUrl = provider === "gmail"
    ? makeGoogleAuthorizationUrl(state, pkce?.challenge ?? "")
    : makeGitHubInstallationUrl(state);
  return jsonResponse({ authorizationUrl });
}

async function revokeGoogleToken(userId: string): Promise<void> {
  const query = new URLSearchParams({
    select: "refresh_token_ciphertext",
    user_id: `eq.${userId}`,
    provider: "eq.gmail",
    limit: "1",
  });
  const rows = await supabaseRequest<Array<{ refresh_token_ciphertext: string }>>(
    `bloudia_user_integrations?${query.toString()}`,
  );
  const ciphertext = rows[0]?.refresh_token_ciphertext;
  if (!ciphertext) return;
  const token = await decryptIntegrationSecret(ciphertext);
  try {
    await fetch(`https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(token)}`, { method: "POST" });
  } catch {
    // The local connection is still removed even if Google's revoke endpoint is temporarily unavailable.
  }
}

async function revokeGitHubInstallation(userId: string): Promise<void> {
  const query = new URLSearchParams({
    select: "installation_id",
    user_id: `eq.${userId}`,
    provider: "eq.github",
    limit: "1",
  });
  const rows = await supabaseRequest<Array<{ installation_id: number }>>(
    `bloudia_user_integrations?${query.toString()}`,
  );
  const installationId = Number(rows[0]?.installation_id);
  const appId = Deno.env.get("GITHUB_APP_ID")?.trim() ?? "";
  const privateKey = Deno.env.get("GITHUB_APP_PRIVATE_KEY")?.trim() ?? "";
  if (!Number.isSafeInteger(installationId) || installationId <= 0 || !appId || !privateKey) return;
  const jwt = await createGitHubAppJwt(appId, privateKey);
  await fetch(`https://api.github.com/app/installations/${installationId}`, {
    method: "DELETE",
    headers: {
      Accept: "application/vnd.github+json",
      Authorization: `Bearer ${jwt}`,
      "X-GitHub-Api-Version": "2022-11-28",
    },
  });
}

async function disconnect(userId: string, provider: "gmail" | "github"): Promise<Response> {
  try {
    if (provider === "gmail") await revokeGoogleToken(userId);
    else await revokeGitHubInstallation(userId);
  } catch {
    // Local unlink must remain possible if the provider or encryption secret is unavailable.
  }
  const query = new URLSearchParams({ user_id: `eq.${userId}`, provider: `eq.${provider}` });
  await supabaseRequest(`bloudia_user_integrations?${query.toString()}`, { method: "DELETE" });
  return jsonResponse({ disconnected: true, provider });
}

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS_HEADERS });
  if (request.method !== "POST") return errorResponse("METHOD_NOT_ALLOWED", "Use POST.", 405);

  const userId = getAuthenticatedUserId(request);
  if (!userId) return errorResponse("AUTH_REQUIRED", "Entre no Bloudia para conectar seus apps.", 401);

  let input: Record<string, unknown>;
  try {
    input = await request.json();
  } catch {
    return errorResponse("INVALID_REQUEST", "Não foi possível ler a solicitação.", 400);
  }
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    return errorResponse("INVALID_REQUEST", "A solicitação não é válida.", 400);
  }

  try {
    if (input.action === "status") return await connectionStatus(userId);
    const provider = asIntegrationProvider(input.provider);
    if (!provider) return errorResponse("INVALID_PROVIDER", "Este app ainda não está disponível para conexão.", 400);
    if (input.action === "connect") return await beginConnect(userId, provider, input.returnOrigin);
    if (input.action === "disconnect") return await disconnect(userId, provider);
    return errorResponse("UNKNOWN_ACTION", "A ação solicitada não foi reconhecida.", 400);
  } catch (error) {
    const safeMessage = error instanceof Error ? error.message : "integration_request_failed";
    if (/GOOGLE_OAUTH_CLIENT_ID|GITHUB_APP_SLUG/.test(safeMessage)) {
      console.error("[bloudia-integrations] Provider setup is incomplete", { code: "PROVIDER_NOT_CONFIGURED" });
      return errorResponse("PROVIDER_NOT_CONFIGURED", "Esta conexão ainda está sendo configurada.", 503);
    }
    console.error("[bloudia-integrations] Request failed", {
      cause: safeMessage.slice(0, 160),
    });
    return errorResponse("INTEGRATION_SERVICE_UNAVAILABLE", "Não foi possível acessar as conexões agora. Tente novamente.", 503);
  }
});
