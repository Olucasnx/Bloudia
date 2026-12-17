export const STATIC_SITE_BASE_CHARGE_MS = 10 * 60 * 1000;
export const STATIC_SITE_SURCHARGE_THRESHOLD_MS = 11 * 60 * 1000;

/**
 * Static-site requests have a 10-minute minimum charge.
 * At 11 complete minutes of elapsed generation, the charge becomes
 * the 10-minute base plus the full elapsed duration.
 */
export function calculateStaticSiteQuotaCharge(durationMs) {
  const elapsedMs = Number.isFinite(Number(durationMs))
    ? Math.max(0, Math.floor(Number(durationMs)))
    : 0;

  return elapsedMs < STATIC_SITE_SURCHARGE_THRESHOLD_MS
    ? STATIC_SITE_BASE_CHARGE_MS
    : STATIC_SITE_BASE_CHARGE_MS + elapsedMs;
}
