import assert from "node:assert/strict";
import test from "node:test";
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

test("sending to Bloud in the local demo uses the existing offline chat rather than forcing sign-in", () => {
  withLocalStorage((values) => {
    const app = Object.create(BloudiaApp.prototype);
    app.authSession = { demo: true, user: { email: "Demonstração local" } };
    app.chats = [];
    app.blouChatId = null;
    let submitted;
    const chat = { id: "blou-demo-chat", messages: [] };
    app.createChat = () => { app.chats.push(chat); app.activeChatId = chat.id; return chat; };
    app.submitMessage = (...args) => { submitted = args; return true; };

    assert.equal(app.sendBlouMessage("Oi, Bloud", "persona"), true);
    assert.deepEqual(submitted, ["Oi, Bloud", [], "chat", { personaPrompt: "persona" }]);
    assert.equal(values.get("bloudia:blou-chat-id:guest"), chat.id);
  });
});
