import assert from "node:assert/strict";
import test from "node:test";

let filterProviderStream;
globalThis.Deno = {
  env: { get: () => undefined },
  serve: () => {},
};
const providerModule = await import("../supabase/functions/bloudia-provider-chat/index.ts");
filterProviderStream = providerModule.filterProviderStream;

test("SSE parser handles UTF-8-safe chunks split across event and data boundaries", async () => {
  const sourceText = `data: ${JSON.stringify({ choices: [{ delta: { content: "fragmented é response" } }] })}\r\n\r\ndata: [DONE]\r\n\r\n`;
  const bytes = new TextEncoder().encode(sourceText);
  const source = new ReadableStream({
    start(controller) {
      for (let offset = 0; offset < bytes.length; offset += 3) controller.enqueue(bytes.slice(offset, offset + 3));
      controller.close();
    },
  });
  const response = await new Response(filterProviderStream(source, new AbortController().signal, false, 200, 1000)).text();
  assert.match(response, /fragmented é response/);
  assert.match(response, /data: \[DONE\]/);
  assert.doesNotMatch(response, /event: error/);
});

test("unterminated upstream SSE is reported as a safe interruption", async () => {
  const source = new ReadableStream({
    start(controller) {
      controller.enqueue(new TextEncoder().encode(`data: ${JSON.stringify({ choices: [{ delta: { content: "partial" } }] })}\n\n`));
      controller.close();
    },
  });
  const response = await new Response(filterProviderStream(source, new AbortController().signal, false, 100, 1000)).text();
  assert.match(response, /partial/);
  assert.match(response, /event: error/);
  assert.doesNotMatch(response, /secret|stack|timeout/i);
});

test("client cancellation cancels the upstream reader", async () => {
  let upstreamCancelled = false;
  const source = new ReadableStream({
    start(controller) {
      controller.enqueue(new TextEncoder().encode(`data: ${JSON.stringify({ choices: [{ delta: { content: "first" } }] })}\n\n`));
    },
    cancel() { upstreamCancelled = true; },
  });
  const abort = new AbortController();
  const filtered = filterProviderStream(source, abort.signal, false, 1000, 2000);
  const reader = filtered.getReader();
  assert.match(new TextDecoder().decode((await reader.read()).value), /first/);
  abort.abort();
  await reader.read();
  assert.equal(upstreamCancelled, true);
  await reader.cancel().catch(() => {});
});

test("DONE terminates and cancels a provider stream that would otherwise stay open", async () => {
  let upstreamCancelled = false;
  const source = new ReadableStream({
    start(controller) { controller.enqueue(new TextEncoder().encode("data: [DONE]\n\n")); },
    cancel() { upstreamCancelled = true; },
  });
  const text = await new Response(filterProviderStream(source, new AbortController().signal, false, 1000, 2000)).text();
  assert.match(text, /data: \[DONE\]/);
  assert.equal(upstreamCancelled, true);
});

test("oversized SSE frames terminate with a sanitized error and cancel upstream", async () => {
  let upstreamCancelled = false;
  const source = new ReadableStream({
    start(controller) { controller.enqueue(new TextEncoder().encode(`data: ${"x".repeat(1000)}\n\n`)); },
    cancel() { upstreamCancelled = true; },
  });
  const text = await new Response(filterProviderStream(source, new AbortController().signal, false, 1000, 2000, 128)).text();
  assert.match(text, /event: error/);
  assert.doesNotMatch(text, /x{100}/);
  assert.equal(upstreamCancelled, true);
});

test("overall stream deadline prevents periodic keep-alives from keeping the stream open", async () => {
  let upstreamCancelled = false;
  const source = new ReadableStream({
    pull(controller) { controller.enqueue(new TextEncoder().encode(": keepalive\n")); },
    cancel() { upstreamCancelled = true; },
  });
  const text = await new Response(filterProviderStream(source, new AbortController().signal, false, 1000, 25)).text();
  assert.match(text, /event: error/);
  assert.equal(upstreamCancelled, true);
});

test("overall stream deadline still cancels when the downstream never reads", async () => {
  let upstreamCancelled = false;
  const source = new ReadableStream({ cancel() { upstreamCancelled = true; } });
  const filtered = filterProviderStream(source, new AbortController().signal, false, 1000, 20);
  await new Promise((resolve) => setTimeout(resolve, 35));
  const body = await new Response(filtered).text();
  assert.match(body, /event: error/);
  assert.equal(upstreamCancelled, true);
});

test("normalized SSE output has a total byte ceiling under tiny-chunk amplification", async () => {
  let upstreamCancelled = false;
  const oneFrame = 'data: {"model":"arena-router"}\n\n';
  const sourceText = oneFrame.repeat(500);
  const source = new ReadableStream({
    start(controller) { controller.enqueue(new TextEncoder().encode(sourceText)); },
    cancel() { upstreamCancelled = true; },
  });
  const text = await new Response(filterProviderStream(source, new AbortController().signal, false, 1000, 5000, 512, 2048)).text();
  assert.match(text, /event: error/);
  assert.ok(new TextEncoder().encode(text).byteLength <= 2048);
  assert.equal(upstreamCancelled, true);
});

test("aggregate upstream byte ceiling counts SSE comments and cancels with a sanitized error", async () => {
  let upstreamCancelled = false;
  const secret = "private-comment-upstream-content";
  const source = new ReadableStream({
    start(controller) { controller.enqueue(new TextEncoder().encode(`:${secret.repeat(5)}\n`)); },
    cancel() { upstreamCancelled = true; },
  });
  const text = await new Response(filterProviderStream(source, new AbortController().signal, false, 1000, 2000, 4096, 2048, 64)).text();
  assert.match(text, /event: error/);
  assert.doesNotMatch(text, /private-comment-upstream-content/);
  assert.equal(upstreamCancelled, true);
});

test("aggregate upstream byte ceiling counts discarded event payloads", async () => {
  let upstreamCancelled = false;
  const source = new ReadableStream({
    start(controller) {
      controller.enqueue(new TextEncoder().encode(`event: discarded\ndata: ${JSON.stringify({ usage: "x".repeat(100) })}\n\n`));
    },
    cancel() { upstreamCancelled = true; },
  });
  const text = await new Response(filterProviderStream(source, new AbortController().signal, false, 1000, 2000, 4096, 2048, 64)).text();
  assert.match(text, /event: error/);
  assert.doesNotMatch(text, /x{50}/);
  assert.equal(upstreamCancelled, true);
});

test("aggregate upstream byte ceiling counts fragments before SSE frame completion", async () => {
  let upstreamCancelled = false;
  const bytes = new TextEncoder().encode(`data: ${"fragment-secret-".repeat(12)}`);
  const source = new ReadableStream({
    start(controller) {
      for (let offset = 0; offset < bytes.length; offset += 7) controller.enqueue(bytes.slice(offset, offset + 7));
    },
    cancel() { upstreamCancelled = true; },
  });
  const text = await new Response(filterProviderStream(source, new AbortController().signal, false, 1000, 2000, 4096, 2048, 64)).text();
  assert.match(text, /event: error/);
  assert.doesNotMatch(text, /fragment-secret/);
  assert.equal(upstreamCancelled, true);
});

test("failed source reads do not leak upstream error text", async () => {
  const source = new ReadableStream({
    pull() { throw new Error("private upstream credential mock"); },
  });
  const text = await new Response(filterProviderStream(source, new AbortController().signal, false, 100, 500)).text();
  assert.match(text, /event: error/);
  assert.doesNotMatch(text, /private upstream credential mock/);
});
