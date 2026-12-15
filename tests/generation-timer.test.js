import assert from "node:assert/strict";
import test from "node:test";
import { ChatArea, formatGenerationElapsed } from "../components/ChatArea.js";

test("generation timer formats elapsed time as an hours-minutes-seconds clock", () => {
  assert.equal(formatGenerationElapsed(0), "00:00:00");
  assert.equal(formatGenerationElapsed(65_999), "00:01:05");
  assert.equal(formatGenerationElapsed(3_600_000), "01:00:00");
  assert.equal(formatGenerationElapsed(-1000), "00:00:00");
});

test("live timer updates the visible clock and its accessible status label", () => {
  const attributes = new Map();
  const timer = {
    textContent: "00:00:00",
    closest: () => ({ setAttribute: (name, value) => attributes.set(name, value) }),
  };
  const article = {
    dataset: { messageId: "assistant-1" },
    querySelector: (selector) => selector === "[data-generation-timer]" ? timer : null,
  };
  const chatArea = Object.create(ChatArea.prototype);
  chatArea.chatRoot = { querySelectorAll: () => [article] };

  const originalNow = Date.now;
  Date.now = () => 100_000;
  try {
    chatArea.updateGenerationTimer("assistant-1", 35_000);
    assert.equal(timer.textContent, "00:01:05");
    assert.equal(attributes.get("aria-label"), "Gerando há 00:01:05");
  } finally {
    Date.now = originalNow;
  }
});
