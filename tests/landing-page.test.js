import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { LandingPage } from "../components/LandingPage.js";

function createLanding() {
  const handlers = {};
  const root = {
    className: "",
    innerHTML: "",
    addEventListener: (name, handler) => { handlers[name] = handler; },
  };
  const starts = [];
  new LandingPage(root, { onStart: (mode) => starts.push(mode) });
  return { root, handlers, starts };
}

test("landing introduces Bloudia with its original tech-editorial concept and real workflows", () => {
  const { root } = createLanding();

  assert.match(root.innerHTML, /BLOUDIA<span class="landing-brand-signal">\.<\/span>/);
  assert.match(root.innerHTML, /IDEIAS EM<br><em>MODO PLAY\.<\/em>/);
  assert.match(root.innerHTML, /SOLO OU SQUAD/);
  assert.match(root.innerHTML, /Converse, pesquise e tire projetos do rascunho/);
  assert.match(root.innerHTML, /landing-wireframe-art/);
  assert.match(root.innerHTML, /landing-showcase/);
  assert.match(root.innerHTML, /landing-vertical-label/);
  assert.match(root.innerHTML, /Sua próxima<br>missão começa aqui\./);
  assert.match(root.innerHTML, /EXPLORAR/);
  assert.match(root.innerHTML, /CONSTRUIR/);
  assert.match(root.innerHTML, /landing-how-steps/);
  assert.match(root.innerHTML, /landing-metrics/);
  assert.match(root.innerHTML, /Uma boa ideia fica melhor em boa companhia/);
});

test("landing keeps a concrete demo conversation and its response readable", () => {
  const { root } = createLanding();

  assert.match(root.innerHTML, /A galera quer organizar uma noite de jogos/);
  assert.match(root.innerHTML, /Vamos fechar jogo, formato e horário primeiro/);
  assert.match(root.innerHTML, /landing-demo-compose/);
});

test("landing account actions still route to sign-in and sign-up", () => {
  const { handlers, starts } = createLanding();
  const click = (action) => handlers.click({
    target: { closest: () => ({ dataset: { landingStart: action } }) },
  });

  click("signin");
  click("signup");
  assert.deepEqual(starts, ["signin", "signup"]);
});

test("the landing concept is isolated, responsive, keyboard-friendly, and cached offline", async () => {
  const css = await readFile(new URL("../styles/landing-concept.css", import.meta.url), "utf8");
  const html = await readFile(new URL("../index.html", import.meta.url), "utf8");
  const worker = await readFile(new URL("../service-worker.js", import.meta.url), "utf8");

  assert.match(css, /--lc-bg:\s*#090d12/);
  assert.match(css, /--lc-accent:\s*#83efd2/);
  assert.match(css, /--lc-pixel:\s*"Silkscreen"/);
  assert.match(css, /"Barlow Condensed", Impact, sans-serif/);
  assert.match(css, /@media \(max-width: 680px\)/);
  assert.match(css, /prefers-reduced-motion: reduce/);
  assert.match(css, /\.landing-root/);
  assert.ok(html.includes("family=Silkscreen"));
  assert.ok(html.includes("styles/landing-concept.css?v=2"));
  assert.ok(worker.includes('CACHE_NAME = "bloudia-shell-v149"'));
  assert.ok(worker.includes("./styles/landing-concept.css"));
});


test("unauthenticated startup shows the public 3D landing before authentication", async () => {
  const app = await readFile(new URL("../app.js", import.meta.url), "utf8");
  assert.match(app, /onStart: \(mode\) => \{\s*this\.landingPage\.hide\(\);\s*this\.authScreen\.show\(mode\);/);
  assert.match(app, /this\.authScreen\.hide\(\);\s*this\.landingPage\.show\(\);\s*this\.initializeAuthentication\(\);/);
});
