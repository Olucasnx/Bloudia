const REQUIRED_FILES = ["index.html", "styles.css", "script.js"];

function fileMap(project) {
  const files = Array.isArray(project?.files) ? project.files : [];
  return new Map(files
    .filter((file) => file && REQUIRED_FILES.includes(file.path) && typeof file.content === "string")
    .map((file) => [file.path, file.content]));
}

function hasNonEmptyTag(html, tag) {
  const match = html.match(new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)<\\/${tag}\\s*>`, "i"));
  return Boolean(match && match[1].replace(/<[^>]*>/g, " ").trim());
}

function hasExternalRuntimeDependency(html, css, script) {
  const externalHtmlResource = /<(?:script|link|iframe|img|source|video|audio|object|embed|image|use)\b[^>]*\b(?:src|srcset|href|data)\s*=\s*(?:"|')?\s*(?:https?:)?\/\//i.test(html);
  const unavailableLocalMedia = /<(?:img|source|video|audio)\b[^>]*\b(?:src|srcset)\s*=\s*(?:"|')\s*(?!data:|blob:|#)[^"']+/i.test(html);
  const cssResourceValues = Array.from(css.matchAll(/url\(\s*(["']?)(.*?)\1\s*\)/gi), (match) => match[2].trim());
  const externalCssResource = /@import\b/i.test(css)
    || cssResourceValues.some((value) => value && !/^(?:data:|blob:|#)/i.test(value));
  const externalScriptRequest = /\b(?:fetch|XMLHttpRequest|WebSocket|EventSource)\b|\bnavigator\s*\.\s*sendBeacon\s*\(|\bimport\s*(?:\(|["'])|\bimport\s+[\w*{]/i.test(script);
  const scriptExecutionEscape = /\b(?:eval|Function)\s*\(/i.test(script)
    || /\bjavascript\s*:/i.test(html);
  return externalHtmlResource || unavailableLocalMedia || externalCssResource || externalScriptRequest || scriptExecutionEscape;
}

function hasOnlyConsoleOutput(script) {
  const withoutComments = script
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|\s)\/\/[^\n\r]*/g, "$1")
    .trim();
  if (!withoutComments || !/\bconsole\s*\.\s*log\s*\(/.test(withoutComments)) return false;
  const remainder = withoutComments
    .replace(/console\s*\.\s*log\s*\((?:[^()]|\([^()]*\))*\)\s*;?/g, "")
    .replace(/[;\s{}]/g, "");
  return remainder.length === 0;
}

function missingImageAlternative(html) {
  const tags = html.match(/<(?:img|svg)\b[^>]*>/gi) ?? [];
  return tags.some((tag) => {
    if (/\baria-hidden\s*=\s*["']true["']/i.test(tag) || /\brole\s*=\s*["']presentation["']/i.test(tag)) return false;
    if (/^<img\b/i.test(tag)) return !/\balt\s*=\s*(?:"[^"]*"|'[^']*')/i.test(tag);
    if (/\brole\s*=\s*["']img["']/i.test(tag)) {
      return !/\baria-label\s*=/i.test(tag) && !/\baria-labelledby\s*=/i.test(tag);
    }
    return false;
  });
}

export function reviewStaticSiteProject(project, { allowBloudiaBrand = false } = {}) {
  const files = fileMap(project);
  const html = files.get("index.html") ?? "";
  const css = files.get("styles.css") ?? "";
  const script = files.get("script.js") ?? "";
  const source = `${html}\n${css}\n${script}`;
  const findings = [];
  const add = (track, code, message, blocking = true) => findings.push({ track, code, message, blocking });

  // Design and content review.
  if (!hasNonEmptyTag(html, "title")) add("design", "missing-title", "Defina um título de página claro e específico.");
  if (!hasNonEmptyTag(html, "h1")) add("design", "missing-heading", "Crie um título principal visível que deixe claro o propósito do site.");
  if (!/<main\b/i.test(html)) add("design", "missing-main", "Organize o conteúdo principal dentro de um elemento main semântico.");
  if (!/<(?:svg|img|picture|canvas|video)\b/i.test(html) && !/\bbackground(?:-image)?\s*:/i.test(css)) {
    add("design", "missing-visual-anchor", "Inclua um elemento visual focal coerente com o briefing; evite uma página composta só por texto e cartões genéricos.");
  }
  if (/\b(?:lorem\s+ipsum|placeholder\s+text|image\s+placeholder|your\s+(?:company|text|brand)\s+here|texto\s+de\s+exemplo|insira\s+(?:seu|sua)\s+(?:texto|imagem|nome)|\[\s*todo\s*\])\b/i.test(source)) {
    add("context-data", "placeholder-content", "Substitua placeholders por conteúdo útil baseado no pedido; não invente dados específicos.");
  }
  if (!allowBloudiaBrand && /\bbloudia\b/i.test(source)) {
    add("context-data", "unrequested-bloudia-brand", "Remova o nome e a marca Bloudia: o usuário não pediu que este site fosse sobre o produto.");
  }

  // Frontend, accessibility, and responsive-design review.
  if (!/<html\b[^>]*\blang\s*=/i.test(html)) add("accessibility", "missing-language", "Declare o idioma principal no elemento html.");
  if (!/<meta\b[^>]*\bname\s*=\s*["']viewport["']/i.test(html)) add("fluidity", "missing-viewport", "Adicione a meta viewport para que a composição funcione em dispositivos móveis.");
  if (!/@media\b[^{}]*(?:min|max)-width\s*:/i.test(css) && !/@container\b/i.test(css)) {
    add("fluidity", "missing-responsive-layout", "Inclua uma adaptação explícita para telas estreitas; valide a navegação e a composição em celular.");
  }
  if (/<(?:a|button|input|select|textarea)\b/i.test(html) && !/:(?:focus-visible|focus)(?:\b|\s*[,:{])/i.test(css)) {
    add("accessibility", "missing-focus-style", "Defina um estado de foco visível para navegação por teclado.");
  }
  if (missingImageAlternative(html)) add("accessibility", "missing-image-alternative", "Dê alternativa acessível às imagens informativas e SVGs com role img; marque a decoração como aria-hidden.");
  if (/(?:^|[;{}\s])(?:animation|transition)\s*:/i.test(css)
    && !/@media\s*\(\s*prefers-reduced-motion\s*:\s*reduce\s*\)/i.test(css)) {
    add("accessibility", "missing-reduced-motion", "Reduza ou remova animações em prefers-reduced-motion sem ocultar conteúdo.");
  }

  // Functionality, security, and performance review.
  if (hasOnlyConsoleOutput(script)) add("functionality", "console-only-script", "Remova o script demonstrativo ou implemente uma interação útil solicitada pelo usuário.");
  if (/<button\b/i.test(html) && !/\baddEventListener\s*\(|\bon(?:click|change|submit)\s*=/i.test(`${html}\n${script}`)) {
    add("functionality", "unwired-button", "Conecte cada botão a uma ação real ou use um link semântico se ele apenas navega.");
  }
  if (hasExternalRuntimeDependency(html, css, script)) {
    add("security", "external-or-unsafe-runtime", "Remova dependências, imagens, fontes, imports e chamadas de rede externas; o site precisa funcionar offline com segurança.");
  }
  if (/\btransition\s*:\s*all\b/i.test(css)) {
    add("performance", "transition-all", "Anime apenas propriedades necessárias em vez de transition: all para manter a interface fluida.", false);
  }
  if (/(?:^|[;{}\s])animation\s*:[^;{}]*infinite/i.test(css)
    && !/prefers-reduced-motion/i.test(css)) {
    add("performance", "unbounded-motion", "Evite animação contínua sem necessidade e respeite a preferência de movimento reduzido.", false);
  }

  return {
    passed: findings.every((finding) => !finding.blocking),
    findings,
  };
}

export function formatStaticSiteReview(findings) {
  const items = (Array.isArray(findings) ? findings : []).filter((finding) => finding?.blocking);
  if (!items.length) return "";
  return [
    "REVISÃO DE QUALIDADE — uma revisão local por especialidades encontrou pontos que precisam de correção antes da entrega.",
    ...items.map((finding) => `Trilha ${finding.track}: ${finding.message}`),
    "Revise o briefing e as referências do usuário, mantenha os fatos e a identidade explicitamente pedidos, faça as correções necessárias e retorne novamente o JSON completo dos três arquivos. Não mencione esta revisão interna ao usuário.",
  ].join("\n");
}
