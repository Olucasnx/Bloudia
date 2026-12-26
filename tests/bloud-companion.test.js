import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { BloudMemory } from "../services/bloudMemory.js";

test("Bloud memory requests are scoped to the active account", async () => {
  const originalFetch = globalThis.fetch;
  const requests = [];
  globalThis.fetch = async (url, options = {}) => {
    requests.push({ url: String(url), options });
    return new Response(JSON.stringify([]), { status: 200, headers: { "Content-Type": "application/json" } });
  };
  try {
    const memory = new BloudMemory({ getAccessToken: async () => "test-access-token" });
    await memory.load("user-account-a");
    await memory.load("user-account-b");
    assert.equal(requests.length, 4);
    assert.ok(requests[0].url.includes("user_id=eq.user-account-a"));
    assert.ok(requests[1].url.includes("user_id=eq.user-account-a"));
    assert.ok(requests[2].url.includes("user_id=eq.user-account-b"));
    assert.ok(requests[3].url.includes("user_id=eq.user-account-b"));
    assert.ok(requests.every(({ options }) => options.headers.Authorization === "Bearer test-access-token"));
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("Bloud memory inserts always carry the owner id for RLS validation", async () => {
  const originalFetch = globalThis.fetch;
  let captured;
  globalThis.fetch = async (url, options = {}) => {
    captured = { url: String(url), options };
    return new Response(JSON.stringify([{ id: "memory-1" }]), { status: 201, headers: { "Content-Type": "application/json" } });
  };
  try {
    const memory = new BloudMemory({ getAccessToken: async () => "user-token" });
    await memory.add("user-account-a", "Prefere respostas curtas.");
    assert.ok(captured.url.includes("on_conflict=user_id,content"));
    assert.deepEqual(JSON.parse(captured.options.body), {
      user_id: "user-account-a",
      content: "Prefere respostas curtas.",
    });
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("Bloud persistence uses owner-bound RLS policies and a separate table", async () => {
  const sql = await readFile(new URL("../supabase/migrations/20261226090000_bloud_companion_memory.sql", import.meta.url), "utf8");
  assert.match(sql, /alter table public\.bloud_companion_memories enable row level security/i);
  assert.match(sql, /\(select auth\.uid\(\)\) = user_id/i);
  assert.match(sql, /bloud_companion_settings/);
});

test("Bloud companion screen is separate from the normal chat", async () => {
  const component = await readFile(new URL("../components/BloudCompanion.js", import.meta.url), "utf8");
  const app = await readFile(new URL("../app.js", import.meta.url), "utf8");
  assert.match(component, /class BloudCompanion/);
  assert.match(component, /<canvas class="bloud-canvas"/);
  assert.match(app, /document\.getElementById\("bloud-root"\)/);
  assert.match(app, /document\.getElementById\("chat-root"\)\.hidden = bloudActive/);
});


test("Bloud keeps its current session when returning to chat and safely stops on sign-out", async () => {
  const component = await readFile(new URL("../components/BloudCompanion.js", import.meta.url), "utf8");
  const app = await readFile(new URL("../app.js", import.meta.url), "utf8");
  assert.match(component, /activate\(\)/);
  assert.match(component, /deactivate\(\)/);
  assert.match(component, /this\.raf = null/);
  assert.match(app, /closeBloud\(\)[\s\S]*?this\.bloudView\?\.deactivate\(\)/);
  assert.match(app, /this\.bloudView\?\.destroy\(\);[\s\S]*?this\.bloudView = null/);
});

test("Bloud interaction reactions are exposed as an accessible status", async () => {
  const component = await readFile(new URL("../components/BloudCompanion.js", import.meta.url), "utf8");
  assert.match(component, /class="bloud-reaction" role="status" aria-live="polite"/);
  assert.match(component, /this\.reactionRoot\.textContent = text/);
});


test("Bloudia starts when the dynamic module loads after DOMContentLoaded", async () => {
  const app = await readFile(new URL("../app.js", import.meta.url), "utf8");
  assert.match(app, /if \(document\.readyState === "loading"\)/);
  assert.match(app, /else \{\s*startBloudiaApp\(\);\s*\}/);
  assert.match(app, /window\.addEventListener\("DOMContentLoaded", startBloudiaApp, \{ once: true \}\)/);
});
