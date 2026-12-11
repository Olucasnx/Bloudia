import assert from "node:assert/strict";
import test from "node:test";

globalThis.window = { addEventListener() {}, localStorage: { setItem() {} } };
const { BloudiaApp } = await import("../app.js");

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

test("audio playback failures notify the user without ending the voice conversation", () => {
  const { app, chat } = createAppStub();
  const toasts = [];
  let cancelledListening = false;
  app.voiceConversation.active = true;
  app.voiceConversation.chatId = chat.id;
  app.showToast = (message, type) => toasts.push({ message, type });
  app.voiceChat.cancelListening = () => { cancelledListening = true; };

  app.handleVoiceError("browser-speech-failed");

  assert.equal(app.voiceConversation.active, true);
  assert.equal(app.voiceConversation.state, "idle");
  assert.equal(cancelledListening, false);
  assert.match(toasts[0].message, /confira o volume/i);
  assert.equal(toasts[0].type, "error");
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
