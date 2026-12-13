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

test("legacy settings migrate to the minimal preferences and default to Gemini Flash", () => {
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
      modelId: "gemini-3.5-flash-lite",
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
    assert.equal(settings.modelId, "gemini-3.5-flash-lite");
    assert.deepEqual(Object.keys(settings).sort(), ["deviceMode", "modelId", "systemPrompt", "temperature", "theme", "voiceMode"]);
    const persisted = entries.get("bloudia:settings:v1");
    assert.equal(persisted.includes("never-store-this"), false);
    assert.equal(persisted.includes("untrusted-route"), false);
    assert.equal(persisted.includes("untrusted-model"), false);
  });
});

test("a saved Gemini 2.5 Flash choice migrates to the active Gemini default", () => {
  withLocalStorage({
    "bloudia:settings:v1": { modelId: "gemini-2.5-flash" },
    "bloudia:model-selection-migration": "gemini-flash-v1",
  }, (entries) => {
    assert.equal(loadSettings().modelId, "gemini-3.5-flash-lite");
    assert.equal(JSON.parse(entries.get("bloudia:settings:v1")).modelId, "gemini-3.5-flash-lite");
  });
});

test("the existing implicit Groq default migrates to Gemini once, but later Groq choices persist", () => {
  withLocalStorage({
    "bloudia:settings:v1": { modelId: "openai/gpt-oss-20b" },
  }, () => {
    assert.equal(loadSettings().modelId, "gemini-3.5-flash-lite");
    saveSettings({ modelId: "openai/gpt-oss-20b" });
    assert.equal(loadSettings().modelId, "openai/gpt-oss-20b");
  });
});

test("the selected Groq model is persisted only when it is supported", () => {
  withLocalStorage({}, (entries) => {
    const settings = saveSettings({ modelId: "openai/gpt-oss-20b" });
    assert.equal(settings.modelId, "openai/gpt-oss-20b");
    assert.equal(JSON.parse(entries.get("bloudia:settings:v1")).modelId, "openai/gpt-oss-20b");
  });
});

test("Gemini and Gemma cloud model selections are persisted", () => {
  withLocalStorage({}, (entries) => {
    const settings = saveSettings({ modelId: "gemini-3.5-flash-lite" });
    assert.equal(settings.modelId, "gemini-3.5-flash-lite");
    assert.equal(JSON.parse(entries.get("bloudia:settings:v1")).modelId, "gemini-3.5-flash-lite");
    const gemmaSettings = saveSettings({ modelId: "gemma-4-31b-it" });
    assert.equal(gemmaSettings.modelId, "gemma-4-31b-it");
    assert.equal(JSON.parse(entries.get("bloudia:settings:v1")).modelId, "gemma-4-31b-it");
  });
});

test("unknown legacy settings are discarded when preferences load", () => {
  withLocalStorage({
    "bloudia:settings:v1": { modelId: "gemini-3.5-flash-lite", obsoleteOption: "unused" },
    "bloudia:model-selection-migration": "gemini-flash-v1",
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
