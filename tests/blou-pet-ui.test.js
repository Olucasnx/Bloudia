import assert from "node:assert/strict";
import test from "node:test";
import { BlouPet } from "../components/BlouPet.js";

function makeRoot() {
  const listeners = new Map();
  return {
    hidden: true,
    innerHTML: "",
    addEventListener(type, listener) { listeners.set(type, listener); },
    dispatch(type, event) { listeners.get(type)?.(event); },
  };
}

function withBrowser(run) {
  const previousWindow = globalThis.window;
  const values = new Map();
  globalThis.window = {
    localStorage: {
      getItem: (key) => values.get(key) ?? null,
      setItem: (key, value) => values.set(key, value),
    },
  };
  try { run(); } finally {
    if (previousWindow === undefined) delete globalThis.window;
    else globalThis.window = previousWindow;
  }
}

test("Bloudia does not render an unrelated floating launcher; analytics open from the companion route", () => {
  withBrowser(() => {
    const root = makeRoot();
    const pet = new BlouPet(root);
    pet.setVisible(true);

    assert.equal(root.hidden, true);
    assert.equal(root.innerHTML, "");

    pet.setAnalyticsOpen(true);
    assert.equal(root.hidden, false);
    assert.match(root.innerHTML, /role="dialog" aria-modal="true" aria-label="Estatísticas do Bloud"/);
    assert.match(root.innerHTML, /sprite\.svg#lucide-x/);
    assert.doesNotMatch(root.innerHTML, />×<\/button>/);
    assert.match(root.innerHTML, /Expressões registradas/);
    assert.match(root.innerHTML, /Desempenho/);
    assert.match(root.innerHTML, /Tempo médio/);
    assert.match(root.innerHTML, /não sentimentos humanos/);
    assert.match(root.innerHTML, /Curioso/);
    assert.match(root.innerHTML, /Brincalhão/);
    assert.match(root.innerHTML, /Aprendizagem desligada/);
    assert.match(root.innerHTML, /gestos físicos/);
    assert.match(root.innerHTML, /Aprender meu estilo/);
    assert.doesNotMatch(root.innerHTML, /blou-launcher/);

    root.dispatch("click", {
      target: { closest: () => ({ dataset: { blouAction: "analytics-close" } }) },
    });
    assert.equal(root.hidden, true);
  });
});

test("approved style learning uses anonymous local summaries and only affects Bloud replies while enabled", () => {
  withBrowser(() => {
    const root = makeRoot();
    const pet = new BlouPet(root);
    pet.state.learningEnabled = true;
    pet.neural.setEnabled(true);

    pet.record("message_sent", "Oi, vc tá aí? 😊 frase privada Horizonte-123");
    pet.record("message_sent", "Tô sim, valeu!");
    pet.record("message_sent", "Pode resumir pra mim?");

    assert.match(pet.getStyleSummary(), /Direto/);
    assert.match(pet.getStyleSummary(), /Tom informal/);
    assert.match(pet.getPersonaPrompt(), /respostas concisas e diretas/);
    const savedStyle = window.localStorage.getItem("bloudia:blou-state:v1:style");
    const savedLearningState = window.localStorage.getItem("bloudia:blou-state:v1");
    assert.ok(savedStyle);
    assert.doesNotMatch(savedStyle, /frase privada|Horizonte-123/);
    assert.doesNotMatch(savedLearningState, /frase privada|Horizonte-123|styleProfile/);

    pet.state.learningEnabled = false;
    pet.neural.setEnabled(false);
    assert.doesNotMatch(pet.getPersonaPrompt(), /respostas concisas e diretas/);
    assert.match(pet.getStyleSummary(), /Direto/);
  });
});

test("Bloud statistics render local response metrics without inventing missing latency", () => {
  withBrowser(() => {
    const root = makeRoot();
    const pet = new BlouPet(root);
    pet.setConversationStats({ userMessages: 3, completedResponses: 2, averageResponseMs: 1250 });
    pet.setAnalyticsOpen(true);

    assert.match(root.innerHTML, /Mensagens suas<\/span><strong>3<\/strong>/);
    assert.match(root.innerHTML, /Respostas concluídas<\/span><strong>2<\/strong>/);
    assert.match(root.innerHTML, /Tempo médio<\/span><strong>1,3 s<\/strong>/);

    pet.setConversationStats({ userMessages: 0, completedResponses: 0, averageResponseMs: null });
    assert.match(root.innerHTML, /Tempo médio<\/span><strong>—<\/strong>/);
  });
});

test("resetting Bloud learning requires explicit confirmation before changing state", () => {
  withBrowser(() => {
    const root = makeRoot();
    const pet = new BlouPet(root);
    let resetCount = 0;
    pet.neural.reset = () => { resetCount += 1; };
    pet.persist = () => {};
    pet.onToast = () => {};
    window.confirm = () => false;

    root.dispatch("click", {
      target: { closest: () => ({ dataset: { blouAction: "reset" } }) },
    });

    assert.equal(resetCount, 0);
  });
});
