import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { LandingPage } from "../components/LandingPage.js";

function createLanding() {
  const handlers = {};
  const tabs = ["chat", "agent", "site", "voice"].map((id) => ({
    id,
    dataset: { landingTab: id },
    attributes: {},
    setAttribute(name, value) { this.attributes[name] = value; },
    focus() { this.focused = true; },
  }));
  const panel = { innerHTML: "", setAttribute(name, value) { this[name] = value; } };
  const root = {
    className: "",
    innerHTML: "",
    addEventListener: (name, handler) => { handlers[name] = handler; },
    querySelectorAll: (selector) => selector === "[data-landing-tab]" ? tabs : [],
    querySelector: (selector) => selector === "[data-landing-mode-panel]" ? panel : null,
  };
  const starts = [];
  const landing = new LandingPage(root, { onStart: (mode) => starts.push(mode) });
  return { root, handlers, starts, tabs, panel, landing };
}

test("landing follows the blue-black-white editorial prototype without shipping its mock app", () => {
  const { root } = createLanding();

  assert.match(root.innerHTML, /Bloudia/);
  assert.match(root.innerHTML, /id="landing-points"[^>]*role="img"/);
  assert.match(root.innerHTML, /Converse, pesquise e crie sites no mesmo lugar/);
  assert.match(root.innerHTML, /role="tablist"/);
  for (const mode of ["Chat", "Agente", "Site", "Voz"]) assert.ok(root.innerHTML.includes(`>${mode}</button>`));
  assert.match(root.innerHTML, /data-landing-start="signup"/);
  assert.match(root.innerHTML, /data-landing-start="signin"/);
  assert.doesNotMatch(root.innerHTML, /Campanha de lançamento|Plano gratuito|respostas de exemplo|cafeteria/);
});

test("landing account actions still route to sign-in and sign-up", () => {
  const { handlers, starts } = createLanding();
  const click = (action) => handlers.click({
    preventDefault() {},
    target: { closest: () => ({ dataset: { landingStart: action } }) },
  });

  click("signin");
  click("signup");
  assert.deepEqual(starts, ["signin", "signup"]);
});

test("landing mode tabs expose accessible selection and arrow-key navigation", () => {
  const { handlers, tabs, panel } = createLanding();
  assert.equal(tabs[0].attributes["aria-selected"], "true");
  assert.equal(tabs[0].tabIndex, 0);
  const target = { dataset: { landingTab: "site" } };
  handlers.click({ target: { closest: (selector) => selector === "[data-landing-tab]" ? target : null } });
  assert.equal(tabs[2].attributes["aria-selected"], "true");
  assert.match(panel.innerHTML, /Tire projetos do papel/);
  const event = {
    key: "ArrowRight",
    target: { closest: () => ({ dataset: { landingTab: "site" } }) },
    preventDefault() { this.prevented = true; },
  };
  handlers.keydown(event);
  assert.equal(event.prevented, true);
  assert.equal(tabs[3].attributes["aria-selected"], "true");
  assert.equal(tabs[3].focused, true);
});

test("canvas interaction is motion-aware and animation stops when the landing is hidden", async () => {
  const source = await readFile(new URL("../components/LandingPage.js", import.meta.url), "utf8");
  const css = await readFile(new URL("../styles/editorial-ui.css", import.meta.url), "utf8");

  assert.match(source, /createDotMask/);
  assert.match(source, /onpointermove/);
  assert.match(source, /prefers-reduced-motion: reduce/);
  assert.match(source, /stopCanvas\(\)/);
  assert.match(css, /touch-action: pan-y/);
  assert.match(css, /safe-area-inset-bottom/);
  assert.match(css, /prefers-reduced-motion: reduce/);
});

test("prototype visual layer is cached and real route containers remain in the page", async () => {
  const css = await readFile(new URL("../styles/editorial-ui.css", import.meta.url), "utf8");
  const html = await readFile(new URL("../index.html", import.meta.url), "utf8");
  const worker = await readFile(new URL("../service-worker.js", import.meta.url), "utf8");

  assert.match(css, /--accent:\s*#1f5bff/);
  assert.ok(html.includes("styles/editorial-ui.css?v=1"));
  assert.ok(html.includes("family=Schibsted\+Grotesk"));
  assert.ok(html.includes('id="chat"'));
  assert.ok(html.includes('id="auth-root"'));
  assert.ok(worker.includes('CACHE_NAME = "bloudia-shell-v155"'));
  assert.ok(worker.includes("./styles/editorial-ui.css"));
});
