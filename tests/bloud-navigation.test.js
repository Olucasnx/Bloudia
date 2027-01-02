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

test("the regular chat topbar opens Bloud through its dedicated action", () => {
  const headerRoot = { innerHTML: "", addEventListener() {} };
  const chatRoot = { addEventListener() {} };
  let opened = 0;
  const chat = new ChatArea({ headerRoot, chatRoot, onOpenBlouChat: () => { opened += 1; } });
  chat.renderHeader({ demoMode: false });

  assert.match(headerRoot.innerHTML, /data-action="open-blou-chat"/);
  assert.match(headerRoot.innerHTML, /aria-label="Conversar com Bloud"/);
  assert.match(headerRoot.innerHTML, /class="blou-face-control blou-mini-face" aria-hidden="true"/);
  const talkButton = headerRoot.innerHTML.match(/<button class="topbar-blou"[\s\S]*?<\/button>/)?.[0] ?? "";
  assert.equal((talkButton.match(/class="blou-particle-eye"/g) ?? []).length, 2);
  assert.doesNotMatch(talkButton, /blou-particle-mouth/);
  assert.match(headerRoot.innerHTML, /class="topbar-blou-label">Bloud<\/span>/);
  chat.handleHeaderClick({ target: { closest: () => ({ dataset: { action: "open-blou-chat" } }) } });
  assert.equal(opened, 1);
});

test("Bloud header provides a working return-to-chat action", () => {
  const headerRoot = { innerHTML: "", addEventListener() {} };
  const chatRoot = { addEventListener() {} };
  let returned = 0;
  const chat = new ChatArea({ headerRoot, chatRoot, onBackToChat: () => { returned += 1; } });
  chat.renderHeader({ demoMode: false, blouMode: true });

  assert.equal((headerRoot.innerHTML.match(/data-action="back-to-chat"/g) ?? []).length, 2);
  assert.match(headerRoot.innerHTML, /aria-label="Voltar ao chat"/);
  const brandButton = headerRoot.innerHTML.match(/<button class="blou-topbar-brand"[\s\S]*?<\/button>/)?.[0] ?? "";
  assert.match(brandButton, /data-action="back-to-chat"/);
  assert.equal((brandButton.match(/class="blou-particle-eye"/g) ?? []).length, 2);
  assert.doesNotMatch(brandButton, /blou-particle-mouth/);
  assert.doesNotMatch(headerRoot.innerHTML, /data-action="open-blou-chat"/);
  chat.handleHeaderClick({ target: { closest: () => ({ dataset: { action: "back-to-chat" } }) } });
  chat.handleHeaderClick({ target: { closest: () => ({ dataset: { action: "back-to-chat" } }) } });
  assert.equal(returned, 2);
});

test("Bloud header surfaces a compact statistics action only when the route is active", () => {
  const headerRoot = { innerHTML: "", addEventListener() {} };
  const chatRoot = { addEventListener() {} };
  let opened = 0;
  const chat = new ChatArea({ headerRoot, chatRoot, onOpenBlouAnalytics: () => { opened += 1; } });
  chat.renderHeader({ demoMode: false, blouMode: true });

  assert.match(headerRoot.innerHTML, /aria-label="Abrir estatísticas do Bloud"/);
  assert.match(headerRoot.innerHTML, />Estatísticas<\/span>/);
  chat.handleHeaderClick({ target: { closest: () => ({ dataset: { action: "open-blou-analytics" } }) } });
  assert.equal(opened, 1);

  chat.renderHeader({ demoMode: false, blouMode: false });
  assert.doesNotMatch(headerRoot.innerHTML, /open-blou-analytics/);
});

