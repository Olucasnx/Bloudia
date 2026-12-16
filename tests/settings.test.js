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

test("legacy preferences migrate to the minimal settings and discard obsolete model selections", () => {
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
      voiceMode: false,
    });
    const persisted = entries.get("bloudia:settings:v1");
    assert.equal(persisted.includes("old-profile"), false);
    assert.equal(persisted.includes("old-secret-value"), false);
    assert.equal(persisted.includes("routeId"), false);
    assert.equal(persisted.includes("maxTokens"), false);
    assert.equal(persisted.includes("modelId"), false);
    assert.equal(entries.has("bloudia:model-selection-migration"), false);
  });
});

test("saved preferences clamp creativity and discard model or credential fields", () => {
  withLocalStorage({}, (entries) => {
    const settings = saveSettings({
      theme: "dark",
      systemPrompt: "x".repeat(10020),
      temperature: 9,
      routeId: "untrusted-route",
      modelId: "untrusted-model",
      apiKey: "never-store-this",
    });
    assert.equal(settings.temperature, 2);
    assert.equal(settings.systemPrompt.length, 10000);
    assert.equal(Object.hasOwn(settings, "modelId"), false);
    assert.deepEqual(Object.keys(settings).sort(), ["deviceMode", "systemPrompt", "temperature", "theme", "voiceMode"]);
    const persisted = entries.get("bloudia:settings:v1");
    assert.equal(persisted.includes("never-store-this"), false);
    assert.equal(persisted.includes("untrusted-route"), false);
    assert.equal(persisted.includes("untrusted-model"), false);
    assert.equal(persisted.includes("modelId"), false);
  });
});

test("previous model choices are removed from local storage without affecting other preferences", () => {
  withLocalStorage({
    "bloudia:settings:v1": { theme: "light", modelId: "gemini-2.5-flash" },
    "bloudia:model-selection-migration": "previous-version",
  }, (entries) => {
    const settings = loadSettings();
    assert.equal(settings.theme, "light");
    assert.equal(Object.hasOwn(settings, "modelId"), false);
    assert.equal(JSON.parse(entries.get("bloudia:settings:v1")).theme, "light");
    assert.equal(Object.hasOwn(JSON.parse(entries.get("bloudia:settings:v1")), "modelId"), false);
    assert.equal(entries.has("bloudia:model-selection-migration"), false);
  });
});

test("model IDs cannot be persisted as a chat preference", () => {
  withLocalStorage({}, (entries) => {
    for (const modelId of ["glm-5.3-flash", "openai/gpt-oss-20b", "gemini-3.5-flash-lite", "untrusted-model"]) {
      const settings = saveSettings({ modelId });
      assert.equal(Object.hasOwn(settings, "modelId"), false);
      assert.equal(Object.hasOwn(JSON.parse(entries.get("bloudia:settings:v1")), "modelId"), false);
    }
  });
});

test("unknown legacy preferences are discarded when settings load", () => {
  withLocalStorage({
    "bloudia:settings:v1": { modelId: "glm-5.3-flash", obsoleteOption: "unused" },
    "bloudia:model-selection-migration": "previous-version",
  }, (entries) => {
    const settings = loadSettings();
    const persisted = JSON.parse(entries.get("bloudia:settings:v1"));
    assert.equal(Object.hasOwn(settings, "obsoleteOption"), false);
    assert.equal(Object.hasOwn(settings, "modelId"), false);
    assert.equal(Object.hasOwn(persisted, "obsoleteOption"), false);
    assert.equal(Object.hasOwn(persisted, "modelId"), false);
  });
});

test("the device presentation choice is saved and invalid values fall back to automatic", () => {
  withLocalStorage({}, (entries) => {
    assert.equal(saveSettings({ deviceMode: "mobile" }).deviceMode, "mobile");
    assert.equal(JSON.parse(entries.get("bloudia:settings:v1")).deviceMode, "mobile");
    assert.equal(saveSettings({ deviceMode: "desktop" }).deviceMode, "auto");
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
