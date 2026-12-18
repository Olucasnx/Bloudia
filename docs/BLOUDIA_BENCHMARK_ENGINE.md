# Bloudia deterministic benchmark engine

## Scope and safety

`evaluation/bloudia-benchmark-v1.json` contains one short, synthetic case for each requested category: Reasoning, Mathematics, Coding, Knowledge, Instruction Following, Portuguese, Context Understanding, Factuality, Reliability and Tool Use. Every case has a visible reference and a deterministic string/regular-expression verifier. The Tool Use case supplies a fixed mock tool result; it does **not** call a real tool.

Run the offline verifier with an existing response submission:

```sh
npm run benchmark:verify -- path/to/submission.json
# Optional output locations:
npm run benchmark:verify -- path/to/submission.json --report /tmp/report.json --history /tmp/history.json
```

The verifier makes no provider calls and cannot incur inference charges. It checks completeness, scores each category and the total, retains safe pass/fail check IDs (not response text), calculates pairwise model comparisons for a shared run, and compares a model/version to its prior complete run in the same suite version. The default report and history are written under ignored `evaluation/output/`.

Submission format:

```json
{
  "runId": "unique-run-id",
  "models": [
    {
      "modelId": "provider/model",
      "modelVersion": "version-or-checkpoint-id",
      "results": [
        { "caseId": "mathematics-01", "response": "906", "latencyMs": 420, "inputTokens": 20, "outputTokens": 2 }
      ]
    }
  ]
}
```

`results` may be partial for diagnostic use, but the CLI exits nonzero when any model is missing cases. Metrics are optional, validated when present, and token totals remain unknown unless every response has usage counts. Use a fresh unique run ID for each execution; the history rejects duplicate suite/run IDs. The current engine does not fetch model outputs, rate subjective human preference, verify provider health, or promote production routing.

## Interpretation limits

This is a deterministic smoke/regression suite, not an established leaderboard or certification. It has only one case per category, exact/keyword rules can produce false positives/negatives, the factuality/reliability prompts test only explicit uncertainty on supplied facts, and the tool case tests use of an included result rather than actual tool execution. Never report category percentages as broad model capability without expanding the dataset, independent review and repeat runs. No model responses or scores are included in this repository; do not treat the reference strings as measured results.

The separate `scripts/run-bloudia-benchmark.js` contacts configured providers and may incur charges. It is intentionally not invoked by this offline engine or by the tests; use it only with explicit approval, current credentials/quotas and reviewed costs. The existing blinded human-evaluation path (`npm run evaluate:models`) remains separate.
