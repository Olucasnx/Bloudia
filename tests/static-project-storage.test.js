import assert from "node:assert/strict";
import test from "node:test";
import { loadChats, loadStaticProjects, saveChats, saveStaticProjects } from "../services/storage.js";

const files = [
  { path: "index.html", content: "<main>Projeto local</main>" },
  { path: "styles.css", content: "main { color: black; }" },
  { path: "script.js", content: "console.log('local');" },
];

function withLocalStorage(callback) {
  const previousWindow = globalThis.window;
  const entries = new Map();
  globalThis.window = {
    localStorage: {
      getItem: (key) => entries.get(key) ?? null,
      setItem: (key, value) => entries.set(key, String(value)),
    },
  };
  try {
    callback(entries);
  } finally {
    if (previousWindow === undefined) delete globalThis.window;
    else globalThis.window = previousWindow;
  }
}

test("approved static projects persist locally with only allowlisted files and fields", () => {
  withLocalStorage((entries) => {
    assert.equal(saveStaticProjects([{
      id: "site-1",
      chatId: "chat-1",
      title: "Projeto local",
      files: files.map((file) => ({ ...file, accessToken: "must-not-persist" })),
      createdAt: 100,
      updatedAt: 200,
      apiKey: "must-not-persist",
    }]), true);
    const projects = loadStaticProjects();
    assert.equal(projects.length, 1);
    assert.equal(projects[0].title, "Projeto local");
    assert.deepEqual(projects[0].files, files);
    assert.equal(projects[0].updatedAt, 200);
    assert.equal(entries.get("bloudia:static-projects:v1").includes("must-not-persist"), false);
  });
});

test("site review cards survive chat reload without accepting unsafe paths or metadata", () => {
  withLocalStorage((entries) => {
    saveChats([{
      id: "chat-1",
      messages: [{
        id: "message-1",
        role: "assistant",
        content: "Montei o site.",
        siteMode: true,
        staticProject: {
          projectId: "site-1",
          status: "proposed",
          title: "Projeto local",
          files: files.map((file) => ({ ...file, accessToken: "must-not-persist" })),
          accessToken: "must-not-persist",
        },
      }],
    }]);
    const saved = entries.get("bloudia:chats:v1");
    assert.equal(saved.includes("must-not-persist"), false);
    const message = loadChats()[0].messages[0];
    assert.equal(message.siteMode, true);
    assert.equal(message.staticProject.files.length, 3);
    assert.deepEqual(message.staticProject.files, files);
    assert.equal(message.staticProject.status, "proposed");
  });
});
