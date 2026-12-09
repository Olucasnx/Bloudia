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

test("daily quota renders used, reserved, and remaining as three accessible clickable pots", () => {
  const markup = renderDailyQuotaMarkup(quota);

  assert.equal((markup.match(/class="daily-quota-item"/g) ?? []).length, 3);
  assert.match(markup, /data-quota-state="used"[^>]*aria-expanded="false"[^>]*aria-label="Usado: 45 min usados de 300 min/);
  assert.match(markup, /data-quota-state="reserved"[^>]*aria-expanded="false"[^>]*aria-label="Reservado: 15 min reservados de 300 min/);
  assert.match(markup, /data-quota-state="remaining"[^>]*aria-expanded="false"[^>]*aria-label="Restante: 240 min restantes de 300 min/);
  assert.match(markup, /--quota-level: 15\.0%/);
  assert.match(markup, /--quota-level: 5\.0%/);
  assert.match(markup, /--quota-level: 80\.0%/);
  assert.match(markup, /Cota diária · 300 min/);
  assert.match(markup, /Renova às /);
  assert.match(markup, /estimativa compartilhada por solicitação/);
  assert.match(markup, /latência observada por modelo inclui a rede/);
  assert.match(markup, /role="status" hidden/);
  assert.doesNotMatch(markup, /\d+ h(?:\s|<)/);
});

test("daily quota pots are omitted when the snapshot is missing or invalid", () => {
  assert.equal(renderDailyQuotaMarkup(null), "");
  assert.equal(renderDailyQuotaMarkup({ ...quota, remainingMinutes: 241 }), "");
});

test("the quota is shown in the hamburger drawer and cleared when no snapshot is available", () => {
  const sidebar = Object.create(Sidebar.prototype);
  sidebar.quotaRoot = { hidden: true };
  sidebar.quotaContentRoot = { innerHTML: "" };

  sidebar.setDailyQuota(quota);
  assert.equal(sidebar.quotaRoot.hidden, false);
  assert.equal((sidebar.quotaContentRoot.innerHTML.match(/class="daily-quota-item"/g) ?? []).length, 3);

  sidebar.setDailyQuota(null);
  assert.equal(sidebar.quotaRoot.hidden, true);
  assert.equal(sidebar.quotaContentRoot.innerHTML, "");
});

test("quota-pot clicks reveal only the selected user's current estimate and can be toggled closed", () => {
  const details = { hidden: true, textContent: "" };
  const makeButton = (quotaState, quotaDetail) => {
    const attributes = new Map([["aria-expanded", "false"]]);
    return {
      dataset: { action: "quota-detail", quotaState, quotaDetail },
      getAttribute(name) { return attributes.get(name) ?? null; },
      setAttribute(name, value) { attributes.set(name, value); },
    };
  };
  const buttons = [
    makeButton("used", "Cota estimada usada hoje: 45 min."),
    makeButton("reserved", "Cota estimada reservada: 15 min."),
    makeButton("remaining", "Cota estimada restante: 240 min."),
  ];
  const sidebar = Object.create(Sidebar.prototype);
  sidebar.quotaContentRoot = {
    querySelector: () => details,
    querySelectorAll: () => buttons,
  };

  sidebar.handleClick({ target: { closest: () => buttons[0] } });
  assert.equal(details.hidden, false);
  assert.equal(details.textContent, "Cota estimada usada hoje: 45 min.");
  assert.equal(buttons[0].getAttribute("aria-expanded"), "true");
  assert.equal(buttons[1].getAttribute("aria-expanded"), "false");

  sidebar.handleClick({ target: { closest: () => buttons[2] } });
  assert.equal(details.hidden, false);
  assert.equal(details.textContent, "Cota estimada restante: 240 min.");
  assert.equal(buttons[0].getAttribute("aria-expanded"), "false");
  assert.equal(buttons[2].getAttribute("aria-expanded"), "true");

  sidebar.handleClick({ target: { closest: () => buttons[2] } });
  assert.equal(details.hidden, true);
  assert.equal(details.textContent, "");
  assert.equal(buttons[2].getAttribute("aria-expanded"), "false");
});

test("a quota-pot click loads today's user-specific response duration by model", async () => {
  const details = { hidden: true, textContent: "" };
  const buttonAttributes = new Map([["aria-expanded", "false"]]);
  const button = {
    dataset: {
      action: "quota-detail",
      quotaDetail: "Cota estimada usada hoje: 45 min.",
    },
    getAttribute(name) { return buttonAttributes.get(name) ?? null; },
    setAttribute(name, value) { buttonAttributes.set(name, value); },
  };
  const sidebar = Object.create(Sidebar.prototype);
  sidebar.quotaDetailRequestId = 0;
  sidebar.handlers = {
    async onLoadModelUsage() {
      return [
        { modelId: "deepseek-flash", responseCount: 2, totalDurationMs: 3600 },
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
  assert.match(details.textContent, /DeepSeek Flash: média de 1,8 s por resposta; 3,6 s acumulados em 2 respostas/);
  assert.match(details.textContent, /Gemini 3\.5 Flash-Lite: média de 4,5 s por resposta; 4,5 s acumulados em 1 resposta/);
  assert.match(details.textContent, /incluindo latência de rede/);
  assert.match(details.textContent, /não representa somente o processamento interno/);
});

test("empty quota buckets render empty vessels without a misleading fill", () => {
  const markup = renderDailyQuotaMarkup({
    ...quota,
    usedMinutes: 0,
    reservedMinutes: 0,
    remainingMinutes: 300,
  });

  assert.match(markup, /class="daily-quota-pot is-empty" style="--quota-level: 0\.0%"/);
  assert.match(markup, /class="daily-quota-pot" style="--quota-level: 100\.0%"/);
});
