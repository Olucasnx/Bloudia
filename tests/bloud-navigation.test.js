import assert from "node:assert/strict";
import test from "node:test";
import { installRuntimeSupabaseConfig } from "./helpers/test-supabase-config.js";

installRuntimeSupabaseConfig();
const { BloudiaApp } = await import("../app.js");
const { ChatArea } = await import("../components/ChatArea.js");

function withRouteMocks(run) {
  const previousWindow = globalThis.window;
  const previousDocument = globalThis.document;
  const chatRoot = { attributes: new Map(), setAttribute(name, value) { this.attributes.set(name, value); } };
  const location = { hash: "#bloud", pathname: "/", search: "" };
  let replacedUrl = "";
  globalThis.window = {
    location,
    history: {
      state: null,
      replaceState(_state, _title, url) {
        replacedUrl = url;
        location.hash = String(url).includes("#") ? `#${String(url).split("#").at(-1)}` : "";
      },
    },
  };
  globalThis.document = { getElementById: (id) => id === "chat" ? chatRoot : null };
  try { run({ chatRoot, location, get replacedUrl() { return replacedUrl; } }); }
  finally {
    if (previousWindow === undefined) delete globalThis.window;
    else globalThis.window = previousWindow;
    if (previousDocument === undefined) delete globalThis.document;
    else globalThis.document = previousDocument;
  }
}

test("legacy Bloud links are normalized to the regular signed-out or chat screen", () => {
  withRouteMocks(({ location }) => {
    const app = Object.create(BloudiaApp.prototype);
    app.authSession = null;
    app.setChatScreenVisible = () => {};
    app.authScreen = { hide() {} };
    app.landingPage = { show() {} };
    app.setScreenRoute = (route, options) => {
      app.requestedRoute = route;
      app.routeOptions = options;
      location.hash = route ? `#${route}` : "";
    };
    app.syncScreenRoute();
    assert.equal(app.requestedRoute, "");
    assert.equal(app.routeOptions.replace, true);
    assert.equal(location.hash, "");
  });
});

test("Bloud header provides a working return-to-chat action", () => {
  const headerRoot = { innerHTML: "", addEventListener() {} };
  const chatRoot = { addEventListener() {} };
  let returned = 0;
  const chat = new ChatArea({ headerRoot, chatRoot, onBackToChat: () => { returned += 1; } });
  chat.renderHeader({ demoMode: false, blouMode: true });

  assert.match(headerRoot.innerHTML, /data-action="back-to-chat"/);
  chat.handleHeaderClick({ target: { closest: () => ({ dataset: { action: "back-to-chat" } }) } });
  assert.equal(returned, 1);
});

test("leaving Bloud restores the last normal conversation and synchronizes the route", () => {
  withRouteMocks((state) => {
    const { chatRoot, location } = state;
    const app = Object.create(BloudiaApp.prototype);
    app.chats = [{ id: "regular-chat" }, { id: "blou-chat" }];
    app.activeChatId = "blou-chat";
    app.blouChatId = "blou-chat";
    app.lastNonBlouChatId = "regular-chat";
    let renders = 0;
    app.renderAll = () => { renders += 1; };

    app.leaveBlouRoute();

    assert.equal(app.activeChatId, "regular-chat");
    assert.equal(location.hash, "#chat");
    assert.equal(chatRoot.attributes.get("data-route"), "chat");
    assert.equal(state.replacedUrl, "/#chat");
    assert.equal(renders, 1);
  });
});

test("choosing a normal conversation from the Bloud drawer exits the Bloud route", () => {
  withRouteMocks(({ chatRoot, location }) => {
    const app = Object.create(BloudiaApp.prototype);
    app.chats = [{ id: "regular-chat" }, { id: "blou-chat" }];
    app.activeChatId = "blou-chat";
    app.blouChatId = "blou-chat";
    app.layoutMode = "desktop";
    app.clearGroundingData = () => {};
    app.closeDrawerOnMobile = () => {};
    app.persist = () => {};
    app.renderAll = () => {};
    app.refreshPendingAgentActionStatuses = () => {};

    app.selectChat("regular-chat");

    assert.equal(app.activeChatId, "regular-chat");
    assert.equal(location.hash, "#chat");
    assert.equal(chatRoot.attributes.get("data-route"), "chat");
  });
});

test("leaving Bloud with no prior chat creates a normal conversation instead of stranding the user", () => {
  withRouteMocks(({ chatRoot, location }) => {
    const app = Object.create(BloudiaApp.prototype);
    app.chats = [{ id: "blou-chat" }];
    app.activeChatId = "blou-chat";
    app.blouChatId = "blou-chat";
    app.lastNonBlouChatId = null;
    let created = 0;
    app.createNewChat = () => { created += 1; };

    app.leaveBlouRoute();

    assert.equal(app.activeChatId, null);
    assert.equal(created, 1);
    assert.equal(location.hash, "#chat");
    assert.equal(chatRoot.attributes.get("data-route"), "chat");
  });
});
