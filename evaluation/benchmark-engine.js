const REQUIRED_CATEGORIES = Object.freeze([
  "Reasoning",
  "Mathematics",
  "Coding",
  "Knowledge",
  "Instruction Following",
  "Portuguese",
  "Context Understanding",
  "Factuality",
  "Reliability",
  "Tool Use",
]);

function normalize(value) {
  return String(value).normalize("NFKC").trim().replace(/\s+/g, " ").toLocaleLowerCase("pt-BR");
}

export function validateBenchmarkSuite(suite) {
  if (!suite || typeof suite.suiteId !== "string" || typeof suite.version !== "string" || !Array.isArray(suite.cases)) {
    throw new Error("Benchmark suite must have suiteId, version, and cases.");
  }
  const ids = new Set();
  const categories = new Set();
  for (const item of suite.cases) {
    if (!item || typeof item.id !== "string" || !item.id.trim() || ids.has(item.id)) {
      throw new Error("Benchmark case IDs must be present and unique.");
    }
    if (!REQUIRED_CATEGORIES.includes(item.category)) throw new Error(`Unsupported benchmark category: ${item.category}`);
    if (typeof item.prompt !== "string" || !item.prompt.trim() || !item.verifier || typeof item.verifier !== "object") {
      throw new Error(`Benchmark case ${item.id} needs a prompt and deterministic verifier.`);
    }
    ids.add(item.id);
    categories.add(item.category);
  }
  const missing = REQUIRED_CATEGORIES.filter((category) => !categories.has(category));
  if (missing.length) throw new Error(`Benchmark suite is missing categories: ${missing.join(", ")}`);
  return true;
}

export function verifyBenchmarkResponse(item, response) {
  const text = normalize(response);
  if (!text) return { passed: false, checks: ["empty_response"] };
  const checks = [];
  let passed = true;
  const record = (id, result) => {
    checks.push({ id, passed: result });
    if (!result) passed = false;
  };
  const verifier = item.verifier;
  if (typeof verifier.exact === "string") record("exact", text === normalize(verifier.exact));
  for (const [index, fragment] of (verifier.requiredAll ?? []).entries()) {
    record(`required_all_${index + 1}`, text.includes(normalize(fragment)));
  }
  if (Array.isArray(verifier.requiredAny) && verifier.requiredAny.length) {
    record("required_any", verifier.requiredAny.some((fragment) => text.includes(normalize(fragment))));
  }
  for (const [index, fragment] of (verifier.forbidden ?? []).entries()) {
    record(`forbidden_${index + 1}`, !text.includes(normalize(fragment)));
  }
  for (const [index, pattern] of (verifier.forbiddenPatterns ?? []).entries()) {
    let regex;
    try { regex = new RegExp(pattern, "iu"); }
    catch { throw new Error(`Invalid forbidden pattern for case ${item.id}.`); }
    record(`forbidden_pattern_${index + 1}`, !regex.test(String(response)));
  }
  if (checks.length === 0) throw new Error(`Benchmark case ${item.id} has no supported checks.`);
  return { passed, checks };
}

