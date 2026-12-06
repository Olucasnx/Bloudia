const SUPABASE_URL = "https://xzvuihlchawfpskumukw.supabase.co";
// Publishable keys are intended for browser use. Provider API keys stay in Edge Function secrets.
const SUPABASE_PUBLISHABLE_KEY = "sb_publishable_FLq1NnCUGebQpKCH4kylOQ_fwQGXF2v";
const EDGE_FUNCTION_NAME = "bloudia-ai";
const SESSION_KEY = "bloudia:supabase-session:v1";

function authErrorMessage(payload, status) {
  const message = payload?.msg ?? payload?.message ?? payload?.error_description ?? payload?.error;
  if (typeof message === "string" && message.trim()) return message;
  if (status === 400 || status === 401) return "E-mail ou senha inválidos. Confira os dados e tente novamente.";
  return `A autenticação falhou (HTTP ${status}). Tente novamente.`;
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
      throw new Error("Não foi possível conectar ao Supabase. Verifique sua internet e tente novamente.");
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
    if (!session) throw new Error("O Supabase não retornou uma sessão válida.");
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
    const stored = this.readStoredSession();
    if (!stored?.access_token) return null;
    this.session = stored;
    if (Number(stored.expires_at) > Date.now() + 60000) return stored;
    return this.refreshSession(stored);
  }

  async getAccessToken() {
    if (!this.session) await this.restoreSession();
    if (!this.session) throw new Error("Sua sessão expirou. Entre novamente no Bloudia.");
    if (Number(this.session.expires_at) <= Date.now() + 60000) {
      const refreshed = await this.refreshSession(this.session);
      if (!refreshed) throw new Error("Sua sessão expirou. Entre novamente no Bloudia.");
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
