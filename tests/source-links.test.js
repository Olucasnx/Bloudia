import assert from "node:assert/strict";
import test from "node:test";
import { ChatArea } from "../components/ChatArea.js";
import { loadChats, saveChats } from "../services/storage.js";
import { normalizeSources } from "../utils/sourceLinks.js";

function createChatArea(root) {
  return new ChatArea({ headerRoot: { addEventListener() {} }, chatRoot: root });
}

test("source normalization only keeps unique public HTTP links with bounded titles", () => {
  const sources = normalizeSources([
    { title: "  Example   source  ", url: "https://example.com/article" },
    { title: "Duplicate", url: "https://example.com/article" },
    { title: "Insecure", url: "javascript:alert(1)" },
    { title: "Credentials", url: "https://user:pass@example.com/private" },
    { title: "No scheme", url: "example.com/article" },
    { title: "Oversized", url: `https://example.com/${"x".repeat(2048)}` },
    null,
  ]);

  assert.deepEqual(sources, [{ title: "Example source", url: "https://example.com/article" }]);
  assert.deepEqual(normalizeSources("https://example.com"), []);
});

test("saved chat history preserves safe citations but drops search widget markup", () => {
  const priorWindow = globalThis.window;
  const entries = new Map();
  globalThis.window = {
    localStorage: {
      getItem: (key) => entries.get(key) ?? null,
      setItem: (key, value) => entries.set(key, String(value)),
    },
  };
  try {
    saveChats([{
      id: "chat-1",
      messages: [{
        id: "assistant-1",
        role: "assistant",
        content: "Resposta pesquisada.",
        sources: [
          { title: "Fonte confiável", url: "https://example.com/source" },
          { title: "Inválida", url: "javascript:alert(1)" },
        ],
        searchSuggestionsHtml: "<script>bad()</script>",
      }],
    }]);

    const loaded = loadChats();
    assert.deepEqual(loaded[0].messages[0].sources, [{ title: "Fonte confiável", url: "https://example.com/source" }]);
    assert.equal(Object.hasOwn(loaded[0].messages[0], "searchSuggestionsHtml"), false);
  } finally {
    if (priorWindow === undefined) delete globalThis.window;
    else globalThis.window = priorWindow;
  }
});

test("chat renders safe citations and isolates Google search suggestions in a sandboxed frame", () => {
  const previousAnimationFrame = globalThis.requestAnimationFrame;
  globalThis.requestAnimationFrame = (callback) => callback();
  const scroll = { scrollHeight: 100, scrollTop: 0, clientHeight: 100 };
  const root = {
    classList: { toggle() {} },
    addEventListener() {},
    querySelector: (selector) => selector === ".message-scroll" ? scroll : null,
    innerHTML: "",
  };

  try {
    createChatArea(root).renderMessages({
      chat: {
        id: "chat-1",
        messages: [{
          id: "assistant-1",
          role: "assistant",
          content: "Resposta pesquisada.",
          status: "complete",
          sources: [
            { title: "Fonte <segura>", url: "https://example.com/source?one=1&two=2" },
            { title: "Link inválido", url: "javascript:alert(1)" },
          ],
        }],
      },
      searchSuggestionsByMessage: new Map([["assistant-1", "<img src=x onerror=alert(1)>"]]),
    });

    assert.match(root.innerHTML, /Fontes consultadas/);
    assert.match(root.innerHTML, /https:\/\/example\.com\/source\?one=1&amp;two=2/);
    assert.match(root.innerHTML, /Fonte &lt;segura&gt;/);
    assert.doesNotMatch(root.innerHTML, /javascript:alert/);
    assert.match(root.innerHTML, /sandbox="allow-popups allow-popups-to-escape-sandbox allow-top-navigation-by-user-activation"/);
    assert.match(root.innerHTML, /srcdoc="&lt;img src=x onerror=alert\(1\)&gt;"/);
  } finally {
    if (previousAnimationFrame === undefined) delete globalThis.requestAnimationFrame;
    else globalThis.requestAnimationFrame = previousAnimationFrame;
  }
});
