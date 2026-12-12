import assert from "node:assert/strict";
import test from "node:test";
import { ConnectorsModal } from "../components/ConnectorsModal.js";

function installDomStubs() {
  const previousDocument = globalThis.document;
  const previousAnimationFrame = globalThis.requestAnimationFrame;
  const focusedOptions = [];
  const overlay = { hidden: true };
  const content = { scrollTop: 0 };
  const title = {
    id: "connectors-title",
    focus: (options) => focusedOptions.push(options),
  };
  const root = {
    className: "",
    innerHTML: "",
    addEventListener() {},
    querySelector(selector) {
      return new Map([
        [".connectors-overlay", overlay],
        ["#connectors-content", content],
        ["#connectors-title", title],
      ]).get(selector) ?? null;
    },
  };
  globalThis.document = {
    activeElement: null,
    body: { classList: { add() {}, remove() {} } },
    getElementById: () => ({ focus() {} }),
  };
  globalThis.requestAnimationFrame = (callback) => callback();
  return {
    root,
    overlay,
    focusedOptions,
    restore() {
      if (previousDocument === undefined) delete globalThis.document;
      else globalThis.document = previousDocument;
      if (previousAnimationFrame === undefined) delete globalThis.requestAnimationFrame;
      else globalThis.requestAnimationFrame = previousAnimationFrame;
    },
  };
}

test("the standalone Conectores screen lists Gmail and GitHub connection options", () => {
  const dom = installDomStubs();
  try {
    const modal = new ConnectorsModal(dom.root, {});
    modal.open({ canManageIntegrations: false });

    assert.equal(dom.overlay.hidden, false);
    assert.match(dom.root.innerHTML, /class="connectors-dialog"/);
    assert.match(dom.root.innerHTML, /id="connectors-title"[^>]*>Conectores/);
    assert.match(dom.root.innerHTML, /data-provider="gmail"/);
    assert.match(dom.root.innerHTML, /data-provider="github"/);
    assert.match(dom.root.innerHTML, /Entre na sua conta do Bloudia para conectar seus serviços/);
    assert.deepEqual(dom.focusedOptions, [{ preventScroll: true }]);
  } finally {
    dom.restore();
  }
});

test("connector buttons dispatch to the matching provider action", () => {
  const providers = [];
  const modal = Object.create(ConnectorsModal.prototype);
  modal.connectIntegration = (provider) => providers.push(provider);
  modal.disconnectIntegration = (provider) => providers.push(`disconnect:${provider}`);

  for (const action of ["connect-integration", "disconnect-integration"]) {
    modal.handleClick({
      target: { closest: () => ({ dataset: { action, provider: "github" }, disabled: false }) },
    });
  }

  assert.deepEqual(providers, ["github", "disconnect:github"]);
});
