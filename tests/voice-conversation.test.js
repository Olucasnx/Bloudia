import assert from "node:assert/strict";
import test from "node:test";
import { installRuntimeSupabaseConfig } from "./helpers/test-supabase-config.js";

installRuntimeSupabaseConfig();
globalThis.window = { addEventListener() {}, localStorage: { setItem() {} } };
const { BloudiaApp } = await import("../app.js");
const { VoiceConversation } = await import("../components/VoiceConversation.js");

function createAppStub() {
  const chat = { id: "voice-chat", title: "Conversa por voz", messages: [] };
  const app = Object.create(BloudiaApp.prototype);
  const listeningOptions = [];
  const submittedTexts = [];
  const viewEvents = [];
  const composerEvents = [];
  app.authSession = { user: { id: "user-1" } };
  app.activeChatId = chat.id;
  app.chats = [chat];
  app.generations = new Map();
  app.voiceConversation = {
    active: false,
    chatId: null,
    state: "idle",
    userText: "",
    responseText: "",
    error: "",
    listenTimer: null,
  };
  app.composer = {
    textarea: { value: "" },
    setVoiceConversationActive: (active) => composerEvents.push(["active", active]),
    setVoiceListening: (listening) => composerEvents.push(["listening", listening]),
    setDraft(text) { this.textarea.value = text; },
    submit() {
      submittedTexts.push(this.textarea.value.trim());
      this.textarea.value = "";
      app.generations.set(chat.id, { controller: new AbortController() });
    },
  };
  app.voiceConversationView = {
    show: (state) => viewEvents.push(["show", state]),
    update: (state) => viewEvents.push(["update", state]),
    close: () => viewEvents.push(["close"]),
  };
  app.voiceChat = {
    supportsInput: true,
    supportsOutput: true,
    listening: false,
    get isListening() { return this.listening; },
    startListening(options) {
      listeningOptions.push(options);
      this.listening = true;
      app.handleVoiceRecognitionState("listening");
      return true;
    },
    cancelListening() {
      this.listening = false;
      app.handleVoiceRecognitionState("idle");
      return true;
    },
    cancelSpeech() {},
  };
  app.authScreen = { show() {} };
  return { app, chat, composerEvents, listeningOptions, submittedTexts, viewEvents };
}

test("the voice screen stays minimal and never renders live transcript messages", () => {
  const nodes = {
    status: { textContent: "" },
    description: { textContent: "", hidden: false },
    visualizer: { setAttribute(name, value) { this[name] = value; } },
    indicator: { textContent: "" },
    error: { textContent: "", hidden: true },
    retry: { hidden: true },
  };
  const panel = {
    dataset: {},
    querySelector(selector) {
      const selectors = {
        ".voice-conversation-status": nodes.status,
        ".voice-conversation-description": nodes.description,
        ".voice-conversation-visualizer": nodes.visualizer,
        ".voice-conversation-indicator-label": nodes.indicator,
        ".voice-conversation-error": nodes.error,
        ".voice-conversation-retry": nodes.retry,
      };
      return selectors[selector] ?? null;
    },
  };
  const root = {
    hidden: true,
    innerHTML: "",
    addEventListener() {},
    querySelector(selector) {
      if (selector === ".voice-conversation") return panel;
      if (selector === "[data-action='end']") return { focus() {} };
      return null;
    },
  };
  const previousAnimationFrame = globalThis.requestAnimationFrame;
  globalThis.requestAnimationFrame = (callback) => callback();

  try {
    const view = new VoiceConversation(root);
    view.show({ state: "listening", userText: "texto reconhecido", responseText: "resposta da Bloudia" });

    assert.doesNotMatch(root.innerHTML, /voice-conversation-transcript|voice-transcript-line|Transcrição recente/);
    assert.doesNotMatch(root.innerHTML, /texto reconhecido|resposta da Bloudia/);
    assert.equal(nodes.status.textContent, "Ouvindo você");
    assert.equal(nodes.indicator.textContent, "Ouvindo");

    view.update({ state: "thinking" });
    assert.equal(nodes.indicator.textContent, "Pensando");

    view.update({ state: "preparing-audio" });
    assert.equal(nodes.status.textContent, "Gerando áudio");
    assert.equal(nodes.indicator.textContent, "Preparando");
    assert.equal(nodes.description.hidden, true);

    view.update({ state: "preparing-browser-audio" });
    assert.equal(nodes.status.textContent, "Tentando voz do aparelho");
    assert.equal(nodes.indicator.textContent, "Alternativa");

    view.update({ state: "speaking" });
    assert.equal(nodes.status.textContent, "Reprodução iniciada");
    assert.equal(nodes.indicator.textContent, "Reproduzindo");
    assert.equal(nodes.description.hidden, true);

    view.update({ state: "error", error: "Permissão do microfone negada" });
    assert.equal(nodes.status.textContent, "Voz pausada");
    assert.equal(nodes.indicator.textContent, "Pausada");
    assert.equal(nodes.error.textContent, "Permissão do microfone negada");
    assert.equal(nodes.error.hidden, false);
    assert.equal(nodes.retry.hidden, false);
  } finally {
    if (previousAnimationFrame === undefined) delete globalThis.requestAnimationFrame;
    else globalThis.requestAnimationFrame = previousAnimationFrame;
  }
});

