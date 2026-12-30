# Claude usage quotas (ETAPA 16)

Claude usage remains fail-closed unless the server can obtain an official input token count and load the enabled per-user usage policy. The Edge Function calls Anthropic `POST https://api.anthropic.com/v1/messages/count_tokens` with the configured model, normalized system instruction, and user/assistant messages before creating the quota reservation; no heuristic or browser-supplied token estimate is used. A timeout, invalid response, missing server-side `CLAUDE_API_KEY`, or unavailable policy blocks the generation. The real Anthropic key is never returned to the browser. Arena AI is independent of this Claude-specific policy and remains available through its existing integration.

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

The Edge Function authenticates the caller first and uses the resulting user ID (never a client-supplied identity or quota). It requests the upstream token count from Anthropic before reserving; the count request has a 12-second timeout and follows request cancellation. It sends only `model`, normalized `system`, and user/assistant `messages` to the fixed Anthropic count endpoint, and rejects absent, malformed, non-integer, zero, or implausibly large counts. The quota reservation then uses that trusted count and the policy's server-side output cap. The SQL reservation implementation remains fail-closed: per-user row locks serialize reservations; request IDs are unique per user; settlement is idempotent; failed/uncertain attempts retain the reservation charge; and reported usage above a reservation is charged upward.

Claude's migration still inserts a disabled policy with unset limits. This checkout does not apply migrations to a remote project, approve a budget, configure secrets, or make a real Anthropic request. On a dedicated Development/Preview Supabase project, an administrator must review/apply the quota migration, approve and set every required policy limit, then add `CLAUDE_API_KEY`, `CLAUDE_API_ENABLED=true`, `CLAUDE_MODEL_ID` (defaults to `claude-sonnet-4-5`), and `CLAUDE_MODEL_NAME` (defaults to `Claude Sonnet 4.5`) as Edge Function Secrets and redeploy `bloudia-provider-chat`. Do not set these in browser or Vercel runtime variables; the Vercel route relays authenticated requests to the corresponding Supabase function.

## Verification boundary

`tests/claude-usage-quota.test.js` applies the migration only to ephemeral PGlite databases and covers disabled defaults, per-user isolation, reservations, concurrency, duplicate IDs, failed/uncertain calls, overruns, expiry, and authenticated-role access denial. This is not evidence of a migration applied to a live Supabase project or a real-provider call; neither was performed.
