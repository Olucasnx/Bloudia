import { normalizeDailyQuota } from "../services/assistantStatus.js";
import { escapeHtml } from "../utils/dom.js";

function formatQuotaResetTime(value) {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return "";
  return new Intl.DateTimeFormat("pt-BR", { hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(date);
}

export function formatQuotaMinutes(value) {
  return `${Math.max(0, Math.ceil(Number(value) || 0))} min`;
}

function quotaLevel(value, limit) {
  const percent = Math.min(100, Math.max(0, (value / limit) * 100));
  return `${percent.toFixed(1)}%`;
}

export function renderDailyQuotaMarkup(value) {
  const quota = normalizeDailyQuota(value);
  if (!quota) return "";

  const resetTime = formatQuotaResetTime(quota.resetAt);
  const remaining = quota.remainingMinutes;
  const remainingText = `${formatQuotaMinutes(remaining)} disponíveis de ${formatQuotaMinutes(quota.dailyLimitMinutes)}`;
  const detail = `Saldo de uso disponível hoje: ${formatQuotaMinutes(remaining)}. A cota é compartilhada entre modelos e renova à meia-noite UTC.`;

  return `
    <div class="daily-quota-header">
      <span class="daily-quota-title">Uso restante hoje</span>
      ${resetTime ? `<span class="daily-quota-reset">Renova às ${resetTime}</span>` : ""}
    </div>
    <div class="daily-quota-summary">
      <strong class="daily-quota-value">${formatQuotaMinutes(remaining)}</strong>
      <span class="daily-quota-total">de ${formatQuotaMinutes(quota.dailyLimitMinutes)}</span>
    </div>
    <div class="daily-quota-meter${remaining === 0 ? " is-empty" : ""}" role="meter" aria-label="Saldo diário restante" aria-valuemin="0" aria-valuemax="${quota.dailyLimitMinutes}" aria-valuenow="${remaining}" aria-valuetext="${remainingText}">
      <span class="daily-quota-meter-fill" style="--quota-level: ${quotaLevel(remaining, quota.dailyLimitMinutes)}" aria-hidden="true"></span>
    </div>
    <div class="daily-quota-actions">
      <span class="daily-quota-caption">Saldo compartilhado</span>
      <button class="daily-quota-details" type="button" data-action="quota-detail" data-quota-detail="${escapeHtml(detail)}" aria-controls="sidebar-quota-details" aria-expanded="false" aria-label="Ver tempos de resposta por modelo">Ver tempos por modelo</button>
    </div>
    <div class="daily-quota-detail" id="sidebar-quota-details" data-quota-details role="status" hidden></div>
  `;
}
