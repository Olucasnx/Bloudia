import { escapeHtml, icon, safeUrl } from "./dom.js";

function renderInline(source) {
  const codeSegments = [];
  let prepared = String(source).replace(/`([^`\n]+)`/g, (_match, code) => {
    const marker = `\u0000INLINE${codeSegments.length}\u0000`;
    codeSegments.push(`<code>${escapeHtml(code)}</code>`);
    return marker;
  });

  prepared = escapeHtml(prepared);
  prepared = prepared.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, (match, label, url) => {
    const safe = safeUrl(url.replaceAll("&amp;", "&"));
    if (!safe) return match;
    return `<a href="${escapeHtml(safe)}" target="_blank" rel="noopener noreferrer">${label}</a>`;
  });
  prepared = prepared
    .replace(/\*\*([^*\n]+)\*\*/g, "<strong>$1</strong>")
    .replace(/__([^_\n]+)__/g, "<strong>$1</strong>")
    .replace(/(^|[^*])\*([^*\n]+)\*(?!\*)/g, "$1<em>$2</em>")
    .replace(/(^|[^_])_([^_\n]+)_(?!_)/g, "$1<em>$2</em>")
    .replaceAll("\n", "<br>");

  return prepared.replace(/\u0000INLINE(\d+)\u0000/g, (_match, index) => codeSegments[Number(index)] ?? "");
}

function renderCodeBlock(language, source) {
  const label = language.trim() || "código";
  return `<section class="code-block"><div class="code-block-header"><span class="code-language">${escapeHtml(label)}</span><button class="code-copy" type="button" data-action="copy-code" aria-label="Copiar bloco de código">${icon("copy", 14)}<span>Copiar</span></button></div><pre tabindex="0" aria-label="Bloco de código"><code>${escapeHtml(source.replace(/\n$/, ""))}</code></pre></section>`;
}

export function renderMarkdown(markdown) {
  const source = String(markdown ?? "").replaceAll("\r\n", "\n").replaceAll("\r", "\n");
  const lines = source.split("\n");
  const blocks = [];
  let paragraph = [];
  let list = null;
  let index = 0;

  const flushParagraph = () => {
    if (!paragraph.length) return;
    blocks.push(`<p>${paragraph.map(renderInline).join("<br>")}</p>`);
    paragraph = [];
  };

  const flushList = () => {
    if (!list) return;
    const tag = list.type === "ordered" ? "ol" : "ul";
    blocks.push(`<${tag}>${list.items.map((item) => `<li>${renderInline(item)}</li>`).join("")}</${tag}>`);
    list = null;
  };

  while (index < lines.length) {
    const line = lines[index];
    const fence = line.match(/^\s*```([^`]*)\s*$/);
    if (fence) {
      flushParagraph();
      flushList();
      const codeLines = [];
      index += 1;
      while (index < lines.length && !/^\s*```\s*$/.test(lines[index])) {
        codeLines.push(lines[index]);
        index += 1;
      }
      if (index < lines.length) index += 1;
      blocks.push(renderCodeBlock(fence[1], codeLines.join("\n")));
      continue;
    }

    if (!line.trim()) {
      flushParagraph();
      flushList();
      index += 1;
      continue;
    }

    const heading = line.match(/^\s{0,3}(#{1,3})\s+(.+)$/);
    if (heading) {
      flushParagraph();
      flushList();
      const level = heading[1].length;
      blocks.push(`<h${level}>${renderInline(heading[2])}</h${level}>`);
      index += 1;
      continue;
    }

    const quote = line.match(/^\s{0,3}>\s?(.*)$/);
    if (quote) {
      flushParagraph();
      flushList();
      const quoteLines = [renderInline(quote[1])];
      index += 1;
      while (index < lines.length) {
        const nextQuote = lines[index].match(/^\s{0,3}>\s?(.*)$/);
        if (!nextQuote) break;
        quoteLines.push(renderInline(nextQuote[1]));
        index += 1;
      }
      blocks.push(`<blockquote>${quoteLines.join("<br>")}</blockquote>`);
      continue;
    }

    const unordered = line.match(/^\s*[-*+]\s+(.+)$/);
    const ordered = line.match(/^\s*\d+[.)]\s+(.+)$/);
    if (unordered || ordered) {
      flushParagraph();
      const type = ordered ? "ordered" : "unordered";
      if (list && list.type !== type) flushList();
      if (!list) list = { type, items: [] };
      list.items.push((unordered ?? ordered)[1]);
      index += 1;
      continue;
    }

    flushList();
    paragraph.push(line);
    index += 1;
  }

  flushParagraph();
  flushList();
  return blocks.join("");
}
