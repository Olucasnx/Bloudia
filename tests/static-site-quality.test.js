import assert from "node:assert/strict";
import test from "node:test";
import { formatStaticSiteReview, reviewStaticSiteProject } from "../supabase/functions/_shared/static-site-quality.js";
import { makeReviewedStaticSiteProject } from "./fixtures/staticSiteFixtures.js";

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
