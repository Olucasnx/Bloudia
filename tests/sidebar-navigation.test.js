import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { Sidebar } from "../components/Sidebar.js";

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
