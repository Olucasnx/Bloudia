import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { LandingPage } from "../components/LandingPage.js";

const landingCss = await readFile(new URL("../styles/landing-concept.css", import.meta.url), "utf8");

function createLanding() {
  const handlers = {};
  const panelAttributes = {};
  const panelClasses = new Set();
  const panel = {
    setAttribute(name, value) { panelAttributes[name] = value; },
    classList: { add: (name) => panelClasses.add(name), remove: (name) => panelClasses.delete(name) },
  };
  const modeLabel = { textContent: "" };
  const prompt = { textContent: "" };
  const response = { textContent: "" };
  const elements = new Map([
    [".landing-console-mode", modeLabel], [".ask", prompt], [".answer", response], ["#landing-example-panel", panel],
  ]);
  const root = {
    className: "",
    innerHTML: "",
    hidden: true,
    addEventListener: (name, handler) => { handlers[name] = handler; },
    querySelectorAll: () => [],
    querySelector: (selector) => elements.get(selector) ?? null,
  };
  const starts = [];
  const landing = new LandingPage(root, { onStart: (mode) => starts.push(mode) });
  return { root, handlers, starts, landing, modeLabel, prompt, response, panelAttributes, panelClasses };
}

test("landing uses a distinct editorial hierarchy and one primary sign-up action", () => {
  const { root } = createLanding();

  assert.match(root.innerHTML, /class="pad landing-nav-header"/);
  assert.match(root.innerHTML, /landing-hero-symbol[\s\S]*?<svg/);
  assert.doesNotMatch(root.innerHTML, /<canvas/);
  assert.match(root.innerHTML, /Do primeiro rascunho ao/);
  assert.match(root.innerHTML, /próximo passo/);
  assert.match(root.innerHTML, /landing-console/);
  assert.match(root.innerHTML, /Veja a Bloudia em ação/);
  assert.doesNotMatch(root.innerHTML, /data-landing-mode|role="tablist"|role="tab"/);
  assert.match(root.innerHTML, /<span class="landing-download-platform-name">Baixar Android<\/span><small>Em breve<\/small>/);
  assert.match(root.innerHTML, /<span class="landing-download-platform-name">Baixar iOS<\/span><small>Em breve<\/small>/);
  assert.match(landingCss, /\.landing-download-platforms button:disabled \{ opacity: 1; cursor: not-allowed; \}/);
  assert.match(root.innerHTML, /“Me ajuda a organizar a ideia do meu app\.”/);
  assert.match(root.innerHTML, /Os exemplos são ilustrativos/);
  assert.equal((root.innerHTML.match(/data-landing-start="signup"/g) ?? []).length, 1);
  assert.match(root.innerHTML, /data-landing-start="signin"/);
  assert.doesNotMatch(root.innerHTML, /Campanha de lançamento|Plano gratuito|respostas de exemplo|landing-footer.*Criar conta|CONVERSA · PESQUISA|UM COMEÇO POSSÍVEL|01 \/ 04|UMA INTERFACE, QUATRO|↗/);
  assert.equal((root.innerHTML.match(/landing-hero-symbol/g) ?? []).length, 1);
  const hero = root.innerHTML.indexOf('<section class="hero"');
  const workspace = root.innerHTML.indexOf('<section class="landing-workspace"');
  const example = root.innerHTML.indexOf('id="landing-example-panel"');
  assert.ok(hero < workspace && workspace < example, "the headline should lead directly into the automatic message preview");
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

test("presentation shows Android and iOS download choices without offering fake files", () => {
  const { root } = createLanding();
  assert.match(root.innerHTML, /data-landing-start="signin"/);
  assert.match(root.innerHTML, /data-landing-start="signup"/);
  assert.match(root.innerHTML, /Baixar Bloudia para Android[\s\S]*Em breve/);
  assert.match(root.innerHTML, /Baixar Bloudia para iOS[\s\S]*Em breve/);
  assert.equal((root.innerHTML.match(/<button[^>]+disabled[^>]+aria-label="Baixar Bloudia/g) ?? []).length, 2);
  assert.doesNotMatch(root.innerHTML, /href="[^"]+\.(?:apk|ipa)(?:["?#])/i);
  assert.doesNotMatch(root.innerHTML, /data-landing-mode|role="tablist"/);
  assert.match(root.innerHTML, /role="region" aria-live="polite" aria-label="Exemplo em Chat"/);
});

test("the preview swaps its message text without mode controls", () => {
  const originalAnimationFrame = globalThis.requestAnimationFrame;
  delete globalThis.requestAnimationFrame;
  try {
    const { landing, modeLabel, prompt, response, panelAttributes, panelClasses } = createLanding();
    landing.pickMode(2);
    assert.equal(panelAttributes["aria-label"], "Exemplo em Site");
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
    const { landing, handlers, modeLabel } = createLanding();
    landing.show();
    assert.equal(timers[0].delay, 6500);
    timers[0].callback();
    assert.equal(modeLabel.textContent, "Agente", "the Agent example advances without a tab click");

    handlers.pointerenter();
    timers[1].callback();
    assert.equal(modeLabel.textContent, "Agente", "autoplay pauses while the visitor is interacting");
    handlers.pointerleave();
    timers[2].callback();
    assert.equal(modeLabel.textContent, "Site", "autoplay resumes after interaction ends");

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

test("automatic message preview keeps a calm transition, responsive spacing, and no selector", async () => {
  const css = await readFile(new URL("../styles/ui-consistency.css", import.meta.url), "utf8");
  const { root } = createLanding();
  assert.equal((root.innerHTML.match(/data-landing-start="signup"/g) ?? []).length, 1);
  assert.doesNotMatch(root.innerHTML, /data-landing-mode|role="tablist"|role="tab"/);
  assert.match(css, /#landing-root \.landing-console \{[\s\S]*?margin-top: 12px;[\s\S]*?border-radius: 14px/);
  assert.match(css, /#landing-root \.landing-console\.is-changing \{ opacity: \.35; transform: translateY\(5px\)/);
  assert.match(css, /@media \(max-width: 520px\)[\s\S]*?#landing-root \.landing-console \{ margin-top: 10px/);
  assert.match(css, /padding-bottom: calc\(34px \+ env\(safe-area-inset-bottom, 0px\)\)/);
  assert.match(root.innerHTML, /role="region" aria-live="polite" aria-label="Exemplo em Chat"/);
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
  assert.ok(worker.includes('CACHE_NAME = "bloudia-shell-v187"'));
  assert.ok(worker.includes("./styles/editorial-ui.css"));
});
