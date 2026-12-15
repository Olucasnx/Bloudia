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

function attributeValue(tag, name) {
  const match = tag.match(new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:\"([^\"]*)\"|'([^']*)'|([^\\s\"'=<>]+))`, "i"));
  return match ? (match[1] ?? match[2] ?? match[3] ?? "") : null;
}

function decodeHtmlAttribute(value) {
  return String(value ?? "")
    .replace(/&amp;/gi, "&")
    .replace(/&quot;/gi, '"')
    .replace(/&apos;|&#39;/gi, "'")
    .replace(/&#x0*2f;|&#0*47;/gi, "/")
    .replace(/&#x0*23;|&#0*35;/gi, "#");
}

function decodedFragment(value) {
  const fragment = decodeHtmlAttribute(value).slice(1);
  try { return decodeURIComponent(fragment); } catch { return fragment; }
}

function getIdSet(html) {
  const ids = new Set();
  for (const match of html.matchAll(/(?:^|\s)id\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/gim)) {
    ids.add(decodeHtmlAttribute(match[1] ?? match[2] ?? match[3] ?? ""));
  }
  return ids;
}

function findNavigationIssues(html, script) {
  const ids = getIdSet(html);
  let unsafeLink = false;
  let missingAnchor = false;
  for (const match of html.matchAll(/<a\b[^>]*>/gi)) {
    const rawHref = attributeValue(match[0], "href");
    if (rawHref === null) continue;
    const href = decodeHtmlAttribute(rawHref).trim();
    const rawTarget = attributeValue(match[0], "target");
    const target = rawTarget === null ? "" : decodeHtmlAttribute(rawTarget).trim().toLowerCase();
    if (href.startsWith("#") && (href.length === 1 || ids.has(decodedFragment(href)))
      && (!target || target === "_self")) continue;
    if (/^(?:mailto|tel):/i.test(href) && (!target || target === "_self")) continue;
    if (href.startsWith("#")) missingAnchor = true;
    unsafeLink = true;
  }

  const inlineHandlers = Array.from(html.matchAll(/\bon[a-z]+\s*=\s*(?:"([^"]*)"|'([^']*)')/gi), (match) => match[1] ?? match[2] ?? "").join("\n");
  const executableCode = `${script}\n${inlineHandlers}`
    .replace(/<!--([\s\S]*?)-->/g, "")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|\s)\/\/[^\n\r]*/g, "$1");
  const scriptNavigation = /\b(?:window|globalThis)\s*\.\s*open\s*\(/i.test(executableCode)
    || /\b(?:(?:window|document|globalThis)\s*\.\s*)?location\s*\.\s*(?:assign|replace)\s*\(/i.test(executableCode)
    || /\b(?:(?:window|document|globalThis)\s*\.\s*)?location(?:\s*\.\s*href)?\s*=(?!=)/i.test(executableCode)
    || /<meta\b[^>]*\bhttp-equiv\s*=\s*["']?\s*refresh\b/i.test(html);
  const hasForm = /<form\b/i.test(html);
  const handlesSubmit = /\baddEventListener\s*\(\s*["']submit["']/i.test(executableCode) && /\bpreventDefault\s*\(/i.test(executableCode)
    || /<form\b[^>]*\bonsubmit\s*=\s*["'][^"']*(?:preventDefault\s*\(|return\s+false)[^"']*["']/i.test(html);
  const unsafeFormSubmission = hasForm && !handlesSubmit;
  if (/<base\b/i.test(html)) unsafeLink = true;
  return { unsafeLink, missingAnchor, scriptNavigation, unsafeFormSubmission };
}

function hasSubstantiveVisualAnchor(html, css) {
  const main = html.match(/<main\b[^>]*>([\s\S]*?)<\/main\s*>/i)?.[1] ?? html;
  const mediaTags = main.match(/<(?:img|picture|canvas|video)\b[^>]*>/gi) ?? [];
  if (mediaTags.some((tag) => {
    const label = `${attributeValue(tag, "alt") ?? ""} ${attributeValue(tag, "aria-label") ?? ""}`;
    return !/\b(?:logo|logotipo|marca|brand|ícone|icon)\b/i.test(label);
  })) return true;

  const svgBlocks = main.match(/<svg\b[^>]*>[\s\S]*?<\/svg\s*>/gi) ?? [];
  if (svgBlocks.some((svg) => {
    const openingTag = svg.match(/^<svg\b[^>]*>/i)?.[0] ?? "";
    const label = `${attributeValue(openingTag, "aria-label") ?? ""} ${svg.match(/<title\b[^>]*>([\s\S]*?)<\/title\s*>/i)?.[1] ?? ""}`;
    if (/\b(?:logo|logotipo|marca|brand|ícone|icon|símbolo da marca)\b/i.test(label)) return false;
    return (svg.match(/<(?:path|polygon|polyline|rect|circle|ellipse|line|image)\b/gi) ?? []).length >= 3;
  })) return true;

  return /\b(?:background-image|background)\s*:\s*(?:url\s*\(|(?:linear|radial|conic)-gradient\s*\()/i.test(css);
}

function hasDesignSystemTokens(css) {
  const root = css.match(/:root\s*\{([^}]*)\}/i)?.[1] ?? "";
  const declared = [...root.matchAll(/--[a-z0-9_-]+\s*:/gi)].length;
  const used = new Set(
    [...css.matchAll(/var\(\s*(--[a-z0-9_-]+)/gi)].map((match) => match[1]),
  );
  return declared >= 4 && used.size >= 3;
}

function hasComposedLayout(css) {
  return /\bdisplay\s*:\s*(?:grid|flex)\b/i.test(css)
    && /(?:\bmax-width\s*:|\bminmax\s*\(|\bclamp\s*\()/i.test(css);
}

function hasMultipleContentSections(html) {
  const main = html.match(/<main\b[^>]*>([\s\S]*?)<\/main\s*>/i)?.[1] ?? "";
  const sections = main.match(/<(?:section|article)\b/gi) ?? [];
  const secondaryHeadings = main.match(/<h[2-6]\b/gi) ?? [];
  return sections.length >= 2 || secondaryHeadings.length >= 2;
}

function hasBloudiaAppShellImitation(source) {
  const markers = [
    /\bplano gratuito\b/i,
    /\bcomo posso ajudar voc[eê] hoje\??/i,
    /\bentre para começar uma conversa\b/i,
    /\bexplique um assunto[\s\S]{0,240}\brev(?:ise|iew) um texto\b/i,
    /\bchat[\s\S]{0,100}\bagente[\s\S]{0,100}\bsite\b/i,
    /\bnão foi possível salvar as conversas neste dispositivo\b/i,
  ];
  const matchedMarkers = markers.filter((pattern) => pattern.test(source)).length;
  const copiedAppMarkup = /(?:^|\s)id\s*=\s*["'](?:composer-root|composer-form|message-input|chat-root|drawer-root)["']/im.test(source)
    || /\bstatic-project-workspace\b/i.test(source);
  return copiedAppMarkup || matchedMarkers >= 3;
}

function hasExternalRuntimeDependency(html, css, script) {
  const embeddedFrame = /<iframe\b/i.test(html) || /createElement\s*\(\s*["']iframe["']\s*\)|(?:\.src|setAttribute\s*\(\s*["']src["'])[^;\n]{0,160}(?:["']\/|["']https?:)/i.test(script);
  const externalHtmlResource = /<(?:script|link|iframe|img|source|video|audio|object|embed|image|use)\b[^>]*\b(?:src|srcset|href|data)\s*=\s*(?:"|')?\s*(?:https?:)?\/\//i.test(html);
  const unavailableLocalMedia = /<(?:img|source|video|audio)\b[^>]*\b(?:src|srcset)\s*=\s*(?:"|')\s*(?!data:|blob:|#)[^"']+/i.test(html);
  const cssResourceValues = Array.from(css.matchAll(/url\(\s*(["']?)(.*?)\1\s*\)/gi), (match) => match[2].trim());
  const externalCssResource = /@import\b/i.test(css)
    || cssResourceValues.some((value) => value && !/^(?:data:|blob:|#)/i.test(value));
  const externalScriptRequest = /\b(?:fetch|XMLHttpRequest|WebSocket|EventSource)\b|\bnavigator\s*\.\s*sendBeacon\s*\(|\bimport\s*(?:\(|["'])|\bimport\s+[\w*{]/i.test(script);
  const scriptExecutionEscape = /\b(?:eval|Function)\s*\(/i.test(script)
    || /\bjavascript\s*:/i.test(html);
  return embeddedFrame || externalHtmlResource || unavailableLocalMedia || externalCssResource || externalScriptRequest || scriptExecutionEscape;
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

export function reviewStaticSiteProject(project, { allowBloudiaBrand = false, allowSingleScreen = false } = {}) {
  const files = fileMap(project);
  const html = files.get("index.html") ?? "";
  const css = files.get("styles.css") ?? "";
  const script = files.get("script.js") ?? "";
  const source = `${html}\n${css}\n${script}`;
  const findings = [];
  const add = (track, code, message, blocking = true) => findings.push({ track, code, message, blocking });

  // Design and content review.
  if (!hasDesignSystemTokens(css)) {
    add("design", "missing-design-system", "Defina um sistema visual reutilizável em :root, com pelo menos quatro tokens de cor, tipografia, espaçamento ou acabamento, e reutilize-os com var().");
  }
  if (!hasComposedLayout(css)) {
    add("design", "weak-layout-composition", "Construa uma composição com CSS Grid ou Flexbox e limites de largura ou medidas fluidas; evite uma página formada apenas por blocos empilhados.");
  }
  if (!hasNonEmptyTag(html, "title")) add("design", "missing-title", "Defina um título de página claro e específico.");
  if (!hasNonEmptyTag(html, "h1")) add("design", "missing-heading", "Crie um título principal visível que deixe claro o propósito do site.");
  if (!/<main\b/i.test(html)) add("design", "missing-main", "Organize o conteúdo principal dentro de um elemento main semântico.");
  if (!hasSubstantiveVisualAnchor(html, css)) {
    add("design", "missing-visual-anchor", "Inclua um ponto focal visual autoral no conteúdo principal; um logotipo isolado não substitui a arte da página.");
  }
  if (!allowSingleScreen && !hasMultipleContentSections(html)) {
    add("design", "shallow-page-structure", "Desenvolva a página além do hero: crie ao menos duas seções substantivas com conteúdo específico; preserve uma tela única apenas quando isso tiver sido solicitado explicitamente.");
  }
  if (/\b(?:lorem\s+ipsum|placeholder\s+text|image\s+placeholder|your\s+(?:company|text|brand)\s+here|texto\s+de\s+exemplo|insira\s+(?:seu|sua)\s+(?:texto|imagem|nome)|\[\s*todo\s*\])\b/i.test(source)) {
    add("context-data", "placeholder-content", "Substitua placeholders por conteúdo útil baseado no pedido; não invente dados específicos.");
  }
  if (!allowBloudiaBrand && /\bbloudia\b/i.test(source)) {
    add("context-data", "unrequested-bloudia-brand", "Remova o nome e a marca Bloudia: o usuário não pediu que este site fosse sobre o produto.");
  }
  if (hasBloudiaAppShellImitation(source)) {
    add("context-data", "copied-bloudia-app-shell", "Remova a cópia da interface interna do Bloudia (tela de conversa, controles Chat/Agente/Site, plano, autenticação ou avisos); crie uma interface própria para o briefing.");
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

  // Functionality, navigation safety, security, and performance review.
  const navigation = findNavigationIssues(html, script);
  if (navigation.unsafeLink) {
    add("functionality", "unsafe-navigation-target", "Mantenha os links na página: use apenas âncoras #id já existentes. Não use href '/', caminhos relativos ou rotas do app; na prévia eles podem abrir a própria interface do Bloudia.");
  }
  if (navigation.missingAnchor) {
    add("functionality", "missing-anchor-target", "Cada âncora #id deve apontar para uma seção existente no mesmo documento.");
  }
  if (navigation.scriptNavigation) {
    add("security", "script-navigation-escape", "Remova window.open, redirecionamentos via HTML e mudanças de window.location, inclusive em onclick; ações de botões devem permanecer dentro do site local e não navegar para o app hospedeiro.");
  }
  if (navigation.unsafeFormSubmission) {
    add("functionality", "unsafe-form-submission", "Impeça o envio padrão de formulários com preventDefault e dê uma resposta local; formulários não podem recarregar o app hospedeiro nem enviar dados.");
  }
  if (hasOnlyConsoleOutput(script)) add("functionality", "console-only-script", "Remova o script demonstrativo ou implemente uma interação útil solicitada pelo usuário.");
  if (/<button\b/i.test(html) && !/\baddEventListener\s*\(|\bon(?:click|change|submit)\s*=/i.test(`${html}\n${script}`)) {
    add("functionality", "unwired-button", "Conecte cada botão a uma ação real ou use um link semântico se ele apenas navega.");
  }
  if (hasExternalRuntimeDependency(html, css, script)) {
    add("security", "external-or-unsafe-runtime", "Remova iframes, aplicações incorporadas, dependências, imagens, fontes, imports e chamadas de rede externas. O site deve ser independente: nenhum botão pode carregar ou reproduzir a interface do Bloudia dentro dele; implemente ações locais no próprio documento.");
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
    "Revise o briefing e as referências do usuário. Entregue direção de arte própria, sistema de design consistente, composição editorial bem resolvida, conteúdo específico e responsividade real. Evite templates genéricos e repetição de cartões. Preserve a navegação apenas por âncoras válidas no mesmo documento. Não copie a interface do Bloudia nem navegue para o app hospedeiro. Corrija os defeitos e retorne novamente o JSON completo dos três arquivos. Não mencione esta revisão interna ao usuário.",
  ].join("\n");
}
