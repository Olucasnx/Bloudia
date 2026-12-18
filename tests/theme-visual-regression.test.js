import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { brandMarkMarkup } from "../components/BrandMark.js";
import { icon } from "../utils/dom.js";

const css = await readFile(new URL("../styles/freebuff.css", import.meta.url), "utf8");
const app = await readFile(new URL("../app.js", import.meta.url), "utf8");
const chat = await readFile(new URL("../components/ChatArea.js", import.meta.url), "utf8");
const html = await readFile(new URL("../index.html", import.meta.url), "utf8");
const appIcon = await readFile(new URL("../assets/app-icon.svg", import.meta.url), "utf8");
const manifest = await readFile(new URL("../manifest.webmanifest", import.meta.url), "utf8");

test("dark and light palettes use the exact shared FreeBuff-inspired semantic colors", () => {
  assert.match(css, /--bg:\s*#121212/);
  assert.match(css, /--surface:\s*#1C1C1C/);
  assert.match(css, /--border:\s*#3F3F3F/);
  assert.match(css, /--icon:\s*#A0A0A0/);
  assert.match(css, /--text:\s*#FFFFFF/);
  assert.match(css, /--muted:\s*#A0A0A0/);
  assert.match(css, /--accent:\s*#3B82F6/);
  assert.match(css, /:root\[data-theme="light"\][\s\S]*?--bg:\s*#FFFFFF/);
  assert.match(css, /:root\[data-theme="light"\][\s\S]*?--surface:\s*#F5F5F5/);
  assert.match(css, /:root\[data-theme="light"\][\s\S]*?--border:\s*#E0E0E0/);
  assert.match(css, /:root\[data-theme="light"\][\s\S]*?--icon:\s*#6B7280/);
  assert.match(css, /:root\[data-theme="light"\][\s\S]*?--text:\s*#121212/);
  assert.match(css, /:root\[data-theme="light"\][\s\S]*?--accent-soft:\s*#EFF6FF/);
});

test("theme preference is resolved before paint and respects system color preference", () => {
  assert.ok(html.includes('localStorage.getItem("bloudia-theme-preference")'));
  assert.ok(html.includes('["light", "dark", "system"].includes(savedPreference)'));
  assert.ok(html.includes("styles/freebuff.css?v=21"));
  assert.ok(html.includes('matchMedia("(prefers-color-scheme: dark)").matches'));
  assert.ok(html.includes("document.documentElement.dataset.theme = theme"));
  assert.ok(html.includes('data-theme="dark"'));
  assert.ok(css.includes("background: var(--bg) !important"));
});

test("landing overlay spans the viewport so signed-out pages cannot reveal the chat behind its edges", () => {
  assert.match(css, /\.landing-root\s*\{[^}]*position:\s*fixed !important[^}]*inset:\s*0 !important[^}]*z-index:\s*70 !important[^}]*width:\s*100% !important[^}]*margin:\s*0 !important/s);
  assert.match(css, /\.landing-page\s*\{[^}]*width:\s*min\(calc\(100% - 32px\), 1080px\) !important/s);
});

test("the tactile styling stays on main surfaces without boxing tiny sidebar controls", () => {
  assert.match(css, /:root\[data-theme\] body:not\(\.landing-active\) \.sidebar-search[\s\S]*?background:\s*transparent !important/);
  assert.match(css, /html:root\[data-theme\] body:not\(\.landing-active\) #app-shell \.app-main \.chat-area\.is-welcome \.suggestion-grid > button\.suggestion-card,[\s\S]*?background:\s*var\(--surface\) !important[\s\S]*?box-shadow:\s*var\(--depth-card\) !important/);
  assert.match(css, /:root\[data-theme\] body:not\(\.landing-active\) \.composer-card[\s\S]*?border-color:\s*var\(--border\) !important[\s\S]*?opacity:\s*1 !important/);
  const tactileLayer = css.slice(css.indexOf("/* Discreet 3D finish"));
  assert.doesNotMatch(tactileLayer, /\.icon-button[\s\S]*?box-shadow:/);
  assert.doesNotMatch(tactileLayer, /\.conversation-open[\s\S]*?box-shadow:/);
});

test("composer matches the taller reference card with large text and a blue send control", () => {
  assert.match(css, /form\.composer-card\s*\{[^}]*min-height:\s*188px !important[^}]*border-radius:\s*28px !important/s);
  assert.match(css, /\.composer-textarea:focus-visible[\s\S]*?font-size:\s*clamp\(20px, 4\.2vw, 30px\) !important/);
  assert.match(css, /\.composer-submit\s*\{[\s\S]*?background:\s*var\(--accent\) !important/);
  assert.match(css, /\.composer-submit svg\s*\{[\s\S]*?width:\s*25px !important/);
});

test("mobile composer uses a compact footprint with layered tactile depth", () => {
  assert.match(css, /min-height:\s*124px !important/);
  assert.match(css, /font-size:\s*18px !important/);
  assert.match(css, /width:\s*44px !important[\s\S]*?height:\s*44px !important/);
  assert.match(css, /inset 0 1px 0 rgb\(255 255 255 \/ 24%\), 0 4px 0 color-mix/);
  assert.match(css, /box-shadow: 0 4px 0 color-mix\(in srgb, var\(--border\) 55%, var\(--bg\)\)/);
});

test("composer focus stays on the outer field and the send action is visible in welcome state", () => {
  assert.match(css, /\.composer-card:focus-within\s*\{[^}]*outline:\s*none !important/s);
  assert.doesNotMatch(css, /composer-card:focus-within\s*\{[^}]*outline:\s*2px solid var\(--accent\)/s);
  assert.match(css, /\.composer-textarea,[\s\S]*?\.composer-textarea:focus-visible\s*\{[\s\S]*?outline:\s*0 !important/);
  assert.match(css, /\.composer-submit\s*\{[\s\S]*?display:\s*inline-flex !important/);
  assert.match(css, /placeholder-shown\) \.composer-submit\s*\{\s*display:\s*inline-flex !important/);
});

test("the site-wide 3D finish is restrained, with separated cards on mobile", () => {
  assert.ok(html.includes("styles/freebuff.css?v=21"));
  assert.match(css, /--depth-card:\s*inset 0 1px 0 var\(--depth-highlight\), 0 2px 0 var\(--depth-edge\)/);
  assert.match(css, /:root\[data-theme\] \.settings-dialog,[\s\S]*?box-shadow:\s*var\(--depth-panel\) !important/);
  assert.match(css, /:root\[data-theme\] \.landing-feature\s*\{[^}]*padding: 16px !important[^}]*border: 1px solid var\(--border\) !important[^}]*background: var\(--surface\) !important/s);
  assert.match(css, /:root\[data-theme\] \.suggestion-card,[\s\S]*?:root\[data-theme\] \.landing-feature,[\s\S]*?box-shadow: var\(--depth-card\) !important/);
  assert.match(css, /:root\[data-theme\] \.settings-integration-row[\s\S]*?box-shadow: var\(--depth-card\) !important/);
  assert.match(css, /:root\[data-theme\] \.textarea-large,[\s\S]*?box-shadow: inset 0 1px 2px/);
  const mobileFinish = css.slice(css.lastIndexOf("@media (max-width: 600px)"));
  assert.match(mobileFinish, /--depth-card:\s*inset 0 1px 0 var\(--depth-highlight\), 0 1px 0 var\(--depth-edge\)/);
  assert.match(mobileFinish, /\.suggestion-grid\s*\{\s*gap: 6px !important/);
  assert.match(mobileFinish, /suggestion-grid > button\.suggestion-card[\s\S]*?border: 0 !important;[\s\S]*?border-radius: 0 !important;[\s\S]*?background: transparent !important;[\s\S]*?box-shadow: none !important/);
  assert.match(mobileFinish, /form\.composer-card\s*\{\s*border-width: 1px !important;\s*box-shadow: 0 2px 0/);
  assert.match(mobileFinish, /\.composer-submit:active:not\(:disabled\)\s*\{\s*transform: translateY\(1px\) !important/);
  assert.match(mobileFinish, /\.sidebar-footer[\s\S]*?flex: none !important/);
  assert.match(mobileFinish, /\.sidebar-header \.brand-lockup \.brand-mark\s*\{\s*-webkit-mask: none !important;\s*mask: none !important/);
  assert.match(mobileFinish, /\.settings-list-row\s*\{[\s\S]*?border-bottom: 1px solid var\(--border\) !important;[\s\S]*?background: transparent !important;[\s\S]*?box-shadow: none !important/);
});

test("success notices are composer-anchored and automatically disappear after three seconds", () => {
  assert.match(app, /composerTop \+ 12/);
  assert.match(app, /type === "error" \? 5200 : 3000/);
});

test("brand identity preserves the circular flow silhouette in accessible SVG and app icon", () => {
  const decorative = brandMarkMarkup({ className: "welcome-mark", decorative: true });
  assert.match(decorative, /<svg class="app-mark-glyph"[^>]*viewBox="0 0 48 48"/);
  assert.match(decorative, /class="app-mark-core"/);
  assert.match(decorative, /class="app-mark-flow"/);
  assert.match(decorative, /aria-hidden="true"/);
  assert.doesNotMatch(decorative, /<span class="app-mark-glyph">b<\/span>/);
  assert.match(brandMarkMarkup(), /role="img" aria-label="Bloudia"/);
  assert.match(css, /\.app-mark-glyph[\s\S]*?width:\s*1em !important[\s\S]*?height:\s*1em !important/);
  assert.match(css, /\.app-mark-core,[\s\S]*?\.app-mark-flow\s*\{\s*fill:\s*currentColor !important;\s*stroke:\s*none !important/);
  assert.match(decorative, /translate\(-33\.6 -33\.6\) scale\(2\.4\)/);
  assert.match(appIcon, /translate\(-33\.6 -33\.6\) scale\(2\.4\)/);
  assert.match(html, /assets\/app-icon\.svg\?v=9/);
  assert.match(manifest, /assets\/app-icon\.svg\?v=9/);
  assert.match(appIcon, /viewBox="0 0 48 48"/);
  for (const path of decorative.matchAll(/d="([^"]+)"/g)) assert.ok(appIcon.includes(path[1]));
});

test("welcome suggestions render four distinct outline icons instead of the fallback info icon", () => {
  assert.match(chat, /\["message-square", "edit", "calendar", "lightbulb"\]/);
  for (const name of ["message-square", "edit", "calendar", "lightbulb"]) {
    const svg = icon(name, 18);
    assert.match(svg, /<svg/);
    assert.doesNotMatch(svg, /<circle cx="12" cy="12" r="9"/);
  }
});
