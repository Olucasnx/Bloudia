import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const composerSource = await readFile(new URL("../components/Composer.js", import.meta.url), "utf8");
const styles = await readFile(new URL("../styles/main.css", import.meta.url), "utf8");

test("send button stays inside the composer form and responsive toolbar layout", () => {
  const template = composerSource.match(/this\.root\.innerHTML = `([\s\S]*?)`;/)?.[1] ?? "";
  const formContent = template.match(/<form class="composer-card"[^>]*>([\s\S]*?)<\/form>/)?.[1] ?? "";
  assert.ok(formContent.includes('class="composer-toolbar"'));
  assert.ok(formContent.includes('class="composer-submit"'));
  assert.ok(formContent.includes('class="composer-toolbar-primary"'));
  assert.ok(formContent.includes('class="composer-toolbar-controls"'));

  const desktopToolbar = styles.match(/\.composer-toolbar\s*\{([^}]*)\}/)?.[1] ?? "";
  assert.match(desktopToolbar, /display:\s*grid/);
  assert.match(desktopToolbar, /width:\s*100%/);
  assert.match(desktopToolbar, /grid-template-areas:\s*"primary controls status submit"/);
  assert.match(styles, /\.composer-submit\s*\{[^}]*grid-area:\s*submit/s);
  assert.match(styles, /@media\s*\(max-width:\s*620px\)[\s\S]*?grid-template-areas:\s*"primary submit"\s*"controls status"/);
  assert.match(styles, /@media\s*\(max-width:\s*420px\)[\s\S]*?grid-template-areas:\s*"primary submit"\s*"controls controls"/);
});
