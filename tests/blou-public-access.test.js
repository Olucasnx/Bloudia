import assert from "node:assert/strict";
import test from "node:test";
import { AuthScreen } from "../components/AuthScreen.js";
import { installRuntimeSupabaseConfig } from "./helpers/test-supabase-config.js";

installRuntimeSupabaseConfig();
const { BloudiaApp } = await import("../app.js");

function withLocalStorage(run) {
  const previousWindow = globalThis.window;
  const values = new Map();
  globalThis.window = {
    localStorage: {
      getItem: (key) => values.get(key) ?? null,
      setItem: (key, value) => values.set(key, String(value)),
    },
  };
  try { run(values); } finally {
    if (previousWindow === undefined) delete globalThis.window;
    else globalThis.window = previousWindow;
  }
}

test("the sign-in demo button enters the real Bloud conversation instead of stopping at the presentation screen", () => {
  const listeners = new Map();
  const overlay = { hidden: false };
  const root = {
    addEventListener: (name, handler) => listeners.set(name, handler),
    querySelector: (selector) => selector === ".auth-overlay" ? overlay : null,
  };
  const app = Object.create(BloudiaApp.prototype);
  app.authSession = null;
  let opened = false;
  app.onAuthenticated = (session) => { app.authSession = session; };
  app.openBlouChat = () => { opened = true; };
  new AuthScreen(root, {
    onAuthenticate() {},
    onAuthenticated: (session) => app.handleAuthScreenSession(session),
    onGoogleSignIn() {},
    onBack() {},
    onModeChange() {},
  });

  listeners.get("click")({
    target: { closest: (selector) => selector === "[data-auth-demo]" ? {} : null },
  });

  assert.equal(overlay.hidden, true);
  assert.equal(app.authSession?.demo, true);
  assert.equal(opened, true);
});

test("the Bloud preview CTA routes to sign-in after safely ending the local preview", async () => {
  const app = Object.create(BloudiaApp.prototype);
  app.authSession = { demo: true, user: { email: "Demonstração local" } };
  app.supabaseClient = { restoreSession: async () => null };
  app.blouPet = { setVisible() {}, setAccount() {} };
  app.voiceChat = { dispose() {} };
  app.sidebar = { setAccount() {} };
  app.clearAllGroundingData = () => {};
  app.endVoiceConversation = () => {};
  app.setDailyQuota = () => {};
  app.renderAll = () => {};
  let authMode = "";
  app.openAuthentication = (mode) => { authMode = mode; };

  await app.exitDemoMode();

  assert.equal(app.authSession, null);
  assert.equal(authMode, "signin");
});

test("the public landing entry opens Bloud in a local demo instead of leaving the click inert", () => {
  const app = Object.create(BloudiaApp.prototype);
  app.authSession = null;
  let opened = false;
  app.onAuthenticated = (session) => { app.authSession = session; };
  app.openBlouChat = () => { opened = true; };

  app.openBlouPreview();

  assert.equal(app.authSession.demo, true);
  assert.equal(app.authSession.user.email, "Demonstração local");
  assert.equal(opened, true);
});

test("sending to Bloud in the local preview is blocked without creating a guest chat", () => {
  withLocalStorage((values) => {
    const app = Object.create(BloudiaApp.prototype);
    app.authSession = { demo: true, user: { email: "Demonstração local" } };
    app.chats = [];
    app.blouChatId = null;
    const toasts = [];
    app.showToast = (message, type) => toasts.push({ message, type });
    app.createChat = () => assert.fail("read-only preview must not create a chat");
    app.submitMessage = () => assert.fail("read-only preview must not submit a message");

    assert.equal(app.sendBlouMessage("Oi, Bloud", "persona"), false);
    assert.deepEqual(toasts, [{
      message: "Esta prévia não gera respostas fictícias. Entre na sua conta para conversar com um modelo conectado.",
      type: "error",
    }]);
    assert.equal(values.has("bloudia:blou-chat-id:guest"), false);
  });
});

test("the regular chat preview refuses generation before touching history or providers", () => {
  const app = Object.create(BloudiaApp.prototype);
  app.authSession = { demo: true, user: { email: "Demonstração local" } };
  const toasts = [];
  app.showToast = (message, type) => toasts.push({ message, type });
  app.getActiveChat = () => assert.fail("preview must not read or mutate chat history");

  assert.equal(app.submitMessage("Teste", []), false);
  assert.deepEqual(toasts, [{
    message: "Esta prévia não gera respostas fictícias. Entre na sua conta para conversar com um modelo conectado.",
    type: "error",
  }]);
});
