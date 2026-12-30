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

test("landing uses a distinct editorial hierarchy and one primary sign-up action", () => {
  const { root } = createLanding();

  assert.match(root.innerHTML, /class="pad landing-nav-header"/);
  assert.match(root.innerHTML, /landing-hero-symbol[\s\S]*?<svg/);
  assert.doesNotMatch(root.innerHTML, /<canvas/);
  assert.match(root.innerHTML, /Do primeiro rascunho ao/);
  assert.match(root.innerHTML, /próximo passo/);
  assert.match(root.innerHTML, /landing-console/);
  assert.match(root.innerHTML, /role="tablist"/);
  for (const mode of ["Chat", "Agente", "Site", "Voz"]) assert.ok(root.innerHTML.includes(`>${mode}</span>`));
  assert.match(root.innerHTML, /Os exemplos são ilustrativos/);
  assert.equal((root.innerHTML.match(/data-landing-start="signup"/g) ?? []).length, 1);
  assert.match(root.innerHTML, /data-landing-start="signin"/);
  assert.doesNotMatch(root.innerHTML, /Campanha de lançamento|Plano gratuito|respostas de exemplo|landing-footer.*Criar conta|CONVERSA · PESQUISA|UM COMEÇO POSSÍVEL|01 \/ 04|UMA INTERFACE, QUATRO|↗/);
  assert.equal((root.innerHTML.match(/landing-hero-symbol/g) ?? []).length, 1);
  const hero = root.innerHTML.indexOf('<section class="hero"');
  const workspace = root.innerHTML.indexOf('<section class="landing-workspace"');
  const modes = root.innerHTML.indexOf('class="tabs"');
  const example = root.innerHTML.indexOf('id="landing-example-panel"');
  assert.ok(hero < workspace && workspace < modes && modes < example, "mode choices must precede their example panel");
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

test("choosing a mode updates the example immediately below the selector", () => {
  const originalAnimationFrame = globalThis.requestAnimationFrame;
  delete globalThis.requestAnimationFrame;
  try {
    const tabs = ["Chat", "Agente", "Site", "Voz"].map((_, index) => ({
      dataset: { landingMode: String(index) },
      attributes: {},
      setAttribute(name, value) { this.attributes[name] = value; },
      focus() {},
    }));
    const panelAttributes = {};
    const panelClasses = new Set();
    const panel = {
      classList: { add: (name) => panelClasses.add(name), remove: (name) => panelClasses.delete(name) },
      setAttribute(name, value) { panelAttributes[name] = value; },
    };
    const modeLabel = { textContent: "" };
    const prompt = { textContent: "" };
    const response = { textContent: "" };
    const elements = new Map([
      [".landing-console-mode", modeLabel], [".ask", prompt], [".answer", response], ["#landing-example-panel", panel],
    ]);
    const root = {
      className: "", innerHTML: "", addEventListener() {},
      querySelectorAll: () => tabs,
      querySelector: (selector) => elements.get(selector) ?? null,
    };
    const landing = new LandingPage(root);
    landing.pickMode(2);
    assert.equal(tabs[2].attributes["aria-selected"], "true");
    assert.equal(panelAttributes["aria-labelledby"], "landing-tab-site");
    assert.equal(modeLabel.textContent, "Site");
    assert.equal(prompt.textContent, "“Crie um site para a minha cafeteria.”");
    assert.match(response.textContent, /projeto web/);
    assert.equal(panelClasses.has("is-changing"), false);
  } finally {
    if (originalAnimationFrame === undefined) delete globalThis.requestAnimationFrame;
    else globalThis.requestAnimationFrame = originalAnimationFrame;
  }
});

test("presentation automatically cycles examples and pauses while the visitor interacts", () => {
  const previousDocument = globalThis.document;
  const originalSetTimeout = globalThis.setTimeout;
  const originalClearTimeout = globalThis.clearTimeout;
  const timers = [];
  const cleared = [];
  globalThis.setTimeout = (callback, delay) => {
    const timer = { id: timers.length + 1, callback, delay };
    timers.push(timer);
    return timer.id;
  };
  globalThis.clearTimeout = (id) => cleared.push(id);
  globalThis.document = {
    hidden: false,
    body: { classList: { add() {}, remove() {} } },
    addEventListener() {},
  };
  try {
    const { landing, handlers, tabs } = createLanding();
    landing.show();
    assert.equal(timers[0].delay, 6500);
    timers[0].callback();
    assert.equal(tabs[1].attributes["aria-selected"], "true", "the Agent example advances without a tab click");

    handlers.pointerenter();
    timers[1].callback();
    assert.equal(tabs[1].attributes["aria-selected"], "true", "autoplay pauses while the visitor is interacting");
    handlers.pointerleave();
    timers[2].callback();
    assert.equal(tabs[2].attributes["aria-selected"], "true", "autoplay resumes after interaction ends");

    landing.hide();
    assert.ok(cleared.includes(timers[3].id), "hiding the presentation clears its autoplay timer");
  } finally {
    if (previousDocument === undefined) delete globalThis.document;
    else globalThis.document = previousDocument;
    globalThis.setTimeout = originalSetTimeout;
    globalThis.clearTimeout = originalClearTimeout;
  }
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

test("mode selection precedes a spacious, responsive example with a calm transition", async () => {
  const css = await readFile(new URL("../styles/ui-consistency.css", import.meta.url), "utf8");
  const { root } = createLanding();
  assert.equal((root.innerHTML.match(/data-landing-start="signup"/g) ?? []).length, 1);
  assert.match(css, /#landing-root \.landing-workspace \.tabs button\[aria-selected="true"\],[\s\S]*?border: 1px solid color-mix\(in srgb, var\(--ui-accent\) 76%, transparent\) !important;[\s\S]*?border-radius: 14px !important;[\s\S]*?background: color-mix\(in srgb, var\(--ui-accent\) 7%, var\(--ui-surface-soft\)\) !important/);
  assert.match(css, /#landing-root \.landing-workspace \.tabs \{[\s\S]*?gap: 12px/);
  assert.match(css, /#landing-root \.landing-console \{[\s\S]*?margin-top: 16px;[\s\S]*?border-radius: 14px/);
  assert.match(css, /#landing-root \.landing-console\.is-changing \{ opacity: \.35; transform: translateY\(5px\)/);
  assert.match(css, /@media \(max-width: 520px\)[\s\S]*?#landing-root \.landing-workspace \.tabs \{ grid-template-columns: repeat\(2, minmax\(0, 1fr\)\); gap: 10px/);
  assert.match(css, /padding-bottom: calc\(34px \+ env\(safe-area-inset-bottom, 0px\)\)/);
  assert.match(root.innerHTML, /role="tabpanel" aria-live="polite"/);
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
  assert.ok(worker.includes('CACHE_NAME = "bloudia-shell-v173"'));
  assert.ok(worker.includes("./styles/editorial-ui.css"));
});
