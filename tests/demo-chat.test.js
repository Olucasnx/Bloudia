import assert from "node:assert/strict";
import test from "node:test";
import * as aiProvider from "../services/aiProvider.js";

test("the AI service does not export a canned local chat response", () => {
  assert.equal("streamDemoChat" in aiProvider, false);
});
