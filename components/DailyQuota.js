import { normalizeDailyQuota } from "../services/assistantStatus.js";
import { escapeHtml } from "../utils/dom.js";

function formatQuotaResetTime(value) {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return "";
  return new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit" }).format(date);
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
  const buckets = [
    {
      key: "used",
      label: "Usado",
      value: quota.usedMinutes,
      valueText: `${formatQuotaMinutes(quota.usedMinutes)} usados de ${formatQuotaMinutes(quota.dailyLimitMinutes)}`,
      detail: `Cota estimada usada hoje: ${formatQuotaMinutes(quota.usedMinutes)} de ${formatQuotaMinutes(quota.dailyLimitMinutes)}. Este contador interno não representa a duração das respostas.`,
    },
    {
      key: "reserved",
      label: "Reservado",
      value: quota.reservedMinutes,
      valueText: `${formatQuotaMinutes(quota.reservedMinutes)} reservados de ${formatQuotaMinutes(quota.dailyLimitMinutes)}`,
      detail: `Cota estimada reservada para solicitações em andamento: ${formatQuotaMinutes(quota.reservedMinutes)}. O valor é compartilhado entre modelos e não é duração de resposta.`,
    },
    {
      key: "remaining",
      label: "Restante",
      value: quota.remainingMinutes,
      valueText: `${formatQuotaMinutes(quota.remainingMinutes)} restantes de ${formatQuotaMinutes(quota.dailyLimitMinutes)}`,
      detail: `Cota estimada disponível hoje: ${formatQuotaMinutes(quota.remainingMinutes)}. O saldo é compartilhado entre modelos e renova à meia-noite UTC.`,
    },
  ];

  return `
    <div class="daily-quota-header">
      <span class="daily-quota-title">Cota diária · ${formatQuotaMinutes(quota.dailyLimitMinutes)}</span>
      ${resetTime ? `<span class="daily-quota-reset">Renova às ${resetTime}</span>` : ""}
    </div>
    <div class="daily-quota-pots" role="group" aria-label="Cota diária dividida por estado">
      ${buckets.map(({ key, label, value: amount, valueText, detail }) => `
        <button class="daily-quota-item" type="button" data-action="quota-detail" data-quota-state="${key}" data-quota-detail="${escapeHtml(detail)}" aria-controls="sidebar-quota-details" aria-expanded="false" aria-label="${label}: ${valueText}. Mostrar detalhes da cota diária.">
          <span class="daily-quota-pot${amount > 0 ? "" : " is-empty"}" style="--quota-level: ${quotaLevel(amount, quota.dailyLimitMinutes)}" aria-hidden="true"><span class="daily-quota-liquid"></span></span>
          <span class="daily-quota-value">${formatQuotaMinutes(amount)}</span>
          <span class="daily-quota-label">${label}</span>
        </button>
      `).join("")}
    </div>
    <p class="daily-quota-note">A cota é uma estimativa compartilhada por solicitação; a latência observada por modelo inclui a rede e não mede apenas o processamento interno.</p>
    <div class="daily-quota-detail" id="sidebar-quota-details" data-quota-details role="status" hidden></div>
  `;
}
