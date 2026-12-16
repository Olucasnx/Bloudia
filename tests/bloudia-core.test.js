import test from "node:test";
import assert from "node:assert/strict";

import {
  approveFallback,
  buildMemoryContext,
  createMemoryRecord,
  proposeFallback,
  selectModel,
} from "../supabase/functions/_shared/bloudia-core.js";

const models = [
  { id: "fast-low", provider: "provider-a", tasks: ["general"], qualityScore: 70, latencyMs: 100, costPer1kTokens: 0.1 },
  { id: "reasoning-high", provider: "provider-b", tasks: ["general", "coding"], qualityScore: 95, latencyMs: 900, costPer1kTokens: 1.2 },
  { id: "coding-specialist", provider: "provider-c", tasks: ["coding"], qualityScore: 95, taskFitScore: 10, latencyMs: 500, costPer1kTokens: 0.8 },
];

test("quality is the primary routing criterion", () => {
  assert.equal(selectModel({ task: "general", models }).id, "reasoning-high");
});

test("task fit breaks equal-quality ties", () => {
  assert.equal(selectModel({ task: "coding", models }).id, "coding-specialist");
});

test("unavailable and excluded models are not selected", () => {
  assert.equal(
    selectModel({ task: "general", models, exclude: ["reasoning-high"] }).id,
    "fast-low",
  );
  assert.equal(
    selectModel({ task: "general", models: models.map((m) => ({ ...m, available: false })) }),
    null,
  );
});

test("provider failure creates a confirmation proposal, not an automatic switch", () => {
  const proposal = proposeFallback({
    task: "general",
    primaryModelId: "reasoning-high",
    failedProvider: "provider-b",
    models,
  });
  assert.equal(proposal.status, "confirmation_required");
  assert.equal(proposal.alternative.modelId, "fast-low");
  assert.equal(approveFallback(proposal, "fast-low").approved, true);
  assert.equal(approveFallback(proposal, "coding-specialist").approved, false);
});

test("fallback is unavailable when no alternative exists", () => {
  const proposal = proposeFallback({
    task: "general",
    primaryModelId: "reasoning-high",
    models: [models[1]],
  });
  assert.equal(proposal.status, "unavailable");
});

test("persistent memory requires explicit consent and an allowed category", () => {
  assert.equal(createMemoryRecord({
    userId: "user-1",
    content: "Prefers concise explanations",
    category: "preference",
  }), null);

  const memory = createMemoryRecord({
    userId: "user-1",
    content: "  Prefers   concise explanations  ",
    category: "preference",
    consent: true,
  });
  assert.equal(memory.content, "Prefers concise explanations");
  assert.equal(memory.consented, true);
});

test("credentials are rejected from persistent memory", () => {
  assert.equal(createMemoryRecord({
    userId: "user-1",
    content: "API key: abcdefghijklmnop",
    category: "workflow",
    consent: true,
  }), null);
});

test("memory context is user-scoped, consented, active and bounded", () => {
  const records = [
    { user_id: "user-1", content: "One", category: "preference", consented: true, status: "active" },
    { user_id: "user-2", content: "Other user", category: "project", consented: true, status: "active" },
    { user_id: "user-1", content: "Not consented", category: "project", consented: false, status: "active" },
    { user_id: "user-1", content: "Deleted", category: "project", consented: true, status: "deleted" },
    { user_id: "user-1", content: "Second", category: "project", consented: true, status: "active" },
  ];
  assert.deepEqual(buildMemoryContext(records, "user-1", 7), [
    { category: "preference", content: "One" },
    { category: "project", content: "Secon" },
  ]);
});
