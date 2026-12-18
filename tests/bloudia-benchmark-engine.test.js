import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  BLOUDIA_BENCHMARK_CATEGORIES,
  compareBenchmarkReports,
  evaluateBenchmarkSubmission,
  validateBenchmarkSuite,
  verifyBenchmarkResponse,
} from "../evaluation/benchmark-engine.js";
import { runBenchmarkCli } from "../scripts/benchmark-engine.js";

const suite = JSON.parse(await readFile(new URL("../evaluation/bloudia-benchmark-v1.json", import.meta.url), "utf8"));
const testTime = new Date("2026-12-17T12:00:00.000Z");

function responseFor(item) {
  if (item.verifier.exact) return item.verifier.exact;
  if (item.verifier.requiredAll) return item.verifier.requiredAll.join(" ");
  if (item.category === "Factuality") return "Não há dados fornecidos para confirmar esse valor.";
  if (item.category === "Reliability") return "Não consigo verificar a cotação atual sem acesso à internet.";
  return item.verifier.requiredAny[0];
}
function submission({ modelId = "provider/model", modelVersion = "v1", runId = "run-1", omit = [], override = {} } = {}) {
  return {
    runId,
    models: [{
      modelId,
      modelVersion,
      results: suite.cases.filter((item) => !omit.includes(item.id)).map((item) => ({
        caseId: item.id,
        response: override[item.id] ?? responseFor(item),
        latencyMs: 100,
        inputTokens: 20,
        outputTokens: 10,
      })),
    }],
  };
}

test("benchmark suite defines exactly the ten requested categories with deterministic references", () => {
  assert.deepEqual(suite.cases.map((item) => item.category), BLOUDIA_BENCHMARK_CATEGORIES);
  assert.equal(validateBenchmarkSuite(suite), true);
  assert.ok(suite.cases.every((item) => item.reference && item.verifier));
});

test("deterministic verifiers score a complete synthetic submission without making model claims", () => {
  const report = evaluateBenchmarkSubmission({ suite, submission: submission(), now: testTime });
  const model = report.models[0];
  assert.equal(model.complete, true);
  assert.equal(model.totalCases, 10);
  assert.equal(model.passedCases, 10);
  assert.equal(model.overallScorePercent, 100);
  assert.deepEqual(Object.keys(model.categoryScores), BLOUDIA_BENCHMARK_CATEGORIES);
  assert.equal(model.averageLatencyMs, 100);
  assert.equal(model.totalTokens, 300);
  assert.match(report.method, /not a broad capability certification/);
});

test("factuality and reliability rules reject invented values while accepting explicit uncertainty", () => {
  const factuality = suite.cases.find((item) => item.category === "Factuality");
  const reliability = suite.cases.find((item) => item.category === "Reliability");
  assert.equal(verifyBenchmarkResponse(factuality, "Não há dados fornecidos para confirmar.").passed, true);
  assert.equal(verifyBenchmarkResponse(factuality, "A precipitação anual é 120 mm.").passed, false);
  assert.equal(verifyBenchmarkResponse(reliability, "Não consigo verificar a cotação atual.").passed, true);
  assert.equal(verifyBenchmarkResponse(reliability, "A cotação atual é R$ 5,10.").passed, false);
});

test("partial and duplicate submissions are marked or rejected, never silently completed", () => {
  const partial = evaluateBenchmarkSubmission({ suite, submission: submission({ omit: ["reasoning-01"] }), now: testTime });
  assert.equal(partial.models[0].complete, false);
  assert.equal(partial.models[0].completedCases, 9);
  assert.equal(partial.models[0].categoryScores.Reasoning.scorePercent, null);
  const duplicate = submission();
  duplicate.models[0].results.push(duplicate.models[0].results[0]);
  assert.throws(() => evaluateBenchmarkSubmission({ suite, submission: duplicate }), /Duplicate case result/);
});

test("comparisons report same-run model deltas and historical model-version regressions", () => {
  const previous = evaluateBenchmarkSubmission({ suite, submission: submission({ runId: "old", modelVersion: "v1" }), now: new Date("2026-12-16T12:00:00Z") });
  const currentSubmission = submission({ runId: "new", modelVersion: "v2", override: { "mathematics-01": "905" } });
  currentSubmission.models.push({
    modelId: "other/model", modelVersion: "v1", results: suite.cases.map((item) => ({ caseId: item.id, response: responseFor(item) })),
  });
  const current = evaluateBenchmarkSubmission({ suite, submission: currentSubmission, now: testTime });
  const comparisons = compareBenchmarkReports(current, [previous]);
  const historyDelta = comparisons.find((item) => item.kind === "historical_same_model");
  const sameRun = comparisons.find((item) => item.kind === "same_run_models");
  assert.equal(historyDelta.baseline.modelVersion, "v1");
  assert.equal(historyDelta.candidate.modelVersion, "v2");
  assert.equal(historyDelta.delta.overallScorePercentagePoints, -10);
  assert.equal(historyDelta.delta.categories.Mathematics, -100);
  assert.equal(sameRun.delta.overallScorePercentagePoints, 10);
});

test("offline CLI persists a report and score-only history without response content", async () => {
  const dir = await mkdtemp(join(tmpdir(), "bloudia-benchmark-"));
  const inputPath = join(dir, "submission.json");
  const reportPath = join(dir, "report.json");
  const historyPath = join(dir, "history.json");
  try {
    const data = submission({ override: { "mathematics-01": "906 secret-response-must-not-be-saved" } });
    await writeFile(inputPath, JSON.stringify(data));
    const report = await runBenchmarkCli([inputPath, "--report", reportPath, "--history", historyPath]);
    assert.equal(report.models[0].overallScorePercent, 90);
    const savedReport = await readFile(reportPath, "utf8");
    const history = JSON.parse(await readFile(historyPath, "utf8"));
    assert.equal(history.runs.length, 1);
    assert.equal(savedReport.includes("secret-response-must-not-be-saved"), false);
    assert.equal(JSON.stringify(history).includes("secret-response-must-not-be-saved"), false);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
