import { isGroqModelId, isSupportedModelId } from "./groqModels.js";

export function isAssistantConfigured(status) {
  if (typeof status === "boolean") return status;
  return Boolean(status && typeof status === "object" && status.configured === true);
}

export function canAttemptChat(session) {
  return Boolean(session);
}

export function shouldDisableModelPicker({ demoMode = false, canAttemptChat: canTry = false, isGenerating = false, availableModelCount = 0 } = {}) {
  return Boolean(demoMode || !canTry || isGenerating || availableModelCount < 2);
}

export function normalizeChatQuota(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const modelId = value.modelId;
  const dailyLimit = Number(value.dailyLimit);
  const used = Number(value.used);
  const remaining = Number(value.remaining);
  const resetAt = typeof value.resetAt === "string" ? value.resetAt : "";
  const usageDay = typeof value.usageDay === "string" ? value.usageDay : "";
  const parsedDay = /^\d{4}-\d{2}-\d{2}$/.test(usageDay) ? new Date(`${usageDay}T00:00:00.000Z`) : null;

  if (!isGroqModelId(modelId)
    || !Number.isInteger(dailyLimit) || dailyLimit < 1
    || !Number.isInteger(used) || used < 0 || used > dailyLimit
    || !Number.isInteger(remaining) || remaining < 0 || remaining > dailyLimit
    || used + remaining !== dailyLimit
    || !Number.isFinite(Date.parse(resetAt))
    || !parsedDay || !Number.isFinite(parsedDay.getTime()) || parsedDay.toISOString().slice(0, 10) !== usageDay) return null;

  return { modelId, dailyLimit, used, remaining, resetAt, usageDay };
}

export function normalizeAssistantStatus(responseOk, payload) {
  const modelIds = Array.isArray(payload?.modelIds)
    ? [...new Set(payload.modelIds.filter(isSupportedModelId))]
    : [];
  const configured = Boolean(responseOk && payload?.configured === true && modelIds.length > 0);
  const quotas = Array.isArray(payload?.quotas)
    ? [...new Map(payload.quotas.map(normalizeChatQuota).filter(Boolean).map((quota) => [quota.modelId, quota])).values()]
    : [];

  return {
    configured,
    checked: true,
    // null deliberately means: let the UI fall back to its fixed local allowlist.
    modelIds: configured ? modelIds : null,
    quotas,
  };
}
