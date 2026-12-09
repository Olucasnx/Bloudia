import test from "node:test";
import assert from "node:assert/strict";
import { renderDailyQuotaMarkup } from "../components/DailyQuota.js";
import { Sidebar } from "../components/Sidebar.js";

const quota = {
  dailyLimitMinutes: 300,
  usedMinutes: 45,
  reservedMinutes: 15,
  remainingMinutes: 240,
  requestCostMinutes: 15,
  resetAt: "2026-12-07T00:00:00.000Z",
  usageDay: "2026-12-06",
};

test("daily quota shows the remaining balance as a clear, accessible meter", () => {
  const markup = renderDailyQuotaMarkup(quota);

  assert.match(markup, /Uso restante hoje/);
  assert.match(markup, /<strong class="daily-quota-value">240 min<\/strong>/);
  assert.match(markup, /<span class="daily-quota-total">de 300 min<\/span>/);
  assert.match(markup, /role="meter" aria-label="Saldo diário restante" aria-valuemin="0" aria-valuemax="300" aria-valuenow="240" aria-valuetext="240 min disponíveis de 300 min"/);
  assert.match(markup, /class="daily-quota-meter" role="meter"[^>]*>[\s\S]*?class="daily-quota-meter-fill" style="--quota-level: 80\.0%"/);
  assert.match(markup, /Renova às /);
  assert.match(markup, /Saldo compartilhado/);
  assert.match(markup, /Ver tempos por modelo/);
  assert.match(markup, /role="status" hidden/);
  assert.doesNotMatch(markup, /daily-quota-pots|daily-quota-pot|15 min por resposta/);
});

test("daily quota is omitted when the snapshot is missing or invalid", () => {
  assert.equal(renderDailyQuotaMarkup(null), "");
  assert.equal(renderDailyQuotaMarkup({ ...quota, remainingMinutes: 241 }), "");
});

test("the remaining balance is shown in the hamburger drawer and cleared without a valid snapshot", () => {
  const sidebar = Object.create(Sidebar.prototype);
  sidebar.quotaRoot = { hidden: true };
  sidebar.quotaContentRoot = { innerHTML: "" };

  sidebar.setDailyQuota(quota);
  assert.equal(sidebar.quotaRoot.hidden, false);
  assert.match(sidebar.quotaContentRoot.innerHTML, /240 min/);
  assert.match(sidebar.quotaContentRoot.innerHTML, /role="meter"/);

  sidebar.setDailyQuota(null);
  assert.equal(sidebar.quotaRoot.hidden, true);
  assert.equal(sidebar.quotaContentRoot.innerHTML, "");
});

test("an authenticated account sees a retryable usage state when the quota cannot be loaded", async () => {
  const sidebar = Object.create(Sidebar.prototype);
  sidebar.quotaRoot = { hidden: true };
  sidebar.quotaContentRoot = { innerHTML: "" };
  sidebar.hasAuthenticatedAccount = true;
  sidebar.quotaLoading = false;
  sidebar.quotaDetailRequestId = 0;
  sidebar.handlers = { onRefreshQuota: async () => sidebar.setDailyQuota(quota) };

  sidebar.setDailyQuota(null);
  assert.equal(sidebar.quotaRoot.hidden, false);
  assert.match(sidebar.quotaContentRoot.innerHTML, /Uso restante hoje/);
  assert.match(sidebar.quotaContentRoot.innerHTML, /Não foi possível carregar o saldo diário/);
  assert.match(sidebar.quotaContentRoot.innerHTML, /data-action="refresh-quota"/);

  const retryButton = { dataset: { action: "refresh-quota" } };
  sidebar.handleClick({ target: { closest: () => retryButton } });
  await new Promise((resolve) => setImmediate(resolve));
  assert.match(sidebar.quotaContentRoot.innerHTML, /240 min/);
  assert.match(sidebar.quotaContentRoot.innerHTML, /role="meter"/);
});

test("the model-timing details button can be opened and closed", () => {
  const details = { hidden: true, textContent: "" };
  const attributes = new Map([["aria-expanded", "false"]]);
  const button = {
    dataset: { action: "quota-detail", quotaDetail: "Saldo de uso disponível hoje: 240 min." },
    getAttribute(name) { return attributes.get(name) ?? null; },
    setAttribute(name, value) { attributes.set(name, value); },
  };
  const sidebar = Object.create(Sidebar.prototype);
  sidebar.quotaContentRoot = {
    querySelector: () => details,
    querySelectorAll: () => [button],
  };

  sidebar.handleClick({ target: { closest: () => button } });
  assert.equal(details.hidden, false);
  assert.equal(details.textContent, "Saldo de uso disponível hoje: 240 min.");
  assert.equal(button.getAttribute("aria-expanded"), "true");

  sidebar.handleClick({ target: { closest: () => button } });
  assert.equal(details.hidden, true);
  assert.equal(details.textContent, "");
  assert.equal(button.getAttribute("aria-expanded"), "false");
});

test("the quota detail loads today's user-specific response timing by model", async () => {
  const details = { hidden: true, textContent: "" };
  const buttonAttributes = new Map([["aria-expanded", "false"]]);
  const button = {
    dataset: {
      action: "quota-detail",
      quotaDetail: "Saldo de uso disponível hoje: 240 min.",
    },
    getAttribute(name) { return buttonAttributes.get(name) ?? null; },
    setAttribute(name, value) { buttonAttributes.set(name, value); },
  };
  const sidebar = Object.create(Sidebar.prototype);
  sidebar.quotaDetailRequestId = 0;
  sidebar.handlers = {
    async onLoadModelUsage() {
      return [
        { modelId: "openai/gpt-oss-20b", responseCount: 2, totalDurationMs: 3600 },
        { modelId: "gemini-3.5-flash-lite", responseCount: 1, totalDurationMs: 4500 },
      ];
    },
  };
  sidebar.quotaContentRoot = {
    querySelector: () => details,
    querySelectorAll: () => [button],
  };

  sidebar.handleClick({ target: { closest: () => button } });
  assert.equal(details.hidden, false);
  assert.match(details.textContent, /Carregando tempos de resposta por modelo/);
  await new Promise((resolve) => setImmediate(resolve));

  assert.match(details.textContent, /Latência média observada hoje \(UTC\) por modelo/);
  assert.match(details.textContent, /GPT-OSS 20B: média de 1,8 s por resposta; 3,6 s acumulados em 2 respostas/);
  assert.match(details.textContent, /Gemini 3\.5 Flash-Lite: média de 4,5 s por resposta; 4,5 s acumulados em 1 resposta/);
  assert.match(details.textContent, /incluindo latência de rede/);
  assert.match(details.textContent, /não representa somente o processamento interno/);
});

test("an exhausted quota renders an empty meter without a misleading fill", () => {
  const markup = renderDailyQuotaMarkup({
    ...quota,
    usedMinutes: 300,
    reservedMinutes: 0,
    remainingMinutes: 0,
  });

  assert.match(markup, /class="daily-quota-meter is-empty"/);
  assert.match(markup, /aria-valuenow="0" aria-valuetext="0 min disponíveis de 300 min"/);
  assert.match(markup, /style="--quota-level: 0\.0%"/);
});

test("the remaining meter is full when the full daily balance is available", () => {
  const markup = renderDailyQuotaMarkup({
    ...quota,
    usedMinutes: 0,
    reservedMinutes: 0,
    remainingMinutes: 300,
  });

  assert.match(markup, /aria-valuenow="300" aria-valuetext="300 min disponíveis de 300 min"/);
  assert.match(markup, /style="--quota-level: 100\.0%"/);
});
