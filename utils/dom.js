const ICONS = Object.freeze({
  menu: "lucide-menu",
  close: "lucide-x",
  plus: "lucide-plus",
  search: "lucide-search",
  settings: "lucide-settings",
  chevron: "lucide-chevron-down",
  link: "lucide-link",
  send: "lucide-send",
  arrowUp: "lucide-arrow-up",
  arrowUpDown: "lucide-arrow-up-down",
  stop: "lucide-square",
  paperclip: "lucide-paperclip",
  copy: "lucide-copy",
  check: "lucide-check",
  refresh: "lucide-refresh-cw",
  pin: "lucide-pin",
  edit: "lucide-pencil",
  trash: "lucide-trash-2",
  sun: "lucide-sun",
  moon: "lucide-moon",
  key: "lucide-key-round",
  spark: "lucide-sparkles",
  chat: "lucide-message-circle",
  file: "lucide-file-text",
  folder: "lucide-folder",
  info: "lucide-info",
  eye: "lucide-eye",
  eyeOff: "lucide-eye-off",
  arrow: "lucide-arrow-up-right",
  lock: "lucide-lock-keyhole",
  shield: "lucide-shield-check",
  clock: "lucide-clock-3",
  mic: "lucide-mic",
  volume: "lucide-volume-2",
  volumeOff: "lucide-volume-x",
  bell: "lucide-bell",
  user: "lucide-user-round",
  gauge: "lucide-gauge",
  gift: "lucide-gift",
  grid: "lucide-layout-grid",
  creditCard: "lucide-credit-card",
  code: "lucide-code-xml",
  palette: "lucide-palette",
  keyboard: "lucide-keyboard",
  archive: "lucide-archive",
  chevronRight: "lucide-chevron-right",
  arrowLeft: "lucide-arrow-left",
  "arrow-up-right": "lucide-arrow-up-right",
  "arrow-up": "lucide-arrow-up",
  "message-square": "lucide-message-square",
  "messages-square": "lucide-messages-square",
  "code-2": "lucide-code-xml",
  bot: "lucide-bot",
  "panels-top-left": "lucide-panels-top-left",
  calendar: "lucide-calendar-days",
  lightbulb: "lucide-lightbulb",
  externalLink: "lucide-external-link",
  brain: "lucide-brain",
  mail: "lucide-mail",
  gmail: "brand-gmail",
  github: "brand-github",
});

export function icon(name, size = 20, className = "") {
  const iconName = String(name ?? "info");
  const symbol = Object.hasOwn(ICONS, iconName) ? ICONS[iconName] : ICONS.info;
  const pixelSize = Number.isFinite(Number(size)) ? Math.max(8, Math.min(128, Math.round(Number(size)))) : 20;
  const safeClass = String(className).replace(/["<>]/g, "").trim();
  const classes = ["bloudia-icon", symbol.startsWith("brand-") ? "bloudia-icon-brand" : "", safeClass].filter(Boolean).join(" ");
  return `<svg class="${classes}" width="${pixelSize}" height="${pixelSize}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" focusable="false" aria-hidden="true"><use href="./assets/icons/sprite.svg#${symbol}"></use></svg>`;
}

export function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

export function makeId(prefix = "id") {
  if (globalThis.crypto?.randomUUID) return `${prefix}-${globalThis.crypto.randomUUID()}`;
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export function safeUrl(value) {
  try {
    const parsed = new URL(String(value));
    if (parsed.protocol === "https:" || parsed.protocol === "http:") return parsed.href;
  } catch {
    // URL inválida: links de origem não confiável não são renderizados como links.
  }
  return null;
}
