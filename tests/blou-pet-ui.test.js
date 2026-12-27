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

test("Blou is rendered when visible and its launcher opens the companion panel", () => {
  const previousWindow = globalThis.window;
  const values = new Map();
  globalThis.window = {
    localStorage: {
      getItem: (key) => values.get(key) ?? null,
      setItem: (key, value) => values.set(key, value),
    },
  };

  try {
    const root = makeRoot();
    const pet = new BlouPet(root);
    pet.setVisible(true);

    assert.equal(root.hidden, false);
    assert.match(root.innerHTML, /class="blou-launcher"/);
    assert.match(root.innerHTML, /aria-expanded="false"/);

    root.dispatch("click", {
      target: {
        closest: () => ({ dataset: { blouAction: "toggle" } }),
      },
    });

    assert.match(root.innerHTML, /id="blou-companion-panel"/);
    assert.match(root.innerHTML, /aria-expanded="true"/);
    assert.match(root.innerHTML, /Converse com o Blou/);

    pet.setVisible(false);
    assert.equal(root.hidden, true);
    assert.equal(root.innerHTML, "");
  } finally {
    if (previousWindow === undefined) delete globalThis.window;
    else globalThis.window = previousWindow;
  }
});
