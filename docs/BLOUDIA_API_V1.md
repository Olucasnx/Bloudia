# Bloudia API v1 — foundation and contract

## Product direction

Bloudia exposes its own developer API, operated by Bloudia and routed through Bloudia Core. OpenAI compatibility describes the HTTP contract and request/response schema only; Bloudia does not depend on OpenAI infrastructure or credentials.

The public API never exposes internal provider identities. Clients select the stable model alias `bloudia`; provider selection remains an internal Core decision.

## Current endpoints

An OpenAPI 3.1 contract is maintained at [`docs/openapi/bloudia-api-v1.yaml`](./openapi/bloudia-api-v1.yaml) for editor import, client generation and contract review.

- `GET /models`: returns the public Bloudia model catalogue. Requires a Bloudia API key.
- `POST /chat/completions`: accepts the supported Chat Completions subset, including Server-Sent Events when `stream: true` is set.
- Authenticated Bloudia dashboard endpoint `bloudia-api-keys?view=usage`: returns the user's latest usage events and a 30-day summary.
- Authenticated Bloudia dashboard endpoint `bloudia-api-keys`: creates, lists and revokes developer keys.

The API base URL follows the Supabase Edge Function URL pattern:

```text
https://YOUR_SUPABASE_PROJECT_REF.supabase.co/functions/v1/bloudia-api-v1/v1
```

Append `/chat/completions` or `/models` to that base URL. The public API domain can be introduced later without changing the request contract.

## Authentication and key lifecycle

Use `Authorization: Bearer bld_live_...`. Keys are generated with cryptographic randomness. Only the SHA-256 digest, short display prefix, owner, label, limits and lifecycle timestamps are stored. The raw key is returned once and cannot be recovered. Key-management endpoints require a verified Bloudia session JWT and are owner-scoped.

Keep the API key on a trusted server. Do not embed it in browser JavaScript, mobile app bundles, public repositories or client-side environment variables.

## Quick start

The examples below describe the intended client contract. They become usable only after this feature branch is deployed and the required database migrations and Edge Functions are enabled.

### cURL

```bash
curl "$BLOUDIA_BASE_URL/chat/completions" \
  -H "Authorization: Bearer $BLOUDIA_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "model": "bloudia",
    "messages": [
      {"role": "user", "content": "Olá! Explique o que é uma API."}
    ]
  }'
```

### JavaScript — OpenAI SDK

```js
import OpenAI from "openai";

const client = new OpenAI({
  apiKey: process.env.BLOUDIA_API_KEY,
  baseURL: process.env.BLOUDIA_BASE_URL,
});

const completion = await client.chat.completions.create({
  model: "bloudia",
  messages: [{ role: "user", content: "Olá, Bloudia!" }],
});

console.log(completion.choices[0]?.message?.content);
```

### Python — OpenAI SDK

```python
import os
from openai import OpenAI

client = OpenAI(
    api_key=os.environ["BLOUDIA_API_KEY"],
    base_url=os.environ["BLOUDIA_BASE_URL"],
)

completion = client.chat.completions.create(
    model="bloudia",
    messages=[{"role": "user", "content": "Olá, Bloudia!"}],
)

print(completion.choices[0].message.content)
```

For these SDK examples, set `BLOUDIA_BASE_URL` to the API base URL above. Use the SDK only from a trusted backend; never ship the secret key to an end-user device.

## Chat request support

The current request subset supports `model`, `messages`, `temperature`, `max_tokens` or `max_completion_tokens`, and `stream`. The only public model alias is `bloudia`; the separate internal catalog of implemented upstream adapters is documented in [`BLOUDIA_MODEL_REGISTRY.md`](./BLOUDIA_MODEL_REGISTRY.md). The two output-limit aliases are mutually exclusive and accept integers from 1 to 16384. When a strict output limit is requested, routing is restricted to NVIDIA or Groq; Gemini is skipped because this configured Gemini endpoint does not document a compatible output-cap field. If no compatible provider is configured or available, the request fails rather than silently ignoring the limit. `stream: true` is supported with OpenAI-style SSE chunks. Responses normalize the model to `bloudia`; provider identity is not returned. The gateway preserves normalized provider completion reasons (`stop`, `length`, or `content_filter`) in both streamed and non-streamed responses.

The supported message roles are `system`, `user` and `assistant`, with text content. Tool calls, image/audio inputs, JSON mode, logprobs, multiple candidates, and other advanced OpenAI parameters are not part of this v1 subset and should not be assumed to work.

The provider adapter aborts requests that fail to return headers within 15 seconds and emits a sanitized SSE error/cancels the upstream if the stream becomes idle for 30 seconds. These limits are covered by mocked timeout tests; no live upstream timeout/availability test has been performed in this step.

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
