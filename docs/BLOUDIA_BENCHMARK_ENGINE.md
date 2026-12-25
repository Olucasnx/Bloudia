# Bloudia deterministic benchmark engine

## Scope and safety

`evaluation/bloudia-benchmark-v1.json` contains 30 synthetic cases: three per requested category (Reasoning, Mathematics, Coding, Knowledge, Instruction Following, Portuguese, Context Understanding, Factuality, Reliability and Tool Use). Each category includes standard and hard/adversarial cases, visible references, and deterministic string/regular-expression verifiers. The Tool Use cases use fixed mock tool results; they do **not** call real tools.

Run the offline verifier with an existing response submission:

```sh
npm run benchmark:verify -- path/to/submission.json
# Optional output locations:
npm run benchmark:verify -- path/to/submission.json --report /tmp/report.json --history /tmp/history.json
```

The verifier makes no provider calls and cannot incur inference charges. It checks completeness, scores by category and difficulty, stores a SHA-256 fingerprint of the suite and generation-configuration metadata, retains safe pass/fail check IDs (not response text), calculates pairwise model comparisons for a shared run, and compares a model/version to its prior complete run against the exact same suite hash. Reports require an explicit `resultOrigin`: `synthetic_fixture` for test fixtures or `provider_observed_unverified` for operator-declared provider outputs. The local tool cannot independently attest provider origin, so it never labels outputs as verified real. Histories keep these origins separate. The default report and history are written under ignored `evaluation/output/`.

Submission format:

```json
{
  "runId": "unique-run-id",
  "resultOrigin": "provider_observed_unverified",
  "models": [
    {
      "modelId": "provider/model",
      "modelVersion": "version-or-checkpoint-id",
      "executionConfig": {
        "temperature": 0.2,
        "topP": 1,
        "maxOutputTokens": 2048,
        "seed": null,
        "systemPromptSha256": null,
        "providerApiVersion": "record-version-or-unknown",
        "runnerCommit": "git-commit-or-runner-version"
      },
      "results": [
        { "caseId": "mathematics-01", "response": "906", "latencyMs": 420, "inputTokens": 20, "outputTokens": 2 }
      ]
    }
  ]
}
```

`results` may be partial for diagnostic use, but the CLI exits nonzero when any model is missing cases. Metrics are optional, validated when present, and token totals remain unknown unless every response has usage counts. Use a fresh unique run ID for each execution; the history rejects duplicate suite/run IDs. The current engine does not fetch model outputs, rate subjective human preference, verify provider health, or promote production routing.

## Interpretation limits

This is a deterministic smoke/regression suite, not an established leaderboard or certification. Three cases per category remain a very small sample; exact/keyword rules can produce false positives/negatives, the factuality/reliability prompts test only explicit uncertainty on supplied facts, and tool cases test use of included results rather than actual tool execution. Never report category percentages as broad model capability without expanding the dataset, independent review and repeat runs. No model responses or scores are included in this repository; do not treat the reference strings as measured results.

The separate `scripts/run-bloudia-benchmark.js` contacts configured providers and may incur charges. It is intentionally not invoked by this offline engine or by the tests; use it only with explicit approval, current credentials/quotas and reviewed costs. The existing blinded human-evaluation path (`npm run evaluate:models`) remains separate.
