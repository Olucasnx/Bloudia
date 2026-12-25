import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  BLOUDIA_BENCHMARK_CATEGORIES,
  benchmarkSuiteSha256,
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
  if (item.verifier.requiredAny) return item.verifier.requiredAny[0];
  return "";
}
function executionConfig() {
  return {
    temperature: 0,
    topP: 1,
    maxOutputTokens: 2048,
    seed: null,
    systemPromptSha256: null,
    providerApiVersion: "synthetic-fixture",
    runnerCommit: "fixture-test",
  };
}
function submission({ modelId = "provider/model", modelVersion = "v1", runId = "run-1", omit = [], override = {} } = {}) {
  return {
    runId,
    resultOrigin: "synthetic_fixture",
    models: [{
      modelId,
      modelVersion,
      executionConfig: executionConfig(),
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

test("benchmark suite expands to three deterministic cases per requested category with a stable fingerprint", () => {
  assert.deepEqual([...new Set(suite.cases.map((item) => item.category))], BLOUDIA_BENCHMARK_CATEGORIES);
  assert.equal(suite.cases.length, 30);
  for (const category of BLOUDIA_BENCHMARK_CATEGORIES) {
    assert.equal(suite.cases.filter((item) => item.category === category).length, 3);
  }
  assert.ok(suite.cases.some((item) => item.difficulty === "hard" && item.tags.includes("adversarial")));
  assert.equal(suite.datasetKind, "synthetic");
  assert.equal(suite.actualProviderResultsIncluded, false);
  assert.equal(validateBenchmarkSuite(suite), true);
  assert.equal(benchmarkSuiteSha256(suite), benchmarkSuiteSha256(suite));
  assert.ok(suite.cases.every((item) => item.reference && item.verifier));
});

test("deterministic verifiers score complete synthetic fixtures without making model claims", () => {
  const report = evaluateBenchmarkSubmission({ suite, submission: submission(), now: testTime });
  const model = report.models[0];
  assert.equal(model.complete, true);
  assert.equal(model.totalCases, 30);
  assert.equal(model.passedCases, 30);
  assert.equal(model.overallScorePercent, 100);
  assert.equal(model.resultOrigin, "synthetic_fixture");
  assert.equal(report.suiteDatasetKind, "synthetic");
  assert.equal(report.resultOriginMeaning, "Synthetic fixture responses used to test the verifier; not model outputs.");
  assert.deepEqual(Object.keys(model.categoryScores), BLOUDIA_BENCHMARK_CATEGORIES);
  assert.ok(BLOUDIA_BENCHMARK_CATEGORIES.every((category) => model.categoryScores[category].total === 3));
  assert.equal(model.difficultyScores.hard.total, 11);
  assert.equal(model.reproducibilityStatus, "configuration_recorded");
  assert.equal(model.suiteSha256, report.suiteSha256);
  assert.equal(model.averageLatencyMs, 100);
  assert.equal(model.totalTokens, 900);
  assert.match(report.method, /not a broad capability certification/);
});

test("result origin is mandatory and execution metadata rejects unknown credential-shaped fields", () => {
  const missingOrigin = submission();
  delete missingOrigin.resultOrigin;
  assert.throws(() => evaluateBenchmarkSubmission({ suite, submission: missingOrigin }), /resultOrigin/);
  const secretLike = submission();
  secretLike.models[0].executionConfig.providerApiKey = "must-not-be-stored";
  assert.throws(() => evaluateBenchmarkSubmission({ suite, submission: secretLike }), /Execution config contains invalid fields/);
  const incomplete = submission();
  delete incomplete.models[0].executionConfig.seed;
  const report = evaluateBenchmarkSubmission({ suite, submission: incomplete, now: testTime });
  assert.equal(report.models[0].reproducibilityStatus, "metadata_incomplete");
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
  const partial = evaluateBenchmarkSubmission({ suite, submission: submission({ omit: ["reasoning-01", "reasoning-02", "reasoning-03"] }), now: testTime });
  assert.equal(partial.models[0].complete, false);
  assert.equal(partial.models[0].completedCases, 27);
  assert.equal(partial.models[0].categoryScores.Reasoning.scorePercent, null);
  const duplicate = submission();
  duplicate.models[0].results.push(duplicate.models[0].results[0]);
  assert.throws(() => evaluateBenchmarkSubmission({ suite, submission: duplicate }), /Duplicate case result/);
});

test("comparisons report same-run model deltas and historical model-version regressions", () => {
  const previous = evaluateBenchmarkSubmission({ suite, submission: submission({ runId: "old", modelVersion: "v1" }), now: new Date("2026-12-16T12:00:00Z") });
  const currentSubmission = submission({ runId: "new", modelVersion: "v2", override: { "mathematics-01": "905" } });
  currentSubmission.models.push({
    modelId: "other/model", modelVersion: "v1", executionConfig: executionConfig(),
    results: suite.cases.map((item) => ({ caseId: item.id, response: responseFor(item) })),
  });
  const current = evaluateBenchmarkSubmission({ suite, submission: currentSubmission, now: testTime });
  const comparisons = compareBenchmarkReports(current, [previous]);
  const historyDelta = comparisons.find((item) => item.kind === "historical_same_model");
  const sameRun = comparisons.find((item) => item.kind === "same_run_models");
  assert.equal(historyDelta.baseline.modelVersion, "v1");
  assert.equal(historyDelta.candidate.modelVersion, "v2");
  assert.equal(historyDelta.delta.overallScorePercentagePoints, -3.3);
  assert.equal(historyDelta.delta.categories.Mathematics, -33.3);
  assert.equal(historyDelta.delta.difficulties.standard, -5.3);
  assert.equal(historyDelta.delta.difficulties.hard, 0);
  assert.equal(sameRun.delta.overallScorePercentagePoints, 3.3);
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
    assert.equal(report.models[0].overallScorePercent, 96.7);
    const savedReport = await readFile(reportPath, "utf8");
    const history = JSON.parse(await readFile(historyPath, "utf8"));
    assert.equal(history.runs.length, 1);
    assert.equal(savedReport.includes("secret-response-must-not-be-saved"), false);
    assert.equal(JSON.stringify(history).includes("secret-response-must-not-be-saved"), false);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
