# Bloudia API v1 — foundation and contract

## Product direction

Bloudia exposes its own developer API. It is operated by Bloudia and routes requests through the existing Bloudia Core. OpenAI compatibility describes the HTTP contract and request/response schema only; Bloudia does not depend on OpenAI infrastructure or credentials.

The public API must not expose internal provider identities. Clients select the stable model alias `bloudia`; provider selection remains an internal Core decision.

## v1 contract

- Base URL: `https://api.bloudia.com/v1` (reserved target; do not publish DNS or claim availability until configured).
- Authentication: `Authorization: Bearer bld_live_...`.
- `POST /chat/completions`: OpenAI Chat Completions-compatible request and response shape.
- `GET /models`: expose only Bloudia-owned public model aliases and capabilities.
- Streaming: Server-Sent Events using OpenAI-compatible `data: {json}\n\n` frames and `data: [DONE]`.
- Initial model alias: `bloudia`; no provider IDs in public responses or error messages.
- Errors: stable JSON envelope with HTTP status and machine-readable error code.
- Request IDs: return `x-request-id` for support and usage correlation.

## Developer key lifecycle

1. An authenticated Bloudia user creates a key in the developer dashboard.
2. The server generates a cryptographically random secret with the `bld_live_` prefix.
3. Only the SHA-256 digest, short display prefix, owner, label, limits and lifecycle timestamps are stored.
4. The raw key is returned once and cannot be recovered later.
5. The owner can revoke a key; revoked and expired keys must fail authentication.
6. Keys are never placed in browser storage for application features, logs, analytics, or source control.

The database foundation is `bloudia_api_keys`. The validation RPC accepts only a digest, updates last-used time, and is executable only by `service_role`. RLS is enabled and there are intentionally no end-user table policies.

## Usage and limits

`bloudia_api_usage` stores request metadata only: owner/key IDs, request ID, endpoint, status, token counts and latency. It must never store prompts, completions, raw API keys, or provider credentials.

Rate limits are enforced server-side per key with atomic database coordination before provider execution. The migration's default of 30 requests/minute is an initial configurable ceiling, not a published service-level promise. Token quotas, billing, plan entitlements and abuse controls must be decided before public launch.

## Architecture

`Developer client → Bloudia API Gateway → API-key validation + limits → Bloudia Core → internal provider adapters`

The gateway is a separate public authentication surface. Existing app JWT routes remain unchanged. API-key requests must not be forwarded as if they were Supabase user JWTs. The API adapter should invoke a shared, server-only Core execution interface after deriving the owner from the validated API key.

## Release stages

1. **Foundation (this change):** private key/usage schema, validation RPC, security tests and this contract.
2. **Gateway:** `/v1/models`, `/v1/chat/completions`, OpenAI-compatible JSON and SSE.
3. **Key management UI:** create-once display, list metadata, revoke.
4. **Usage controls:** atomic per-key rate limiting, quotas, usage dashboard and abuse protection.
5. **Documentation and launch:** SDK examples, API reference, terms, support and operational monitoring.

## Launch gate

This foundation does not enable public API traffic. Do not apply the migration to production, deploy a public endpoint, publish the reserved domain, or announce availability until the gateway, key lifecycle, rate limiting, tests and operational safeguards are complete.


## Implementation status — gateway milestone

The first gateway implementation is present on the feature branch:

- `POST /v1/chat/completions` accepts non-streaming Chat Completions requests with the public model alias `bloudia`.
- The current request subset supports `model`, `messages`, and `temperature`; `stream: true` and `max_tokens` return explicit unsupported-parameter errors rather than being silently ignored.
- API keys are validated by SHA-256 digest through the server-only validation RPC.
- The gateway passes the authenticated owner to the existing provider-chat/Core adapter using a short-lived HMAC-signed internal context. The service-role credential and provider credentials remain server-side.
- Public responses normalize the model to `bloudia` and do not return provider identity.
- The Core adapter continues to require Supabase JWT verification; only the public gateway route has `verify_jwt = false`.

Not implemented in this milestone: streaming responses, `GET /v1/models`, developer key creation/revocation endpoints, usage event writes, token quotas, billing, and dashboard UI. Atomic per-minute request limiting is now implemented through a server-only RPC and is enforced before Core execution. The endpoint must not be deployed or announced as generally available until those controls and integration tests are complete.


## Developer key management

The authenticated Edge Function `bloudia-api-keys` provides owner-scoped `GET` (list metadata), `POST` (create a key and reveal its secret once), and `DELETE?id=<uuid>` (revoke). Raw keys are generated with cryptographic randomness and never stored; only SHA-256 digests and a short display prefix are persisted. The route requires a verified Bloudia session JWT. A dashboard UI is still pending.
