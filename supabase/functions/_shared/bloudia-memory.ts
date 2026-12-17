import { buildMemoryContext } from "./bloudia-core.js";
import { supabaseRequest } from "./integrations.ts";

/**
 * Load only opt-in, active memories for the verified user. Storage failures are
 * fail-closed: memory is optional and must never block the current request.
 */
export async function loadPersistentMemoryContext(
  userId: string,
  maxChars = 6000,
): Promise<Array<{ category: string; content: string }>> {
  try {
    const filter = `user_id=eq.${encodeURIComponent(userId)}`;
    const settings = await supabaseRequest<Array<{ enabled: boolean }>>(
      `bloudia_user_memory_settings?select=enabled&${filter}&limit=1`,
    );
    if (!Array.isArray(settings) || settings[0]?.enabled !== true) return [];
    const rows = await supabaseRequest<Array<Record<string, unknown>>>(
      `bloudia_user_memories?select=user_id,category,content,consented_at,status&${filter}&status=eq.active&order=created_at.desc&limit=50`,
    );
    const records = (Array.isArray(rows) ? rows : []).map((row) => ({
      ...row,
      consented: typeof row.consented_at === "string" && row.consented_at.length > 0,
    }));
    return buildMemoryContext(records, userId, maxChars);
  } catch {
    return [];
  }
}
