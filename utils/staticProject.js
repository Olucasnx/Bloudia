export const STATIC_PROJECT_FILES = Object.freeze(["index.html", "styles.css", "script.js"]);
export const STATIC_PROJECT_MAX_TOTAL_CHARS = 28_000;
const MAX_TITLE_CHARS = 80;
const PROJECT_ID_PATTERN = /^[a-zA-Z0-9_-]{1,120}$/;

export function normalizeStaticProjectProposal(value) {
  if (!value || typeof value !== "object" || Array.isArray(value) || !Array.isArray(value.files)) return null;
  if (value.files.length !== STATIC_PROJECT_FILES.length) return null;

  const rawTitle = typeof value.title === "string" ? [...value.title].map((character) => {
    const code = character.codePointAt(0) ?? 0;
    return code <= 0x1f || code === 0x7f ? " " : character;
  }).join("").trim() : "";
  const title = rawTitle.slice(0, MAX_TITLE_CHARS) || "Meu site";
  const files = [];
  const seen = new Set();
  let totalChars = 0;

  for (const item of value.files) {
    if (!item || typeof item !== "object" || Array.isArray(item)) return null;
    const path = typeof item.path === "string" ? item.path : "";
    if (!STATIC_PROJECT_FILES.includes(path) || seen.has(path) || typeof item.content !== "string") return null;
    if (item.content.includes(String.fromCharCode(0)) || item.content.length > STATIC_PROJECT_MAX_TOTAL_CHARS) return null;
    totalChars += item.content.length;
    if (totalChars > STATIC_PROJECT_MAX_TOTAL_CHARS) return null;
    seen.add(path);
    files.push({ path, content: item.content });
  }

  if (seen.size !== STATIC_PROJECT_FILES.length || !files.find((file) => file.path === "index.html")?.content.trim()) return null;
  files.sort((left, right) => STATIC_PROJECT_FILES.indexOf(left.path) - STATIC_PROJECT_FILES.indexOf(right.path));
  return { title, files };
}

export function normalizeStaticProjectMessage(value) {
  const proposal = normalizeStaticProjectProposal(value);
  if (!proposal) return null;
  const projectId = typeof value.projectId === "string" && PROJECT_ID_PATTERN.test(value.projectId) ? value.projectId : "";
  const status = value.status === "approved" ? "approved" : value.status === "proposed" ? "proposed" : "";
  if (!projectId || !status) return null;
  return { ...proposal, projectId, status };
}

export function normalizeStaticProjectRecord(value) {
  const proposal = normalizeStaticProjectProposal(value);
  if (!proposal) return null;
  const id = typeof value.id === "string" && PROJECT_ID_PATTERN.test(value.id) ? value.id : "";
  const chatId = typeof value.chatId === "string" ? value.chatId.slice(0, 150) : "";
  if (!id || !chatId) return null;
  const createdAt = Number(value.createdAt) || Date.now();
  const updatedAt = Number(value.updatedAt) || createdAt;
  return { id, chatId, ...proposal, createdAt, updatedAt };
}

function escapeHtmlAttribute(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll('"', "&quot;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

function escapeRawTextEndTag(value, tagName) {
  const pattern = new RegExp(`</${tagName}`, "gi");
  return String(value ?? "").replace(pattern, `<\\/${tagName}`);
}

const PREVIEW_NAVIGATION_GUARD = `<script>(() => {
  document.addEventListener("click", (event) => {
    const anchor = event.target?.closest?.("a[href]");
    if (!anchor) return;

    const href = (anchor.getAttribute("href") ?? "").trim();
    const target = (anchor.getAttribute("target") ?? "").trim().toLowerCase();
    const isSameDocumentHash = href.startsWith("#") && (!target || target === "_self");

    // A srcdoc document inherits its embedding page's URL as its base URL.
    // Letting the browser process "#section" can therefore navigate the parent
    // app instead of scrolling inside this isolated preview.
    event.preventDefault();
    event.stopImmediatePropagation();

    if (!isSameDocumentHash) return;

    const rawId = href.slice(1);
    if (!rawId) {
      window.scrollTo({ top: 0, behavior: "instant" });
      return;
    }

    let id = rawId;
    try {
      id = decodeURIComponent(rawId);
    } catch {
      // Keep the literal fragment when it is not valid percent-encoding.
    }

    const destination = document.getElementById(id)
      || Array.from(document.getElementsByName(id))[0];
    destination?.scrollIntoView({
      behavior: window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth",
      block: "start",
    });
  }, true);
  document.addEventListener("submit", (event) => {
    event.preventDefault();
    event.stopImmediatePropagation();
  }, true);
  window.open = () => null;
})();</script>`;

export function buildStaticProjectPreviewDocument(value) {
  const proposal = normalizeStaticProjectProposal(value);
  if (!proposal) return "";

  const fileMap = new Map(proposal.files.map((file) => [file.path, file.content]));
  let html = fileMap.get("index.html") ?? "";
  html = html.replace(/<meta\b[^>]*\bhttp-equiv\s*=\s*(?:"\s*refresh\s*"|'\s*refresh\s*'|refresh\b)[^>]*>/gi, "");
  const styles = fileMap.get("styles.css") ?? "";
  const script = fileMap.get("script.js") ?? "";
  const styleTag = styles ? `<style>${escapeRawTextEndTag(styles, "style")}</style>` : "";
  const scriptTag = script ? `<script>${escapeRawTextEndTag(script, "script")}</script>` : "";

  if (styleTag) {
    if (/<\/head\s*>/i.test(html)) html = html.replace(/<\/head\s*>/i, `${styleTag}</head>`);
    else if (/<head\b[^>]*>/i.test(html)) html = html.replace(/<head\b[^>]*>/i, (head) => `${head}${styleTag}`);
    else html = `<head>${styleTag}</head>${html}`;
  }
  if (/<head\b[^>]*>/i.test(html)) html = html.replace(/<head\b[^>]*>/i, (head) => `${head}${PREVIEW_NAVIGATION_GUARD}`);
  else if (/<\/head\s*>/i.test(html)) html = html.replace(/<\/head\s*>/i, `${PREVIEW_NAVIGATION_GUARD}</head>`);
  else html = `<head>${PREVIEW_NAVIGATION_GUARD}</head>${html}`;
  if (scriptTag) {
    if (/<\/body\s*>/i.test(html)) html = html.replace(/<\/body\s*>/i, `${scriptTag}</body>`);
    else html += scriptTag;
  }

  const policy = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline' data:; img-src data: blob:; font-src data:; connect-src 'none'; media-src data: blob:; object-src 'none'; base-uri 'none'; form-action 'none'; frame-src 'none'; child-src 'none'; navigate-to 'none'";
  const policyTag = `<meta http-equiv="Content-Security-Policy" content="${escapeHtmlAttribute(policy)}">`;
  const doctypeMatch = html.match(/^\s*<!doctype\b[^>]*>/i);
  if (doctypeMatch) {
    html = `${doctypeMatch[0]}${policyTag}${html.slice(doctypeMatch[0].length)}`;
  } else {
    html = `<!doctype html>${policyTag}${html}`;
  }
  return html;
}
