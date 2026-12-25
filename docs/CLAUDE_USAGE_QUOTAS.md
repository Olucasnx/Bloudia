# Claude usage quotas (ETAPA 16)

Claude is intentionally fail-closed and remains unavailable while this repository has no model-compatible tokenizer or verified strict input-token upper bound. `TRUSTED_CLAUDE_TOKEN_ESTIMATOR_AVAILABLE` is `false`; an API key, `CLAUDE_API_ENABLED=true`, and an enabled database policy cannot override that code gate. Re-enabling requires implementing and auditing a trusted server-side token counter first, then explicitly configuring a policy and key. Arena AI is independent of this policy and remains available through its existing integration.

## Local migration

`supabase/migrations/20261218170000_bloudia_claude_usage_quotas.sql` creates the policy, per-user accounting, reservation records, and service-role-only atomic reserve/settle RPCs. It inserts Claude as disabled and leaves every limit unset. The migration has only been exercised in isolated PGlite tests; it has **not** been applied to Supabase. Do not enable Claude by changing client input or browser configuration.

## Administrative configuration

After an administrator has reviewed and approved actual operating limits for the target environment, configure the single `provider_id = 'claude'` row using a trusted administrative channel (for example, the Supabase SQL editor with an appropriately privileged administrator). Set all of the following before setting `enabled = true`:

| Column | Meaning |
| --- | --- |
| `window_seconds` | Per-user accounting window in seconds |
| `max_requests_per_window` | Maximum attempts per user per window; failed attempts count |
| `max_tokens_per_window` | Maximum reserved/charged input plus output tokens per user per window |
| `max_concurrent_requests` | Maximum simultaneous unexpired reservations per user |
| `max_output_tokens_per_request` | Server-side output reservation cap, from 1 through 16,384 |
| `reservation_lease_seconds` | Lifetime of an in-flight reservation before it is conservatively charged as abandoned |

Choose values through an explicit administrative decision; this repository does not prescribe limits or monetary prices. The schema rejects enabled policies with missing or non-positive limits. Leave the row disabled if any value is not yet approved. Keep the Anthropic key in server-side secrets only.

The Edge Function authenticates the caller first and uses the resulting user ID (never a client-supplied identity or quota). It currently refuses to create a Claude policy or reserve against input tokens because UTF-8 byte counts are not a model tokenizer and do not prove an upper bound. No Anthropic token-count request is made. The SQL reservation implementation remains fail-closed and testable in isolation: per-user row locks serialize reservations; request IDs are unique per user; settlement is idempotent; failed/uncertain attempts retain the reservation charge; and reported usage above a reservation is charged upward. Claude cannot proceed until a trusted server-side estimator is implemented and reviewed.

## Verification boundary

`tests/claude-usage-quota.test.js` applies the migration only to ephemeral PGlite databases and covers disabled defaults, per-user isolation, reservations, concurrency, duplicate IDs, failed/uncertain calls, overruns, expiry, and authenticated-role access denial. This is not evidence of a migration applied to a live Supabase project or a real-provider call; neither was performed.
