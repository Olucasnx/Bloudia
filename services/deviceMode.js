export const DESKTOP_BREAKPOINT = 761;

export function normalizeDeviceMode(mode) {
  return mode === "mobile" ? "mobile" : "auto";
}

export function resolveDeviceLayout({ mode = "auto", viewportWidth = 0, coarsePointer = false, noHover = false } = {}) {
  if (normalizeDeviceMode(mode) === "mobile") return "mobile";
  if (Number(viewportWidth) < DESKTOP_BREAKPOINT || (coarsePointer && noHover)) return "mobile";
  return "desktop";
}
