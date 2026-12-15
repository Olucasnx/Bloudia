import assert from "node:assert/strict";
import test from "node:test";
import { ChatArea } from "../components/ChatArea.js";

function createRoot(scroll) {
  return {
    classList: { toggle() {} },
    addEventListener() {},
    querySelector(selector) { return selector === ".message-scroll" ? scroll : null; },
    innerHTML: "",
  };
}

function createChatArea(scroll) {
  return new ChatArea({
    headerRoot: { addEventListener() {} },
    chatRoot: createRoot(scroll),
  });
}

test("sending a message forces the chat view to its latest message even when scrolled up", () => {
  const previousAnimationFrame = globalThis.requestAnimationFrame;
  globalThis.requestAnimationFrame = (callback) => callback();
  const scroll = { scrollHeight: 1600, scrollTop: 0, clientHeight: 500 };

  try {
    createChatArea(scroll).renderMessages({
      chat: {
        id: "chat-1",
        messages: [{ id: "message-1", role: "user", content: "Minha nova mensagem" }],
      },
      forceScrollToBottom: true,
    });
    assert.equal(scroll.scrollTop, scroll.scrollHeight);
  } finally {
    if (previousAnimationFrame === undefined) delete globalThis.requestAnimationFrame;
    else globalThis.requestAnimationFrame = previousAnimationFrame;
  }
});

test("ordinary chat renders keep a reader's intentional scroll position", () => {
  const previousAnimationFrame = globalThis.requestAnimationFrame;
  globalThis.requestAnimationFrame = (callback) => callback();
  const scroll = { scrollHeight: 1600, scrollTop: 0, clientHeight: 500 };

  try {
    createChatArea(scroll).renderMessages({
      chat: {
        id: "chat-1",
        messages: [{ id: "message-1", role: "user", content: "Mensagem antiga" }],
      },
    });
    assert.equal(scroll.scrollTop, 0);
  } finally {
    if (previousAnimationFrame === undefined) delete globalThis.requestAnimationFrame;
    else globalThis.requestAnimationFrame = previousAnimationFrame;
  }
});
