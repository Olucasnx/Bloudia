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
  const blouOpens = [];
  const landing = new LandingPage(root, {
    onStart: (mode) => starts.push(mode),
    onOpenBlou: () => blouOpens.push(true),
  });
  return { root, handlers, starts, blouOpens, tabs, landing };
}

test("landing retains the supplied blue-white-black prototype structure and copy", () => {
  const { root } = createLanding();

  assert.match(root.innerHTML, /class="pad landing-nav-header"/);
  assert.match(root.innerHTML, /id="landing-points"[^>]*role="img"/);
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

test("landing exposes Bloud and opens its local demo from the primary navigation", () => {
  const { root, handlers, blouOpens } = createLanding();
  assert.match(root.innerHTML, /data-landing-blou>Bloud/);
  handlers.click({
    target: { closest: (selector) => selector === "[data-landing-blou]" ? { dataset: { landingBlou: "" } } : null },
    preventDefault() {},
  });
  assert.deepEqual(blouOpens, [true]);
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

test("landing hero is bounded so its main account action appears before oversized brand art", async () => {
  const css = await readFile(new URL("../styles/editorial-ui.css", import.meta.url), "utf8");
  assert.match(css, /#landing-root \.hero canvas\s*\{[^}]*height: min\(30vh, 260px\)/s);
  assert.match(css, /#landing-root \.hero h1\s*\{[^}]*font-size: clamp\(56px, 11vw, 140px\)/s);
  assert.match(css, /@media \(max-width: 740px\)\s*\{[^}]*\.hero canvas \{ height: min\(30vh, 210px\)/s);
  assert.match(css, /\.intro \{ padding-top: 24px; padding-bottom: 32px; \}/);
});

test("hero canvas supports pointer interaction, reduced motion, and pauses off-screen", async () => {
  const source = await readFile(new URL("../components/LandingPage.js", import.meta.url), "utf8");
  const css = await readFile(new URL("../styles/editorial-ui.css", import.meta.url), "utf8");

  assert.match(source, /buildCanvas/);
  assert.match(source, /getComputedStyle\?\.\(this\.canvas\).*--ui-accent/);
  assert.match(source, /onpointermove/);
  assert.match(source, /prefers-reduced-motion: reduce/);
  assert.match(source, /stopCanvas\(\)/);
  assert.match(css, /touch-action: pan-y/);
  assert.match(css, /safe-area-inset-bottom/);
  assert.match(css, /prefers-reduced-motion: reduce/);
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
  assert.ok(worker.includes('CACHE_NAME = "bloudia-shell-v166"'));
  assert.ok(worker.includes("./styles/editorial-ui.css"));
});