test("renderAll activates Bloud presentation only for its isolated conversation", () => {
  const app = Object.create(BloudiaApp.prototype);
  app.settings = { modelId: "auto" };
  app.availableModelOptions = [];
  app.authSession = { user: { id: "account-1" } };
  app.assistantStatus = null;
  app.activeChatId = "blou-chat";
  app.blouChatId = "blou-chat";
  app.generations = new Map();
  app.drawerOpen = false;
  app.getActiveChat = () => ({ id: "blou-chat", messages: [] });
  app.hasConfiguredAssistant = () => false;
  app.composer = {
    setModelSelection() {},
    setAssistantStatus() {},
    setGenerating() {},
  };
  app.sidebar = { setOpen() {}, renderChats() {} };
  app.persistUiState = () => {};
  app.chatArea = { render: (state) => { app.renderedState = state; } };

  app.renderAll();

  assert.equal(app.renderedState.blouMode, true);
});

test("Bloud performance statistics only average successful responses with timestamps", () => {
  const app = Object.create(BloudiaApp.prototype);
  app.blouChatId = "blou-chat";
  app.chats = [{ id: "blou-chat", messages: [
    { role: "user", status: undefined },
    { role: "assistant", status: "complete", startedAt: 1000, completedAt: 2500 },
    { role: "assistant", status: "complete", startedAt: 4000, completedAt: 5000 },
    { role: "assistant", status: "error", startedAt: 6000, completedAt: 9000 },
    { role: "assistant", status: "complete", createdAt: 10000 },
  ] }];

  assert.deepEqual(app.getBlouPerformanceStats(), {
    userMessages: 1,
    completedResponses: 3,
    averageResponseMs: 1250,
  });
});

test("browser Back from Bloud restores the previous normal conversation", () => {
  withRouteMocks(({ chatRoot, location }) => {
    location.hash = "#chat";
    const app = Object.create(BloudiaApp.prototype);
    app.authSession = { user: { id: "account-1" } };
    app.chats = [{ id: "regular-chat" }, { id: "blou-chat" }];
    app.activeChatId = "blou-chat";
    app.blouChatId = "blou-chat";
    app.lastNonBlouChatId = "regular-chat";
    let renders = 0;
    app.renderAll = () => { renders += 1; };

    app.syncScreenRoute();

    assert.equal(app.activeChatId, "regular-chat");
    assert.equal(location.hash, "#chat");
    assert.equal(chatRoot.attributes.get("data-route"), "chat");
    assert.equal(renders, 1);
  });
});

test("reopening an already selected Bloud conversation does not mark it as the normal chat", () => {
  withRouteMocks(({ chatRoot, location }) => {
    window.localStorage = { getItem: () => "blou-chat", setItem() {} };
    window.history.pushState = (_state, _title, url) => {
      location.hash = String(url).includes("#") ? `#${String(url).split("#").at(-1)}` : "";
    };
    const app = Object.create(BloudiaApp.prototype);
    app.chats = [{ id: "regular-chat" }, { id: "blou-chat" }];
    app.authSession = { user: { id: "account-1" } };
    app.activeChatId = "blou-chat";
    app.blouChatId = null;
    app.lastNonBlouChatId = null;
    app.selectChat = (id) => { app.activeChatId = id; };
    app.closeDrawerOnMobile = () => {};
    app.renderAll = () => {};

    app.openBlouChat();
    assert.equal(app.lastNonBlouChatId, null);
    app.leaveBlouRoute();

    assert.equal(app.activeChatId, "regular-chat");
    assert.equal(location.hash, "#chat");
    assert.equal(chatRoot.attributes.get("data-route"), "chat");
  });
});

test("leaving Bloud ignores a stale last-normal-chat id that points back to Bloud", () => {
  withRouteMocks(({ chatRoot }) => {
    const app = Object.create(BloudiaApp.prototype);
    app.chats = [{ id: "regular-chat" }, { id: "blou-chat" }];
    app.activeChatId = "blou-chat";
    app.blouChatId = "blou-chat";
    app.lastNonBlouChatId = "blou-chat";
    app.renderAll = () => {};

    app.leaveBlouRoute();

    assert.equal(app.activeChatId, "regular-chat");
    assert.equal(chatRoot.attributes.get("data-route"), "chat");
  });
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
