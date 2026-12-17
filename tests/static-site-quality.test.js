import assert from "node:assert/strict";
import test from "node:test";
import { formatStaticSiteReview, reviewStaticSiteProject } from "../supabase/functions/_shared/static-site-quality.js";
import { makeReviewedStaticSiteProject } from "./fixtures/staticSiteFixtures.js";

test("professional sites need reusable design tokens and a composed grid or flex layout", () => {
  const project = makeReviewedStaticSiteProject();
  const css = project.files.find(({ path }) => path === "styles.css");
  css.content = css.content.replace(/:root\s*\{[^}]*\}/i, "");
  css.content = css.content.replace(/display\s*:\s*(?:grid|flex)/gi, "display: block");

  const review = reviewStaticSiteProject(project);
  const codes = new Set(review.findings.map(({ code }) => code));

  assert.equal(codes.has("missing-design-system"), true);
  assert.equal(codes.has("weak-layout-composition"), true);
  assert.equal(review.passed, true);
  assert.equal(review.findings.filter(({ code }) => ["missing-design-system", "weak-layout-composition"].includes(code)).every(({ blocking }) => !blocking), true);
});

test("a reviewed site passes the design, function, security, accessibility, performance and context tracks", () => {
  const review = reviewStaticSiteProject(makeReviewedStaticSiteProject());

  assert.equal(review.passed, true);
  assert.deepEqual(review.findings, []);
});

test("unrequested Bloudia branding and generic placeholders are blocking context and data findings", () => {
  const project = makeReviewedStaticSiteProject({ brand: true });
  project.files[0].content += "\n<!-- TODO: replace placeholder text -->";

  const review = reviewStaticSiteProject(project);

  assert.equal(review.passed, false);
  assert.deepEqual(review.findings.map(({ track, code }) => [track, code]), [
    ["context-data", "placeholder-content"],
    ["context-data", "unrequested-bloudia-brand"],
  ]);
  assert.match(formatStaticSiteReview(review.findings), /Trilha context-data/);
  assert.match(formatStaticSiteReview(review.findings), /não invente dados específicos/i);
});

test("an explicit request to use Bloudia branding does not trigger the anti-brand gate", () => {
  const review = reviewStaticSiteProject(makeReviewedStaticSiteProject({ brand: true }), { allowBloudiaBrand: true });

  assert.equal(review.passed, true);
  assert.equal(review.findings.some(({ code }) => code === "unrequested-bloudia-brand"), false);
});

test("the quality review rejects redirects and app-root links that could render Bloudia inside the preview", () => {
  const project = makeReviewedStaticSiteProject();
  const html = project.files.find(({ path }) => path === "index.html");
  const script = project.files.find(({ path }) => path === "script.js");
  html.content = html.content.replace('<a class="hero-link" href="#historia"', '<a class="hero-link" href="&#x2F;entrar"');
  script.content = 'window.location.assign("/");';

  const review = reviewStaticSiteProject(project);
  const codes = new Set(review.findings.map(({ code }) => code));

  assert.equal(review.passed, false);
  assert.equal(codes.has("unsafe-navigation-target"), true);
  assert.equal(codes.has("script-navigation-escape"), true);
  assert.match(formatStaticSiteReview(review.findings), /navegação apenas por âncoras válidas/i);
  assert.match(review.findings.find(({ code }) => code === "unsafe-navigation-target").message, /interface do Bloudia/i);

  html.content += '<button onclick="window.open(\'/\')">Continuar</button>';
  script.content = "";
  assert.equal(reviewStaticSiteProject(project).findings.some(({ code }) => code === "script-navigation-escape"), true);
});

test("forms must handle submit locally rather than reloading the preview", () => {
  const project = makeReviewedStaticSiteProject();
  project.files.find(({ path }) => path === "index.html").content += '<form action="/"><button type="submit">Enviar</button></form>';

  const unsafeReview = reviewStaticSiteProject(project);
  project.files.find(({ path }) => path === "script.js").content += '\ndocument.querySelector("form")?.addEventListener("submit", (event) => event.preventDefault());';
  const safeReview = reviewStaticSiteProject(project);

  assert.equal(unsafeReview.findings.some(({ code }) => code === "unsafe-form-submission"), true);
  assert.equal(safeReview.findings.some(({ code }) => code === "unsafe-form-submission"), false);
});

