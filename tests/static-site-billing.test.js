import assert from "node:assert/strict";
import test from "node:test";
import {
  STATIC_SITE_BASE_CHARGE_MS,
  staticSiteBillableDurationMs,
} from "../supabase/functions/_shared/static-site-billing.js";

test("site generation charges the 10-minute minimum below 11 complete minutes", () => {
  assert.equal(staticSiteBillableDurationMs(0), 10 * 60 * 1000);
  assert.equal(staticSiteBillableDurationMs(2 * 60 * 1000), 10 * 60 * 1000);
  assert.equal(staticSiteBillableDurationMs(10 * 60 * 1000), 10 * 60 * 1000);
  assert.equal(staticSiteBillableDurationMs(10 * 60 * 1000 + 59_999), 10 * 60 * 1000);
});

test("at 11 minutes, the base 10 minutes are added to the full generation duration", () => {
  assert.equal(staticSiteBillableDurationMs(11 * 60 * 1000), 21 * 60 * 1000);
  assert.equal(staticSiteBillableDurationMs(12 * 60 * 1000), 22 * 60 * 1000);
  assert.equal(staticSiteBillableDurationMs(15 * 60 * 1000 + 30_000), 25 * 60 * 1000 + 30_000);
});

test("invalid generation durations are rejected", () => {
  assert.throws(() => staticSiteBillableDurationMs(-1), RangeError);
  assert.throws(() => staticSiteBillableDurationMs(1.5), RangeError);
  assert.ok(STATIC_SITE_BASE_CHARGE_MS > 0);
});
