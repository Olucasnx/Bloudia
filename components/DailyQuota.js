import { normalizeDailyQuota, QUOTA_HOUR_MILLISECONDS } from "../services/assistantStatus.js";

function formatQuotaResetTime(value) {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return "";
  return new Intl.DateTimeFormat("pt-BR", { hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(date);
}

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

  const resetTime = formatQuotaResetTime(quota.resetAt);
  const remaining = quota.remainingMs;
  const limitHours = quota.dailyLimitMs / QUOTA_HOUR_MILLISECONDS;
  const usedLabel = `${formatDuration(quota.usedMs)} utilizados`;
  const reservedLabel = quota.reservedMs > 0 ? `${formatDuration(quota.reservedMs)} reservados` : "";

  return `
    <div class="daily-quota-heading">
      <span class="daily-quota-title">Tempo disponível</span>
      ${resetTime ? `<span class="daily-quota-reset">Renova às ${resetTime}</span>` : ""}
    </div>
    <div class="daily-quota-summary">
      <strong class="daily-quota-value">${formatDuration(remaining)}</strong>
      <span class="daily-quota-total">de ${formatDuration(quota.dailyLimitMs)}</span>
    </div>
    <div class="daily-quota-meter${remaining === 0 ? " is-empty" : ""}" role="meter" aria-label="Tempo diário disponível para Agente e Sites" aria-valuemin="0" aria-valuemax="${limitHours}" aria-valuenow="${(remaining / QUOTA_HOUR_MILLISECONDS).toFixed(4)}" aria-valuetext="${formatDuration(remaining)} disponíveis">
      <span class="daily-quota-meter-fill" style="--quota-level: ${quotaLevel(remaining, quota.dailyLimitMs)}" aria-hidden="true"></span>
    </div>
    <div class="daily-quota-usage">
      <span>${usedLabel}</span>
      ${reservedLabel ? `<span>${reservedLabel}</span>` : ""}
    </div>
    <div class="daily-quota-actions">
      <span class="daily-quota-caption">Cota compartilhada · Agente e Sites</span>
      <button class="daily-quota-details" type="button" data-action="quota-detail" aria-controls="sidebar-quota-details" aria-expanded="false" aria-label="Ver detalhes de uso">Detalhes</button>
    </div>
    <div class="daily-quota-detail" id="sidebar-quota-details" data-quota-details role="status" hidden></div>
  `;
}
