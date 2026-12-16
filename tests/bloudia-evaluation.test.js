import test from "node:test";
import assert from "node:assert/strict";
import { evaluateModelResults } from "../supabase/functions/_shared/bloudia-evaluation.js";

const cases = [{ id: "a", task: "agent" }, { id: "b", task: "site" }];
const rows = (modelId, quality, latency) => cases.map((item) => ({
  modelId, caseId: item.id, quality, taskFit: 4, latencyMs: latency,
  inputTokens: 100, outputTokens: 100, costUsd: 0.001,
}));

test("quality is primary even when the lower-quality model is faster", () => {
  const report = evaluateModelResults({
    cases, results: [...rows("slower-better", 5, 1200), ...rows("faster-worse", 4, 300)],
  });
  assert.equal(report.recommendedModelId, "slower-better");
  assert.equal(report.models[0].qualityScore, 100);
});

test("task fit, latency and cost break exact quality ties in order", () => {
  const report = evaluateModelResults({
    cases,
    results: [
      ...rows("better-fit", 4, 1000).map((r) => ({ ...r, taskFit: 5 })),
      ...rows("faster", 4, 200),
    ],
  });
  assert.equal(report.recommendedModelId, "better-fit");
});

test("reports aggregate latency, tokens and cost per 1k tokens", () => {
  const report = evaluateModelResults({ cases, results: rows("model", 4, 500) });
  assert.equal(report.models[0].averageLatencyMs, 500);
  assert.equal(report.models[0].totalTokens, 400);
  assert.equal(report.models[0].costPer1kTokens, 0.005);
});

test("rejects incomplete model coverage", () => {
  assert.throws(
    () => evaluateModelResults({ cases, results: [rows("model", 4, 500)[0]] }),
    /missing cases/,
  );
});

test("supports repeated runs but rejects duplicate run IDs and invalid ratings", () => {
  const duplicate = [...rows("model", 4, 500), { ...rows("model", 4, 500)[0] }];
  assert.throws(() => evaluateModelResults({ cases, results: duplicate }), /Duplicate result/);
  const repeated = [...rows("model", 4, 500), ...rows("model", 5, 600).map((row) => ({ ...row, runId: "2" }))];
  const report = evaluateModelResults({ cases, results: repeated });
  assert.equal(report.models[0].sampleCount, 4);
  assert.throws(
    () => evaluateModelResults({ cases, results: rows("model", 6, 500) }),
    /quality/,
  );
});

test("reports task-specific quality and fit", () => {
  const report = evaluateModelResults({ cases, results: rows("model", 4, 500) });
  assert.deepEqual(report.models[0].byTask.agent, {
    sampleCount: 1, qualityScore: 80, taskFitScore: 80,
  });
});


test("keeps provider cost unknown when pricing rates were not supplied", () => {
  const report = evaluateModelResults({
    cases, results: rows("model", 4, 500).map(({ costUsd, ...row }) => row),
  });
  assert.equal(report.models[0].totalCostUsd, null);
  assert.equal(report.models[0].costPer1kTokens, null);
});

test("keeps token totals unknown when provider omits usage metadata", () => {
  const report = evaluateModelResults({
    cases,
    results: rows("model", 4, 500).map(({ inputTokens, outputTokens, ...row }) => row),
  });
  assert.equal(report.models[0].totalTokens, null);
  assert.equal(report.models[0].costPer1kTokens, null);
});
