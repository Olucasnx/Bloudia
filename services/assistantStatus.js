import { isSupportedModelId } from "./groqModels.js";

export const DAILY_QUOTA_LIMIT_MINUTES = 300;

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

export function normalizeDailyQuota(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const dailyLimitMinutes = Number(value.dailyLimitMinutes ?? value.daily_limit_minutes);
  const usedMinutes = Number(value.usedMinutes ?? value.used_minutes);
  const reservedMinutes = Number(value.reservedMinutes ?? value.reserved_minutes);
  const remainingMinutes = Number(value.remainingMinutes ?? value.remaining_minutes);
  const requestCostMinutes = Number(value.requestCostMinutes ?? value.request_cost_minutes ?? 0);
  const resetAt = typeof value.resetAt === "string" ? value.resetAt : typeof value.reset_at === "string" ? value.reset_at : "";
  const usageDay = typeof value.usageDay === "string" ? value.usageDay : typeof value.usage_day === "string" ? value.usage_day : "";
  const parsedDay = /^\d{4}-\d{2}-\d{2}$/.test(usageDay) ? new Date(`${usageDay}T00:00:00.000Z`) : null;

  if (dailyLimitMinutes !== DAILY_QUOTA_LIMIT_MINUTES
    || !Number.isInteger(usedMinutes) || usedMinutes < 0
    || !Number.isInteger(reservedMinutes) || reservedMinutes < 0
    || !Number.isInteger(remainingMinutes) || remainingMinutes < 0
    || usedMinutes + reservedMinutes + remainingMinutes !== dailyLimitMinutes
    || !Number.isInteger(requestCostMinutes) || requestCostMinutes < 0 || requestCostMinutes > dailyLimitMinutes
    || !Number.isFinite(Date.parse(resetAt))
    || !parsedDay || !Number.isFinite(parsedDay.getTime()) || parsedDay.toISOString().slice(0, 10) !== usageDay) return null;

  return { dailyLimitMinutes, usedMinutes, reservedMinutes, remainingMinutes, requestCostMinutes, resetAt, usageDay };
}

export function normalizeDailyModelUsage(value) {
  if (!Array.isArray(value)) return null;
  const modelIds = new Set();
  const modelUsage = [];
  for (const item of value) {
    if (!item || typeof item !== "object" || Array.isArray(item)) return null;
    const modelId = typeof item.modelId === "string" ? item.modelId : typeof item.model_id === "string" ? item.model_id : "";
    if (modelId === "deepseek-flash") continue;
    const responseCount = Number(item.responseCount ?? item.response_count);
    const totalDurationMs = Number(item.totalDurationMs ?? item.total_duration_ms);
    if (!isSupportedModelId(modelId)
      || modelIds.has(modelId)
      || !Number.isSafeInteger(responseCount) || responseCount < 1
      || !Number.isSafeInteger(totalDurationMs) || totalDurationMs < 0) return null;
    modelIds.add(modelId);
    modelUsage.push({ modelId, responseCount, totalDurationMs });
  }
  return modelUsage.sort((first, second) => first.modelId.localeCompare(second.modelId));
}

export function normalizeAssistantStatus(responseOk, payload) {
  const modelIds = Array.isArray(payload?.modelIds)
    ? [...new Set(payload.modelIds.filter(isSupportedModelId))]
    : [];
  const configured = Boolean(responseOk && payload?.configured === true && modelIds.length > 0);

  return {
    configured,
    checked: true,
    // null deliberately means: let the UI fall back to its fixed cloud-model allowlist.
    modelIds: configured ? modelIds : null,
    dailyQuota: responseOk ? normalizeDailyQuota(payload?.dailyQuota) : null,
  };
}
