import assert from "node:assert/strict";
import test from "node:test";
import { streamDemoChat } from "../services/aiProvider.js";

test("local demo generates its example response without making a network request", async () => {
  const previousFetch = globalThis.fetch;
  globalThis.fetch = async () => assert.fail("the local demo must not call the hosted chat route");
  let streamed = "";
  try {
    const response = await streamDemoChat({
      messages: [{ role: "user", content: "  Uma pergunta   de teste " }],
      onDelta: (delta) => { streamed += delta; },
    });
    assert.equal(streamed, response);
    assert.match(response, /Modo de demonstração local/);
    assert.match(response, /Uma pergunta de teste/);
  } finally {
    globalThis.fetch = previousFetch;
  }
});

test("local demo remains cancellable", async () => {
  const controller = new AbortController();
  await assert.rejects(streamDemoChat({
    messages: [{ role: "user", content: "cancele" }],
    signal: controller.signal,
    onDelta: () => controller.abort(),
  }), { name: "AbortError" });
});