test("the quality review rejects copied Bloudia app chrome even when the site is about the brand", () => {
  const project = makeReviewedStaticSiteProject({ brand: true });
  project.files.find(({ path }) => path === "index.html").content += `
<div id="composer-form">
  <span>Plano gratuito</span>
  <p>Como posso ajudar você hoje?</p>
  <button>Chat</button><button>Agente</button><button>Site</button>
  <p>Não foi possível salvar as conversas neste dispositivo.</p>
</div>`;

  const review = reviewStaticSiteProject(project, { allowBloudiaBrand: true });

  assert.equal(review.passed, false);
  assert.equal(review.findings.some(({ code }) => code === "unrequested-bloudia-brand"), false);
  assert.equal(review.findings.some(({ code }) => code === "copied-bloudia-app-shell"), true);
});

test("a logo alone is not accepted as a visual focal point and a single-screen brief can stay intentionally compact", () => {
  const project = makeReviewedStaticSiteProject();
  const html = project.files.find(({ path }) => path === "index.html");
  html.content = html.content
    .replace(/<svg[\s\S]*?<\/svg>/, '<svg role="img" aria-label="Logotipo da marca"><path d="M0 0" /></svg>')
    .replace(/<section class="story"[\s\S]*?<\/section>/, "")
    .replace(/<section class="principles"[\s\S]*?<\/section>/, "");

  const defaultReview = reviewStaticSiteProject(project);
  const compactReview = reviewStaticSiteProject(project, { allowSingleScreen: true });

  assert.equal(defaultReview.findings.some(({ code }) => code === "missing-visual-anchor"), true);
  assert.equal(defaultReview.findings.some(({ code }) => code === "shallow-page-structure"), true);
  assert.equal(compactReview.findings.some(({ code }) => code === "shallow-page-structure"), false);
});

test("the senior review identifies offline, responsive, keyboard, reduced-motion and functional regressions", () => {
  const project = makeReviewedStaticSiteProject();
  const html = project.files.find(({ path }) => path === "index.html");
  const css = project.files.find(({ path }) => path === "styles.css");
  const script = project.files.find(({ path }) => path === "script.js");
  html.content = html.content
    .replace('lang="pt-BR"', "")
    .replace('<meta name="viewport" content="width=device-width, initial-scale=1">', "")
    .replace('aria-labelledby="art-title art-description"', 'role="img"');
  css.content = css.content
    .replace(/@media \(max-width: 760px\) \{[\s\S]*?\n\}/, "")
    .replace(/a:focus-visible, button:focus-visible \{[^}]+\}/, "")
    .replace(/@media \(prefers-reduced-motion: reduce\) \{[^\n]*/, "")
    .concat("\n@import url('https://fonts.example.invalid/font.css');");
  script.content = "console.log('ready');";

  const review = reviewStaticSiteProject(project);
  const codes = new Set(review.findings.map(({ code }) => code));

  assert.equal(review.passed, false);
  for (const code of [
    "missing-language",
    "missing-viewport",
    "missing-responsive-layout",
    "missing-focus-style",
    "missing-image-alternative",
    "missing-reduced-motion",
    "external-or-unsafe-runtime",
    "console-only-script",
    "unwired-button",
  ]) assert.equal(codes.has(code), true, `expected review finding ${code}`);
});


test("the quality review rejects embedded applications and dynamically created iframe previews", () => {
  const project = makeReviewedStaticSiteProject();
  const html = project.files.find(({ path }) => path === "index.html");
  const script = project.files.find(({ path }) => path === "script.js");

  html.content += '<iframe src="/"></iframe>';
  const embeddedHtmlReview = reviewStaticSiteProject(project);
  assert.equal(embeddedHtmlReview.passed, false);
  assert.equal(embeddedHtmlReview.findings.some(({ code }) => code === "external-or-unsafe-runtime"), true);

  html.content = html.content.replace('<iframe src="/"></iframe>', "");
  script.content += '\ndocument.querySelector("button")?.addEventListener("click", () => { const frame = document.createElement("iframe"); frame.src = "/"; document.body.append(frame); });';
  const dynamicFrameReview = reviewStaticSiteProject(project);
  assert.equal(dynamicFrameReview.passed, false);
  assert.equal(dynamicFrameReview.findings.some(({ code }) => code === "external-or-unsafe-runtime"), true);
  assert.match(dynamicFrameReview.findings.find(({ code }) => code === "external-or-unsafe-runtime").message, /interface do Bloudia/i);
});