test("successful browser-voice fallback does not show a toast over the voice screen", () => {
  const { app } = createAppStub();
  const toasts = [];
  app.voiceConversation.active = true;
  app.showToast = (message) => toasts.push(message);

  app.handleVoiceError("ai-speech-fallback");
  assert.deepEqual(toasts, []);
  assert.equal(app.voiceConversation.state, "preparing-browser-audio");

  app.voiceConversation.active = false;
  app.handleVoiceError("ai-speech-fallback");
  assert.equal(toasts.length, 1);
});

test("audio playback failures appear on the voice screen and leave retry available", () => {
  const { app, chat, viewEvents } = createAppStub();
  const toasts = [];
  let cancelledListening = false;
  app.voiceConversation.active = true;
  app.voiceConversation.chatId = chat.id;
  app.showToast = (message, type) => toasts.push({ message, type });
  app.voiceChat.cancelListening = () => { cancelledListening = true; };

  app.handleVoiceError("browser-speech-failed");

  assert.equal(app.voiceConversation.active, true);
  assert.equal(app.voiceConversation.state, "error");
  assert.match(app.voiceConversation.error, /confira o volume/i);
  assert.equal(cancelledListening, true);
  assert.deepEqual(toasts, []);
  assert.ok(viewEvents.some(([event, state]) => event === "update" && state?.state === "error"));
});

test("voice action reports unsupported browser capability instead of silently stopping", () => {
  const app = Object.create(BloudiaApp.prototype);
  const toasts = [];
  app.authSession = { user: { id: "user-1" } };
  app.voiceConversation = { active: false };
  app.voiceChat = { supportsInput: false, supportsOutput: true };
  app.showToast = (message, type) => toasts.push({ message, type });

  assert.equal(app.toggleVoiceInput(), false);
  assert.equal(toasts.length, 1);
  assert.equal(toasts[0].type, "error");
  assert.match(toasts[0].message, /Chrome ou Safari/i);
});

test("the microphone opens a dedicated turn-taking voice screen and submits transcripts into chat", () => {
  const { app, chat, composerEvents, listeningOptions, submittedTexts, viewEvents } = createAppStub();

  assert.equal(app.startVoiceConversation(), true);
  assert.equal(app.voiceConversation.active, true);
  assert.equal(app.voiceConversation.chatId, chat.id);
  assert.equal(listeningOptions[0].autoSubmit, true);
  assert.equal(viewEvents[0][0], "show");
  assert.ok(composerEvents.some(([event, active]) => event === "active" && active));

  app.handleVoiceDraft("Oi, Bloudia");
  app.handleVoiceRecognitionSubmit();

  assert.deepEqual(submittedTexts, ["Oi, Bloudia"]);
  assert.equal(app.voiceConversation.state, "thinking");
  assert.equal(app.voiceConversation.userText, "Oi, Bloudia");
  assert.ok(viewEvents.some(([event, state]) => event === "update" && state?.state === "thinking"));
  assert.equal(app.generations.has(chat.id), true);

  assert.equal(app.endVoiceConversation(), true);
  assert.equal(app.voiceConversation.active, false);
  assert.equal(app.voiceChat.isListening, false);
  assert.ok(viewEvents.some(([event]) => event === "close"));
  assert.ok(composerEvents.some(([event, active]) => event === "active" && !active));
});
