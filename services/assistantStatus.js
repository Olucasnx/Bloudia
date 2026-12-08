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
  const dailyLimitMinutes = Number(value.dailyLimitMinutes);
  const usedMinutes = Number(value.usedMinutes);
  const reservedMinutes = Number(value.reservedMinutes);
  const remainingMinutes = Number(value.remainingMinutes);
  const requestCostMinutes = Number(value.requestCostMinutes ?? 0);
  const resetAt = typeof value.resetAt === "string" ? value.resetAt : "";
  const usageDay = typeof value.usageDay === "string" ? value.usageDay : "";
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

export function normalizeAssistantStatus(responseOk, payload) {
  const modelIds = Array.isArray(payload?.modelIds)
    ? [...new Set(payload.modelIds.filter(isSupportedModelId))]
    : [];
  const configured = Boolean(responseOk && payload?.configured === true && modelIds.length > 0);

  return {
    configured,
    checked: true,
    // null deliberately means: let the UI fall back to its fixed local allowlist.
    modelIds: configured ? modelIds : null,
    dailyQuota: responseOk ? normalizeDailyQuota(payload?.dailyQuota) : null,
  };
}
