import assert from "node:assert/strict";
import test from "node:test";
import { SettingsModal } from "../components/SettingsModal.js";
import { loadChats, loadSettings, loadStaticProjects, saveChats, saveSettings, saveStaticProjects } from "../services/storage.js";

function withLocalStorage(initialEntries, callback) {
  const entries = new Map(Object.entries(initialEntries).map(([key, value]) => [key, JSON.stringify(value)]));
  const priorWindow = globalThis.window;
  globalThis.window = {
    localStorage: {
      getItem: (key) => entries.get(key) ?? null,
      setItem: (key, value) => entries.set(key, String(value)),
      removeItem: (key) => entries.delete(key),
    },
  };
  try {
    return callback(entries);
  } finally {
    if (priorWindow === undefined) delete globalThis.window;
    else globalThis.window = priorWindow;
  }
}

test("legacy preferences migrate to the minimal settings and preserve safe dynamic model IDs until status refresh", () => {
  withLocalStorage({
    "bloudia:settings:v1": {
      theme: "light",
      systemPrompt: "Seja objetivo.",
      temperature: 1.3,
      modelId: "glm-5.3-flash",
      maxTokens: 2048,
      selectedProfileId: "old-profile",
      profiles: [{ id: "old-profile", routeId: "custom", apiKey: "old-secret-value" }],
    },
    "bloudia:model-selection-migration": "legacy-selection-v1",
  }, (entries) => {
    const settings = loadSettings();
    assert.deepEqual(settings, {
      theme: "light",
      systemPrompt: "Seja objetivo.",
      temperature: 1.3,
      deviceMode: "auto",
      defaultMode: "chat",
      voiceMode: false,
      modelId: "glm-5.3-flash",
    });
    const persisted = entries.get("bloudia:settings:v1");
    assert.equal(persisted.includes("old-profile"), false);
    assert.equal(persisted.includes("old-secret-value"), false);
    assert.equal(persisted.includes("routeId"), false);
    assert.equal(persisted.includes("maxTokens"), false);
    assert.equal(persisted.includes('"modelId":"glm-5.3-flash"'), true);
    assert.equal(entries.has("bloudia:model-selection-migration"), false);
  });
});

test("saved preferences clamp creativity and reject malformed model or credential fields", () => {
  withLocalStorage({}, (entries) => {
    const settings = saveSettings({
      theme: "dark",
      systemPrompt: "x".repeat(10020),
      temperature: 9,
      routeId: "untrusted-route",
      modelId: "untrusted model",
      apiKey: "never-store-this",
    });
    assert.equal(settings.temperature, 2);
    assert.equal(settings.systemPrompt.length, 10000);
    assert.equal(settings.modelId, "auto");
    assert.deepEqual(Object.keys(settings).sort(), ["defaultMode", "deviceMode", "modelId", "systemPrompt", "temperature", "theme", "voiceMode"]);
    const persisted = entries.get("bloudia:settings:v1");
    assert.equal(persisted.includes("never-store-this"), false);
    assert.equal(persisted.includes("untrusted-route"), false);
    assert.equal(persisted.includes("untrusted model"), false);
    assert.equal(persisted.includes('"modelId":"auto"'), true);
  });
});

test("safe model IDs remain stored until the live provider catalog confirms availability", () => {
  withLocalStorage({
    "bloudia:settings:v1": { theme: "light", modelId: "gemini-2.5-flash" },
    "bloudia:model-selection-migration": "previous-version",
  }, (entries) => {
    const settings = loadSettings();
    assert.equal(settings.theme, "light");
    assert.equal(settings.modelId, "gemini-2.5-flash");
    assert.equal(JSON.parse(entries.get("bloudia:settings:v1")).theme, "light");
    assert.equal(JSON.parse(entries.get("bloudia:settings:v1")).modelId, "gemini-2.5-flash");
    assert.equal(entries.has("bloudia:model-selection-migration"), false);
  });
});

test("static and dynamic safe model IDs can be persisted; credentials and malformed routes are rejected", () => {
  withLocalStorage({}, (entries) => {
    const settings = saveSettings({ modelId: "gemini/gemini-3.5-flash-lite", routeId: "custom", apiKey: "do-not-store" });
    assert.equal(settings.modelId, "gemini/gemini-3.5-flash-lite");
    assert.equal(JSON.parse(entries.get("bloudia:settings:v1")).modelId, "gemini/gemini-3.5-flash-lite");
    assert.equal(entries.get("bloudia:settings:v1").includes("do-not-store"), false);
    assert.equal(entries.get("bloudia:settings:v1").includes("custom"), false);

    for (const modelId of ["glm-5.3-flash", "openai/gpt-oss-20b", "night/model-id"]) {
      assert.equal(saveSettings({ modelId }).modelId, modelId);
    }
    for (const modelId of ["bad model id", "https://evil.example/model"]) {
      assert.equal(saveSettings({ modelId }).modelId, "auto");
    }
  });
});

test("legacy settings are normalized without discarding safe dynamic model IDs", () => {
  withLocalStorage({
    "bloudia:settings:v1": { modelId: "glm-5.3-flash", obsoleteOption: "unused" },
    "bloudia:model-selection-migration": "previous-version",
  }, (entries) => {
    const settings = loadSettings();
    const persisted = JSON.parse(entries.get("bloudia:settings:v1"));
    assert.equal(Object.hasOwn(settings, "obsoleteOption"), false);
    assert.equal(settings.modelId, "glm-5.3-flash");
    assert.equal(Object.hasOwn(persisted, "obsoleteOption"), false);
    assert.equal(persisted.modelId, "glm-5.3-flash");
  });
});

