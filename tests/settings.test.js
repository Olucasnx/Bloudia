import assert from "node:assert/strict";
import test from "node:test";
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

test("legacy settings migrate to the minimal preferences and default to Ollama glm-5.3-flash", () => {
  withLocalStorage({
    "bloudia:settings:v1": {
      theme: "light",
      systemPrompt: "Seja objetivo.",
      temperature: 1.3,
      maxTokens: 2048,
      selectedProfileId: "old-profile",
      profiles: [{ id: "old-profile", routeId: "custom", apiKey: "old-secret-value" }],
    },
  }, (entries) => {
    const settings = loadSettings();
    assert.deepEqual(settings, {
      theme: "light",
      systemPrompt: "Seja objetivo.",
      temperature: 1.3,
      modelId: "glm-5.3-flash",
      deviceMode: "auto",
      voiceMode: false,
    });
    const persisted = entries.get("bloudia:settings:v1");
    assert.equal(persisted.includes("old-profile"), false);
    assert.equal(persisted.includes("old-secret-value"), false);
    assert.equal(persisted.includes("routeId"), false);
    assert.equal(persisted.includes("maxTokens"), false);
  });
});

test("saved preferences clamp creativity and discard unrelated model or credential fields", () => {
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
    assert.equal(settings.modelId, "glm-5.3-flash");
    assert.deepEqual(Object.keys(settings).sort(), ["deviceMode", "modelId", "systemPrompt", "temperature", "theme", "voiceMode"]);
    const persisted = entries.get("bloudia:settings:v1");
    assert.equal(persisted.includes("never-store-this"), false);
    assert.equal(persisted.includes("untrusted-route"), false);
    assert.equal(persisted.includes("untrusted-model"), false);
  });
});

test("a saved Gemini 2.5 Flash choice migrates to Ollama glm-5.3-flash", () => {
  withLocalStorage({
    "bloudia:settings:v1": { modelId: "gemini-2.5-flash" },
    "bloudia:model-selection-migration": "gemini-flash-v1",
  }, (entries) => {
    assert.equal(loadSettings().modelId, "glm-5.3-flash");
    assert.equal(JSON.parse(entries.get("bloudia:settings:v1")).modelId, "glm-5.3-flash");
    assert.equal(entries.get("bloudia:model-selection-migration"), "ollama-glm-5-3-flash-v1");
  });
});

test("legacy Groq selections migrate to Ollama and cannot be selected again", () => {
  withLocalStorage({
    "bloudia:settings:v1": { modelId: "openai/gpt-oss-20b" },
  }, (entries) => {
    assert.equal(loadSettings().modelId, "glm-5.3-flash");
    assert.equal(JSON.parse(entries.get("bloudia:settings:v1")).modelId, "glm-5.3-flash");
    saveSettings({ modelId: "openai/gpt-oss-20b" });
    assert.equal(loadSettings().modelId, "glm-5.3-flash");
  });
});

test("only the Ollama model can be persisted as a chat selection", () => {
  withLocalStorage({}, (entries) => {
    const legacySettings = saveSettings({ modelId: "openai/gpt-oss-20b" });
    assert.equal(legacySettings.modelId, "glm-5.3-flash");
    const settings = saveSettings({ modelId: "glm-5.3-flash" });
    assert.equal(settings.modelId, "glm-5.3-flash");
    assert.equal(JSON.parse(entries.get("bloudia:settings:v1")).modelId, "glm-5.3-flash");
  });
});

test("Gemini and Gemma chat selections migrate to the sole supported Ollama model", () => {
  withLocalStorage({}, (entries) => {
    for (const modelId of ["gemini-3.5-flash-lite", "gemma-4-31b-it"]) {
      const settings = saveSettings({ modelId });
      assert.equal(settings.modelId, "glm-5.3-flash");
      assert.equal(JSON.parse(entries.get("bloudia:settings:v1")).modelId, "glm-5.3-flash");
    }
  });
});

test("unknown legacy settings are discarded when preferences load", () => {
  withLocalStorage({
    "bloudia:settings:v1": { modelId: "glm-5.3-flash", obsoleteOption: "unused" },
    "bloudia:model-selection-migration": "ollama-glm-5-3-flash-v1",
  }, (entries) => {
    const settings = loadSettings();
    assert.equal(Object.hasOwn(settings, "obsoleteOption"), false);
    assert.equal(Object.hasOwn(JSON.parse(entries.get("bloudia:settings:v1")), "obsoleteOption"), false);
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
