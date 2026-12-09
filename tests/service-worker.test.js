import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import vm from "node:vm";

const serviceWorkerSource = await readFile(new URL("../service-worker.js", import.meta.url), "utf8");

test("offline service worker fallback finds cached app-shell files with versioned URLs", async () => {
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
      return url.pathname === "/app.js" ? new Response("cached app", { status: 200 }) : undefined;
    },
  };

  vm.runInNewContext(serviceWorkerSource, {
    self,
    caches,
    fetch: async () => { throw new Error("offline"); },
    URL,
    Response,
  });

  let responsePromise;
  fetchHandler({
    request: new Request("https://bloudia.test/app.js?v=29"),
    respondWith(promise) { responsePromise = promise; },
  });

  const response = await responsePromise;
  assert.equal(fallbackOptions.ignoreSearch, true);
  assert.equal(await response.text(), "cached app");
});
