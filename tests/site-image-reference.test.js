import assert from "node:assert/strict";
import test from "node:test";
import { Composer } from "../components/Composer.js";
import {
  isSupportedSiteImage,
  prepareSiteImageReference,
} from "../utils/siteImageReference.js";

function restoreGlobal(name, descriptor) {
  if (descriptor) Object.defineProperty(globalThis, name, descriptor);
  else delete globalThis[name];
}

async function withImageBrowserMocks(callback) {
  const originalDocument = Object.getOwnPropertyDescriptor(globalThis, "document");
  const originalBitmap = Object.getOwnPropertyDescriptor(globalThis, "createImageBitmap");
  let bitmapClosed = false;
  let drawCount = 0;
  const canvas = {
    width: 0,
    height: 0,
    getContext: () => ({ drawImage: () => { drawCount += 1; } }),
    toBlob: (callback, mimeType) => callback(new Blob(["compressed-image"], { type: mimeType })),
  };
  Object.defineProperty(globalThis, "document", { configurable: true, value: { createElement: () => canvas } });
  Object.defineProperty(globalThis, "createImageBitmap", {
    configurable: true,
    value: async () => ({ width: 1600, height: 1000, close: () => { bitmapClosed = true; } }),
  });
  try {
    await callback({ get bitmapClosed() { return bitmapClosed; }, get drawCount() { return drawCount; } });
  } finally {
    restoreGlobal("document", originalDocument);
    restoreGlobal("createImageBitmap", originalBitmap);
  }
}

test("the browser prepares visual references as bounded, locally compressed JPEG data", async () => {
  await withImageBrowserMocks(async (state) => {
    const reference = await prepareSiteImageReference({ name: "moodboard.png", type: "image/png", size: 1024 });

    assert.equal(reference.mimeType, "image/jpeg");
    assert.equal(Buffer.from(reference.data, "base64").toString(), "compressed-image");
    assert.equal(state.bitmapClosed, true);
    assert.equal(state.drawCount, 1);
  });
});

test("only JPEG, PNG and WebP are accepted as visual references", () => {
  assert.equal(isSupportedSiteImage({ name: "reference.jpg", type: "image/jpeg" }), true);
  assert.equal(isSupportedSiteImage({ name: "reference.png", type: "" }), true);
  assert.equal(isSupportedSiteImage({ name: "reference.webp", type: "image/webp" }), true);
  assert.equal(isSupportedSiteImage({ name: "reference.svg", type: "image/svg+xml" }), false);
  assert.equal(isSupportedSiteImage({ name: "reference.gif", type: "image/gif" }), false);
});

test("Composer accepts local visual references and rejects SVG files without reading them as text", async () => {
  await withImageBrowserMocks(async () => {
    const errors = [];
    const composer = Object.create(Composer.prototype);
    composer.fileInput = { value: "selected" };
    composer.attachments = [];
    composer.handlers = { onFileError: (message) => errors.push(message) };
    composer.renderAttachments = () => {};
    composer.updateSubmitButton = () => {};

    await composer.handleFiles([
      { name: "layout.png", type: "image/png", size: 100 },
      { name: "unsafe.svg", type: "image/svg+xml", size: 20 },
    ]);

    assert.equal(composer.fileInput.value, "");
    assert.equal(composer.attachments.length, 1);
    assert.equal(composer.attachments[0].kind, "image");
    assert.equal(composer.attachments[0].type, "image/jpeg");
    assert.match(errors[0], /JPEG, PNG ou WebP/);
    assert.equal("data" in composer.attachments[0], true);
  });
});

test("oversized original images are rejected before browser decoding", async () => {
  let decodeCalls = 0;
  const originalBitmap = Object.getOwnPropertyDescriptor(globalThis, "createImageBitmap");
  Object.defineProperty(globalThis, "createImageBitmap", {
    configurable: true,
    value: async () => { decodeCalls += 1; throw new Error("unexpected decode"); },
  });
  try {
    await assert.rejects(
      prepareSiteImageReference({ name: "large.jpg", type: "image/jpeg", size: 12 * 1024 * 1024 + 1 }),
      /no máximo 12 MB/i,
    );
    assert.equal(decodeCalls, 0);
  } finally {
    restoreGlobal("createImageBitmap", originalBitmap);
  }
});
