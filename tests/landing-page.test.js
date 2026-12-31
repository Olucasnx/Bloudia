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
  assert.match(root.innerHTML, /O que você pode fazer com a Bloudia/);
  assert.match(root.innerHTML, /landing-capabilities-list/);
  for (const capability of ["Chat e modelos", "Conversa com Bloud", "Pesquisa com o Agente", "Criação de sites", "Conversa por voz", "Arquivos e referências"]) {
    assert.match(root.innerHTML, new RegExp(`landing-capability-title">${capability}<`));
  }
  assert.doesNotMatch(root.innerHTML, /landing-console|Exemplo de conversa|Me ajuda a organizar a ideia|data-landing-mode|role="tablist"|role="tab"/);
  assert.match(root.innerHTML, /<span class="landing-download-platform"><span>Android<\/span><small>Em breve<\/small><\/span>/);
  assert.match(root.innerHTML, /<span class="landing-download-platform"><span>iOS<\/span><small>Em breve<\/small><\/span>/);
  assert.doesNotMatch(root.innerHTML, /<button[^>]*landing-download/);
  assert.match(root.innerHTML, /class="landing-download-platform"[\s\S]*?Android[\s\S]*?Em breve/);
  assert.match(professionalRefinement, /Availability is informational, not a disabled download action/);
  assert.match(root.innerHTML, /Você revisa e aprova ações externas antes que sejam executadas/);
  assert.match(root.innerHTML, /A disponibilidade depende do navegador e do serviço de voz/);
  assert.match(root.innerHTML, /Anexe textos, código ou imagens/);
  assert.match(root.innerHTML, /Converse, pesquise e crie no seu ritmo/);
  assert.equal((root.innerHTML.match(/data-landing-start="signup"/g) ?? []).length, 1);
  assert.match(root.innerHTML, /data-landing-start="signin"/);
  assert.doesNotMatch(root.innerHTML, /Campanha de lançamento|Plano gratuito|respostas de exemplo|landing-footer.*Criar conta|CONVERSA · PESQUISA|UM COMEÇO POSSÍVEL|01 \/ 04|UMA INTERFACE, QUATRO|↗/);
  assert.equal((root.innerHTML.match(/landing-hero-symbol/g) ?? []).length, 1);
  const hero = root.innerHTML.indexOf('<section class="hero"');
  const workspace = root.innerHTML.indexOf('<section class="landing-workspace"');
  const capabilities = root.innerHTML.indexOf("landing-capabilities-list");
  assert.ok(hero < workspace && workspace < capabilities, "the headline should lead into a concrete capability list");
});

test("landing keeps public navigation focused on account entry points", () => {
  const { root } = createLanding();
  const navigation = root.innerHTML.match(/<nav[\s\S]*?<\/nav>/)?.[0] ?? "";
  assert.doesNotMatch(navigation, /Bloud/);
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
  assert.match(root.innerHTML, /class="landing-capabilities-list"/);
  assert.doesNotMatch(root.innerHTML, /landing-console|Exemplo de conversa|aria-live=/);
});

test("landing describes product capabilities instead of simulating a chat exchange", () => {
  const { root, landing } = createLanding();
  const original = root.innerHTML;
  landing.show();
  landing.hide();
  assert.equal(root.innerHTML, original);
  assert.match(root.innerHTML, /landing-capabilities-list/);
  assert.doesNotMatch(root.innerHTML, /landing-console|Exemplo de conversa|aria-live=|data-landing-mode/);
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

test("capability list uses a quiet editorial layout and reflows on mobile", () => {
  const { root } = createLanding();
  assert.equal((root.innerHTML.match(/data-landing-start="signup"/g) ?? []).length, 1);
  assert.doesNotMatch(root.innerHTML, /data-landing-mode|role="tablist"|role="tab"|aria-live=|landing-console/);
  assert.match(professionalRefinement, /#landing-root \.landing-capabilities-intro\s*\{[\s\S]*?display: grid;[\s\S]*?height: auto;[\s\S]*?background: transparent !important/);
  assert.match(professionalRefinement, /#landing-root \.landing-capabilities-kicker \{ grid-column: 1 \/ -1; \}/);
  assert.match(professionalRefinement, /@media \(max-width: 680px\)[\s\S]*?\.landing-capabilities-intro \{[\s\S]*?grid-template-columns: minmax\(0, 1fr\)/);
  assert.match(professionalRefinement, /\.landing-capabilities-list\s*\{[\s\S]*?display: grid/);
  assert.match(professionalRefinement, /\.landing-capability-item\s*\{[\s\S]*?border-top: 1px solid var\(--ui-border\)/);
  assert.match(professionalRefinement, /\.landing-capabilities-list\s*\{[\s\S]*?margin-top: 38px !important/);
  assert.match(professionalRefinement, /\.landing-capabilities-list \{ grid-template-columns: minmax\(0, 1fr\); gap: 0; margin-top: 26px !important; \}/);
  assert.match(professionalRefinement, /@media \(max-width: 680px\)[\s\S]*?\.hero h1 \{[\s\S]*?line-height: 1\.08;[\s\S]*?\.landing-capabilities-list \{[\s\S]*?grid-template-columns: minmax\(0, 1fr\)/);
  assert.match(professionalRefinement, /\.landing-capability-title \{[\s\S]*?overflow-wrap: anywhere/);
  assert.match(professionalRefinement, /@media \(max-width: 520px\)[\s\S]*?\.landing-capability-item/);
  assert.match(root.innerHTML, /class="landing-capabilities-list"/);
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
  assert.ok(worker.includes('CACHE_NAME = "bloudia-shell-v197"'));
  assert.ok(worker.includes("./styles/editorial-ui.css"));
});
