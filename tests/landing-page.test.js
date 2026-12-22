import assert from "node:assert/strict";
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

test("landing speaks about real work and previews a natural conversation", () => {
  const { root } = createLanding();

  assert.match(root.innerHTML, /Ideias boas<br><em>pedem espaço\.<\/em>/);
  assert.match(root.innerHTML, /Converse, pesquise, organize os próximos passos/);
  assert.match(root.innerHTML, /Quero abrir uma cafeteria pequena no meu bairro/);
  assert.match(root.innerHTML, /Qual dessas partes você já conhece\?/);
  assert.match(root.innerHTML, /Pesquisa com contexto/);
  assert.match(root.innerHTML, /Projetos em construção/);
  assert.doesNotMatch(root.innerHTML, /Chat inteligente|Modo Agente|INTELIGÊNCIA PARA TIRAR IDEIAS DO PAPEL|landing-preview-status|landing-float/);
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
