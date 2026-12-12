import assert from "node:assert/strict";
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
    querySelector(selector) {
      return elements.get(selector) ?? null;
    },
  };
}

test("the hamburger menu has a dedicated Conectores destination for Gmail and GitHub", () => {
  const previousDocument = globalThis.document;
  globalThis.document = { getElementById: () => ({ classList: { toggle() {} } }) };
  const calls = [];
  try {
    const root = createSidebarRoot();
    const sidebar = new Sidebar(root, {
      onCloseDrawer: () => calls.push("close-drawer"),
      onOpenConnectors: () => calls.push("open-connectors"),
    });

    assert.match(root.innerHTML, /data-action="open-connectors"/);
    assert.match(root.innerHTML, /aria-label="Abrir conectores do Gmail e GitHub"/);
    assert.match(root.innerHTML, /<span class="sidebar-settings-label">Conectores<\/span>/);
    assert.match(root.innerHTML, /Gmail · GitHub/);

    sidebar.handleClick({
      target: { closest: () => ({ dataset: { action: "open-connectors" } }) },
    });
    assert.deepEqual(calls, ["close-drawer", "open-connectors"]);
  } finally {
    if (previousDocument === undefined) delete globalThis.document;
    else globalThis.document = previousDocument;
  }
});
