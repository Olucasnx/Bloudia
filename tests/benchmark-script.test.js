import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";

test("benchmark runner parses as valid JavaScript", () => {
  const result = spawnSync(process.execPath, ["--check", "scripts/run-bloudia-benchmark.js"], {
    cwd: process.cwd(),
    encoding: "utf8",
  });
  assert.equal(result.status, 0, result.stderr || result.stdout);
});
