# Remote GPU run architecture (not yet provisioned)

## State

`remote-run.example.json` is a non-runnable, vendor-neutral configuration template. It intentionally has `enabled: false`, unset provider/model/dataset/price fields and all promotion gates closed. It is not a launch command or a claim that GPU capacity, cloud credits, data or a checkpoint are available. No remote provider was selected, no GPU resource was started, and no training was run.

The existing local dataset validator/splitter is lightweight preparation only. Training must not run on the approximately 4 GB local environment, in Supabase Edge Functions, or in the Vercel request path.

## Proposed run lifecycle

1. **Request:** a human chooses a compatible base checkpoint and records immutable revision, license review, intended use and source.
2. **Data approval:** use only authorized, minimized, deduplicated examples; validate the dataset, freezes split groups and manifest hash, and confirms rights/PII review. No private user data without explicit authorization and a documented legal/retention basis.
3. **Cost and capacity preflight:** select the remote GPU provider, region, instance, image digest and storage class; estimate total cost including startup, storage, transfer and evaluation; require an explicit budget ceiling and operator approval. Do not provision if price/capacity/approval is missing.
4. **Isolated job:** run a pinned container and lockfile, least-privilege read access to the immutable dataset, restricted network egress, fixed seed and declared training configuration. Send logs/metrics only to approved storage; never place credentials in the dataset or Git.
5. **Artifact registration:** upload a candidate checkpoint to approved object storage; compute SHA-256; attach source checkpoint, base revision, license, dataset/run IDs, code/image digest, hyperparameters and metrics to `bloudia_training_runs` and `bloudia_model_versions`. PostgreSQL stores metadata and URIs, not weights.
6. **Evaluation and approval:** compare against a frozen baseline/holdout and run the benchmark/reliability gates. A separate authorized reviewer decides promotion; no training job promotes a version automatically.
7. **Retention/rollback:** define artifact/log retention and deletion before launch; keep previous stable deployment available for rollback.

## Required pre-launch decisions

- Approved GPU vendor/account, region, project and budget cap.
- Base checkpoint, exact revision, commercial license suitability and tokenizer/runtime compatibility.
- Dataset provenance/consent, PII review, frozen split/hash and deletion plan.
- Pinned container digest, dependency lock, expected VRAM/RAM/storage, seed and hyperparameters.
- Secure object-storage URI/access policy, retention window, evaluation budget and independent approver.

Until those fields are filled and gates reviewed, keep `enabled: false`; do not execute paid infrastructure or training. None of the template values are measured hardware requirements.