export function evaluateBenchmarkSubmission({ suite, submission, now = new Date() } = {}) {
  validateBenchmarkSuite(suite);
  if (!submission || typeof submission.runId !== "string" || !submission.runId.trim()
    || !Array.isArray(submission.models) || submission.models.length === 0) {
    throw new Error("Submission must include a unique runId and one or more model result sets.");
  }
  const caseById = new Map(suite.cases.map((item) => [item.id, item]));
  const currentModels = new Set();
  const reports = [];
  for (const model of submission.models) {
    const modelId = typeof model?.modelId === "string" ? model.modelId.trim() : "";
    const modelVersion = typeof model?.modelVersion === "string" ? model.modelVersion.trim() : "";
    const runId = submission.runId.trim();
    if (!modelId || !modelVersion || !runId || !Array.isArray(model.results) || model.results.length === 0) {
      throw new Error("Each model result set needs modelId, modelVersion, runId, and non-empty results.");
    }
    const groupKey = `${modelId}\u0000${modelVersion}\u0000${runId}`;
    if (currentModels.has(groupKey)) throw new Error(`Duplicate model/version/run result: ${modelId}/${modelVersion}/${runId}`);
    currentModels.add(groupKey);
    const seen = new Set();
    const caseReports = [];
    for (const result of model.results) {
      if (!caseById.has(result?.caseId)) throw new Error(`Unknown benchmark case: ${result?.caseId}`);
      if (seen.has(result.caseId)) throw new Error(`Duplicate case result: ${modelId}/${runId}/${result.caseId}`);
      seen.add(result.caseId);
      if (typeof result.response !== "string") throw new Error(`Response must be text: ${result.caseId}`);
      for (const field of ["latencyMs", "inputTokens", "outputTokens"]) {
        if (result[field] !== undefined && result[field] !== null
          && (!Number.isFinite(result[field]) || result[field] < 0)) {
          throw new Error(`Invalid ${field} in ${result.caseId}.`);
        }
      }
      const item = caseById.get(result.caseId);
      const verification = verifyBenchmarkResponse(item, result.response);
      caseReports.push({ caseId: result.caseId, category: item.category, ...verification });
    }
    const categoryScores = Object.fromEntries(REQUIRED_CATEGORIES.map((category) => {
      const rows = caseReports.filter((row) => row.category === category);
      const passed = rows.filter((row) => row.passed).length;
      return [category, { passed, total: rows.length, scorePercent: rows.length ? Number((passed / rows.length * 100).toFixed(1)) : null }];
    }));
    const passedCount = caseReports.filter((row) => row.passed).length;
    const totalTokens = model.results.every((row) => Number.isFinite(row.inputTokens) && Number.isFinite(row.outputTokens))
      ? model.results.reduce((sum, row) => sum + row.inputTokens + row.outputTokens, 0)
      : null;
    const latencies = model.results.map((row) => row.latencyMs).filter(Number.isFinite);
    reports.push({
      modelId,
      modelVersion,
      runId,
      suiteId: suite.suiteId,
      suiteVersion: suite.version,
      evaluatedAt: now.toISOString(),
      completedCases: caseReports.length,
      totalCases: suite.cases.length,
      complete: caseReports.length === suite.cases.length,
      passedCases: passedCount,
      overallScorePercent: Number((passedCount / caseReports.length * 100).toFixed(1)),
      categoryScores,
      averageLatencyMs: latencies.length ? Number((latencies.reduce((sum, value) => sum + value, 0) / latencies.length).toFixed(1)) : null,
      totalTokens,
      caseResults: caseReports,
    });
  }
  return {
    schemaVersion: 1,
    suiteId: suite.suiteId,
    suiteVersion: suite.version,
    runId: String(submission.runId ?? reports[0].runId),
    generatedAt: now.toISOString(),
    method: "Deterministic string/regex checks against synthetic reference cases; not a broad capability certification.",
    models: reports,
  };
}

function scoreDelta(current, previous) {
  return {
    overallScorePercentagePoints: Number((current.overallScorePercent - previous.overallScorePercent).toFixed(1)),
    categories: Object.fromEntries(REQUIRED_CATEGORIES.map((category) => {
      const currentScore = current.categoryScores[category].scorePercent;
      const previousScore = previous.categoryScores[category].scorePercent;
      return [category, currentScore === null || previousScore === null
        ? null
        : Number((currentScore - previousScore).toFixed(1))];
    })),
  };
}

export function compareBenchmarkReports(current, history = []) {
  const comparisons = [];
  const completeCurrent = current.models.filter((model) => model.complete);
  for (let leftIndex = 0; leftIndex < completeCurrent.length; leftIndex++) {
    for (let rightIndex = leftIndex + 1; rightIndex < completeCurrent.length; rightIndex++) {
      const left = completeCurrent[leftIndex];
      const right = completeCurrent[rightIndex];
      comparisons.push({
        kind: "same_run_models",
        baseline: { modelId: left.modelId, modelVersion: left.modelVersion, runId: left.runId },
        candidate: { modelId: right.modelId, modelVersion: right.modelVersion, runId: right.runId },
        delta: scoreDelta(right, left),
      });
    }
  }
  const oldRuns = history.flatMap((report) => report?.models ?? [])
    .filter((model) => model.complete && model.suiteId === current.suiteId && model.suiteVersion === current.suiteVersion);
  for (const candidate of completeCurrent) {
    const previous = oldRuns
      .filter((model) => model.modelId === candidate.modelId && model.runId !== candidate.runId)
      .sort((a, b) => String(b.evaluatedAt ?? "").localeCompare(String(a.evaluatedAt ?? "")))[0];
    if (!previous) continue;
    comparisons.push({
      kind: "historical_same_model",
      baseline: { modelId: previous.modelId, modelVersion: previous.modelVersion, runId: previous.runId },
      candidate: { modelId: candidate.modelId, modelVersion: candidate.modelVersion, runId: candidate.runId },
      delta: scoreDelta(candidate, previous),
    });
  }
  return comparisons;
}

export const BLOUDIA_BENCHMARK_CATEGORIES = REQUIRED_CATEGORIES;
