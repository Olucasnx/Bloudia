import assert from "node:assert/strict";
import test from "node:test";
import { normalizeModelCatalog } from "../services/modelCatalog.js";
import { getActiveProfile, getAvailableProfiles, normalizeProfiles } from "../services/modelProfiles.js";
import { loadSettings, saveSettings } from "../services/storage.js";

function makeStorage() {
  const values = new Map();
  return {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, String(value)),
    removeItem: (key) => values.delete(key),
  };
}

test("legacy settings migrate to the automatic Bloudia profile without losing chat preferences", () => {
  const previousWindow = globalThis.window;
  const localStorage = makeStorage();
  localStorage.setItem("bloudia:settings:v1", JSON.stringify({
    theme: "light",
    systemPrompt: "Seja direto.",
    temperature: 1.2,
  }));
  globalThis.window = { localStorage };

  try {
    const settings = loadSettings();
    assert.equal(settings.theme, "light");
    assert.equal(settings.systemPrompt, "Seja direto.");
    assert.equal(settings.temperature, 1.2);
    assert.equal(settings.selectedProfileId, "profile-auto");
    assert.equal(settings.profiles[0].routeId, "auto");
  } finally {
    if (previousWindow === undefined) delete globalThis.window;
    else globalThis.window = previousWindow;
  }
});

test("saved profiles keep only a server route reference and never persist custom endpoint credentials", () => {
  const previousWindow = globalThis.window;
  const localStorage = makeStorage();
  globalThis.window = { localStorage };

  try {
    const settings = saveSettings({
      selectedProfileId: "profile-work",
      profiles: [{
        id: "profile-work",
        name: "Trabalho",
        routeId: "groq",
        systemPrompt: "Revise com rigor.",
        temperature: 0.4,
        maxTokens: 2048,
        endpoint: "https://evil.example/v1/chat/completions",
        apiKey: "never-store-this",
        modelId: "client-forged-model",
      }],
    });
    const stored = localStorage.getItem("bloudia:settings:v1");
    const profile = settings.profiles.find((item) => item.id === "profile-work");

    assert.equal(settings.selectedProfileId, "profile-work");
    assert.equal(profile.routeId, "groq");
    assert.equal(profile.temperature, 0.4);
    assert.equal(profile.maxTokens, 2048);
    assert.equal("endpoint" in profile, false);
    assert.equal("apiKey" in profile, false);
    assert.equal("modelId" in profile, false);
    assert.equal(stored.includes("never-store-this"), false);
    assert.equal(stored.includes("evil.example"), false);
  } finally {
    if (previousWindow === undefined) delete globalThis.window;
    else globalThis.window = previousWindow;
  }
});

test("profile normalization rejects unsafe route IDs, duplicate IDs, and too many local profiles", () => {
  const profiles = normalizeProfiles([
    { id: "valid", name: "Válido", routeId: "custom-qwen" },
    { id: "valid", name: "Duplicado", routeId: "groq" },
    { id: "bad", name: "Rota URL", routeId: "https://evil.example" },
    ...Array.from({ length: 20 }, (_value, index) => ({ id: `p-${index}`, name: `Perfil ${index}`, routeId: "auto" })),
  ]);

  assert.equal(profiles[0].id, "profile-auto");
  assert.equal(profiles.filter((profile) => profile.id === "valid").length, 1);
  assert.equal(profiles.some((profile) => profile.id === "bad"), false);
  assert.equal(profiles.length, 13);
  assert.equal(getActiveProfile({ profiles, selectedProfileId: "missing" }).id, "profile-auto");
});

test("the model picker includes only normalized endpoint metadata and reports configured state", () => {
  const catalog = normalizeModelCatalog([
    { id: "auto", name: "Bloudia Auto", configured: true, endpointLabel: "Gateway Bloudia" },
    { id: "custom-qwen", name: "Qwen pessoal", provider: "Custom", modelId: "qwen-3.8", endpointLabel: "api.example.com", configured: true, apiKey: "secret" },
    { id: "bad route", name: "Invalid", configured: true },
  ]);

  assert.deepEqual(catalog.map((model) => model.id), ["auto", "custom-qwen"]);
  assert.equal(catalog[1].endpointLabel, "api.example.com");
  assert.equal("apiKey" in catalog[1], false);
  assert.equal(getAvailableProfiles([{ id: "p", routeId: "custom-qwen" }], catalog)[0].available, true);
});
