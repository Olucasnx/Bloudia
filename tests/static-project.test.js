import assert from "node:assert/strict";
import test from "node:test";
import {
  buildStaticProjectPreviewDocument,
  normalizeStaticProjectProposal,
  STATIC_PROJECT_FILES,
  STATIC_PROJECT_MAX_TOTAL_CHARS,
} from "../utils/staticProject.js";
import { createStaticProjectZip, staticProjectDownloadName } from "../utils/staticProjectZip.js";

function makeProject(overrides = {}) {
  return {
    title: "Portfólio de Ana",
    files: [
      { path: "index.html", content: '<!doctype html><html lang="pt-BR"><head><link rel="stylesheet" href="./styles.css"></head><body><script src="./script.js" defer></script></body></html>' },
      { path: "styles.css", content: "body { color: #222; }" },
      { path: "script.js", content: 'document.body.dataset.ready = "true";' },
    ],
    ...overrides,
  };
}

test("static site proposals accept only the three safe root filenames and normalize their order", () => {
  const project = makeProject({
    files: [
      { path: "script.js", content: "console.log('ok');" },
      { path: "index.html", content: "<main>Olá</main>" },
      { path: "styles.css", content: "body { color: black; }" },
    ],
  });
  assert.deepEqual(normalizeStaticProjectProposal(project).files.map((file) => file.path), STATIC_PROJECT_FILES);
  assert.equal(normalizeStaticProjectProposal({ ...project, files: [{ path: "../index.html", content: "x" }] }), null);
  assert.equal(normalizeStaticProjectProposal({ ...project, files: project.files.slice(0, 2) }), null);
  assert.equal(normalizeStaticProjectProposal({ ...project, files: [
    ...project.files.slice(0, 2), { path: "script.js", content: "" },
  ] }), null);
  assert.equal(normalizeStaticProjectProposal({ ...project, files: project.files.map((file) => ({ ...file, content: "x".repeat(STATIC_PROJECT_MAX_TOTAL_CHARS) })) }), null);
});

test("preview HTML keeps self-contained imagery available behind a network-denying CSP", () => {
  const project = makeProject({
    files: [
      { path: "index.html", content: '<!doctype html><html><head><title>Teste</title></head><body><main>Olá<svg role="img" aria-label="Ilustração original" viewBox="0 0 10 10"><circle cx="5" cy="5" r="4" /></svg></main></body></html>' },
      { path: "styles.css", content: 'body { color: red; } /* </style> */' },
      { path: "script.js", content: 'const closing = "</script>";' },
    ],
  });
  const preview = buildStaticProjectPreviewDocument(project);
  assert.match(preview, /^<!doctype html><meta http-equiv="Content-Security-Policy"/i);
  assert.match(preview, /default-src 'none'/);
  assert.match(preview, /img-src data: blob:/);
  assert.match(preview, /style-src 'unsafe-inline' data:/);
  assert.match(preview, /connect-src 'none'/);
  assert.match(preview, /frame-src 'none'/);
  assert.match(preview, /form-action 'none'/);
  assert.doesNotMatch(preview, /navigate-to/);
  assert.ok(preview.includes("/* <\\/style> */"));
  assert.ok(preview.includes('const closing = "<\\/script>";'));
  assert.match(preview, /<svg role="img" aria-label="Ilustração original"/);
  assert.match(preview, /<main>Olá/);
  assert.equal(buildStaticProjectPreviewDocument({ title: "bad", files: [] }), "");
});

test("the isolated preview guards app navigation and form submission before project scripts run", () => {
  const project = makeProject({
    files: [
      { path: "index.html", content: '<!doctype html><html><head><title>Site local</title><meta http-equiv="refresh" content="0; url=/"></head><body><a href="/">Início</a><a href="#sobre">Sobre</a><form action="/entrar"><button>Enviar</button></form><main id="sobre">Conteúdo</main></body></html>' },
      { path: "styles.css", content: "body { color: black; }" },
      { path: "script.js", content: 'document.body.dataset.ready = "true";' },
    ],
  });

  const preview = buildStaticProjectPreviewDocument(project);
  const guardIndex = preview.indexOf('document.addEventListener("click"');
  const projectScriptIndex = preview.indexOf('document.body.dataset.ready');

  assert.notEqual(guardIndex, -1);
  assert.ok(guardIndex < projectScriptIndex, "the guard must run before project JavaScript");
  assert.match(preview, /href\.startsWith\("#"\)/);
  assert.match(preview, /isSameDocumentHash/);
  assert.match(preview, /event\.preventDefault\(\)/);
  assert.match(preview, /document\.getElementById\(id\)/);
  assert.match(preview, /destination\?\.scrollIntoView/);
  assert.match(preview, /prefers-reduced-motion: reduce/);
  assert.match(preview, /behavior: "instant"/);
  assert.match(preview, /event\.stopImmediatePropagation\(\)/);
  assert.match(preview, /document\.addEventListener\("submit"/);
  assert.match(preview, /window\.open = \(\) => null/);
  assert.doesNotMatch(preview, /http-equiv="refresh"/i);
});

test("ZIP export contains three UTF-8 project files and a valid end-of-directory record", () => {
  const project = makeProject({
    files: [
      { path: "index.html", content: "<main>Olá</main>" },
      { path: "styles.css", content: "body { color: black; }" },
      { path: "script.js", content: "console.log('ok');" },
    ],
  });
  const zip = createStaticProjectZip(project, new Date("2026-12-06T12:00:00Z"));
  const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
  const decoder = new TextDecoder();
  const expected = new Map(project.files.map((file) => [file.path, file.content]));
  let offset = 0;
  while (view.getUint32(offset, true) === 0x04034b50) {
    const nameLength = view.getUint16(offset + 26, true);
    const extraLength = view.getUint16(offset + 28, true);
    const size = view.getUint32(offset + 18, true);
    const nameStart = offset + 30;
    const name = decoder.decode(zip.subarray(nameStart, nameStart + nameLength));
    const contentStart = nameStart + nameLength + extraLength;
    const content = decoder.decode(zip.subarray(contentStart, contentStart + size));
    assert.equal(content, expected.get(name));
    expected.delete(name);
    offset = contentStart + size;
  }
  assert.equal(expected.size, 0);
  assert.equal(view.getUint32(zip.length - 22, true), 0x06054b50);
  assert.equal(view.getUint16(zip.length - 14, true), 3);
  assert.match(staticProjectDownloadName("Portfólio: Ana & Cia"), /^portfolio-ana-cia\.zip$/);
  assert.throws(() => createStaticProjectZip({ title: "invalid", files: [] }), TypeError);
});
