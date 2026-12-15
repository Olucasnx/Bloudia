import assert from "node:assert/strict";
import test from "node:test";
import {
  calculateStaticSiteQuotaCharge,
  STATIC_SITE_BASE_CHARGE_MS,
  STATIC_SITE_SURCHARGE_THRESHOLD_MS,
} from "../supabase/functions/_shared/site-generation-quota.js";

test("static-site generation has a 10-minute minimum charge", () => {
  for (const elapsed of [0, 1, 60_000, 7 * 60_000, 10 * 60_000, 10 * 60_000 + 50_000, STATIC_SITE_SURCHARGE_THRESHOLD_MS - 1]) {
    assert.equal(calculateStaticSiteQuotaCharge(elapsed), STATIC_SITE_BASE_CHARGE_MS);
  }
});

test("the surcharge starts only when generation reaches 11 full minutes", () => {
  assert.equal(calculateStaticSiteQuotaCharge(STATIC_SITE_SURCHARGE_THRESHOLD_MS), 21 * 60_000);
  assert.equal(calculateStaticSiteQuotaCharge(12 * 60_000), 22 * 60_000);
  assert.equal(calculateStaticSiteQuotaCharge(15 * 60_000 + 30_000), 25 * 60_000 + 30_000);
});

test("invalid and negative durations cannot produce a negative charge", () => {
  assert.equal(calculateStaticSiteQuotaCharge(-1), STATIC_SITE_BASE_CHARGE_MS);
  assert.equal(calculateStaticSiteQuotaCharge(Number.NaN), STATIC_SITE_BASE_CHARGE_MS);
  assert.equal(calculateStaticSiteQuotaCharge("not-a-duration"), STATIC_SITE_BASE_CHARGE_MS);
});
