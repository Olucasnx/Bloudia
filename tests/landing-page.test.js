import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { LandingPage } from "../components/LandingPage.js";

const professionalRefinement = await readFile(new URL("../styles/professional-refinement.css", import.meta.url), "utf8");

function createLanding() {
  const handlers = {};
  const root = {
    className: "",
    innerHTML: "",
    hidden: true,
    addEventListener: (name, handler) => { handlers[name] = handler; },
  };
  const starts = [];
  const landing = new LandingPage(root, { onStart: (mode) => starts.push(mode) });
  return { root, handlers, starts, landing };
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
  assert.match(root.innerHTML, /<span class="landing-download-platform"><span>Android<\/span><small>Em breve<\/small><\/span>/);
  assert.match(root.innerHTML, /<span class="landing-download-platform"><span>iOS<\/span><small>Em breve<\/small><\/span>/);
  assert.doesNotMatch(root.innerHTML, /<button[^>]*landing-download/);
  assert.match(root.innerHTML, /class="landing-download-platform"[\s\S]*?Android[\s\S]*?Em breve/);
  assert.match(professionalRefinement, /Availability is informational, not a disabled download action/);
  assert.match(root.innerHTML, /“Me ajuda a organizar a ideia do meu app\.”/);
  assert.match(root.innerHTML, /Os exemplos são ilustrativos/);
  assert.equal((root.innerHTML.match(/data-landing-start="signup"/g) ?? []).length, 1);
  assert.match(root.innerHTML, /data-landing-start="signin"/);
  assert.doesNotMatch(root.innerHTML, /Campanha de lançamento|Plano gratuito|respostas de exemplo|landing-footer.*Criar conta|CONVERSA · PESQUISA|UM COMEÇO POSSÍVEL|01 \/ 04|UMA INTERFACE, QUATRO|↗/);
  assert.equal((root.innerHTML.match(/landing-hero-symbol/g) ?? []).length, 1);
  const hero = root.innerHTML.indexOf('<section class="hero"');
  const workspace = root.innerHTML.indexOf('<section class="landing-workspace"');
  const example = root.innerHTML.indexOf('id="landing-example-panel"');
  assert.ok(hero < workspace && workspace < example, "the headline should lead directly into the conversation example");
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
  assert.match(root.innerHTML, /class="landing-download-platform"[\s\S]*?Android[\s\S]*?Em breve/);
  assert.match(root.innerHTML, /class="landing-download-platform"[\s\S]*?iOS[\s\S]*?Em breve/);
  assert.doesNotMatch(root.innerHTML, /<button[^>]*landing-download/);
  assert.doesNotMatch(root.innerHTML, /href="[^"]+\.(?:apk|ipa)(?:["?#])/i);
  assert.doesNotMatch(root.innerHTML, /data-landing-mode|role="tablist"/);
  assert.match(root.innerHTML, /class="landing-console"[^>]*aria-label="Exemplo de conversa"/);
  assert.doesNotMatch(root.innerHTML, /aria-live=/);
});

test("landing preview stays still until the visitor chooses to start", () => {
  const { root, landing } = createLanding();
  const original = root.innerHTML;
  landing.show();
  landing.hide();
  assert.equal(root.innerHTML, original);
  assert.doesNotMatch(root.innerHTML, /aria-live=|data-landing-mode|role="tablist"/);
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

test("static product preview keeps its rhythm and uses compact informational labels", async () => {
  const css = await readFile(new URL("../styles/ui-consistency.css", import.meta.url), "utf8");
  const { root } = createLanding();
  assert.equal((root.innerHTML.match(/data-landing-start="signup"/g) ?? []).length, 1);
  assert.doesNotMatch(root.innerHTML, /data-landing-mode|role="tablist"|role="tab"|aria-live=/);
  assert.match(css, /#landing-root \.landing-console \{[\s\S]*?margin-top: 12px;[\s\S]*?border-radius: 14px/);
  assert.doesNotMatch(css, /landing-console\.is-changing|landing-console \{\s*transition:/);
  assert.match(css, /@media \(max-width: 520px\)[\s\S]*?#landing-root \.landing-console \{ margin-top: 10px/);
  assert.match(css, /padding-bottom: calc\(34px \+ env\(safe-area-inset-bottom, 0px\)\)/);
  assert.match(root.innerHTML, /class="landing-console"[^>]*aria-label="Exemplo de conversa"/);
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
  assert.ok(worker.includes('CACHE_NAME = "bloudia-shell-v192"'));
  assert.ok(worker.includes("./styles/editorial-ui.css"));
});
