import assert from "node:assert/strict";
import test from "node:test";
import { installRuntimeSupabaseConfig } from "./helpers/test-supabase-config.js";

installRuntimeSupabaseConfig();
const previousWindow = globalThis.window;
globalThis.window = { addEventListener() {} };
const { BloudiaApp } = await import("../app.js");
if (previousWindow === undefined) delete globalThis.window;
else globalThis.window = previousWindow;

function makeApp(notice) {
  const calls = [];
  const app = Object.create(BloudiaApp.prototype);
  Object.assign(app, {
    integrationReturnNotice: notice,
    landingPage: { hide() {} },
    sidebar: { setAccount() {} },
    authScreen: { hide() {} },
    setDailyQuota() {},
    renderAll() {},
    showToast: (message, type) => calls.push(["toast", message, type]),
    openConnectors: () => calls.push(["open-connectors"]),
    refreshAssistantStatus() {},
    refreshDailyQuota: async () => {},
  });
  return { app, calls };
}

test("successful provider OAuth return reopens connectors to refresh and show saved status", () => {
  const { app, calls } = makeApp({ result: "connected", provider: "github" });

  app.onAuthenticated({ demo: false });

  assert.deepEqual(calls, [
    ["toast", "GitHub conectado ao Bloudia.", undefined],
    ["open-connectors"],
  ]);
});

test("cancelled or failed OAuth return does not reopen connectors", () => {
  const { app, calls } = makeApp({ result: "error", provider: "github", reason: "connection_failed" });

  app.onAuthenticated({ demo: false });

  assert.equal(calls.some(([action]) => action === "open-connectors"), false);
  assert.equal(calls[0][0], "toast");
});
