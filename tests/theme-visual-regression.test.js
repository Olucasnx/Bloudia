import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { brandMarkMarkup } from "../components/BrandMark.js";

const css = await readFile(new URL("../styles/freebuff.css", import.meta.url), "utf8");
const landingCss = await readFile(new URL("../styles/product-tone.css", import.meta.url), "utf8");
const editorialUi = await readFile(new URL("../styles/editorial-ui.css", import.meta.url), "utf8");
const authResponsive = await readFile(new URL("../styles/auth-responsive.css", import.meta.url), "utf8");
const blouCss = await readFile(new URL("../styles/blou.css", import.meta.url), "utf8");
const blouOrb = await readFile(new URL("../components/BloudOrb.js", import.meta.url), "utf8");
const professionalRefinement = await readFile(new URL("../styles/professional-refinement.css", import.meta.url), "utf8");
const modelPicker = await readFile(new URL("../styles/model-picker.css", import.meta.url), "utf8");
const blouRefinements = await readFile(new URL("../styles/blou-refinements.css", import.meta.url), "utf8");
const blouProfessional = await readFile(new URL("../styles/blou-professional.css", import.meta.url), "utf8");
const blouStyleProfile = await readFile(new URL("../services/blouStyleProfile.js", import.meta.url), "utf8");
const blouPet = await readFile(new URL("../components/BlouPet.js", import.meta.url), "utf8");
const buttonSystem = await readFile(new URL("../styles/button-system.css", import.meta.url), "utf8");
const experiencePolish = await readFile(new URL("../styles/experience-polish.css", import.meta.url), "utf8");
const chatbotTheme = await readFile(new URL("../styles/chatbot-theme.css", import.meta.url), "utf8");
const app = await readFile(new URL("../app.js", import.meta.url), "utf8");
const auth = await readFile(new URL("../components/AuthScreen.js", import.meta.url), "utf8");
const landing = await readFile(new URL("../components/LandingPage.js", import.meta.url), "utf8");
const uiConsistency = await readFile(new URL("../styles/ui-consistency.css", import.meta.url), "utf8");
const composer = await readFile(new URL("../components/Composer.js", import.meta.url), "utf8");
const serviceWorker = await readFile(new URL("../service-worker.js", import.meta.url), "utf8");
const chat = await readFile(new URL("../components/ChatArea.js", import.meta.url), "utf8");
const html = await readFile(new URL("../index.html", import.meta.url), "utf8");
const appIcon = await readFile(new URL("../assets/app-icon.svg", import.meta.url), "utf8");
const manifest = await readFile(new URL("../manifest.webmanifest", import.meta.url), "utf8");

