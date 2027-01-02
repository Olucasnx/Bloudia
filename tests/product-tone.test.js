import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const chatArea = await readFile(new URL("../components/ChatArea.js", import.meta.url), "utf8");
const composer = await readFile(new URL("../components/Composer.js", import.meta.url), "utf8");
const settings = await readFile(new URL("../components/SettingsModal.js", import.meta.url), "utf8");

test("in-product copy and progress indicators use the Bloudia voice, not generic bot cues", () => {
  assert.match(chatArea, /O que você está tentando resolver\?/);
  assert.match(chatArea, /Comece com uma pergunta, um rascunho ou uma ideia/);
  assert.match(chatArea, /GENERATION_MARK/);
  assert.match(chatArea, /Preparando resposta/);
  assert.doesNotMatch(chatArea, /icon\("spark"|message\.agentMode \? "bot"|>Pensando</);
  assert.match(composer, /Escreva uma pergunta ou descreva sua ideia/);
  assert.match(composer, /icon\("grid", 15\)/);
  assert.doesNotMatch(composer, /icon\("sparkles", 15\)|icon\("settings", 15\)/);
  assert.doesNotMatch(settings, /Prévia para desenvolvedores|A API ainda está em preparação/);
});
