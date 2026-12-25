import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import test from "node:test";

const script = new URL("../scripts/provider-integration-smoke.mjs", import.meta.url);

test("live provider smoke refuses to start without explicit charge acknowledgement before loading adapters", () => {
  const result = spawnSync(process.execPath, [script.pathname], {
    encoding: "utf8",
    timeout: 10_000,
    env: {
      PATH: process.env.PATH ?? "",
      BLOUDIA_LIVE_PROVIDER_TESTS: "",
      BLOUDIA_TEST_PROVIDER: "groq",
      GROQ_API_KEY: "test-secret-must-not-be-printed",
    },
  });
  assert.equal(result.status, 2);
  assert.match(result.stderr, /Live provider test blocked/);
  assert.doesNotMatch(`${result.stdout}${result.stderr}`, /test-secret-must-not-be-printed/);
});
