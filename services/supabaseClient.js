import { getRuntimeSupabaseEnvironment } from "./supabaseEnvironment.js";

// This config contains only the public URL/key for the environment selected at build time.
const supabaseEnvironment = getRuntimeSupabaseEnvironment();
export const SUPABASE_URL = supabaseEnvironment.url;
export const SUPABASE_PUBLISHABLE_KEY = supabaseEnvironment.publishableKey;
export const SUPABASE_PROJECT_REF = supabaseEnvironment.projectRef;
export const SUPABASE_ENVIRONMENT = supabaseEnvironment.environment;
const EDGE_FUNCTION_NAME = "bloudia-ai-proxy";
const SESSION_KEY = "bloudia:supabase-session:v1";
const PKCE_VERIFIER_KEY = `${SESSION_KEY}:pkce-verifier`;
const AVATAR_BUCKET = "avatars";
const MAX_AVATAR_BYTES = 3 * 1024 * 1024;
const AVATAR_TYPES = Object.freeze({
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
});

function makeClientRequestId() {
  try {
    return globalThis.crypto.randomUUID();
  } catch {
    return `req-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  }
}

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

function authErrorMessage(payload, status) {
  const details = String(payload?.msg ?? payload?.message ?? payload?.error_description ?? "").toLowerCase();
  if (/already.*(registered|in use|exist)|email.*(already|in use|exist)/i.test(details)) {
    return "Este e-mail já está em uso. Confira o endereço e tente outro.";
  }
  if (status === 422 && /email/i.test(details)) {
    return "O Supabase não aceitou esse e-mail. Confira o endereço e tente novamente.";
  }
  if (status === 400 || status === 401) return "E-mail ou senha inválidos. Confira os dados e tente novamente.";
  if (status === 429) return "Muitas tentativas. Aguarde um pouco e tente novamente.";
  return "Não foi possível autenticar. Tente novamente.";
}

export class SupabaseClient {
  constructor() {
    this.session = null;
  }

  readStoredSession() {
    let localValue = null;
    try {
      localValue = window.localStorage.getItem(SESSION_KEY);
    } catch { /* armazenamento persistente indisponível */ }

    if (localValue) {
      try {
        const session = JSON.parse(localValue);
        if (session) return session;
      } catch { /* tenta migrar uma sessão antiga */ }
    }

    let sessionValue = null;
    try { sessionValue = window.sessionStorage.getItem(SESSION_KEY); } catch { /* armazenamento temporário indisponível */ }
    if (!sessionValue) return null;

    try {
      const session = JSON.parse(sessionValue);
      if (session) {
        try { window.localStorage.setItem(SESSION_KEY, JSON.stringify(session)); } catch { /* mantém o fallback da sessão atual */ }
      }
      try { window.sessionStorage.removeItem(SESSION_KEY); } catch { /* migração tolerante */ }
      return session;
    } catch {
      return null;
    }
  }

  storeSession(session) {
    this.session = session;
    let persisted = false;
    try {
      if (session) window.localStorage.setItem(SESSION_KEY, JSON.stringify(session));
      else window.localStorage.removeItem(SESSION_KEY);
      persisted = Boolean(session);
    } catch { /* tenta manter a sessão até o fim da navegação */ }

    try {
      if (session && !persisted) window.sessionStorage.setItem(SESSION_KEY, JSON.stringify(session));
      else window.sessionStorage.removeItem(SESSION_KEY);
    } catch { /* a sessão permanece em memória se o navegador bloquear armazenamento */ }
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

  async authRequest(path, body, accessToken = "", method = "POST") {
    let response;
    try {
      response = await fetch(`${SUPABASE_URL}/auth/v1/${path}`, {
        method,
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

  async requestAvatarUpload(file, userId) {
    const extension = AVATAR_TYPES[file?.type];
    if (!extension || Number(file?.size) > MAX_AVATAR_BYTES) {
      throw new Error("Escolha uma foto JPG, PNG ou WebP de até 3 MB.");
    }

    const token = await this.getAccessToken();
    const randomBytes = new Uint8Array(6);
    globalThis.crypto?.getRandomValues?.(randomBytes);
    const suffix = Array.from(randomBytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
    const path = `${encodeURIComponent(userId)}/${Date.now()}-${suffix}.${extension}`;
    let response;
    try {
      response = await fetch(`${SUPABASE_URL}/storage/v1/object/${AVATAR_BUCKET}/${path}`, {
        method: "POST",
        headers: {
          apikey: SUPABASE_PUBLISHABLE_KEY,
          Authorization: `Bearer ${token}`,
          "Content-Type": file.type,
          "Cache-Control": "3600",
        },
        body: file,
      });
    } catch {
      throw new Error("Não foi possível enviar a foto. Verifique sua conexão e tente novamente.");
    }

    if (!response.ok) {
      let details = {};
      try { details = await response.json(); } catch { /* resposta sem JSON */ }
      const missingBucket = response.status === 404 || /bucket.*not found/i.test(String(details.message ?? details.error ?? ""));
      throw new Error(missingBucket
        ? "O armazenamento de fotos ainda não está configurado. Aplique a migration de avatares do projeto e tente novamente."
        : "Não foi possível enviar a foto. Verifique o formato, o tamanho e tente novamente.");
    }

    const publicUrl = `${SUPABASE_URL}/storage/v1/object/public/${AVATAR_BUCKET}/${path}`;
    return { path, url: `${publicUrl}?v=${Date.now()}` };
  }

  async deleteAvatar(path, userId) {
    if (!path || !userId || !String(path).startsWith(`${userId}/`)) return;
    try {
      const token = await this.getAccessToken();
      await fetch(`${SUPABASE_URL}/storage/v1/object/${AVATAR_BUCKET}`, {
        method: "DELETE",
        headers: {
          apikey: SUPABASE_PUBLISHABLE_KEY,
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ prefixes: [path] }),
      });
    } catch {
      // Uma imagem antiga órfã não deve invalidar a atualização do perfil.
    }
  }

  async updateProfile({ displayName, email, avatarFile = null, removeAvatar = false } = {}) {
    await this.getAccessToken();
    const initialUserId = this.session?.user?.id;
    if (!initialUserId) throw sessionExpiredError();

    const cleanName = String(displayName ?? "").trim().slice(0, 80);
    const cleanEmail = String(email ?? "").trim().toLowerCase();
    if (!cleanName) throw new Error("Informe seu nome de exibição.");
    if (!cleanEmail) throw new Error("Informe um e-mail válido.");

    let uploadedAvatar = null;
    if (avatarFile) uploadedAvatar = await this.requestAvatarUpload(avatarFile, initialUserId);
    let profileUpdateAttempted = false;

    try {
      const accessToken = await this.getAccessToken();
      const session = this.session;
      const user = session?.user;
      if (!user?.id) throw sessionExpiredError();

      const metadata = { ...(user.user_metadata ?? {}) };
      const previousAvatarPath = String(metadata.avatar_path ?? "");
      const nextMetadata = {
        ...metadata,
        display_name: cleanName,
        ...(uploadedAvatar ? { avatar_url: uploadedAvatar.url, avatar_path: uploadedAvatar.path } : {}),
        ...(removeAvatar && !uploadedAvatar ? { avatar_url: null, avatar_path: null, picture: null } : {}),
      };
      const emailChanged = cleanEmail !== String(user.email ?? "").trim().toLowerCase();
      profileUpdateAttempted = true;
      const payload = await this.authRequest(
        "user",
        { data: nextMetadata, ...(emailChanged ? { email: cleanEmail } : {}) },
        accessToken,
        "PUT",
      );

      const responseUser = payload?.user ?? (payload?.id ? payload : null);
      const updatedUser = {
        ...user,
        ...(responseUser ?? {}),
        user_metadata: { ...nextMetadata, ...(responseUser?.user_metadata ?? {}) },
      };
      const updatedSession = { ...session, user: updatedUser };
      this.storeSession(updatedSession);

      const nextAvatarPath = uploadedAvatar?.path ?? (removeAvatar ? "" : previousAvatarPath);
      if (previousAvatarPath && previousAvatarPath !== nextAvatarPath) {
        await this.deleteAvatar(previousAvatarPath, user.id);
      }

      const emailChangePending = emailChanged
        && String(updatedUser.email ?? "").trim().toLowerCase() !== cleanEmail;
      return { session: updatedSession, emailChangePending };
    } catch (error) {
      // Once a profile update request has been sent, it may have succeeded even
      // if the response or later local work fails. Keep the new object rather
      // than risk deleting an avatar already referenced by saved metadata.
      if (uploadedAvatar && !profileUpdateAttempted) {
        await this.deleteAvatar(uploadedAvatar.path, initialUserId);
      }
      throw error;
    }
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

  async loadBlouState(expectedUserId = "") {
    const accessToken = await this.getAccessToken();
    if (expectedUserId && this.session?.user?.id !== expectedUserId) throw sessionExpiredError();
    const response = await fetch(`${SUPABASE_URL}/rest/v1/blou_states?select=state,revision,updated_at&limit=1`, {
      headers: {
        apikey: SUPABASE_PUBLISHABLE_KEY,
        Authorization: `Bearer ${accessToken}`,
        Accept: "application/json",
      },
    });
    if (!response.ok) {
      const error = new Error(response.status === 404
        ? "A sincronização do Blou ainda não foi habilitada neste ambiente."
        : "Não foi possível carregar a memória sincronizada do Blou.");
      error.code = response.status === 404 ? "BLOU_SCHEMA_MISSING" : "BLOU_SYNC_LOAD_FAILED";
      throw error;
    }
    const rows = await response.json();
    return Array.isArray(rows) ? rows[0] ?? null : null;
  }

  async saveBlouState(state, expectedUserId = "") {
    const accessToken = await this.getAccessToken();
    const userId = this.session?.user?.id;
    if (typeof userId !== "string" || !userId || (expectedUserId && userId !== expectedUserId)) throw sessionExpiredError();
    const serialized = JSON.stringify(state ?? {});
    if (serialized.length > 200_000) {
      const error = new Error("A memória do Blou ultrapassou o limite permitido.");
      error.code = "BLOU_STATE_TOO_LARGE";
      throw error;
    }
    const response = await fetch(`${SUPABASE_URL}/rest/v1/blou_states?on_conflict=user_id`, {
      method: "POST",
      headers: {
        apikey: SUPABASE_PUBLISHABLE_KEY,
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
        Prefer: "resolution=merge-duplicates,return=representation",
      },
      body: JSON.stringify({
        user_id: userId,
        state,
        revision: Math.max(1, Math.floor(Number(state?.revision) || 1)),
        updated_at: new Date().toISOString(),
      }),
    });
    if (!response.ok) {
      const error = new Error("Não foi possível sincronizar a memória do Blou.");
      error.code = response.status === 404 ? "BLOU_SCHEMA_MISSING" : "BLOU_SYNC_SAVE_FAILED";
      throw error;
    }
    const rows = await response.json();
    return Array.isArray(rows) ? rows[0] ?? null : null;
  }

  async deleteBlouState() {
    const accessToken = await this.getAccessToken();
    const userId = this.session?.user?.id;
    if (typeof userId !== "string" || !userId) throw sessionExpiredError();
    const response = await fetch(`${SUPABASE_URL}/rest/v1/blou_states?user_id=eq.${encodeURIComponent(userId)}`, {
      method: "DELETE",
      headers: {
        apikey: SUPABASE_PUBLISHABLE_KEY,
        Authorization: `Bearer ${accessToken}`,
      },
    });
    if (!response.ok) throw new Error("Não foi possível apagar a memória sincronizada do Blou.");
    return true;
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
        // A sessão local é removida mesmo se o endpoint de logout estiver indisponível.
      }
    }
    this.storeSession(null);
    try { window.sessionStorage.removeItem(PKCE_VERIFIER_KEY); } catch { /* armazenamento indisponível */ }
  }

  async getDailyQuota() {
    const accessToken = await this.getAccessToken();
    return fetch(`${SUPABASE_URL}/rest/v1/rpc/bloudia_get_own_daily_chat_quota_status`, {
      method: "POST",
      headers: {
        apikey: SUPABASE_PUBLISHABLE_KEY,
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
      },
      body: "{}",
    });
  }

  async invokeIntegrationFunction(payload, signal) {
    const accessToken = await this.getAccessToken();
    const requestId = makeClientRequestId();
    try {
      return await fetch(`${SUPABASE_URL}/functions/v1/${EDGE_FUNCTION_NAME}`, {
        method: "POST",
        headers: {
          apikey: SUPABASE_PUBLISHABLE_KEY,
          Authorization: `Bearer ${accessToken}`,
          "Content-Type": "application/json",
          "X-Client-Info": `bloudia-web; request-id=${requestId}`,
        },
        body: JSON.stringify({ ...payload, _route: "integrations" }),
        signal,
      });
    } catch (cause) {
      if (signal?.aborted || cause?.name === "AbortError") throw cause;
      const error = new Error("Não foi possível conectar aos apps neste momento.");
      error.code = "INTEGRATION_REQUEST_FAILED";
      error.requestId = requestId;
      throw error;
    }
  }

  async invokeAgentFunction(payload, signal) {
    const accessToken = await this.getAccessToken();
    const requestId = makeClientRequestId();
    try {
      return await fetch(`${SUPABASE_URL}/functions/v1/${EDGE_FUNCTION_NAME}`, {
        method: "POST",
        headers: {
          apikey: SUPABASE_PUBLISHABLE_KEY,
          Authorization: `Bearer ${accessToken}`,
          "Content-Type": "application/json",
          "X-Client-Info": `bloudia-web; request-id=${requestId}`,
        },
        body: JSON.stringify({ ...payload, _route: "agent" }),
        signal,
      });
    } catch (cause) {
      if (signal?.aborted || cause?.name === "AbortError") throw cause;
      const error = new Error("Não foi possível conectar ao agente neste momento.");
      error.code = "AGENT_REQUEST_FAILED";
      error.requestId = requestId;
      throw error;
    }
  }

  async manageMemory(payload, signal) {
    const response = await this.invokeAgentFunction(payload, signal);
    let result = null;
    try { result = await response.json(); } catch { /* handled below */ }
    if (!response.ok) {
      const code = typeof result?.error?.code === "string" ? result.error.code : "";
      const messages = {
        AUTH_REQUIRED: "Entre na sua conta para gerenciar a memória.",
        MEMORY_CONSENT_REQUIRED: "Ative a memória antes de salvar informações.",
        INVALID_MEMORY: "A informação não pode ser salva. Revise o texto e tente novamente.",
      };
      const error = new Error(messages[code] ?? "Não foi possível atualizar a memória do Bloudia.");
      error.code = code || "MEMORY_REQUEST_FAILED";
      throw error;
    }
    return result ?? {};
  }

  async manageApiKeys({ method = "GET", id = "", view = "", label = "", permanent = false } = {}) {
    const accessToken = await this.getAccessToken();
    const url = new URL(`${SUPABASE_URL}/functions/v1/bloudia-api-keys`);
    if (id) url.searchParams.set("id", id);
    if (view) url.searchParams.set("view", view);
    if (permanent) url.searchParams.set("permanent", "true");
    const headers = {
      apikey: SUPABASE_PUBLISHABLE_KEY,
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json",
    };
    let response;
    try {
      response = await fetch(url.toString(), {
        method,
        headers,
        ...(method === "POST" ? { body: JSON.stringify({ label }) } : {}),
      });
    } catch {
      throw new Error("Não foi possível conectar ao serviço da API. Tente novamente.");
    }
    let payload = null;
    try { payload = await response.json(); } catch { /* erro tratado abaixo */ }
    if (!response.ok) {
      const code = typeof payload?.error?.code === "string" ? payload.error.code : "";
      const message = code === "unauthorized"
        ? "Entre novamente na sua conta do Bloudia."
        : code === "invalid_label"
          ? "O nome da chave deve ter entre 1 e 64 caracteres."
          : "Não foi possível gerenciar a API agora. Tente novamente.";
      const error = new Error(message);
      error.code = code || "API_KEY_REQUEST_FAILED";
      throw error;
    }
    return payload ?? {};
  }

  async invokeFunction(payload, signal) {
    const accessToken = await this.getAccessToken();
    const requestId = makeClientRequestId();
    try {
      return await fetch(`${SUPABASE_URL}/functions/v1/${EDGE_FUNCTION_NAME}`, {
        method: "POST",
        headers: {
          apikey: SUPABASE_PUBLISHABLE_KEY,
          Authorization: `Bearer ${accessToken}`,
          "Content-Type": "application/json",
          "X-Client-Info": `bloudia-web; request-id=${requestId}`,
        },
        body: JSON.stringify(payload),
        signal,
      });
    } catch (cause) {
      if (signal?.aborted || cause?.name === "AbortError") throw cause;
      const error = new Error("edge_function_request_failed");
      error.code = "EDGE_FUNCTION_REQUEST_FAILED";
      error.requestId = requestId;
      throw error;
    }
  }

  async requestPublicModelCatalog(signal) {
    const response = await fetch(`${SUPABASE_URL}/functions/v1/bloudia-public-model-catalog`, {
      method: "GET",
      headers: { apikey: SUPABASE_PUBLISHABLE_KEY, Accept: "application/json" },
      signal,
    });
    let payload = null;
    try { payload = await response.json(); } catch { /* resposta sem JSON */ }
    if (!response.ok) {
      const error = new Error(response.status === 503
        ? "Os catálogos de modelos ainda não estão configurados neste ambiente."
        : "Não foi possível carregar o catálogo de modelos agora.");
      error.code = typeof payload?.error?.code === "string" ? payload.error.code : "MODEL_CATALOG_UNAVAILABLE";
      throw error;
    }
    return payload ?? {};
  }

  async requestBeatMedia(action, input = {}, signal) {
    const response = await this.invokeFunction({ action, ...input }, signal);
    let payload = null;
    try { payload = await response.json(); } catch { /* resposta sem JSON */ }
    if (!response.ok) {
      const code = typeof payload?.error?.code === "string" ? payload.error.code : "BEATAPI_REQUEST_FAILED";
      const message = code === "BEATAPI_CONFIGURATION_MISSING"
        ? "A área Mídia ainda não está configurada neste ambiente."
        : response.status === 402
          ? "A conta BeatAPI está sem créditos para esta solicitação."
          : response.status === 401 || response.status === 403
            ? "A chave BeatAPI não tem permissão para esta operação."
            : response.status === 429
              ? "A BeatAPI está ocupada. Tente novamente em instantes."
              : response.status === 404
                ? "O modelo ou a tarefa não está mais disponível. Atualize a lista e tente novamente."
                : response.status === 400
                  ? "Revise os parâmetros desta geração."
                  : "Não foi possível concluir a operação BeatAPI agora.";
      const error = new Error(message);
      error.code = code;
      throw error;
    }
    return payload ?? {};
  }

  async synthesizeSpeech(text, signal) {
    const response = await this.invokeFunction({
      action: "speech",
      text: String(text ?? "").trim(),
    }, signal);
    if (!response.ok) {
      let payload = null;
      try { payload = await response.json(); } catch { /* resposta sem JSON */ }
      const code = typeof payload?.error?.code === "string" ? payload.error.code : "SPEECH_GENERATION_FAILED";
      const message = code === "SPEECH_TEXT_TOO_LONG"
        ? "Esta parte da resposta ficou longa demais para a leitura por voz."
        : response.status === 429
          ? "O serviço de voz está ocupado. Tente novamente em instantes."
          : "Não foi possível gerar a voz com IA agora.";
      const error = new Error(message);
      error.code = code;
      error.requestId = typeof payload?.error?.requestId === "string" ? payload.error.requestId : "";
      throw error;
    }

    const contentType = response.headers.get("content-type")?.toLowerCase() ?? "";
    if (!contentType.startsWith("audio/wav")) {
      const error = new Error("O serviço de voz retornou um formato de áudio incompatível.");
      error.code = "SPEECH_AUDIO_INVALID";
      throw error;
    }
    const audio = await response.blob();
    if (audio.size <= 44) {
      const error = new Error("O serviço de voz retornou um áudio vazio.");
      error.code = "SPEECH_AUDIO_EMPTY";
      throw error;
    }
    return audio;
  }
}
