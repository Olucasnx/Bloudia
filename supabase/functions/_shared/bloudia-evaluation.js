/**
 * Reproducible, provider-agnostic evaluation helpers for Bloudia Core.
 * Scores are supplied by blinded human reviewers; runtime metrics are measured.
 */

const clampRating = (value, field, caseId) => {
  if (!Number.isFinite(value) || value < 1 || value > 5) {
    throw new Error(`Invalid ${field} for ${caseId}: expected a number from 1 to 5.`);
  }
  return value;
};

export function evaluateModelResults({ cases = [], results = [] } = {}) {
  if (!Array.isArray(cases) || cases.length === 0) {
    throw new Error("Evaluation cases must be a non-empty array.");
  }
  if (!Array.isArray(results) || results.length === 0) {
    throw new Error("Evaluation results must be a non-empty array.");
  }

  const caseById = new Map(cases.map((item) => [item.id, item]));
  if (caseById.size !== cases.length || cases.some((item) => !item?.id)) {
    throw new Error("Evaluation case IDs must be present and unique.");
  }

  const seen = new Set();
  const grouped = new Map();
  for (const result of results) {
    const caseId = result?.caseId;
    const modelId = result?.modelId;
    if (!caseById.has(caseId)) throw new Error(`Unknown evaluation case: ${caseId}`);
    if (typeof modelId !== "string" || !modelId.trim()) throw new Error("Each result needs a modelId.");
    const runId = String(result.runId ?? "1");
    const key = `${modelId}::${caseId}::${runId}`;
    if (seen.has(key)) throw new Error(`Duplicate result: ${key}`);
    seen.add(key);

    const quality = clampRating(result.quality, "quality", caseId);
    const taskFit = clampRating(result.taskFit, "taskFit", caseId);
    if (!Number.isFinite(result.latencyMs) || result.latencyMs < 0) {
      throw new Error(`Invalid latencyMs for ${caseId}.`);
    }
    const inputTokens = result.inputTokens ?? null;
    const outputTokens = result.outputTokens ?? null;
    const costUsd = result.costUsd ?? null;
    if ([inputTokens, outputTokens].some((n) => n !== null && (!Number.isFinite(n) || n < 0)) ||
      (costUsd !== null && (!Number.isFinite(costUsd) || costUsd < 0))) {
      throw new Error(`Invalid token or cost metrics for ${caseId}.`);
    }

    if (!grouped.has(modelId)) grouped.set(modelId, []);
    grouped.get(modelId).push({
      caseId, runId, task: caseById.get(caseId).task, quality, taskFit,
      latencyMs: result.latencyMs, inputTokens, outputTokens, costUsd,
    });
  }

  const expectedIds = new Set(cases.map((item) => item.id));
  const models = [...grouped.entries()].map(([modelId, rows]) => {
    const missing = [...expectedIds].filter((id) => !rows.some((row) => row.caseId === id));
    if (missing.length) {
      throw new Error(`Model ${modelId} is missing cases: ${missing.join(", ")}`);
    }
    const avg = (field) => rows.reduce((sum, row) => sum + row[field], 0) / rows.length;
    const tokenMetricsComplete = rows.every((row) => row.inputTokens !== null && row.outputTokens !== null);
    const totalTokens = tokenMetricsComplete
      ? rows.reduce((sum, row) => sum + row.inputTokens + row.outputTokens, 0)
      : null;
    const costRows = rows.filter((row) => row.costUsd !== null);
    const totalCostUsd = costRows.length === rows.length
      ? rows.reduce((sum, row) => sum + row.costUsd, 0)
      : null;
    return {
      modelId,
      sampleCount: rows.length,
      qualityScore: Number((avg("quality") * 20).toFixed(2)),
      taskFitScore: Number((avg("taskFit") * 20).toFixed(2)),
      averageLatencyMs: Number(avg("latencyMs").toFixed(1)),
      totalTokens,
      totalCostUsd: totalCostUsd === null ? null : Number(totalCostUsd.toFixed(6)),
      costPer1kTokens: totalTokens !== null && totalTokens > 0 && totalCostUsd !== null
        ? Number((totalCostUsd / totalTokens * 1000).toFixed(6))
        : null,
      byTask: Object.fromEntries([...new Set(rows.map((row) => row.task))].map((task) => {
        const taskRows = rows.filter((row) => row.task === task);
        return [task, {
          sampleCount: taskRows.length,
          qualityScore: Number((taskRows.reduce((sum, row) => sum + row.quality, 0) / taskRows.length * 20).toFixed(2)),
          taskFitScore: Number((taskRows.reduce((sum, row) => sum + row.taskFit, 0) / taskRows.length * 20).toFixed(2)),
        }];
      })),
    };
  });

  // Quality is primary. Task fit, latency and cost only break exact quality ties.
  models.sort((a, b) =>
    b.qualityScore - a.qualityScore ||
    b.taskFitScore - a.taskFitScore ||
    a.averageLatencyMs - b.averageLatencyMs ||
    ((a.costPer1kTokens === null || b.costPer1kTokens === null)
      ? 0
      : a.costPer1kTokens - b.costPer1kTokens)
  );

  return {
    version: 1,
    caseCount: cases.length,
    modelCount: models.length,
    policy: "quality-first; task-fit, latency and cost are tie-breakers",
    models,
    recommendedModelId: models[0]?.modelId ?? null,
    generatedAt: new Date().toISOString(),
    note: "Human ratings are subjective; use blinded reviewers and repeat runs before changing production routing weights.",
  };
}
