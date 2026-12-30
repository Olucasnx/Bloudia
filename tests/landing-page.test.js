import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { LandingPage } from "../components/LandingPage.js";

function createLanding() {
  const handlers = {};
  const tabs = ["Chat", "Agente", "Site", "Voz"].map((label, index) => ({
    label,
    dataset: { landingMode: String(index) },
    attributes: {},
    setAttribute(name, value) { this.attributes[name] = value; },
    focus() { this.focused = true; },
  }));
  const root = {
    className: "",
    innerHTML: "",
    hidden: true,
    addEventListener: (name, handler) => { handlers[name] = handler; },
    querySelectorAll: (selector) => selector === "[data-landing-mode]" ? tabs : [],
    querySelector: () => null,
  };
  const starts = [];
  const landing = new LandingPage(root, { onStart: (mode) => starts.push(mode) });
  return { root, handlers, starts, tabs, landing };
}

test("landing retains the supplied blue-white-black prototype structure and copy", () => {
  const { root } = createLanding();

  assert.match(root.innerHTML, /class="pad landing-nav-header"/);
  assert.match(root.innerHTML, /landing-hero-symbol[\s\S]*?<svg/);
  assert.doesNotMatch(root.innerHTML, /<canvas/);
  assert.match(root.innerHTML, /Bloudia/);
  assert.match(root.innerHTML, /Converse, pesquise e crie sites no mesmo lugar/);
  assert.match(root.innerHTML, /Escolha como quer trabalhar\./);
  assert.match(root.innerHTML, /role="tablist"/);
  for (const mode of ["Chat", "Agente", "Site", "Voz"]) assert.ok(root.innerHTML.includes(`>${mode}</button>`));
  assert.match(root.innerHTML, /Os exemplos desta página são ilustrativos\./);
  assert.match(root.innerHTML, /data-landing-start="signup"/);
  assert.match(root.innerHTML, /data-landing-start="signin"/);
  assert.doesNotMatch(root.innerHTML, /Campanha de lançamento|Plano gratuito|respostas de exemplo/);
});

test("landing keeps Bloud out of public navigation while preserving account entry points", () => {
  const { root } = createLanding();
  assert.doesNotMatch(root.innerHTML, /data-landing-blou|>Bloud</);
  assert.match(root.innerHTML, /data-landing-start="signin"/);
  assert.match(root.innerHTML, /data-landing-start="signup"/);
});

test("landing account actions continue to route to real sign-in and sign-up screens", () => {
  const { handlers, starts } = createLanding();
  const click = (action) => handlers.click({
    preventDefault() {},
    target: { closest: (selector) => selector === "[data-landing-start]" ? { dataset: { landingStart: action } } : null },
  });

  click("signin");
  click("signup");
  assert.deepEqual(starts, ["signin", "signup"]);
});

test("mode tabs expose accessible selection and arrow-key navigation", () => {
  const { handlers, tabs } = createLanding();
  assert.equal(tabs[0].attributes["aria-selected"], "true");
  assert.equal(tabs[0].tabIndex, 0);
  const target = { dataset: { landingMode: "2" } };
  handlers.click({ target: { closest: (selector) => selector === "[data-landing-mode]" ? target : null } });
  assert.equal(tabs[2].attributes["aria-selected"], "true");

  const event = {
    key: "ArrowRight",
    target: { closest: () => ({ dataset: { landingMode: "2" } }) },
    preventDefault() { this.prevented = true; },
  };
  handlers.keydown(event);
  assert.equal(event.prevented, true);
  assert.equal(tabs[3].attributes["aria-selected"], "true");
  assert.equal(tabs[3].focused, true);
});

test("landing brand artwork uses the shared SVG mark without clipping or rasterized dot variants", async () => {
  const source = await readFile(new URL("../components/LandingPage.js", import.meta.url), "utf8");
  const mark = await readFile(new URL("../components/BrandMark.js", import.meta.url), "utf8");
  const css = await readFile(new URL("../styles/ui-consistency.css", import.meta.url), "utf8");

  assert.match(source, /import \{ brandMarkMarkup \} from "\.\/BrandMark\.js"/);
  assert.match(source, /landing-hero-symbol/);
  assert.doesNotMatch(source, /landing-brand-symbol/);
  assert.match(mark, /viewBox="0 0 48 48"/);
  assert.doesNotMatch(source, /<canvas|Path2D|markPoints/);
  assert.match(css, /#landing-root \.landing-hero-symbol \.app-mark-glyph/);
});

test("landing modes use equal mobile cards and keep one primary plus one closing account action", async () => {
  const css = await readFile(new URL("../styles/ui-consistency.css", import.meta.url), "utf8");
  const { root } = createLanding();
  assert.equal((root.innerHTML.match(/data-landing-start="signup"/g) ?? []).length, 2);
  assert.match(css, /grid-template-columns: repeat\(4, minmax\(0, 1fr\)\)/);
  assert.match(css, /border-radius: 14px/);
  assert.match(css, /@media \(max-width: 620px\)[\s\S]*?#landing-root \.tabs \{ grid-template-columns: repeat\(2, minmax\(0, 1fr\)\); gap: 12px; \}/);
  assert.match(css, /@media \(max-width: 620px\)[\s\S]*?#landing-root \.demo \{ grid-template-columns: minmax\(0, 1fr\)/);
  assert.match(css, /padding-bottom: calc\(52px \+ env\(safe-area-inset-bottom, 0px\)\)/);
  assert.match(css, /background: color-mix\(in srgb, var\(--ui-accent\) 8%, var\(--ui-surface-soft\)\) !important/);
  assert.match(css, /\.tabs button\[aria-selected="true"\]:hover[\s\S]*?background: color-mix/);
});

test("prototype styling remains loaded without replacing the real application mounts", async () => {
  const css = await readFile(new URL("../styles/editorial-ui.css", import.meta.url), "utf8");
  const html = await readFile(new URL("../index.html", import.meta.url), "utf8");
  const worker = await readFile(new URL("../service-worker.js", import.meta.url), "utf8");

  assert.match(css, /--accent:\s*#1f5bff/);
  assert.ok(html.includes("styles/editorial-ui.css?v=8"));
  assert.ok(html.includes("family=Schibsted\+Grotesk"));
  for (const mount of ["landing-root", "chat", "auth-root", "settings-root", "connectors-root", "profile-root", "static-project-root", "voice-root"]) {
    assert.ok(html.includes(`id="${mount}"`), `missing real mount #${mount}`);
  }
  assert.ok(worker.includes('CACHE_NAME = "bloudia-shell-v168"'));
  assert.ok(worker.includes("./styles/editorial-ui.css"));
});
