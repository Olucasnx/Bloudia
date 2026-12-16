# Bloudia API v1 — foundation and contract

## Product direction

Bloudia exposes its own developer API, operated by Bloudia and routed through Bloudia Core. OpenAI compatibility describes the HTTP contract and request/response schema only; Bloudia does not depend on OpenAI infrastructure or credentials.

The public API never exposes internal provider identities. Clients select the stable model alias `bloudia`; provider selection remains an internal Core decision.

## Current endpoints

An OpenAPI 3.1 contract is maintained at [`docs/openapi/bloudia-api-v1.yaml`](./openapi/bloudia-api-v1.yaml) for editor import, client generation and contract review.

- `GET /v1/models`: returns the public Bloudia model catalogue. Requires a Bloudia API key.
- `POST /v1/chat/completions`: accepts the supported Chat Completions subset, including Server-Sent Events when `stream: true` is set.
- Authenticated Bloudia dashboard endpoint `bloudia-api-keys?view=usage`: returns the user's latest usage events and a 30-day summary.
- Authenticated Bloudia dashboard endpoint `bloudia-api-keys`: creates, lists and revokes developer keys.

## Authentication and key lifecycle

Use `Authorization: Bearer bld_live_...`. Keys are generated with cryptographic randomness. Only the SHA-256 digest, short display prefix, owner, label, limits and lifecycle timestamps are stored. The raw key is returned once and cannot be recovered. Key-management endpoints require a verified Bloudia session JWT and are owner-scoped.

## Chat request support

The current request subset supports `model`, `messages`, `temperature`, `max_tokens` or `max_completion_tokens`, and `stream`. The only public model alias is `bloudia`. The two output-limit aliases are mutually exclusive and accept integers from 1 to 16384. When a strict output limit is requested, routing is restricted to NVIDIA or Groq; Gemini is skipped because this configured Gemini endpoint does not document a compatible output-cap field. If no compatible provider is configured or available, the request fails rather than silently ignoring the limit. `stream: true` is supported with OpenAI-style SSE chunks. Responses normalize the model to `bloudia`; provider identity is not returned. The gateway preserves normalized provider completion reasons (`stop`, `length`, or `content_filter`) in both streamed and non-streamed responses.

## Usage, token accounting and limits

Each authenticated chat request that reaches rate-limit or Core execution is recorded with API key, owner, request ID, HTTP status, timestamp and latency. Prompts, completions, raw API keys and provider credentials are never stored in usage records.

The provider adapter requests authoritative usage metadata with `stream_options.include_usage`, validates provider-reported prompt/completion/total token counts, and forwards them through a private Core-only SSE event. The public gateway persists prompt, completion and total counts in separate columns, preserving the provider's total (which may include reasoning tokens) and deriving it from prompt plus completion only when the provider omits the total; non-streaming responses include the OpenAI-style `usage` object when available, and streaming responses include the final empty-choices usage chunk only when the caller sets `stream_options.include_usage: true`. Token fields remain nullable: missing final usage (for example, after cancellation or unsupported provider metadata) is not fabricated or presented as zero. The dashboard usage summary reports measured token totals separately from the number of requests with measured counts.

Per-key request rate limiting is atomic and enforced server-side before Core execution. The current default is 30 requests per minute. This is an initial technical ceiling, not a published service-level promise. Token quotas, billing and plan entitlements remain disabled until authoritative token accounting and product limits are implemented.

## Architecture and security

`Developer client → Bloudia API Gateway → API-key validation + rate limits → Bloudia Core → internal provider adapters`

The gateway derives the owner from the validated API-key digest and passes only a short-lived HMAC-signed internal context to the existing authenticated Core adapter. Service-role and provider credentials remain server-side. Usage queries are scoped by the authenticated owner. RLS remains enabled and API tables are not directly accessible to browser clients.

## Developer dashboard

The Settings → API panel now provides one-time key creation, key listing and revocation, plus a 30-day usage summary and recent request activity. The raw key is held only in the open settings view and is cleared when that view closes. This UI is present on the feature branch and is not available in production yet.

## Not ready for public launch

This feature branch does not enable public API traffic.

Streaming responses and provider-reported token capture are implemented on this feature branch, but live validation against each configured provider, token quotas, billing, plan entitlements, SDK packages, operational monitoring and a configured public API domain are not complete. Do not deploy or announce general availability until these controls, integration tests and operational safeguards are complete.
