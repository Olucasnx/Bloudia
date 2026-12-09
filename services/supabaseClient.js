const SUPABASE_URL = "https://xzvuihlchawfpskumukw.supabase.co";
// This publishable key is for browser use; provider secrets remain server-side.
const SUPABASE_PUBLISHABLE_KEY = "sb_publishable_FLq1NnCUGebQpKCH4kylOQ_fwQGXF2v";
const EDGE_FUNCTION_NAME = "bloudia-ai";
const SESSION_KEY = "bloudia:supabase-session:v1";
const PKCE_VERIFIER_KEY = `${SESSION_KEY}:pkce-verifier`;

function base64UrlEncode(bytes) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

async function createPkcePair() {
  if (!globalThis.crypto?.getRandomValues || !globalThis.crypto?.subtle) {
    throw new Error("O login com Google exige um navegador atualizado em uma conexão segura.");
  }
  const random = globalThis.crypto.getRandomValues(new Uint8Array(32));
  const verifier = base64UrlEncode(random);
  const digest = await globalThis.crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  return { verifier, challenge: base64UrlEncode(new Uint8Array(digest)) };
}

function sessionExpiredError() {
  const error = new Error("Sua sessão expirou. Entre novamente no Bloudia.");
  error.code = "SESSION_EXPIRED";
  return error;
}

function authErrorMessage(_payload, status) {
  if (status === 400 || status === 401) return "E-mail ou senha inválidos. Confira os dados e tente novamente.";
  if (status === 429) return "Muitas tentativas. Aguarde um pouco e tente novamente.";
  return "Não foi possível autenticar. Tente novamente.";
}

export class SupabaseClient {
  constructor() {
    this.session = null;
  }

  readStoredSession() {
    try {
      const value = window.sessionStorage.getItem(SESSION_KEY);
      return value ? JSON.parse(value) : null;
    } catch {
      return null;
    }
  }

  storeSession(session) {
    this.session = session;
    try {
      if (session) window.sessionStorage.setItem(SESSION_KEY, JSON.stringify(session));
      else window.sessionStorage.removeItem(SESSION_KEY);
    } catch {
      // A sessão permanece em memória durante a navegação atual.
    }
  }

  async googleProviderEnabled() {
    try {
      const response = await fetch(`${SUPABASE_URL}/auth/v1/settings`, {
        headers: { apikey: SUPABASE_PUBLISHABLE_KEY },
      });
      if (!response.ok) return null;
      const settings = await response.json();
      return typeof settings?.external?.google === "boolean" ? settings.external.google : null;
    } catch {
      return null;
    }
  }

  async signInWithGoogle() {
    if (typeof window === "undefined" || !window.location?.origin) {
      throw new Error("Não foi possível iniciar o login com Google neste navegador.");
    }

    const providerEnabled = await this.googleProviderEnabled();
    if (providerEnabled === false) {
      throw new Error("O login com Google ainda não foi ativado nas configurações do Supabase. Ative Google em Authentication → Providers e configure o OAuth Client ID e o Client Secret.");
    }

    const { verifier, challenge } = await createPkcePair();
    try {
      window.sessionStorage.setItem(PKCE_VERIFIER_KEY, verifier);
    } catch {
      throw new Error("Não foi possível iniciar o login com Google neste navegador. Verifique as permissões de armazenamento.");
    }

    const authorizationUrl = new URL(`${SUPABASE_URL}/auth/v1/authorize`);
    authorizationUrl.searchParams.set("provider", "google");
    authorizationUrl.searchParams.set("redirect_to", window.location.origin);
    authorizationUrl.searchParams.set("code_challenge", challenge);
    authorizationUrl.searchParams.set("code_challenge_method", "s256");
    window.location.assign(authorizationUrl.toString());
  }

  clearOAuthCallback(url) {
    for (const key of ["code", "error", "error_code", "error_description", "state"]) {
      url.searchParams.delete(key);
    }
    try {
      window.history?.replaceState?.(window.history.state, "", `${url.pathname}${url.search}${url.hash}`);
    } catch {
      // A autenticação pode continuar mesmo se a URL não puder ser limpa.
    }
  }

