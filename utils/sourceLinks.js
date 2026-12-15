const MAX_SOURCE_COUNT = 6;
const MAX_SOURCE_TITLE_LENGTH = 180;
const MAX_SOURCE_URL_LENGTH = 2048;

export function normalizeSources(value) {
  if (!Array.isArray(value)) return [];
  const sources = [];
  const seen = new Set();

  for (const item of value) {
    if (!item || typeof item !== "object") continue;
    const rawUrl = String(item.url ?? item.uri ?? "").trim();
    if (!rawUrl || rawUrl.length > MAX_SOURCE_URL_LENGTH) continue;
    let parsedUrl;
    try {
      parsedUrl = new URL(rawUrl);
    } catch {
      continue;
    }
    if (!["https:", "http:"].includes(parsedUrl.protocol) || parsedUrl.username || parsedUrl.password) continue;
    const url = parsedUrl.href;
    if (seen.has(url)) continue;
    seen.add(url);

    const title = String(item.title ?? "").replace(/\s+/g, " ").trim().slice(0, MAX_SOURCE_TITLE_LENGTH)
      || parsedUrl.hostname;
    sources.push({ title, url });
    if (sources.length >= MAX_SOURCE_COUNT) break;
  }

  return sources;
}
