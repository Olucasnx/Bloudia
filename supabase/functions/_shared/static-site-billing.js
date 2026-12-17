export const STATIC_SITE_BASE_CHARGE_MS = 10 * 60 * 1000;
export const STATIC_SITE_SURCHARGE_THRESHOLD_MS = 11 * 60 * 1000;

/**
 * Site creation has a 10-minute minimum charge.
 * At 11 complete minutes, charge the 10-minute base plus the full elapsed time.
 */
export function staticSiteBillableDurationMs(actualDurationMs) {
  if (!Number.isSafeInteger(actualDurationMs) || actualDurationMs < 0) {
    throw new RangeError("Invalid static-site generation duration");
  }
  return actualDurationMs < STATIC_SITE_SURCHARGE_THRESHOLD_MS
    ? STATIC_SITE_BASE_CHARGE_MS
    : STATIC_SITE_BASE_CHARGE_MS + actualDurationMs;
}
