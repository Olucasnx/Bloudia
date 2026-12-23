import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { icon } from "../utils/dom.js";

const root = new URL("../", import.meta.url);
const html = await readFile(new URL("index.html", root), "utf8");
const cache = await readFile(new URL("service-worker.js", root), "utf8");
const helper = await readFile(new URL("utils/dom.js", root), "utf8");
const sprite = await readFile(new URL("assets/icons/sprite.svg", root), "utf8");
const designSystem = await readFile(new URL("styles/design-system.css", root), "utf8");
const attribution = await readFile(new URL("assets/icons/ATTRIBUTION.md", root), "utf8");

test("interface actions use sourced Lucide symbols and official Gmail/GitHub marks", () => {
  const functionalIcon = icon("search", 18, "search-test");
  const gmailIcon = icon("gmail", 21);
  const githubIcon = icon("github", 21);

  assert.match(functionalIcon, /class="bloudia-icon search-test"/);
  assert.match(functionalIcon, /href="\.\/assets\/icons\/sprite\.svg#lucide-search"/);
  assert.match(gmailIcon, /class="bloudia-icon bloudia-icon-brand"/);
  assert.match(gmailIcon, /sprite\.svg#brand-gmail/);
  assert.match(githubIcon, /sprite\.svg#brand-github/);
  assert.doesNotMatch(helper, /<path d=/);
  assert.doesNotMatch(functionalIcon, /<path\b/);
  assert.match(sprite, /<symbol id="lucide-search"/);
  assert.match(sprite, /<symbol id="brand-gmail"/);
  assert.match(sprite, /<symbol id="brand-github"/);
});

test("every registered icon alias resolves to an included sprite symbol", () => {
  const aliases = [...helper.matchAll(/^\s*(?:"([^"]+)"|([\w-]+)):\s*"((?:lucide|brand)-[\w-]+)"/gm)];
  assert.ok(aliases.length >= 55, `expected the complete shared icon catalogue, got ${aliases.length}`);
  for (const [, quoted, plain, symbol] of aliases) {
    assert.ok(sprite.includes(`id="${symbol}"`), `missing registered SVG symbol for ${quoted || plain}`);
  }
  assert.match(icon("__proto__"), /sprite\.svg#lucide-info/);
  assert.match(icon("search", 400), /width="128" height="128"/);
});

test("shared icon styling preserves the existing Bloudia palette and page layout", () => {
  const productTonePosition = html.indexOf("styles/product-tone.css?v=1");
  const designPosition = html.indexOf("styles/design-system.css?v=2");
  assert.ok(productTonePosition >= 0 && designPosition > productTonePosition);
  assert.match(cache, /CACHE_NAME = "bloudia-shell-v147"/);
  assert.match(cache, /\.\/styles\/design-system\.css/);
  assert.match(cache, /\.\/assets\/icons\/sprite\.svg/);
  assert.match(designSystem, /\.bloudia-icon\s*\{/);
  assert.match(designSystem, /stroke:\s*currentColor/);
  assert.match(designSystem, /\.bloudia-icon-brand/);
  assert.doesNotMatch(designSystem, /--(?:bg|surface|text|accent)\s*:/);
  assert.doesNotMatch(designSystem, /\.landing-(?:root|page|hero|feature|preview)|\.settings-dialog|\.composer-card/);
  assert.ok(html.includes("styles/freebuff.css?v=26"));
  assert.ok(html.includes("styles/product-tone.css?v=1"));
  assert.match(attribution, /Lucide Static 1\.94\.0[\s\S]*?ISC/);
  assert.match(attribution, /Simple Icons 16\.41\.0[\s\S]*?CC0-1\.0/);
});
