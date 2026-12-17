import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const stylesheet = await readFile(new URL("../styles/main.css", import.meta.url), "utf8");
const finishStart = stylesheet.lastIndexOf("Freebuff-inspired semantic finish");
const finish = stylesheet.slice(finishStart);

function getLightTokens() {
  const start = finish.indexOf(':root[data-theme="light"] {');
  assert.notEqual(start, -1, "the final visual layer should define the light theme");
  const end = finish.indexOf("\n}", start);
  assert.notEqual(end, -1, "the light theme token block should be closed");
  return finish.slice(start, end);
}

test("light appearance uses distinct canvas, raised surface, and message colors", () => {
  const tokens = getLightTokens();
  assert.match(tokens, /color-scheme:\s*light/);
  assert.match(tokens, /--bg:\s*#FFFFFF/);
  assert.match(tokens, /--bg-deep:\s*#F6F7F9/);
  assert.match(tokens, /--surface-2:\s*#F7F8FA/);
  assert.match(tokens, /--surface-3:\s*#EEF1F4/);
  assert.match(tokens, /--paper:\s*#F1F3F6/);
  assert.match(tokens, /--text:\s*#17191D/);
});

test("light appearance overrides the dark-only surfaces of chat, composer, and settings", () => {
  assert.match(finish, /:root\[data-theme="light"\] \.user-bubble\s*\{/);
  assert.match(finish, /:root\[data-theme="light"\] \.composer-card\s*\{/);
  assert.match(finish, /:root\[data-theme="light"\] \.settings-dialog\s*,/);
  assert.match(finish, /:root\[data-theme="light"\] \.dropdown-menu\s*,/);
});
