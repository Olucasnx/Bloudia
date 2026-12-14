import { isKnownModelId, isSupportedModelId } from "./modelCatalog.js";

export const DAILY_QUOTA_LIMIT_MILLISECONDS = 18_000_000;
export const QUOTA_HOUR_MILLISECONDS = 3_600_000;
const MILLISECONDS_PER_MINUTE = 60_000;
const quotaHoursFormatter = new Intl.NumberFormat("pt-BR", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

export function formatQuotaHours(value) {
  const milliseconds = Math.max(0, Number(value) || 0);
  return `${quotaHoursFormatter.format(milliseconds / QUOTA_HOUR_MILLISECONDS)} h`;
}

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

  const legacyDailyLimitMinutes = Number(value.dailyLimitMinutes ?? value.daily_limit_minutes);
  const legacyUsedMinutes = Number(value.usedMinutes ?? value.used_minutes);
  const legacyReservedMinutes = Number(value.reservedMinutes ?? value.reserved_minutes);
  const legacyRemainingMinutes = Number(value.remainingMinutes ?? value.remaining_minutes);
  const legacyRequestCostMinutes = Number(value.requestCostMinutes ?? value.request_cost_minutes ?? 0);
  const dailyLimitMs = Number(value.dailyLimitMs ?? value.daily_limit_milliseconds
    ?? (legacyDailyLimitMinutes === 300 ? legacyDailyLimitMinutes * MILLISECONDS_PER_MINUTE : NaN));
  const usedMs = Number(value.usedMs ?? value.used_milliseconds
    ?? (Number.isInteger(legacyUsedMinutes) ? legacyUsedMinutes * MILLISECONDS_PER_MINUTE : NaN));
  const reservedMs = Number(value.reservedMs ?? value.reserved_milliseconds
    ?? (Number.isInteger(legacyReservedMinutes) ? legacyReservedMinutes * MILLISECONDS_PER_MINUTE : NaN));
  const remainingMs = Number(value.remainingMs ?? value.remaining_milliseconds
    ?? (Number.isInteger(legacyRemainingMinutes) ? legacyRemainingMinutes * MILLISECONDS_PER_MINUTE : NaN));
  const requestReservationMs = Number(value.requestReservationMs ?? value.request_reservation_milliseconds
    ?? (Number.isInteger(legacyRequestCostMinutes) ? legacyRequestCostMinutes * MILLISECONDS_PER_MINUTE : 0));
  const resetAt = typeof value.resetAt === "string" ? value.resetAt : typeof value.reset_at === "string" ? value.reset_at : "";
  const usageDay = typeof value.usageDay === "string" ? value.usageDay : typeof value.usage_day === "string" ? value.usage_day : "";
  const parsedDay = /^\d{4}-\d{2}-\d{2}$/.test(usageDay) ? new Date(`${usageDay}T00:00:00.000Z`) : null;

  if (dailyLimitMs !== DAILY_QUOTA_LIMIT_MILLISECONDS
    || !Number.isSafeInteger(usedMs) || usedMs < 0
    || !Number.isSafeInteger(reservedMs) || reservedMs < 0
    || !Number.isSafeInteger(remainingMs) || remainingMs < 0
    || usedMs + reservedMs + remainingMs !== dailyLimitMs
    || !Number.isSafeInteger(requestReservationMs) || requestReservationMs < 0 || requestReservationMs > dailyLimitMs
    || !Number.isFinite(Date.parse(resetAt))
    || !parsedDay || !Number.isFinite(parsedDay.getTime()) || parsedDay.toISOString().slice(0, 10) !== usageDay) return null;

  return { dailyLimitMs, usedMs, reservedMs, remainingMs, requestReservationMs, resetAt, usageDay };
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
    if (!isKnownModelId(modelId)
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
