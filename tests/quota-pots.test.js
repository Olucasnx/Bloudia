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

test("daily quota renders used, reserved, and remaining as three proportional pots", () => {
  const markup = renderDailyQuotaMarkup(quota);

  assert.equal((markup.match(/class="daily-quota-item"/g) ?? []).length, 3);
  assert.match(markup, /data-quota-state="used" role="meter" aria-label="Usado"[^>]*aria-valuenow="45"/);
  assert.match(markup, /data-quota-state="reserved" role="meter" aria-label="Reservado"[^>]*aria-valuenow="15"/);
  assert.match(markup, /data-quota-state="remaining" role="meter" aria-label="Restante"[^>]*aria-valuenow="240"/);
  assert.match(markup, /aria-valuetext="45 min usados de 300 min"/);
  assert.match(markup, /aria-valuetext="15 min reservados de 300 min"/);
  assert.match(markup, /aria-valuetext="240 min restantes de 300 min"/);
  assert.match(markup, /--quota-level: 15\.0%/);
  assert.match(markup, /--quota-level: 5\.0%/);
  assert.match(markup, /--quota-level: 80\.0%/);
  assert.match(markup, /Cota diária · 300 min/);
  assert.match(markup, /Renova às /);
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

test("empty quota buckets render empty vessels without a misleading fill", () => {
  const markup = renderDailyQuotaMarkup({
    ...quota,
    usedMinutes: 0,
    reservedMinutes: 0,
    remainingMinutes: 300,
  });

  assert.match(markup, /aria-valuenow="0" aria-valuetext="0 min usados de 300 min"/);
  assert.match(markup, /class="daily-quota-pot is-empty" style="--quota-level: 0\.0%"/);
  assert.match(markup, /class="daily-quota-pot" style="--quota-level: 100\.0%"/);
});
