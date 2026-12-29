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
    assert.match(root.innerHTML, /role="dialog" aria-modal="true" aria-label="Análises do Blou"/);
    assert.match(root.innerHTML, /Eventos aprendidos/);
    assert.match(root.innerHTML, /Conexões ajustadas/);
    assert.match(root.innerHTML, /Curioso/);
    assert.match(root.innerHTML, /Brincalhão/);
    assert.doesNotMatch(root.innerHTML, /blou-launcher/);

    root.dispatch("click", {
      target: { closest: () => ({ dataset: { blouAction: "analytics-close" } }) },
    });
    assert.equal(root.hidden, true);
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
