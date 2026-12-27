import assert from "node:assert/strict";
import test from "node:test";
import { mountBloudOrb } from "../components/BloudOrb.js";

function makeCanvas() {
  const listeners = new Map();
  let arcs = 0;
  const gradient = { addColorStop() {} };
  const context = {
    setTransform() {}, clearRect() {}, save() {}, restore() {}, translate() {},
    beginPath() {}, fill() {}, stroke() {}, lineTo() {},
    arc() { arcs += 1; }, ellipse() { arcs += 1; },
    createRadialGradient() { return gradient; },
  };
  return {
    get arcs() { return arcs; },
    getContext: () => context,
    getBoundingClientRect: () => ({ width: 320, height: 300, left: 0, top: 0 }),
    addEventListener(type, listener) { listeners.set(type, listener); },
    removeEventListener(type) { listeners.delete(type); },
    setPointerCapture() {},
    listeners,
  };
}

test("Bloud's particle orb draws the supplied interactive sphere and cleans up its animation", () => {
  const names = ["requestAnimationFrame", "cancelAnimationFrame", "addEventListener", "removeEventListener", "matchMedia"];
  const previous = Object.fromEntries(names.map((name) => [name, globalThis[name]]));
  let scheduled;
  let canceled = null;
  const globalListeners = new Map();
  globalThis.requestAnimationFrame = (callback) => { scheduled = callback; return 17; };
  globalThis.cancelAnimationFrame = (id) => { canceled = id; };
  globalThis.addEventListener = (type, listener) => globalListeners.set(type, listener);
  globalThis.removeEventListener = (type) => globalListeners.delete(type);
  globalThis.matchMedia = () => ({ matches: false });

  try {
    const canvas = makeCanvas();
    const cleanup = mountBloudOrb(canvas);
    scheduled(1000);
    assert.ok(canvas.arcs > 1400, "the rendered orb should include its particle surface and orbital rings");
    assert.ok(canvas.listeners.has("pointerdown"));
    assert.ok(globalListeners.has("resize"));

    cleanup();
    assert.equal(canceled, 17);
    assert.equal(canvas.listeners.size, 0);
    assert.equal(globalListeners.size, 0);
  } finally {
    for (const name of names) {
      if (previous[name] === undefined) delete globalThis[name];
      else globalThis[name] = previous[name];
    }
  }
});
