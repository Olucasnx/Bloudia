import { normalizeDailyQuota, QUOTA_HOUR_MILLISECONDS } from "../services/assistantStatus.js";

function formatDuration(value) {
  const totalMinutes = Math.max(0, Math.floor(value / 60000));
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours && minutes) return `${hours}h ${minutes}min`;
  if (hours) return `${hours}h`;
  return `${minutes}min`;
}

function quotaLevel(value, limit) {
  const percent = Math.min(100, Math.max(0, (value / limit) * 100));
  return `${percent.toFixed(1)}%`;
}

export function renderDailyQuotaMarkup(value) {
  const quota = normalizeDailyQuota(value);
  if (!quota) return "";

  const remaining = quota.remainingMs;
  const limitHours = quota.dailyLimitMs / QUOTA_HOUR_MILLISECONDS;

  return `
    <div class="daily-quota-summary">
      <strong class="daily-quota-value" aria-label="Tempo disponível: ${formatDuration(remaining)}">${formatDuration(remaining)}</strong>
    </div>
    <div class="daily-quota-meter${remaining === 0 ? " is-empty" : ""}" role="meter" aria-label="Tempo diário disponível para Agente e Sites" aria-valuemin="0" aria-valuemax="${limitHours}" aria-valuenow="${(remaining / QUOTA_HOUR_MILLISECONDS).toFixed(4)}" aria-valuetext="${formatDuration(remaining)} disponíveis">
      <span class="daily-quota-meter-fill" style="--quota-level: ${quotaLevel(remaining, quota.dailyLimitMs)}" aria-hidden="true"></span>
    </div>
  `;
}
