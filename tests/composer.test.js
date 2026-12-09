import assert from "node:assert/strict";
import test from "node:test";
import { Composer } from "../components/Composer.js";
import { DEFAULT_MODEL_ID, getSelectableModels } from "../services/groqModels.js";

test("model picker renders quota costs before assistant status has loaded", () => {
  const composer = Object.create(Composer.prototype);
  composer.availableModels = getSelectableModels(null);
  composer.selectedModelId = DEFAULT_MODEL_ID;
  composer.dailyQuota = null;
  composer.modelOptions = { innerHTML: "" };

  assert.doesNotThrow(() => composer.renderModelOptions());
  assert.match(composer.modelOptions.innerHTML, /DeepSeek Flash/);
  assert.match(composer.modelOptions.innerHTML, /15 min por resposta/);
});
