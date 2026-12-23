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
  assert.match(root.innerHTML, /PENSAR\.<br>TESTAR\.<br><em>CRIAR\.<\/em>/);
  assert.match(root.innerHTML, /Uma IA para tirar ideias do modo rascunho/);
  assert.match(root.innerHTML, /landing-wireframe-art/);
  assert.match(root.innerHTML, /landing-showcase/);
  assert.match(root.innerHTML, /landing-vertical-label/);
  assert.match(root.innerHTML, /Da pergunta<br>ao próximo passo\./);
  assert.match(root.innerHTML, /Pesquisa com contexto|PESQUISA/);
  assert.match(root.innerHTML, /Criação|CRIAÇÃO/);
  assert.match(root.innerHTML, /landing-how-steps/);
  assert.match(root.innerHTML, /landing-metrics/);
});

test("landing keeps a concrete demo conversation and its response readable", () => {
  const { root } = createLanding();

  assert.match(root.innerHTML, /Quero abrir uma cafeteria pequena no meu bairro\. Por onde começo\?/);
  assert.match(root.innerHTML, /Podemos começar pelo público, pelos custos e por um teste simples de demanda\. Qual dessas partes você já conhece\?/);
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

  assert.match(css, /--lc-bg:\s*#090b0d/);
  assert.match(css, /--lc-accent:\s*#c9ff51/);
  assert.match(css, /--lc-pixel:\s*"Silkscreen"/);
  assert.match(css, /@media \(max-width: 680px\)/);
  assert.match(css, /prefers-reduced-motion: reduce/);
  assert.match(css, /\.landing-root/);
  assert.ok(html.includes("family=Silkscreen"));
  assert.ok(html.includes("styles/landing-concept.css?v=1"));
  assert.ok(worker.includes('CACHE_NAME = "bloudia-shell-v148"'));
  assert.ok(worker.includes("./styles/landing-concept.css"));
});
