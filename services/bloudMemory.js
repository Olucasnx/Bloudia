import { SUPABASE_PUBLISHABLE_KEY, SUPABASE_URL } from "./supabaseClient.js";

export class BloudMemory {
  constructor(client) { this.client = client; }

  async request(path, options = {}) {
    const token = await this.client.getAccessToken();
    const response = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
      ...options,
      headers: {
        apikey: SUPABASE_PUBLISHABLE_KEY,
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
        Prefer: options.prefer ?? "return=representation",
        ...options.headers,
      },
    });
    let payload = null;
    try { payload = await response.json(); } catch {}
    if (!response.ok) {
      const error = new Error(response.status === 404
        ? "A memória do Bloud ainda não foi instalada neste ambiente."
        : "Não foi possível sincronizar a memória do Bloud.");
      error.code = response.status === 404 ? "BLOUD_MEMORY_NOT_INSTALLED" : "BLOUD_MEMORY_REQUEST_FAILED";
      throw error;
    }
    return payload;
  }

  async load(userId) {
    const [settings, memories] = await Promise.all([
      this.request(`bloud_companion_settings?select=learning_enabled&user_id=eq.${encodeURIComponent(userId)}&limit=1`, { prefer: "return=representation" }),
      this.request(`bloud_companion_memories?select=id,content,created_at&user_id=eq.${encodeURIComponent(userId)}&order=created_at.desc&limit=60`, { prefer: "return=representation" }),
    ]);
    return { enabled: settings?.[0]?.learning_enabled === true, facts: Array.isArray(memories) ? memories : [] };
  }

  async setLearning(userId, enabled) {
    return this.request("bloud_companion_settings?on_conflict=user_id", {
      method: "POST",
      body: JSON.stringify({ user_id: userId, learning_enabled: Boolean(enabled), updated_at: new Date().toISOString() }),
      prefer: "resolution=merge-duplicates,return=representation",
    });
  }

  async add(userId, content) {
    return this.request("bloud_companion_memories?on_conflict=user_id,content", {
      method: "POST",
      body: JSON.stringify({ user_id: userId, content }),
      prefer: "resolution=ignore-duplicates,return=representation",
    });
  }

  async remove(userId, content) {
    return this.request(`bloud_companion_memories?user_id=eq.${encodeURIComponent(userId)}&content=eq.${encodeURIComponent(content)}`, {
      method: "DELETE", prefer: "return=minimal",
    });
  }

  async clear(userId) {
    return this.request(`bloud_companion_memories?user_id=eq.${encodeURIComponent(userId)}`, {
      method: "DELETE", prefer: "return=minimal",
    });
  }
}
