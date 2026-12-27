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

test("grounding links and Search Suggestions are excluded from persistent chat history", () => {
  const priorWindow = globalThis.window;
  const entries = new Map();
  globalThis.window = {
    localStorage: {
      getItem: (key) => entries.get(key) ?? null,
      setItem: (key, value) => entries.set(key, String(value)),
    },
  };
  try {
    const chat = {
      id: "chat-1",
      messages: [{
        id: "assistant-1",
        role: "assistant",
        content: "Resposta pesquisada.",
        sources: [{ title: "Fonte confiável", url: "https://example.com/source" }],
        searchSuggestionsHtml: "<script>bad()</script>",
      }],
    };
    saveChats([chat]);

    let stored = JSON.parse(entries.get("bloudia:chats:v1"));
    assert.equal(Object.hasOwn(stored[0].messages[0], "sources"), false);
    assert.equal(Object.hasOwn(stored[0].messages[0], "searchSuggestionsHtml"), false);
    assert.equal(Object.hasOwn(loadChats()[0].messages[0], "sources"), false);

    // Existing local histories from the previous version are scrubbed at load time too.
    entries.set("bloudia:chats:v1", JSON.stringify([chat]));
    const loaded = loadChats();
    assert.equal(loaded[0].messages[0].content, "Resposta pesquisada.");
    assert.equal(Object.hasOwn(loaded[0].messages[0], "sources"), false);
    stored = JSON.parse(entries.get("bloudia:chats:v1"));
    assert.equal(Object.hasOwn(stored[0].messages[0], "sources"), false);
    assert.equal(Object.hasOwn(stored[0].messages[0], "searchSuggestionsHtml"), false);
  } finally {
    if (priorWindow === undefined) delete globalThis.window;
    else globalThis.window = priorWindow;
  }
});

test("pending approval cards survive a local-history reload without persisting a provider token", () => {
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
      id: "chat-approval",
      messages: [{
        id: "assistant-approval",
        role: "assistant",
        content: "Revise antes de aprovar.",
        status: "complete",
        agentMode: true,
        pendingActions: [{
          id: "00000000-0000-4000-8000-000000000001",
          provider: "gmail",
          actionType: "gmail_send_email",
          status: "pending",
          preview: { to: "ana@example.com", subject: "Resumo", body: "Conteúdo" },
          accessToken: "must-not-persist",
        }],
      }],
    }]);

    const stored = entries.get("bloudia:chats:v1");
    assert.doesNotMatch(stored, /must-not-persist|accessToken/);
    const message = loadChats()[0].messages[0];
    assert.equal(message.agentMode, true);
    assert.equal(message.pendingActions[0].status, "pending");
    assert.deepEqual(message.pendingActions[0].preview, { to: "ana@example.com", subject: "Resumo", body: "Conteúdo" });
  } finally {
    if (priorWindow === undefined) delete globalThis.window;
    else globalThis.window = priorWindow;
  }
});