test("the device presentation choice is saved and invalid values fall back to automatic", () => {
  withLocalStorage({}, (entries) => {
    assert.equal(saveSettings({ deviceMode: "mobile" }).deviceMode, "mobile");
    assert.equal(JSON.parse(entries.get("bloudia:settings:v1")).deviceMode, "mobile");
    assert.equal(saveSettings({ deviceMode: "desktop" }).deviceMode, "auto");
  });
});

test("default conversation mode persists safely for new chats", () => {
  withLocalStorage({}, (entries) => {
    assert.equal(loadSettings().defaultMode, "chat");
    for (const mode of ["chat", "agent", "site"]) {
      assert.equal(saveSettings({ defaultMode: mode }).defaultMode, mode);
      assert.equal(JSON.parse(entries.get("bloudia:settings:v1")).defaultMode, mode);
    }
    assert.equal(saveSettings({ defaultMode: "script" }).defaultMode, "chat");
  });
});

test("voice mode is off by default and persists only as a boolean preference", () => {
  withLocalStorage({}, (entries) => {
    assert.equal(loadSettings().voiceMode, false);
    const settings = saveSettings({ voiceMode: true });
    assert.equal(settings.voiceMode, true);
    assert.equal(JSON.parse(entries.get("bloudia:settings:v1")).voiceMode, true);
    assert.equal(saveSettings({ voiceMode: "true" }).voiceMode, false);
    assert.equal(saveSettings({ voiceMode: 0 }).voiceMode, false);
  });
});

test("chat-specific model choices and the actual response model survive local persistence", () => {
  withLocalStorage({}, () => {
    saveChats([{
      id: "chat-model-choice",
      title: "Conversa",
      modelId: "gemini/gemini-3.5-flash-lite",
      messages: [{
        id: "assistant-model-choice",
        role: "assistant",
        content: "Resposta",
        providerUsed: "gemini",
        modelId: "gemini/gemini-3.5-flash-lite",
      }],
    }]);
    const [chat] = loadChats();
    assert.equal(chat.modelId, "gemini/gemini-3.5-flash-lite");
    assert.equal(chat.messages[0].modelId, "gemini/gemini-3.5-flash-lite");
    saveChats([{ id: "chat-auto-choice", title: "Auto", modelId: "auto", messages: [] }]);
    assert.equal(loadChats()[0].modelId, "auto");
  });
});

test("Bloud response timestamps persist so local performance averages remain available", () => {
  withLocalStorage({}, () => {
    saveChats([{
      id: "bloud-timing",
      title: "Bloud",
      messages: [{
        id: "reply-1",
        role: "assistant",
        content: "Oi",
        status: "complete",
        createdAt: 1000,
        startedAt: 1000,
        completedAt: 1420,
      }],
    }]);

    const [chat] = loadChats();
    assert.equal(chat.messages[0].startedAt, 1000);
    assert.equal(chat.messages[0].completedAt, 1420);
  });
});

test("clearing chat storage leaves an empty local history", () => {
  withLocalStorage({}, () => {
    saveChats([{ id: "chat-1", title: "Teste", messages: [] }]);
    assert.equal(loadChats().length, 1);
    assert.equal(saveChats([]), true);
    assert.deepEqual(loadChats(), []);
  });
});


test("settings modal receives every persistent-memory handler from the app", () => {
  const root = { className: "", addEventListener() {} };
  const handlers = {
    onLoadMemory: async () => ({ enabled: false, memories: [] }),
    onToggleMemory: async () => {},
    onAddMemory: async () => {},
    onDeleteMemory: async () => {},
    onClearMemory: async () => {},
  };
  const modal = new SettingsModal(root, handlers);

  assert.equal(modal.handlers.onLoadMemory, handlers.onLoadMemory);
  assert.equal(modal.handlers.onToggleMemory, handlers.onToggleMemory);
  assert.equal(modal.handlers.onAddMemory, handlers.onAddMemory);
  assert.equal(modal.handlers.onDeleteMemory, handlers.onDeleteMemory);
  assert.equal(modal.handlers.onClearMemory, handlers.onClearMemory);
});

test("Escape closes the settings panel directly from a detail page", () => {
  const overlay = { hidden: false };
  const modal = Object.create(SettingsModal.prototype);
  modal.root = { querySelector: () => overlay };
  modal.activeCategory = "appearance";
  let closed = false;
  modal.close = () => { closed = true; };
  const event = { key: "Escape", preventDefault() { this.prevented = true; } };
  modal.handleKeydown(event);
  assert.equal(event.prevented, true);
  assert.equal(closed, true);
});

test("settings controls update the draft and make local history cleanup reachable", () => {
  const feedback = { textContent: "" };
  const root = { className: "", addEventListener() {}, querySelector: (selector) => selector === ".settings-feedback" ? feedback : null };
  const modal = new SettingsModal(root, {});
  modal.draftSettings = { defaultMode: "chat", voiceMode: false };
  modal.handleInput({ target: { dataset: { setting: "defaultMode" }, value: "site" } });
  modal.handleInput({ target: { dataset: { setting: "voiceMode" }, checked: true } });
  assert.equal(modal.draftSettings.defaultMode, "site");
  assert.equal(modal.draftSettings.voiceMode, true);
  assert.match(feedback.textContent, /Alterações pendentes/);
  const home = modal.renderHome({ theme: "dark" });
  assert.match(home, /Dados locais/);
  modal.activeCategory = "history";
  assert.match(modal.renderDetail({}, "0.7"), /data-action="clear-history"/);
});
