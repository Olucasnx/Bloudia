import { formatQuotaHours, normalizeDailyQuota, QUOTA_HOUR_MILLISECONDS } from "../services/assistantStatus.js";

function formatQuotaResetTime(value) {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return "";
  return new Intl.DateTimeFormat("pt-BR", { hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(date);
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
  const remainingText = `${formatQuotaHours(remaining)} disponíveis de ${formatQuotaHours(quota.dailyLimitMs)}`;
  const remainingHours = (remaining / QUOTA_HOUR_MILLISECONDS).toFixed(4);
  const limitHours = quota.dailyLimitMs / QUOTA_HOUR_MILLISECONDS;

  return `
    <div class="daily-quota-header">
      <span class="daily-quota-title">Uso diário do Agente e Sites</span>
      ${resetTime ? `<span class="daily-quota-reset">Renova às ${resetTime}</span>` : ""}
    </div>
    <div class="daily-quota-summary">
      <strong class="daily-quota-value">${formatQuotaHours(remaining)}</strong>
      <span class="daily-quota-total">de ${formatQuotaHours(quota.dailyLimitMs)}</span>
    </div>
    <div class="daily-quota-meter${remaining === 0 ? " is-empty" : ""}" role="meter" aria-label="Saldo diário restante" aria-valuemin="0" aria-valuemax="${limitHours}" aria-valuenow="${remainingHours}" aria-valuetext="${remainingText}">
      <span class="daily-quota-meter-fill" style="--quota-level: ${quotaLevel(remaining, quota.dailyLimitMs)}" aria-hidden="true"></span>
    </div>
    <div class="daily-quota-usage" aria-label="Uso da cota hoje">
      <span>${formatQuotaHours(quota.usedMs)} usados</span>
      <span>${formatQuotaHours(quota.reservedMs)} reservados</span>
    </div>
    <div class="daily-quota-actions">
      <span class="daily-quota-caption">Cota compartilhada do Agente e Sites</span>
      <button class="daily-quota-details" type="button" data-action="quota-detail" aria-controls="sidebar-quota-details" aria-expanded="false" aria-label="Ver latência de resposta por modelo">Latência por modelo</button>
    </div>
    <div class="daily-quota-detail" id="sidebar-quota-details" data-quota-details role="status" hidden></div>
  `;
}
