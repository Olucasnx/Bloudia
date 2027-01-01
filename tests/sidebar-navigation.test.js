import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { Sidebar } from "../components/Sidebar.js";
import { ChatArea } from "../components/ChatArea.js";

function createSidebarRoot() {
  const elements = new Map([
    ["#conversation-list", {}],
    ["#conversation-search", { addEventListener() {} }],
    ["#sidebar-quota", {}],
    ["#sidebar-quota-content", {}],
  ]);
  return {
    innerHTML: "",
    addEventListener() {},
    querySelector(selector) { return elements.get(selector) ?? null; },
  };
}

test("sidebar media shortcut closes the drawer and opens the separate studio", () => {
  const previousDocument = globalThis.document;
  globalThis.document = { getElementById: () => ({ classList: { toggle() {} } }) };
  try {
    const calls = [];
    const root = createSidebarRoot();
    const sidebar = new Sidebar(root, {
      onCloseDrawer: () => calls.push("drawer-closed"),
      onOpenMedia: () => calls.push("media-opened"),
    });
    assert.match(root.innerHTML, /data-action="open-media"/);
    sidebar.handleClick({ target: { closest: () => ({ dataset: { action: "open-media" } }) } });
    assert.deepEqual(calls, ["drawer-closed", "media-opened"]);
  } finally {
    if (previousDocument === undefined) delete globalThis.document;
    else globalThis.document = previousDocument;
  }
});

test("sidebar and top bar settings controls both invoke the settings panel", async () => {
  const previousDocument = globalThis.document;
  globalThis.document = { getElementById: () => ({ classList: { toggle() {} } }) };
  try {
    const calls = [];
    const sidebar = new Sidebar(createSidebarRoot(), {
      onCloseDrawer: () => calls.push("drawer-closed"),
      onOpenSettings: () => calls.push("settings-opened"),
    });
    sidebar.handleClick({ target: { closest: () => ({ dataset: { action: "open-settings" } }) } });

    const listeners = {};
    const header = { innerHTML: "", addEventListener: (name, handler) => { listeners[name] = handler; } };
    const chat = { addEventListener() {} };
    const chatArea = new ChatArea({ headerRoot: header, chatRoot: chat, onOpenSettings: () => calls.push("settings-opened") });
    chatArea.renderHeader({ demoMode: false });
    listeners.click({ target: { closest: () => ({ dataset: { action: "open-settings" } }) } });

    const appSource = await readFile(new URL("../app.js", import.meta.url), "utf8");
    assert.deepEqual(calls, ["drawer-closed", "settings-opened", "settings-opened"]);
    assert.match(appSource, /onOpenSettings: \(\) => this\.openSettings\(\)/);
    assert.match(appSource, /openSettings\(\)\s*\{[\s\S]*?this\.settingsModal\.open\(/);
  } finally {
    if (previousDocument === undefined) delete globalThis.document;
    else globalThis.document = previousDocument;
  }
});

test("mobile drawer controls remain clickable above the drawer backdrop", async () => {
  const styles = await readFile(new URL("../styles/ui-consistency.css", import.meta.url), "utf8");
  const backdropRule = styles.lastIndexOf("#chat .drawer-backdrop { z-index: 35 !important; }");
  const sidebarRule = styles.lastIndexOf("#chat #app-shell .sidebar { z-index: 40 !important; pointer-events: auto !important; }");
  assert.ok(backdropRule >= 0 && sidebarRule > backdropRule, "drawer stacking override must place sidebar above its backdrop");
});

test("connectors are available as a dedicated category inside settings", async () => {
  const previousDocument = globalThis.document;
  globalThis.document = { getElementById: () => ({ classList: { toggle() {} } }) };
  try {
    const root = createSidebarRoot();
    new Sidebar(root, {});
    assert.match(root.innerHTML, /data-action="open-settings"/);
    const settingsSource = await readFile(new URL("../components/SettingsModal.js", import.meta.url), "utf8");
    assert.match(settingsSource, /\{ id: "integrations", label: "Conectores"/);
    assert.match(settingsSource, /data-category="\$\{item\.id\}"/);
    assert.match(settingsSource, /integrationRow\("gmail", "Gmail"/);
    assert.match(settingsSource, /integrationRow\("github", "GitHub"/);
  } finally {
    if (previousDocument === undefined) delete globalThis.document;
    else globalThis.document = previousDocument;
  }
});
