import test from "node:test";
import assert from "node:assert/strict";
import { renderDailyQuotaMarkup } from "../components/DailyQuota.js";
import { Sidebar } from "../components/Sidebar.js";

const quota = {
  dailyLimitMs: 18_000_000,
  usedMs: 2_700_000,
  reservedMs: 900_000,
  remainingMs: 14_400_000,
  requestReservationMs: 900_000,
  resetAt: "2026-12-07T00:00:00.000Z",
  usageDay: "2026-12-06",
};

test("daily quota shows the remaining balance in hours with an accessible meter", () => {
  const markup = renderDailyQuotaMarkup(quota);

  assert.match(markup, /Uso diário do Agente e Sites/);
  assert.match(markup, /<strong class="daily-quota-value">4,00 h<\/strong>/);
  assert.match(markup, /<span class="daily-quota-total">de 5,00 h<\/span>/);
  assert.match(markup, /role="meter" aria-label="Saldo diário restante" aria-valuemin="0" aria-valuemax="5" aria-valuenow="4\.0000" aria-valuetext="4,00 h disponíveis de 5,00 h"/);
  assert.match(markup, /class="daily-quota-meter" role="meter"[^>]*>[\s\S]*?class="daily-quota-meter-fill" style="--quota-level: 80\.0%"/);
  assert.match(markup, /0,75 h usados/);
  assert.match(markup, /0,25 h reservados/);
  assert.match(markup, /Renova às /);
  assert.match(markup, /Cota compartilhada do Agente e Sites/);
  assert.match(markup, /Latência por modelo/);
  assert.match(markup, /role="status" hidden/);
  assert.doesNotMatch(markup, /\d+ min|15 min por resposta/);
});

test("daily quota is omitted when the snapshot is missing or invalid", () => {
  assert.equal(renderDailyQuotaMarkup(null), "");
  assert.equal(renderDailyQuotaMarkup({ ...quota, remainingMs: 14_400_001 }), "");
});

test("the remaining balance is shown in the hamburger drawer and cleared without a valid snapshot", () => {
  const sidebar = Object.create(Sidebar.prototype);
  sidebar.quotaRoot = { hidden: true };
  sidebar.quotaContentRoot = { innerHTML: "" };

  sidebar.setDailyQuota(quota);
  assert.equal(sidebar.quotaRoot.hidden, false);
  assert.match(sidebar.quotaContentRoot.innerHTML, /4,00 h/);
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
  assert.match(sidebar.quotaContentRoot.innerHTML, /Uso diário do Agente e Sites/);
  assert.match(sidebar.quotaContentRoot.innerHTML, /Não foi possível carregar o saldo diário/);
  assert.match(sidebar.quotaContentRoot.innerHTML, /data-action="refresh-quota"/);

  const retryButton = { dataset: { action: "refresh-quota" } };
  sidebar.handleClick({ target: { closest: () => retryButton } });
  await new Promise((resolve) => setImmediate(resolve));
  assert.match(sidebar.quotaContentRoot.innerHTML, /4,00 h/);
  assert.match(sidebar.quotaContentRoot.innerHTML, /role="meter"/);
});

test("the model-timing details button can be opened and closed", () => {
  const details = { hidden: true, textContent: "" };
  const attributes = new Map([["aria-expanded", "false"]]);
  const button = {
    dataset: { action: "quota-detail" },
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
  assert.equal(details.textContent, "A latência por modelo não está disponível neste modo.");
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
    dataset: { action: "quota-detail" },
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
  assert.match(details.textContent, /Carregando latência por modelo/);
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
    usedMs: 18_000_000,
    reservedMs: 0,
    remainingMs: 0,
  });

  assert.match(markup, /class="daily-quota-meter is-empty"/);
  assert.match(markup, /aria-valuenow="0\.0000" aria-valuetext="0,00 h disponíveis de 5,00 h"/);
  assert.match(markup, /style="--quota-level: 0\.0%"/);
});

test("the remaining meter is full when the full daily balance is available", () => {
  const markup = renderDailyQuotaMarkup({
    ...quota,
    usedMs: 0,
    reservedMs: 0,
    remainingMs: 18_000_000,
  });

  assert.match(markup, /aria-valuenow="5\.0000" aria-valuetext="5,00 h disponíveis de 5,00 h"/);
  assert.match(markup, /style="--quota-level: 100\.0%"/);
});
