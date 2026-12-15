import {
  createGitHubAppJwt,
  decryptIntegrationSecret,
  encryptIntegrationSecret,
  INTEGRATION_SCOPES,
  sha256Hex,
  supabaseRequest,
} from "../_shared/integrations.ts";

type OAuthState = {
  user_id: string;
  provider: "gmail" | "github";
  return_origin: string;
  code_verifier: string | null;
};

type StoredIntegration = {
  refresh_token_ciphertext: string | null;
};

function callbackUrl(): string {
  const baseUrl = (Deno.env.get("SUPABASE_URL") || "").replace(/\/+$/, "");
  if (!baseUrl) throw new Error("SUPABASE_URL is not configured");
  return `${baseUrl}/functions/v1/bloudia-oauth-callback`;
}

function redirectToApp(origin: string, provider: string, result: "connected" | "error", reason = ""): Response {
  const target = new URL("/", origin);
  target.searchParams.set("connections", result);
  if (provider === "gmail" || provider === "github") target.searchParams.set("provider", provider);
  if (result === "error" && /^[a-z_]{1,40}$/.test(reason)) target.searchParams.set("reason", reason);
  return Response.redirect(target.toString(), 303);
}

async function consumeOAuthState(rawState: string): Promise<OAuthState | null> {
  const stateHash = await sha256Hex(rawState);
  const query = new URLSearchParams({
    state_hash: `eq.${stateHash}`,
    consumed_at: "is.null",
    expires_at: `gt.${new Date().toISOString()}`,
    select: "user_id,provider,return_origin,code_verifier",
  });
  const rows = await supabaseRequest<OAuthState[]>(`bloudia_integration_oauth_states?${query.toString()}`, {
    method: "PATCH",
    headers: { Prefer: "return=representation" },
    body: JSON.stringify({ consumed_at: new Date().toISOString() }),
  });
  if (!Array.isArray(rows) || rows.length !== 1) return null;
  const cleanupQuery = new URLSearchParams({ state_hash: `eq.${stateHash}` });
  await supabaseRequest(`bloudia_integration_oauth_states?${cleanupQuery.toString()}`, {
    method: "PATCH",
    headers: { Prefer: "return=minimal" },
    body: JSON.stringify({ code_verifier: null }),
  });
  return rows[0];
}

async function loadExistingGoogleRefreshToken(userId: string): Promise<string> {
  const query = new URLSearchParams({
    user_id: `eq.${userId}`,
    provider: "eq.gmail",
    select: "refresh_token_ciphertext",
    limit: "1",
  });
  const rows = await supabaseRequest<StoredIntegration[]>(`bloudia_user_integrations?${query.toString()}`);
  const encrypted = rows[0]?.refresh_token_ciphertext;
  return encrypted ? decryptIntegrationSecret(encrypted) : "";
}

async function saveGmailConnection(state: OAuthState, code: string): Promise<void> {
  const clientId = Deno.env.get("GOOGLE_OAUTH_CLIENT_ID")?.trim() ?? "";
  const clientSecret = Deno.env.get("GOOGLE_OAUTH_CLIENT_SECRET")?.trim() ?? "";
  if (!clientId || !clientSecret || !state.code_verifier) throw new Error("google_oauth_not_configured");

  const tokenResponse = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code,
      client_id: clientId,
      client_secret: clientSecret,
      redirect_uri: callbackUrl(),
      grant_type: "authorization_code",
      code_verifier: state.code_verifier,
    }),
  });
  const tokens = await tokenResponse.json().catch(() => null);
  if (!tokenResponse.ok || typeof tokens?.access_token !== "string") throw new Error("google_token_exchange_failed");

  const userInfoResponse = await fetch("https://openidconnect.googleapis.com/v1/userinfo", {
    headers: { Authorization: `Bearer ${tokens.access_token}` },
  });
  const userInfo = await userInfoResponse.json().catch(() => null);
  const email = typeof userInfo?.email === "string" ? userInfo.email.trim().toLowerCase() : "";
  if (!userInfoResponse.ok || !email || userInfo?.email_verified !== true) throw new Error("google_account_lookup_failed");

  const previousRefreshToken = typeof tokens.refresh_token === "string" && tokens.refresh_token
    ? ""
    : await loadExistingGoogleRefreshToken(state.user_id);
  const refreshToken = typeof tokens.refresh_token === "string" && tokens.refresh_token
    ? tokens.refresh_token
    : previousRefreshToken;
  if (!refreshToken) throw new Error("google_refresh_token_missing");

  const accessTokenCiphertext = await encryptIntegrationSecret(tokens.access_token);
  const refreshTokenCiphertext = await encryptIntegrationSecret(refreshToken);
  const expiresIn = Number(tokens.expires_in);
  const expiresAt = Number.isFinite(expiresIn) && expiresIn > 0
    ? new Date(Date.now() + expiresIn * 1000).toISOString()
    : null;
  const grantedScopes = typeof tokens.scope === "string" ? tokens.scope.split(/\s+/) : INTEGRATION_SCOPES.gmail;
  const requiredGmailScopes = INTEGRATION_SCOPES.gmail.filter((scope) => scope.includes("/auth/gmail."));
  if (!requiredGmailScopes.every((scope) => grantedScopes.includes(scope))) {
    throw new Error("google_gmail_permissions_insufficient");
  }
  const scopes = grantedScopes.filter((scope: string) => INTEGRATION_SCOPES.gmail.includes(scope));

  await supabaseRequest("bloudia_user_integrations?on_conflict=user_id%2Cprovider", {
    method: "POST",
    headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
    body: JSON.stringify({
      user_id: state.user_id,
      provider: "gmail",
      account_id: email,
      account_label: email,
      access_token_ciphertext: accessTokenCiphertext,
      refresh_token_ciphertext: refreshTokenCiphertext,
      token_expires_at: expiresAt,
      installation_id: null,
      scopes,
      updated_at: new Date().toISOString(),
    }),
  });
}

