#!/usr/bin/env node
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { compareBenchmarkReports, evaluateBenchmarkSubmission } from "../evaluation/benchmark-engine.js";

function optionsFrom(args) {
  const positional = [];
  const options = { report: "evaluation/output/benchmark-report.json", history: "evaluation/output/benchmark-history.json" };
  for (let index = 0; index < args.length; index++) {
    const arg = args[index];
    if (arg === "--report" || arg === "--history") {
      const value = args[++index];
      if (!value || value.startsWith("--")) throw new Error(`${arg} requires a file path.`);
      options[arg.slice(2)] = value;
    } else if (arg.startsWith("--")) {
      throw new Error(`Unknown option: ${arg}`);
    } else positional.push(arg);
  }
  if (positional.length !== 1) throw new Error("Usage: npm run benchmark:verify -- <submission.json> [--report path] [--history path]");
  options.submission = positional[0];
  return options;
}

async function readJson(path) {
  return JSON.parse(await readFile(resolve(path), "utf8"));
}
async function writeJson(path, value) {
  const absolute = resolve(path);
  await mkdir(dirname(absolute), { recursive: true });
  await writeFile(absolute, JSON.stringify(value, null, 2) + "\n", "utf8");
}

export async function runBenchmarkCli(args) {
  const options = optionsFrom(args);
  const [suite, submission] = await Promise.all([
    readJson(new URL("../evaluation/bloudia-benchmark-v1.json", import.meta.url).pathname),
    readJson(options.submission),
  ]);
  let history = { schemaVersion: 1, runs: [] };
  try { history = await readJson(options.history); }
  catch (error) { if (error.code !== "ENOENT") throw error; }
  if (history.schemaVersion !== 1 || !Array.isArray(history.runs)) throw new Error("Benchmark history must have schemaVersion 1 and a runs array.");

  const report = evaluateBenchmarkSubmission({ suite, submission });
  const duplicate = history.runs.some((previous) => previous.suiteId === report.suiteId
    && previous.suiteVersion === report.suiteVersion && previous.resultOrigin === report.resultOrigin
    && previous.runId === report.runId);
  if (duplicate) throw new Error(`Run ID already exists in history: ${report.runId}`);
  report.comparisons = compareBenchmarkReports(report, history.runs);
  const nextHistory = { schemaVersion: 1, runs: [...history.runs, report] };
  await Promise.all([writeJson(options.report, report), writeJson(options.history, nextHistory)]);
  for (const model of report.models) {
    console.log(`${model.modelId}@${model.modelVersion}: ${model.passedCases}/${model.completedCases} checks passed; ${model.complete ? "complete" : "partial"}`);
  }
  console.log(`Wrote deterministic report: ${resolve(options.report)}`);
  console.log(`Updated aggregate history: ${resolve(options.history)}`);
  if (report.models.some((model) => !model.complete)) process.exitCode = 1;
  return report;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  runBenchmarkCli(process.argv.slice(2)).catch((error) => {
    console.error(`Benchmark verification failed: ${error.message}`);
    process.exitCode = 2;
  });
}
