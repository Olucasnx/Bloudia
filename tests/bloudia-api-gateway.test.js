import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const gateway = readFileSync(new URL("../supabase/functions/bloudia-api-v1/index.ts", import.meta.url), "utf8");
const keys = readFileSync(new URL("../supabase/functions/bloudia-api-keys/index.ts", import.meta.url), "utf8");
const provider = readFileSync(new URL("../supabase/functions/bloudia-provider-chat/index.ts", import.meta.url), "utf8");
const config = readFileSync(new URL("../supabase/config.toml", import.meta.url), "utf8");

test("gateway validates hashed keys and exposes only the Bloudia model alias", () => {
  assert.ok(gateway.includes("bloudia_validate_api_key"));
  assert.ok(gateway.includes("SHA-256"));
  assert.ok(gateway.includes("requestedOutputTokens"));
  assert.ok(gateway.includes("max_completion_tokens"));
  assert.ok(gateway.includes('requestedModel !== "bloudia"'));
  assert.ok(gateway.includes('model: "bloudia"') || gateway.includes('model: publicModel'));
  assert.ok(gateway.includes("arenaModel: requestedModel"));
  assert.doesNotMatch(gateway, /gemini|groq|nvidia/i);
});

test("gateway exposes an authenticated model catalogue and logs usage without storing prompts", () => {
  assert.ok(gateway.includes('path.endsWith("/models")'));
  assert.ok(gateway.includes("bloudia_api_usage"));
  assert.ok(gateway.includes("input_tokens: usage?.prompt_tokens ?? null"));
  assert.ok(gateway.includes("output_tokens: usage?.completion_tokens ?? null"));
  assert.doesNotMatch(gateway, /JSON\.stringify\(messages\)/i);
});

test("usage dashboard is owner-scoped and distinguishes unmeasured token counts", () => {
  assert.ok(keys.includes('url.searchParams.get("view") === "usage"'));
  assert.ok(keys.includes('user_id: "eq." + userId'));
  assert.ok(keys.includes("token_counts_measured_requests"));
  assert.ok(keys.includes("input_tokens"));
  assert.ok(keys.includes("output_tokens"));
});

test("gateway signs API owner context for the existing Core adapter", () => {
  assert.ok(gateway.includes("x-bloudia-api-signature"));
  assert.ok(gateway.includes("bloudia-provider-chat"));
  assert.ok(provider.includes('crypto.subtle.verify("HMAC"'));
});

test("only the public API route disables JWT verification", () => {
  assert.ok(config.includes("[functions.bloudia-api-v1]\nverify_jwt = false"));
  assert.ok(config.includes("[functions.bloudia-provider-chat]\nverify_jwt = true"));
});

test("streaming responses are translated to OpenAI-style Bloudia chunks without provider metadata", () => {
  assert.ok(gateway.includes("text/event-stream; charset=utf-8"));
  assert.ok(gateway.includes('"chat.completion.chunk"'));
  assert.ok(gateway.includes('model: "bloudia"') || gateway.includes('model: publicModel'));
  assert.ok(gateway.includes('send("data: [DONE]'));
  assert.doesNotMatch(gateway, /streaming_not_ready|gemini|groq|nvidia/i);
});


test("Core captures authoritative provider token usage through a private SSE event", () => {
  assert.ok(provider.includes("stream_options = { include_usage: true }"));
  assert.ok(provider.includes("event: bloudia-usage"));
  assert.ok(provider.includes("normalizeProviderUsage(record.usage)"));
  assert.ok(provider.includes("input.captureUsage === true"));
});

test("API gateway persists measured tokens and supports optional OpenAI usage chunks", () => {
  assert.ok(gateway.includes("normalizeApiUsage(payload.usage)"));
  assert.ok(gateway.includes("input_tokens: usage?.prompt_tokens ?? null"));
  assert.ok(gateway.includes("output_tokens: usage?.completion_tokens ?? null"));
  assert.ok(gateway.includes("usage: result.usage"));
  assert.ok(gateway.includes("choices: [], usage"));
  assert.ok(gateway.includes("eventName === \"bloudia-finish\""));
  assert.ok(gateway.includes("finish_reason: result.finishReason"));
  assert.ok(gateway.includes("include_usage === true"));
});


test("usage records preserve provider-reported total tokens independently of input and output", () => {
  assert.ok(gateway.includes("total_tokens: usage?.total_tokens ?? null"));
  assert.ok(keys.includes("total_tokens,latency_ms"));
  assert.ok(keys.includes("sum + event.total_tokens"));
});


test("gateway validates OpenAI output-token aliases and forwards the normalized limit", () => {
  assert.ok(gateway.includes("conflicting_parameters"));
  assert.ok(gateway.includes("invalid_max_tokens"));
  assert.ok(gateway.includes("maxOutputTokens: requestedOutputTokens"));
  assert.ok(gateway.includes("16_384"));
});