async function saveGitHubConnection(state: OAuthState, installationIdValue: string): Promise<void> {
  const appId = Deno.env.get("GITHUB_APP_ID")?.trim() ?? "";
  const privateKey = Deno.env.get("GITHUB_APP_PRIVATE_KEY")?.trim() ?? "";
  const installationId = Number(installationIdValue);
  if (!appId || !privateKey || !Number.isSafeInteger(installationId) || installationId <= 0) {
    throw new Error("github_app_not_configured");
  }

  const jwt = await createGitHubAppJwt(appId, privateKey);
  const response = await fetch(`https://api.github.com/app/installations/${installationId}`, {
    headers: {
      Accept: "application/vnd.github+json",
      Authorization: `Bearer ${jwt}`,
      "X-GitHub-Api-Version": "2022-11-28",
    },
  });
  const installation = await response.json().catch(() => null);
  const accountLogin = typeof installation?.account?.login === "string" ? installation.account.login : "";
  if (!response.ok || !accountLogin || Number(installation?.id) !== installationId || installation?.suspended_at) {
    throw new Error("github_installation_lookup_failed");
  }

  const permissions = installation?.permissions ?? {};
  if (permissions.issues !== "write" || permissions.pull_requests !== "read") {
    throw new Error("github_app_permissions_insufficient");
  }

  await supabaseRequest("bloudia_user_integrations?on_conflict=user_id%2Cprovider", {
    method: "POST",
    headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
    body: JSON.stringify({
      user_id: state.user_id,
      provider: "github",
      account_id: String(installation.account.id ?? installationId),
      account_label: accountLogin,
      access_token_ciphertext: null,
      refresh_token_ciphertext: null,
      token_expires_at: null,
      installation_id: installationId,
      scopes: INTEGRATION_SCOPES.github,
      updated_at: new Date().toISOString(),
    }),
  });
}

async function handleCallback(request: Request): Promise<Response> {
  const url = new URL(request.url);
  const rawState = url.searchParams.get("state") ?? "";
  if (rawState.length < 32 || rawState.length > 256) {
    return new Response("Não foi possível validar a solicitação. Volte ao Bloudia e tente novamente.", { status: 400 });
  }

  let state: OAuthState | null;
  try {
    state = await consumeOAuthState(rawState);
  } catch (error) {
    console.error("[bloudia-oauth-callback] Could not consume OAuth state", {
      cause: error instanceof Error ? error.name : "UnknownError",
    });
    return new Response("Não foi possível concluir a conexão. Volte ao Bloudia e tente novamente.", { status: 503 });
  }
  if (!state) return new Response("Este link expirou ou já foi usado. Volte ao Bloudia e tente novamente.", { status: 400 });

  const provider = state.provider;
  if (url.searchParams.has("error")) return redirectToApp(state.return_origin, provider, "error", "permission_denied");

  try {
    if (provider === "gmail") {
      const code = url.searchParams.get("code") ?? "";
      if (!code || code.length > 4096) throw new Error("google_code_missing");
      await saveGmailConnection(state, code);
    } else if (provider === "github") {
      const installationId = url.searchParams.get("installation_id") ?? "";
      const setupAction = url.searchParams.get("setup_action") ?? "";
      if (!installationId || !["install", "update"].includes(setupAction)) throw new Error("github_installation_missing");
      await saveGitHubConnection(state, installationId);
    } else {
      throw new Error("unsupported_provider");
    }
    return redirectToApp(state.return_origin, provider, "connected");
  } catch (error) {
    const cause = error instanceof Error ? error.message : "oauth_callback_failed";
    console.error("[bloudia-oauth-callback] Provider callback failed", {
      provider,
      cause: cause.slice(0, 100),
    });
    const reason = provider === "gmail"
      ? cause.includes("google_refresh_token_missing") ? "refresh_token_missing"
        : cause.includes("google_gmail_permissions_insufficient") ? "permissions_insufficient"
        : "connection_failed"
      : cause.includes("github_app_permissions_insufficient") ? "permissions_insufficient" : "connection_failed";
    return redirectToApp(state.return_origin, provider, "error", reason);
  }
}

Deno.serve(async (request) => {
  if (request.method !== "GET") return new Response("Use GET.", { status: 405, headers: { Allow: "GET" } });
  return await handleCallback(request);
});