test("pending external actions show a safe preview and explicit approve or reject controls", () => {
  const previousAnimationFrame = globalThis.requestAnimationFrame;
  globalThis.requestAnimationFrame = (callback) => callback();
  const scroll = { scrollHeight: 100, scrollTop: 0, clientHeight: 100 };
  const root = {
    classList: { toggle() {} },
    addEventListener() {},
    querySelector: (selector) => selector === ".message-scroll" ? scroll : null,
    querySelectorAll: () => [],
    innerHTML: "",
  };
  const actionId = "00000000-0000-4000-8000-000000000001";
  try {
    createChatArea(root).renderMessages({
      chat: {
        id: "chat-1",
        messages: [{
          id: "assistant-1",
          role: "assistant",
          content: "Revise e aprove se estiver correto.",
          status: "complete",
          agentMode: true,
          pendingActions: [{
            id: actionId,
            provider: "gmail",
            actionType: "gmail_send_email",
            status: "pending",
            preview: { to: "ana@example.com", subject: "Resumo", body: "<script>alert(1)</script>" },
          }],
        }],
      },
    });

    assert.match(root.innerHTML, /Bloudia · agente/);
    assert.match(root.innerHTML, /Aprovar e executar/);
    assert.match(root.innerHTML, /Recusar/);
    assert.match(root.innerHTML, /data-id="00000000-0000-4000-8000-000000000001"/);
    assert.match(root.innerHTML, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
    assert.doesNotMatch(root.innerHTML, /<script>/);
  } finally {
    if (previousAnimationFrame === undefined) delete globalThis.requestAnimationFrame;
    else globalThis.requestAnimationFrame = previousAnimationFrame;
  }
});

test("a static site proposal has an explicit review control and never embeds its code into the chat", () => {
  const previousAnimationFrame = globalThis.requestAnimationFrame;
  globalThis.requestAnimationFrame = (callback) => callback();
  const scroll = { scrollHeight: 100, scrollTop: 0, clientHeight: 100 };
  const root = {
    classList: { toggle() {} },
    addEventListener() {},
    querySelector: (selector) => selector === ".message-scroll" ? scroll : null,
    querySelectorAll: () => [],
    innerHTML: "",
  };
  let opened;
  try {
    const area = new ChatArea({
      headerRoot: { addEventListener() {} },
      chatRoot: root,
      onOpenStaticProject: (...args) => { opened = args; },
    });
    area.renderMessages({
      chat: { id: "chat-site", messages: [{
        id: "assistant-site",
        role: "assistant",
        content: "Preparei os arquivos.",
        agentMode: true,
        siteMode: true,
        staticProject: {
          projectId: "site-1",
          status: "proposed",
          title: "<script>alert(1)</script>",
          files: [
            { path: "index.html", content: "<script>alert(2)</script>" },
            { path: "styles.css", content: "body { color: red; }" },
            { path: "script.js", content: "alert(3)" },
          ],
        },
      }] },
    });
    assert.match(root.innerHTML, /Bloudia · criador de sites/);
    assert.match(root.innerHTML, /Revisar projeto/);
    assert.match(root.innerHTML, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
    assert.doesNotMatch(root.innerHTML, /<script>/);
    const target = { dataset: { action: "open-static-project", chatId: "chat-site", id: "assistant-site" } };
    area.handleChatClick({ target: { closest: (selector) => (
      selector === '[data-action="copy-code"]' || selector === '[data-action="blou-blink"]' ? null : target
    ) } });
    assert.deepEqual(opened, ["chat-site", "assistant-site"]);
  } finally {
    if (previousAnimationFrame === undefined) delete globalThis.requestAnimationFrame;
    else globalThis.requestAnimationFrame = previousAnimationFrame;
  }
});

test("Google Search suggestions are displayed unchanged in an isolated shadow root", () => {
  const markup = '<div><a href="https://google.com/search?q=example">Search for example</a></div>';
  let storedMarkup = "";
  let shadowMode = "";
  const attributes = new Map([["data-search-suggestions-html", markup]]);
  const placeholder = {
    getAttribute: (name) => attributes.get(name) ?? null,
    removeAttribute: (name) => attributes.delete(name),
    attachShadow: ({ mode }) => {
      shadowMode = mode;
      return { set innerHTML(value) { storedMarkup = value; } };
    },
  };
  const root = { addEventListener() {}, querySelectorAll: () => [placeholder] };

  createChatArea(root).mountSearchSuggestions(root);

  assert.equal(shadowMode, "closed");
  assert.equal(storedMarkup, markup);
  assert.equal(attributes.has("data-search-suggestions-html"), false);
});

test("chat renders safe citations and the Google Search widget without an iframe", () => {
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
    assert.match(root.innerHTML, /aria-label="Sugestões de pesquisa do Google"/);
    assert.match(root.innerHTML, /data-search-suggestions-html="&lt;img src=x onerror=alert\(1\)&gt;"/);
    assert.doesNotMatch(root.innerHTML, /<iframe\b|srcdoc=/i);
  } finally {
    if (previousAnimationFrame === undefined) delete globalThis.requestAnimationFrame;
    else globalThis.requestAnimationFrame = previousAnimationFrame;
  }
});
