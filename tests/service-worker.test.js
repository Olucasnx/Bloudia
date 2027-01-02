import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import vm from "node:vm";

const serviceWorkerSource = await readFile(new URL("../service-worker.js", import.meta.url), "utf8");

test("the shell cache uses the current files without retired provider assets", () => {
  assert.doesNotMatch(serviceWorkerSource, /deepseek/i);
  assert.match(serviceWorkerSource, /bloudia-shell-v\d+/);
  assert.match(serviceWorkerSource, /\.\/services\/modelUsage\.js/);
  assert.match(serviceWorkerSource, /\.\/styles\/model-picker\.css/);
  assert.match(serviceWorkerSource, /\.\/styles\/product-tone\.css/);
  assert.match(serviceWorkerSource, /\.\/styles\/button-system\.css/);
  assert.doesNotMatch(serviceWorkerSource, /provider-logos\//);
  assert.match(serviceWorkerSource, /\.\/services\/voiceChat\.js/);
  assert.match(serviceWorkerSource, /\.\/services\/blouStyleProfile\.js/);
  assert.match(serviceWorkerSource, /\.\/services\/blouNeuralCore\.js/);
  assert.match(serviceWorkerSource, /\.\/components\/BlouPet\.js/);
  assert.match(serviceWorkerSource, /\.\/components\/VoiceConversation\.js/);
  assert.match(serviceWorkerSource, /\.\/components\/ConnectorsModal\.js/);
  assert.match(serviceWorkerSource, /\.\/services\/supabaseClient\.js/);
  assert.match(serviceWorkerSource, /\.\/services\/integrationStatus\.js/);
  assert.match(serviceWorkerSource, /\.\/utils\/sourceLinks\.js/);
  assert.match(serviceWorkerSource, /\.\/utils\/staticProject\.js/);
  assert.match(serviceWorkerSource, /\.\/utils\/staticProjectZip\.js/);
  assert.match(serviceWorkerSource, /\.\/components\/StaticProjectWorkspace\.js/);
});

test("service worker does not intercept or cache dynamic API routes", () => {
  let fetchHandler;
  const self = {
    location: { origin: "https://bloudia.test" },
    addEventListener(type, handler) {
      if (type === "fetch") fetchHandler = handler;
    },
  };
  vm.runInNewContext(serviceWorkerSource, { self, caches: {}, fetch: async () => Response.json({ configured: true }), URL, Response });

  for (const path of ["/api/agent", "/api/runtime-config"]) {
    let intercepted = false;
    fetchHandler({
      request: new Request(`https://bloudia.test${path}`),
      respondWith() { intercepted = true; },
    });
    assert.equal(intercepted, false, `${path} must stay network-only`);
  }
});

test("service worker fallback finds cached app-shell files with versioned URLs", async () => {
  let fetchHandler;
  let fallbackOptions;
  const self = {
    location: { origin: "https://bloudia.test" },
    addEventListener(type, handler) {
      if (type === "fetch") fetchHandler = handler;
    },
  };
  const caches = {
    async match(request, options) {
      fallbackOptions = options;
      const url = new URL(request.url);
      return options?.ignoreSearch && url.pathname === "/app.js"
        ? new Response("cached app", { status: 200 })
        : undefined;
    },
  };

  vm.runInNewContext(serviceWorkerSource, {
    self,
    caches,
    fetch: async () => { throw new Error("network unavailable"); },
    URL,
    Response,
  });

  let responsePromise;
  fetchHandler({
    request: new Request("https://bloudia.test/app.js?v=39"),
    respondWith(promise) { responsePromise = promise; },
  });

  const response = await responsePromise;
  assert.equal(fallbackOptions.ignoreSearch, true);
  assert.equal(await response.text(), "cached app");
});

test("service worker prefers an exact versioned cache entry over an older shell asset", async () => {
  let fetchHandler;
  const self = {
    location: { origin: "https://bloudia.test" },
    addEventListener(type, handler) {
      if (type === "fetch") fetchHandler = handler;
    },
  };
  const caches = {
    async match(request, options) {
      const url = new URL(request.url);
      if (!options && url.pathname === "/app.js" && url.search === "?v=39") {
        return new Response("exact version", { status: 200 });
      }
      if (options?.ignoreSearch && url.pathname === "/app.js") {
        return new Response("older shell asset", { status: 200 });
      }
      return undefined;
    },
  };

  vm.runInNewContext(serviceWorkerSource, {
    self,
    caches,
    fetch: async () => { throw new Error("network unavailable"); },
    URL,
    Response,
  });

  let responsePromise;
  fetchHandler({
    request: new Request("https://bloudia.test/app.js?v=39"),
    respondWith(promise) { responsePromise = promise; },
  });

  const response = await responsePromise;
  assert.equal(await response.text(), "exact version");
});
