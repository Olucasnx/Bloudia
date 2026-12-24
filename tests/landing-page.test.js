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
  const landing = new LandingPage(root, { onStart: (mode) => starts.push(mode) });
  return { root, handlers, starts, landing };
}

test("landing presents Bloudia IA as an original premium AI product", () => {
  const { root } = createLanding();

  assert.match(root.innerHTML, /BLOUDIA <i>IA<\/i>/);
  assert.match(root.innerHTML, /PENSE<br>EM OUTRA<br><em>DIMENSÃO\.<\/em>/);
  assert.match(root.innerHTML, /Uma IA para dar forma ao que você imagina/);
  assert.match(root.innerHTML, /landing-core-art/);
  assert.match(root.innerHTML, /landing-capabilities/);
  assert.match(root.innerHTML, /landing-conversation/);
  assert.match(root.innerHTML, /landing-approach/);
  assert.match(root.innerHTML, /landing-final-cta/);
  assert.match(root.innerHTML, /Pense com clareza/);
  assert.match(root.innerHTML, /Explore sem se perder/);
  assert.match(root.innerHTML, /Transforme em projeto/);
});

test("landing keeps a concrete Bloudia conversation preview and useful CTAs", () => {
  const { root } = createLanding();

  assert.match(root.innerHTML, /Quero criar algo novo, mas ainda estou juntando as ideias/);
  assert.match(root.innerHTML, /O que você gostaria que essa ideia mudasse ou tornasse possível\?/);
  assert.match(root.innerHTML, /landing-message-compose/);
  assert.match(root.innerHTML, /data-landing-start="signup"/);
  assert.match(root.innerHTML, /data-landing-start="signin"/);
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

test("landing motion is pointer- and scroll-responsive, but respects reduced motion", async () => {
  const source = await readFile(new URL("../components/LandingPage.js", import.meta.url), "utf8");
  const css = await readFile(new URL("../styles/landing-concept.css", import.meta.url), "utf8");

  assert.match(source, /pointermove/);
  assert.match(source, /IntersectionObserver/);
  assert.match(source, /updateScrollMotion/);
  assert.match(css, /preserve-3d/);
  assert.match(css, /landing-object-drift/);
  assert.match(css, /landing-orbit-spin/);
  assert.match(css, /prefers-reduced-motion: reduce/);
});

test("landing sections alternate dark and light, stay responsive, and refresh the offline cache", async () => {
  const css = await readFile(new URL("../styles/landing-concept.css", import.meta.url), "utf8");
  const html = await readFile(new URL("../index.html", import.meta.url), "utf8");
  const worker = await readFile(new URL("../service-worker.js", import.meta.url), "utf8");

  assert.match(css, /--bl-bg:\s*#080b10/);
  assert.match(css, /--bl-paper:\s*#f2f1eb/);
  assert.match(css, /--bl-mint:\s*#9cebd8/);
  assert.match(css, /landing-capability-grid[\s\S]*?perspective/);
  assert.match(css, /@media \(max-width: 740px\)/);
  assert.ok(html.includes("family=DM+Serif+Display"));
  assert.ok(html.includes("styles/landing-concept.css?v=4"));
  assert.ok(worker.includes('CACHE_NAME = "bloudia-shell-v151"'));
  assert.ok(worker.includes("./styles/landing-concept.css"));
});
