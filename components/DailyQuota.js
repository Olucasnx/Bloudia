import { normalizeDailyQuota } from "../services/assistantStatus.js";

function formatQuotaResetTime(value) {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return "";
  return new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit" }).format(date);
}

function formatQuotaMinutes(value) {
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
  const buckets = [
    { key: "used", label: "Usado", value: quota.usedMinutes, valueText: `${formatQuotaMinutes(quota.usedMinutes)} usados de ${formatQuotaMinutes(quota.dailyLimitMinutes)}` },
    { key: "reserved", label: "Reservado", value: quota.reservedMinutes, valueText: `${formatQuotaMinutes(quota.reservedMinutes)} reservados de ${formatQuotaMinutes(quota.dailyLimitMinutes)}` },
    { key: "remaining", label: "Restante", value: quota.remainingMinutes, valueText: `${formatQuotaMinutes(quota.remainingMinutes)} restantes de ${formatQuotaMinutes(quota.dailyLimitMinutes)}` },
  ];

  return `
    <div class="daily-quota-header">
      <span class="daily-quota-title">Cota diária · ${formatQuotaMinutes(quota.dailyLimitMinutes)}</span>
      ${resetTime ? `<span class="daily-quota-reset">Renova às ${resetTime}</span>` : ""}
    </div>
    <div class="daily-quota-pots" role="group" aria-label="Cota diária dividida por estado">
      ${buckets.map(({ key, label, value: amount, valueText }) => `
        <div class="daily-quota-item" data-quota-state="${key}" role="meter" aria-label="${label}" aria-valuemin="0" aria-valuemax="${quota.dailyLimitMinutes}" aria-valuenow="${amount}" aria-valuetext="${valueText}">
          <span class="daily-quota-pot${amount > 0 ? "" : " is-empty"}" style="--quota-level: ${quotaLevel(amount, quota.dailyLimitMinutes)}" aria-hidden="true"><span class="daily-quota-liquid"></span></span>
          <span class="daily-quota-value">${formatQuotaMinutes(amount)}</span>
          <span class="daily-quota-label">${label}</span>
        </div>
      `).join("")}
    </div>
  `;
}
