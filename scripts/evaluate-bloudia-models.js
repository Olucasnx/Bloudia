#!/usr/bin/env node
import { readFile } from "node:fs/promises";
import { evaluateModelResults } from "../supabase/functions/_shared/bloudia-evaluation.js";

const inputPath = process.argv[2];
if (!inputPath) {
  console.error("Usage: npm run evaluate:models -- evaluation/results.example.json");
  process.exit(2);
}

try {
  const [caseFile, resultFile] = await Promise.all([
    readFile(new URL("../evaluation/bloudia-core-cases.json", import.meta.url), "utf8"),
    readFile(inputPath, "utf8"),
  ]);
  const cases = JSON.parse(caseFile).cases;
  const results = JSON.parse(resultFile).results;
  const report = evaluateModelResults({ cases, results });

  console.log("Bloudia Core — model evaluation");
  console.log(`Cases: ${report.caseCount} | Models: ${report.modelCount}`);
  console.log("Quality is primary; other metrics only break ties.\n");
  console.table(report.models.map((model, index) => ({
    rank: index + 1,
    model: model.modelId,
    quality: model.qualityScore,
    taskFit: model.taskFitScore,
    latencyMs: model.averageLatencyMs,
    costPer1kTokens: model.costPer1kTokens ?? "n/a",
    samples: model.sampleCount,
  })));
  console.log(`Recommended candidate: ${report.recommendedModelId}`);
  console.log("\nFull JSON report:\n" + JSON.stringify(report, null, 2));
} catch (error) {
  console.error(`Evaluation failed: ${error.message}`);
  process.exit(1);
}
