import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const app = await readFile(new URL("../app.js", import.meta.url), "utf8");

 test("screen routes preserve path/query while supporting the design's auth and chat hashes", () => {
  assert.match(app, /\["entrar", "cadastro", "auth", "chat", "media"\]\.includes\(screen\)/);
  assert.match(app, /browser\.location\.pathname\}\$\{browser\.location\.search\}/);
  assert.match(app, /window\.addEventListener\("hashchange", this\.handleScreenRoute\)/);
  assert.match(app, /window\.addEventListener\("popstate", this\.handleScreenRoute\)/);
  assert.match(app, /\["entrar", "cadastro", "auth"\]\.includes\(route\)/);
  assert.match(app, /if \(route === "media"\)[\s\S]*?this\.mediaStudio\?\.show\(\)/);
  assert.match(app, /onBackToChat: \(\) => this\.leaveMediaStudio\(\)/);
 });

test("chat links restore the previous normal chat when returning from Bloud and guests go to sign-in", () => {
  assert.match(app, /if \(route === "chat"\)\s*\{[\s\S]*?this\.activeChatId === this\.blouChatId\)\s*\{\s*this\.leaveBlouRoute\(\);\s*return;\s*\}\s*if \(!this\.authSession\)\s*\{\s*this\.setChatScreenVisible\(false\);\s*this\.setScreenRoute\("entrar", \{ replace: true \}\);\s*this\.landingPage\.hide\(\);\s*this\.authScreen\.show\("signin"\)/);
  assert.match(app, /setChatScreenVisible\(visible\)\s*\{[\s\S]*?aria-hidden", String\(!visible\)\)/);
  assert.match(app, /onAuthenticated\(session\)\s*\{\s*this\.authSession = session;[\s\S]*?this\.setScreenRoute\("chat", \{ replace: true \}\)/);
});
