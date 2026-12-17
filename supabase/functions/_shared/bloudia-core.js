/**
 * Bloudia Core — provider-independent routing and persistent-memory policies.
 *
 * This module is deliberately side-effect free. Provider calls and database writes
 * remain in the Edge Function layer, where authentication and user consent can be
 * enforced.
 */

export const ROUTING_POLICY = Object.freeze({
  strategy: "quality",
  fallback: "ask",
  tieBreakers: ["taskFit", "latency", "cost"],
});

export const MEMORY_POLICY = Object.freeze({
  strategy: "persistent",
  requireExplicitConsent: true,
  scope: "user",
  maxFactLength: 1200,
  allowedCategories: ["preference", "project", "learning_goal", "workflow"],
});

function finiteNumber(value, fallback) {
  return Number.isFinite(value) ? value : fallback;
}

function supportsTask(model, task) {
  const tasks = Array.isArray(model?.tasks) ? model.tasks : [];
  return tasks.includes(task) || tasks.includes("general");
}

/**
 * Pick the highest-quality eligible model. Quality is the primary objective;
 * task fit, latency and cost only break ties in that order.
 */
export function selectModel({ task = "general", models = [], exclude = [] } = {}) {
  const excluded = new Set(exclude);
  const candidates = models.filter((model) =>
    model &&
    typeof model.id === "string" &&
    model.id.length > 0 &&
    model.enabled !== false &&
    model.available !== false &&
    !excluded.has(model.id) &&
    supportsTask(model, task)
  );

  candidates.sort((a, b) => {
    const quality = finiteNumber(b.qualityScore, 0) - finiteNumber(a.qualityScore, 0);
    if (quality) return quality;
    const fit = finiteNumber(b.taskFitScore, 0) - finiteNumber(a.taskFitScore, 0);
    if (fit) return fit;
    const latency = finiteNumber(a.latencyMs, Number.MAX_SAFE_INTEGER) -
      finiteNumber(b.latencyMs, Number.MAX_SAFE_INTEGER);
    if (latency) return latency;
    return finiteNumber(a.costPer1kTokens, Number.MAX_SAFE_INTEGER) -
      finiteNumber(b.costPer1kTokens, Number.MAX_SAFE_INTEGER);
  });

  return candidates[0] ?? null;
}

/**
 * Propose an alternative after a failure. This function never authorizes a
 * provider switch; it only returns a proposal that the UI can ask the user about.
 */
export function proposeFallback({
  task = "general",
  primaryModelId,
  models = [],
  failedProvider,
  failureCode = "provider_unavailable",
} = {}) {
  const alternative = selectModel({
    task,
    models,
    exclude: [primaryModelId],
  });

  if (!alternative) {
    return {
      status: "unavailable",
      policy: ROUTING_POLICY.fallback,
      primaryModelId: primaryModelId ?? null,
      alternative: null,
      failureCode,
    };
  }

  return {
    status: "confirmation_required",
    policy: ROUTING_POLICY.fallback,
    primaryModelId: primaryModelId ?? null,
    failedProvider: failedProvider ?? null,
    alternative: {
      modelId: alternative.id,
      provider: alternative.provider ?? null,
      displayName: alternative.displayName ?? alternative.id,
    },
    failureCode,
  };
}

/**
 * Only the exact alternative shown to the user can be approved.
 */
export function approveFallback(proposal, approvedModelId) {
  if (
    proposal?.status !== "confirmation_required" ||
    !proposal.alternative?.modelId ||
    proposal.alternative.modelId !== approvedModelId
  ) {
    return { approved: false, modelId: null };
  }
  return { approved: true, modelId: approvedModelId };
}

/**
 * Create a memory candidate only after explicit user consent. The caller must
 * persist it with the authenticated user's ID and database-side RLS.
 */
export function createMemoryRecord({
  userId,
  content,
  category,
  consent = false,
  source = "user",
} = {}) {
  if (consent !== true || typeof userId !== "string" || !userId.trim()) return null;
  if (typeof content !== "string") return null;

  const normalized = content.trim().replace(/\s+/g, " ");
  if (!normalized || normalized.length > MEMORY_POLICY.maxFactLength) return null;
  if (!MEMORY_POLICY.allowedCategories.includes(category)) return null;

  // Never turn obvious credentials or API tokens into persistent memories.
  if (
    /(?:api[_ -]?key|password|senha|secret|token\s*[:=]|bearer\s+[a-z0-9._-]{12,})/i
      .test(normalized)
  ) return null;

  return {
    user_id: userId,
    content: normalized,
    category,
    source,
    consented: true,
    status: "active",
  };
}

/**
 * Build a bounded context using only active, consented memories belonging to
 * the authenticated user. Cross-user records are ignored defensively.
 */
export function buildMemoryContext(records, userId, maxChars = 6000) {
  if (!Array.isArray(records) || typeof userId !== "string" || !userId) return [];
  const result = [];
  let used = 0;

  for (const record of records) {
    if (
      record?.user_id !== userId ||
      record?.consented !== true ||
      record?.status !== "active" ||
      typeof record?.content !== "string"
    ) continue;

    const content = record.content.trim();
    if (!content) continue;
    const remaining = maxChars - used;
    if (remaining <= 0) break;
    const clipped = content.slice(0, remaining);
    result.push({
      category: record.category,
      content: clipped,
    });
    used += clipped.length;
  }

  return result;
}