  async completeOAuthCallback() {
    if (typeof window === "undefined" || typeof window.location?.href !== "string") return null;
    const url = new URL(window.location.href);
    const code = url.searchParams.get("code");
    const error = url.searchParams.get("error");
    const errorDescription = url.searchParams.get("error_description");
    if (!code && !error && !errorDescription) return null;

    let verifier = "";
    try { verifier = window.sessionStorage.getItem(PKCE_VERIFIER_KEY) ?? ""; } catch { /* tratamento abaixo */ }
    try { window.sessionStorage.removeItem(PKCE_VERIFIER_KEY); } catch { /* armazenamento indisponível */ }
    this.clearOAuthCallback(url);

    if (error || errorDescription) {
      throw new Error(error === "access_denied"
        ? "O acesso com Google foi cancelado."
        : "Não foi possível entrar com Google. Verifique a configuração do provedor no Supabase e tente novamente.");
    }
    if (!verifier) {
      throw new Error("Não foi possível concluir o login com Google. Tente iniciar o acesso novamente.");
    }

    let payload;
    try {
      payload = await this.authRequest("token?grant_type=pkce", { auth_code: code, code_verifier: verifier });
    } catch {
      throw new Error("Não foi possível concluir o login com Google. Tente iniciar o acesso novamente.");
    }
    const session = this.normalizeSession(payload);
    if (!session) throw new Error("O Google não retornou uma sessão válida. Tente entrar novamente.");
    this.storeSession(session);
    return session;
  }

  async authRequest(path, body, accessToken = "") {
    let response;
    try {
      response = await fetch(`${SUPABASE_URL}/auth/v1/${path}`, {
        method: "POST",
        headers: {
          apikey: SUPABASE_PUBLISHABLE_KEY,
          "Content-Type": "application/json",
          ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
        },
        body: JSON.stringify(body),
      });
    } catch {
      throw new Error("Não foi possível conectar. Verifique sua internet e tente novamente.");
    }

    let payload = {};
    try { payload = await response.json(); } catch { /* resposta sem JSON */ }
    if (!response.ok) throw new Error(authErrorMessage(payload, response.status));
    return payload;
  }

  normalizeSession(payload) {
    if (!payload?.access_token || !payload?.refresh_token) return null;
    const expiresIn = Number(payload.expires_in) || 3600;
    return {
      access_token: payload.access_token,
      refresh_token: payload.refresh_token,
      token_type: payload.token_type || "bearer",
      expires_at: Date.now() + expiresIn * 1000,
      user: payload.user ?? null,
    };
  }

  async signIn(email, password) {
    const payload = await this.authRequest("token?grant_type=password", { email, password });
    const session = this.normalizeSession(payload);
    if (!session) throw new Error("Não foi possível iniciar sua sessão. Tente novamente.");
    this.storeSession(session);
    return session;
  }

  async signUp(email, password) {
    const redirectTo = typeof window !== "undefined" ? window.location.origin : "";
    const signupPath = redirectTo ? `signup?redirect_to=${encodeURIComponent(redirectTo)}` : "signup";
    const payload = await this.authRequest(signupPath, { email, password });
    const session = this.normalizeSession(payload);
    if (session) this.storeSession(session);
    return { session, user: payload.user ?? null };
  }

  async refreshSession(session) {
    if (!session?.refresh_token) return null;
    try {
      const payload = await this.authRequest("token?grant_type=refresh_token", { refresh_token: session.refresh_token });
      const refreshed = this.normalizeSession(payload);
      if (refreshed) this.storeSession(refreshed);
      return refreshed;
    } catch {
      this.storeSession(null);
      return null;
    }
  }

  async restoreSession() {
    const oauthSession = await this.completeOAuthCallback();
    if (oauthSession) return oauthSession;

    const stored = this.readStoredSession();
    if (!stored?.access_token) return null;
    this.session = stored;
    if (Number(stored.expires_at) > Date.now() + 60000) return stored;
    return this.refreshSession(stored);
  }

  async getAccessToken() {
    if (!this.session) await this.restoreSession();
    if (!this.session) throw sessionExpiredError();
    if (Number(this.session.expires_at) <= Date.now() + 60000) {
      const refreshed = await this.refreshSession(this.session);
      if (!refreshed) throw sessionExpiredError();
    }
    return this.session.access_token;
  }

  async signOut() {
    const session = this.session ?? this.readStoredSession();
    if (session?.access_token) {
      try {
        await fetch(`${SUPABASE_URL}/auth/v1/logout`, {
          method: "POST",
          headers: {
            apikey: SUPABASE_PUBLISHABLE_KEY,
            Authorization: `Bearer ${session.access_token}`,
          },
        });
      } catch {
        // A sessão local é removida mesmo se o endpoint de logout estiver offline.
      }
    }
    this.storeSession(null);
    try { window.sessionStorage.removeItem(PKCE_VERIFIER_KEY); } catch { /* armazenamento indisponível */ }
  }

  async invokeFunction(payload, signal) {
    const accessToken = await this.getAccessToken();
    return fetch(`${SUPABASE_URL}/functions/v1/${EDGE_FUNCTION_NAME}`, {
      method: "POST",
      headers: {
        apikey: SUPABASE_PUBLISHABLE_KEY,
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(payload),
      signal,
    });
  }
}