test("Bloud mode loads its scoped responsive layout and includes it in the offline shell", () => {
  assert.ok(html.includes("styles/blou.css?v=1"));
  assert.ok(serviceWorker.includes("./styles/blou.css"));
  assert.ok(html.indexOf("styles/blou.css?v=1") > html.indexOf("styles/ui-consistency.css?v=10"));
  assert.ok(html.includes("styles/blou-refinements.css?v=5"));
  assert.ok(serviceWorker.includes("./styles/blou-refinements.css"));
  assert.ok(html.indexOf("styles/blou-refinements.css?v=5") > html.indexOf("styles/blou.css?v=1"));
  assert.ok(html.includes("styles/blou-professional.css?v=1"));
  assert.ok(serviceWorker.includes("./styles/blou-professional.css"));
  assert.ok(serviceWorker.includes("./styles/professional-refinement.css"));
  assert.ok(serviceWorker.includes('CACHE_NAME = "bloudia-shell-v200"'));
  assert.ok(serviceWorker.includes("./services/blouStyleProfile.js"));
  assert.ok(html.indexOf("styles/blou-professional.css?v=1") > html.indexOf("styles/blou-refinements.css?v=5"));
  assert.ok(html.includes("styles/professional-refinement.css?v=9"));
  assert.ok(html.indexOf("styles/professional-refinement.css?v=9") > html.indexOf("styles/blou-professional.css?v=1"));
  assert.match(blouCss, /#chat\.is-blou-mode \.blou-topbar-brand\s*\{[^}]*display:\s*flex/s);
  assert.match(blouCss, /#chat\.is-blou-mode \.blou-welcome-panel\s*\{[^}]*align-items:\s*center[^}]*text-align:\s*center/s);
  assert.match(blouCss, /@media \(max-width: 600px\)[\s\S]*?\.blou-return-chat[^}]*white-space:\s*nowrap/);
  assert.match(blouRefinements, /\.blou-topbar-brand strong\s*\{[^}]*white-space:\s*nowrap/s);
  assert.match(blouRefinements, /@media \(max-width: 600px\)[\s\S]*?\.blou-welcome-panel p\s*\{[^}]*width:\s*min\(100%, 360px\)[^}]*margin:\s*0/s);
  assert.match(blouRefinements, /\.message-scroll\.is-scrolled \.blou-presence\s*\{[^}]*max-height:\s*0/s);
  assert.match(blouRefinements, /\.blou-topbar-brand:focus-visible/);
  assert.match(blouRefinements, /\.blou-welcome-notice\s*\{[^}]*display:\s*grid/s);
  assert.match(blouRefinements, /\.composer-model-trigger > svg:first-child \{ color: #72c8ff; \}/);
  assert.match(blouRefinements, /#chat\.is-blou-mode \.composer-toolbar-controls \{ display: none !important; \}/);
  assert.match(blouRefinements, /html:root\[data-theme\] body:not\(\.landing-active\) #chat\.is-blou-mode #app-shell \.app-main \.composer-shell \.composer-toolbar-controls \{ display: none !important; \}/);
  assert.match(blouRefinements, /#chat\.is-blou-mode \.composer-toolbar-primary \{ gap: 5px; margin-right: auto; \}/);
  assert.match(blouRefinements, /#chat\.is-blou-mode \.topbar-menu,[\s\S]*?\.topbar-settings \{ display: none !important; \}/);
  assert.match(html, /<div id="blou-root" hidden><\/div>/);
  assert.match(chat, /Abrir estatísticas do Bloud/);
  assert.match(chat, /icon\("gauge", 16\)/);
  assert.match(chat, /icon\("arrowLeft", 15\)/);
  assert.match(blouPet, /import \{ icon \} from "\.\.\/utils\/dom\.js"/);
  assert.match(blouProfessional, /\.composer-submit\s*\{[\s\S]*?box-shadow: none !important/);
  assert.match(blouProfessional, /\.blou-analysis-trigger[\s\S]*?border-radius: 8px !important/);
  assert.match(blouProfessional, /\.blou-eye-dot-grid i\.is-lit[\s\S]*?box-shadow: none/);
  assert.match(app, /onOpenBlouAnalytics:[\s\S]*?setAnalyticsOpen\(true\)/);
  assert.match(app, /record\("message_sent", cleanText\)/);
  assert.ok(app.indexOf('record("message_sent", cleanText)') < app.indexOf("this.blouPet?.getPersonaPrompt?.()"));
  assert.match(blouStyleProfile, /exportState\(\)/);
  assert.match(blouProfessional, /\.blou-style-toggle/);
  const openBlou = app.match(/\n  openBlouChat\([\s\S]*?\n  leaveBlouRoute\(\)/)?.[0] ?? "";
  assert.doesNotMatch(openBlou, /textarea[^\n]*focus/);
  assert.match(composer, /icon\("grid", 15\)/);
  assert.doesNotMatch(composer, /icon\("sparkles", 15\)/);
});

test("professional visual layer uses lightly tinted theme surfaces and removes decorative AI motifs", () => {
  assert.match(professionalRefinement, /--ui-canvas: #121216/);
  assert.match(professionalRefinement, /--ui-surface: #1c1b22/);
  assert.match(professionalRefinement, /--ui-accent: #3b82f6/);
  assert.match(professionalRefinement, /:root\[data-theme="light"\][\s\S]*?--ui-canvas: #fff/);
  assert.match(professionalRefinement, /\.landing-art-orbit/);
  assert.match(professionalRefinement, /\.landing-glow/);
  assert.doesNotMatch(professionalRefinement, /\.blou-avatar-face/);
  assert.match(professionalRefinement, /box-shadow: none !important/);
});

test("action buttons share a consistent size, radius, focus ring, and offline stylesheet cache", () => {
  assert.ok(html.includes("styles/button-system.css?v=1"));
  assert.ok(serviceWorker.includes("./styles/button-system.css"));
  assert.ok(html.indexOf("styles/button-system.css?v=1") > html.indexOf("styles/blou-refinements.css?v=5"));
  assert.match(buttonSystem, /--control-height:\s*40px/);
  assert.match(buttonSystem, /--control-height-compact:\s*34px/);
  assert.match(buttonSystem, /\.button-primary,[\s\S]*?\.static-project-button-primary/);
  assert.match(buttonSystem, /:focus-visible\s*\{\s*outline:\s*2px solid/);
  assert.match(buttonSystem, /\.icon-button,[\s\S]*?\.settings-back-button/);
});

test("settings, history, and project surfaces receive smooth modern interaction polish", () => {
  assert.ok(html.includes("styles/experience-polish.css?v=1"));
  assert.ok(serviceWorker.includes("./styles/experience-polish.css"));
  assert.ok(html.indexOf("styles/experience-polish.css?v=1") > html.indexOf("styles/button-system.css?v=1"));
  assert.ok(experiencePolish.includes(".conversation-item:hover"));
  assert.ok(experiencePolish.includes("transform: translateX(2px)"));
  assert.match(experiencePolish, /\.settings-nav-item\.is-active/);
  assert.match(experiencePolish, /\.integration-card:hover/);
  assert.match(experiencePolish, /experience-panel-in/);
  assert.match(experiencePolish, /prefers-reduced-motion: reduce/);
});

test("site-wide screens inherit the conversation palette and cache the same visual layer", () => {
  assert.ok(html.includes("styles/chatbot-theme.css?v=1"));
  assert.ok(serviceWorker.includes("./styles/chatbot-theme.css"));
  assert.match(chatbotTheme, /--ui-canvas:\s*#1e1f21/);
  assert.match(chatbotTheme, /:root\[data-theme="light"\][\s\S]*?--ui-canvas:\s*#f8f8f6/);
  assert.match(chatbotTheme, /#chat\s*\{[\s\S]*?--bg:\s*var\(--ui-canvas\)/);
  assert.match(chatbotTheme, /#landing-root \.landing-page\s*\{[\s\S]*?font-family: "DM Sans"/);
  assert.match(chatbotTheme, /#landing-root \.landing-footer > a\s*\{[\s\S]*?background: var\(--ui-accent\)/);
  assert.match(chatbotTheme, /#auth-root \.auth-stage\s*\{[\s\S]*?border-radius: 16px/);
  assert.match(chatbotTheme, /\.settings-overlay \.settings-dialog[\s\S]*?background: var\(--ui-canvas\)/);
  assert.match(chatbotTheme, /\.static-project-overlay \.static-project-dialog/);
  assert.match(chatbotTheme, /\.voice-conversation\s*\{[\s\S]*?background: var\(--ui-canvas\)/);
  assert.match(chatbotTheme, /@media \(prefers-reduced-motion: reduce\)/);
});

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
  assert.match(css, /:root\[data-theme="light"\][\s\S]*?--icon:\s*#5F6774/);
  assert.match(css, /:root\[data-theme="light"\][\s\S]*?--text:\s*#121212/);
  assert.match(css, /:root\[data-theme="light"\][\s\S]*?--accent-soft:\s*#EFF6FF/);
});

test("wine and blue combine across the light and dark site palettes", () => {
  assert.match(professionalRefinement, /--ui-canvas: #121216;/);
  assert.match(professionalRefinement, /--ui-surface: #1c1b22;/);
  assert.match(professionalRefinement, /--ui-wine: #db7088;/);
  assert.match(professionalRefinement, /--ui-brand-gradient: linear-gradient\(112deg, #3b82f6 0%, #815d9e 52%, #a73d5c 100%\);/);
  assert.match(professionalRefinement, /:root\[data-theme="light"\][\s\S]*?--ui-canvas: #fff;[\s\S]*?--ui-surface: #f8f5f7;[\s\S]*?--ui-wine: #8f1d40;/);
  assert.match(professionalRefinement, /:root\[data-theme="light"\][\s\S]*?--ui-brand-gradient: linear-gradient\(112deg, #2563eb 0%, #75416c 52%, #8f1d40 100%\);/);
  assert.match(professionalRefinement, /#landing-root \.hero h1 em \{ color: var\(--ui-wine\) !important; \}/);
  assert.match(professionalRefinement, /#landing-root \.landing-download-platform small[\s\S]*?background: var\(--ui-wine-soft\);[\s\S]*?color: var\(--ui-wine\) !important/);
  assert.match(professionalRefinement, /\.landing-capability-item:hover \{ border-top-color: var\(--ui-wine-border\) !important; \}/);
  assert.match(professionalRefinement, /#chat \.composer-submit:not\(:disabled\)[\s\S]*?background: var\(--ui-brand-gradient\) !important/);
  assert.match(professionalRefinement, /#auth-root \.auth-submit:hover:not\(:disabled\)/);
  assert.match(professionalRefinement, /--ui-accent: #3b82f6;/);
});

test("theme preference is resolved before paint and respects system color preference", () => {
  assert.ok(html.includes('localStorage.getItem("bloudia-theme-preference")'));
  assert.ok(html.includes('["light", "dark", "system"].includes(savedPreference)'));
  assert.ok(html.includes("styles/freebuff.css?v=26"));
  assert.ok(html.includes('matchMedia("(prefers-color-scheme: dark)").matches'));
  assert.ok(html.includes("document.documentElement.dataset.theme = theme"));
  assert.ok(html.includes('data-theme="dark"'));
  assert.ok(css.includes("background: var(--bg) !important"));
});

test("touch entry preserves Enter for newlines, adds the slash shortcut, and refreshes cached assets", () => {
  assert.match(composer, /enterkeyhint="enter"/);
  assert.match(composer, /event\.key === "Enter"[\s\S]*?!isTouch/);
  assert.match(composer, /event\.key !== "\/"[\s\S]*?this\.textarea\.focus\(\)/);
  assert.match(css, /@media \(hover: none\) and \(pointer: coarse\)[\s\S]*?font-size: 16px !important;[\s\S]*?min-width: 44px; min-height: 44px/);
  assert.ok(html.includes("styles/main.css?v=88"));
  assert.ok(html.includes("styles/freebuff.css?v=26"));
  assert.ok(html.includes("styles/model-picker.css?v=3"));
  assert.ok(html.includes("supabaseBootstrap.js?v=3"));
  assert.match(serviceWorker, /CACHE_NAME = "bloudia-shell-v200"/);
  assert.ok(html.includes("styles/design-system.css?v=2"));
  assert.ok(serviceWorker.includes("./styles/design-system.css"));
  assert.ok(html.includes("styles/landing-concept.css?v=8"));
  assert.ok(serviceWorker.includes("./styles/landing-concept.css"));
  assert.ok(html.includes("styles/auth-entry.css?v=1"));
  assert.ok(serviceWorker.includes("./styles/auth-entry.css"));
  assert.ok(html.includes("styles/editorial-ui.css?v=8"));
  assert.ok(serviceWorker.includes("./styles/editorial-ui.css"));
  assert.ok(serviceWorker.includes("./assets/icons/sprite.svg"));
});

test("landing overlay spans the viewport so signed-out pages cannot reveal the chat behind its edges", () => {
  assert.match(css, /\.landing-root\s*\{[^}]*position:\s*fixed !important[^}]*inset:\s*0 !important[^}]*z-index:\s*70 !important[^}]*width:\s*100% !important[^}]*margin:\s*0 !important/s);
  assert.match(css, /\.landing-page\s*\{[^}]*width:\s*min\(calc\(100% - 32px\), 1080px\) !important/s);
});

test("landing uses a restrained product preview rather than decorative AI-style badges", () => {
  assert.ok(html.includes("styles/product-tone.css?v=1"));
  assert.match(landingCss, /\.landing-example-question\s*\{/);
  assert.match(landingCss, /\.landing-example-reply\s*\{/);
  assert.match(landingCss, /\.landing-float\s*\{\s*display:\s*none !important/s);
  assert.match(landingCss, /\.landing-preview\s*\{[^}]*box-shadow:\s*none !important/s);
});

test("the tactile styling stays on main surfaces without boxing tiny sidebar controls", () => {
  assert.match(css, /:root\[data-theme\] body:not\(\.landing-active\) \.sidebar-search[\s\S]*?background:\s*transparent !important/);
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

test("auth and landing share one solid SVG mark and the login has no doubled frame", () => {
  assert.match(auth, /import \{ brandMarkMarkup \} from "\.\/BrandMark\.js"/);
  assert.match(auth, /auth-brand-symbol/);
  assert.doesNotMatch(auth, /auth-points|setupPoints/);
  assert.match(landing, /import \{ brandMarkMarkup \} from "\.\/BrandMark\.js"/);
  assert.match(landing, /landing-hero-symbol/);
  assert.doesNotMatch(landing, /<canvas|Path2D/);
  assert.match(html, /styles\/auth-responsive\.css\?v=1/);
  assert.match(html, /styles\/ui-consistency\.css\?v=10/);
  assert.ok(html.indexOf("styles/chatbot-theme.css") < html.indexOf("styles/auth-responsive.css"));
  assert.ok(html.indexOf("styles/auth-responsive.css") < html.indexOf("styles/ui-consistency.css"));
  assert.match(uiConsistency, /#auth-root \.auth-stage[\s\S]*?border: 0 !important;[\s\S]*?box-shadow: none !important/);
  assert.match(uiConsistency, /#auth-root \.auth-google-button/);
  assert.match(uiConsistency, /#auth-root \.auth-demo-button/);
  assert.match(authResponsive, /@media \(max-height: 560px\)/);
  assert.match(authResponsive, /font-size: 16px !important/);
  assert.match(uiConsistency, /#chat \.demo-notice[\s\S]*?grid-template-columns: minmax\(0, 1fr\) auto/);
  assert.match(uiConsistency, /#chat \.composer-textarea:focus-visible \{ outline: none !important/);
  assert.match(uiConsistency, /#chat \.composer-model-label \{[^}]*text-overflow: ellipsis/);
  assert.match(uiConsistency, /@media \(max-width: 620px\)[\s\S]*?#chat \.composer-toolbar-controls[\s\S]*?min-width: 0 !important/);
  assert.match(uiConsistency, /@media \(max-width: 380px\)[\s\S]*?#chat \.composer-model-label \{ display: none/);
  assert.match(composer, /composer-assistant-status[^>]*role="status" aria-live="polite"/);
  assert.match(uiConsistency, /#chat \.sidebar-footer/);
  assert.match(uiConsistency, /#chat \.sidebar-signout[\s\S]*?min-height: 38px/);
});

test("chat and model pickers remain visible above the composer on touch screens", () => {
  const pickerRules = uiConsistency.slice(uiConsistency.lastIndexOf("/* Keep composer pickers"));
  assert.match(pickerRules, /\.composer-mode-menu:not\(\[hidden\]\)[\s\S]*?display: grid !important; visibility: visible !important/);
  assert.match(pickerRules, /@media \(max-width: 620px\)[\s\S]*?\.composer-mode-menu,[\s\S]*?\.composer-model-menu \{[\s\S]*?position: fixed !important;[\s\S]*?z-index: 120 !important/);
});

test("streamed Markdown and code stay readable on narrow screens", () => {
  assert.match(uiConsistency, /assistant-message-body \{ text-wrap: pretty; \}/);
  assert.match(uiConsistency, /assistant-message-body \.code-block pre \{[\s\S]*?scrollbar-width: thin/);
  assert.match(uiConsistency, /@media \(max-width: 620px\)[\s\S]*?assistant-message-body table \{ display: block; max-width: 100%; overflow-x: auto/);
  assert.match(chat, /class="typing-indicator" role="status"/);
  assert.match(chat, /class="typing-dots" aria-hidden="true"/);
});

test("model choices keep readable type and contrast in both themes", () => {
  assert.match(modelPicker, /\.composer-model-option-copy strong \{ font-size: 12px; font-weight: 650/);
  assert.match(composer, /<strong>\$\{escapeHtml\(option\.label\)\}<\/strong>[\s\S]*?<small>\$\{escapeHtml\(option\.description\)\}<\/small>/);
  assert.match(professionalRefinement, /#chat \.composer-model-menu \{[\s\S]*?background: var\(--ui-surface\) !important;[\s\S]*?color: var\(--ui-text\) !important;/);
  assert.match(professionalRefinement, /#chat \.composer-model-option-copy strong \{[\s\S]*?color: var\(--ui-text\) !important;[\s\S]*?font-size: 14px/);
  assert.match(professionalRefinement, /#chat \.composer-model-option-copy small,[\s\S]*?color: var\(--ui-muted\) !important;[\s\S]*?font-size: 12px/);
  assert.match(professionalRefinement, /\.composer-model-option\.is-active/);
});

test("shared interface motion is consistent and respects reduced-motion preference", () => {
  assert.match(uiConsistency, /--ui-motion-ease: cubic-bezier\(\.2, \.75, \.25, 1\)/);
  assert.match(uiConsistency, /composer-picker-enter 210ms var\(--ui-motion-ease\) both/);
  assert.doesNotMatch(uiConsistency, /landing-console \{\s*transition: opacity 220ms var\(--ui-motion-ease\), transform 220ms var\(--ui-motion-ease\)/);
  const reduceMotionRules = uiConsistency.slice(uiConsistency.lastIndexOf("@media (prefers-reduced-motion: reduce)"));
  assert.match(reduceMotionRules, /composer-model-menu:not\(\[hidden\]\) \{ animation: none !important/);
  assert.doesNotMatch(reduceMotionRules, /landing-console \{ transition: none !important/);
});

test("Bloud particle styling is consolidated, responsive, and respects reduced motion", () => {
  assert.match(blouCss, /#chat\.is-blou-mode \.blou-particle-eye/);
  assert.match(blouCss, /#chat\.is-blou-mode \.blou-presence\.is-speaking \.blou-particle-mouth/);
  assert.match(blouCss, /@media \(max-width: 600px\)/);
  assert.match(blouCss, /@media \(prefers-reduced-motion: reduce\)/);
  assert.match(chat, /import \{ mountBloudOrb \} from "\.\/BloudOrb\.js"/);
  assert.match(chat, /data-blou-orb role="img" aria-label=/);
  assert.match(chat, /open-blou-analytics/);
  assert.match(blouCss, /\.bloud-orb-stage/);
  assert.match(blouCss, /\.bloud-orb-stage\s*\{[^}]*overflow:\s*hidden/s);
  assert.match(blouCss, /touch-action:\s*pan-y/);
  assert.match(blouOrb, /radius = Math\.min\(width, height\) \* 0\.27/);
  assert.match(blouOrb, /const orbX = width \/ 2;[\s\S]*?const orbY = height \/ 2;/);
  assert.doesNotMatch(blouOrb, /targetX = point\.x|x = targetX = point\.x/);
  assert.doesNotMatch(professionalRefinement, /\.blou-avatar-face/);
  assert.match(blouRefinements, /message-scroll\.is-scrolled \.blou-welcome-panel \.blou-hero-orb/);
  assert.match(blouCss, /\.blou-analytics/);
  assert.doesNotMatch(blouCss, /\\\\n/);
});

test("composer focus stays on the outer field and the send action is visible in welcome state", () => {
  assert.match(css, /\.composer-card:focus-within\s*\{[^}]*outline:\s*none !important/s);
  assert.doesNotMatch(css, /composer-card:focus-within\s*\{[^}]*outline:\s*2px solid var\(--accent\)/s);
  assert.match(css, /\.composer-textarea,[\s\S]*?\.composer-textarea:focus-visible\s*\{[\s\S]*?outline:\s*0 !important/);
  assert.match(css, /\.composer-submit\s*\{[\s\S]*?display:\s*inline-flex !important/);
  assert.match(css, /placeholder-shown\) \.composer-submit\s*\{\s*display:\s*inline-flex !important/);
});

test("the site-wide 3D finish is restrained and mobile surfaces stay simple", () => {
  assert.ok(html.includes("styles/freebuff.css?v=26"));
  assert.match(css, /--depth-card:\s*inset 0 1px 0 var\(--depth-highlight\), 0 2px 0 var\(--depth-edge\)/);
  assert.match(css, /:root\[data-theme\] \.settings-dialog,[\s\S]*?box-shadow:\s*var\(--depth-panel\) !important/);
  assert.match(css, /:root\[data-theme\] \.landing-feature\s*\{[^}]*padding: 16px !important[^}]*border: 1px solid var\(--border\) !important[^}]*background: var\(--surface\) !important/s);
  assert.match(css, /:root\[data-theme\] \.settings-integration-row[\s\S]*?box-shadow: var\(--depth-card\) !important/);
  assert.match(css, /:root\[data-theme\] \.textarea-large,[\s\S]*?box-shadow: inset 0 1px 2px/);
  const mobileFinish = css.slice(css.indexOf("@media (max-width: 600px)", css.indexOf("Discreet 3D finish")));
  assert.match(mobileFinish, /--depth-card:\s*inset 0 1px 0 var\(--depth-highlight\), 0 1px 0 var\(--depth-edge\)/);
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

test("welcome screen no longer renders suggested prompt options", () => {
  assert.doesNotMatch(chat, /SUGGESTIONS|suggestion-grid|suggestion-card|data-action="suggestion"/);
  assert.match(chat, /welcome-copy/);
});

test("public landing, auth hashes, and chat route share real authenticated app screens", () => {
  assert.doesNotMatch(html, /environment-banner|AMBIENTE DE TESTES/);
  assert.match(app, /onStart: \(mode\) => this\.openAuthentication\(mode\)/);
  assert.match(app, /this\.landingPage\.show\(\);\s*this\.syncScreenRoute\(\);\s*this\.initializeAuthentication\(\);/);
  assert.match(app, /this\.setScreenRoute\(signup \? "cadastro" : "entrar"\)/);
  assert.match(app, /if \(\["entrar", "cadastro", "auth"\]\.includes\(route\)\)/);
  assert.match(app, /if \(route === "chat"\)/);
  assert.match(auth, /this\.root\.id = "auth-root"/);
  assert.match(auth, /auth-brand-symbol/);
  assert.match(auth, /data-auth-back/);
  assert.match(app, /this\.setScreenRoute\("chat", \{ replace: true \}\)/);
  assert.match(app, /if \(document\.readyState === "loading"\)[\s\S]*?else \{\s*startBloudiaApp\(\);/);
});
