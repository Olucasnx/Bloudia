import assert from "node:assert/strict";
import test from "node:test";
import { cleanTextForSpeech, splitSpeechText, VoiceChat } from "../services/voiceChat.js";

function createRecognitionEnvironment() {
  class FakeRecognition {
    constructor() {
      this.started = false;
      this.stopped = false;
      this.aborted = false;
      FakeRecognition.instance = this;
    }

    start() { this.started = true; }
    stop() { this.stopped = true; }
    abort() { this.aborted = true; }
  }

  return { SpeechRecognition: FakeRecognition, FakeRecognition };
}

function speechResult(transcript, isFinal) {
  const alternatives = [{ transcript }];
  alternatives.isFinal = isFinal;
  return alternatives;
}

test("voice input requests Brazilian Portuguese and auto-sends a final utterance in voice mode", () => {
  const { SpeechRecognition, FakeRecognition } = createRecognitionEnvironment();
  const states = [];
  const drafts = [];
  let submits = 0;
  const voice = new VoiceChat({
    environment: { SpeechRecognition },
    onState: (state) => states.push(state),
    onDraft: (draft) => drafts.push(draft),
    onSubmit: () => { submits += 1; },
  });

  assert.equal(voice.supportsInput, true);
  assert.equal(voice.startListening({ initialText: "Oi", autoSubmit: true }), true);
  const recognition = FakeRecognition.instance;
  assert.equal(recognition.lang, "pt-BR");
  assert.equal(recognition.continuous, false);
  assert.equal(recognition.interimResults, true);
  assert.equal(recognition.started, true);
  assert.equal(voice.isListening, true);

  recognition.onresult({ results: [speechResult("Bloudia", false)] });
  assert.equal(drafts.at(-1), "Oi Bloudia");
  recognition.onresult({ results: [speechResult("Bloudia, tudo bem?", true)] });
  assert.equal(submits, 0, "wait for the recognizer to close so a user cancellation can still discard the turn");
  assert.equal(recognition.stopped, true, "request stop as soon as the browser marks the utterance final");
  recognition.onend();

  assert.equal(drafts.at(-1), "Oi Bloudia, tudo bem?");
  assert.deepEqual(states, ["listening", "idle"]);
  assert.equal(submits, 1);
  const draftsAfterEnd = drafts.length;
  recognition.onend();
  assert.equal(drafts.length, draftsAfterEnd);
  assert.equal(submits, 1, "the final end event must not submit the same utterance twice");
  assert.equal(voice.isListening, false);
});

test("dictation mode leaves recognized text in the draft for review instead of sending", () => {
  const { SpeechRecognition, FakeRecognition } = createRecognitionEnvironment();
  const drafts = [];
  let submits = 0;
  const voice = new VoiceChat({
    environment: { SpeechRecognition },
    onDraft: (draft) => drafts.push(draft),
    onSubmit: () => { submits += 1; },
  });

  voice.startListening();
  FakeRecognition.instance.onresult({ results: [speechResult("Uma mensagem ditada.", true)] });
  FakeRecognition.instance.onend();

  assert.equal(drafts.at(-1), "Uma mensagem ditada.");
  assert.equal(submits, 0);
});

test("cancelling voice recognition never auto-sends a partial transcript", () => {
  const { SpeechRecognition, FakeRecognition } = createRecognitionEnvironment();
  const states = [];
  let submits = 0;
  const voice = new VoiceChat({
    environment: { SpeechRecognition },
    onState: (state) => states.push(state),
    onSubmit: () => { submits += 1; },
  });

  voice.startListening({ autoSubmit: true });
  const recognition = FakeRecognition.instance;
  recognition.onresult({ results: [speechResult("Não enviar", true)] });
  assert.equal(voice.cancelListening(), true);
  recognition.onend();

  assert.equal(recognition.aborted, true);
  assert.equal(submits, 0);
  assert.deepEqual(states, ["listening", "idle"]);
});

test("recognition errors are surfaced and do not send the draft", () => {
  const { SpeechRecognition, FakeRecognition } = createRecognitionEnvironment();
  const errors = [];
  let submits = 0;
  const voice = new VoiceChat({
    environment: { SpeechRecognition },
    onError: (error) => errors.push(error),
    onSubmit: () => { submits += 1; },
  });

  voice.startListening({ autoSubmit: true });
  FakeRecognition.instance.onerror({ error: "not-allowed" });
  FakeRecognition.instance.onend();

  assert.deepEqual(errors, ["not-allowed"]);
  assert.equal(submits, 0);
});

test("unsupported recognition reports a recoverable error", () => {
  const errors = [];
  const voice = new VoiceChat({ environment: {}, onError: (error) => errors.push(error) });

  assert.equal(voice.supportsInput, false);
  assert.equal(voice.startListening(), false);
  assert.deepEqual(errors, ["unsupported"]);
});

test("browser speech remains a fallback, strips markdown, and prefers a Brazilian Portuguese voice", async () => {
  const utterances = [];
  let cancellations = 0;
  const brazilianVoice = { lang: "pt-BR", name: "Português brasileiro" };
  class FakeUtterance {
    constructor(text) { this.text = text; }
  }
  const environment = {
    SpeechSynthesisUtterance: FakeUtterance,
    speechSynthesis: {
      cancel() { cancellations += 1; },
      getVoices() { return [{ lang: "en-US" }, brazilianVoice]; },
      speak(utterance) { utterances.push(utterance); },
    },
  };
  const voice = new VoiceChat({ environment });

  assert.equal(voice.supportsOutput, true);
  assert.equal(await voice.speak("## Olá\n\nResponda **assim**. `código`.\n\n```js\nconsole.log('x')\n```"), true);
  assert.equal(cancellations, 1);
  assert.equal(utterances.length, 1);
  assert.equal(utterances[0].lang, "pt-BR");
  assert.equal(utterances[0].voice, brazilianVoice);
  assert.equal(utterances[0].text, "Olá. Responda assim. código. trecho de código omitido");
});

test("browser speech prefers a Brazilian Portuguese voice explicitly marked masculine", async () => {
  const utterances = [];
  const feminineVoice = { lang: "pt-BR", name: "Português brasileiro feminino", gender: "female" };
  const masculineVoice = { lang: "pt-BR", name: "Português brasileiro masculino", gender: "male" };
  class FakeUtterance {
    constructor(text) { this.text = text; }
  }
  const voice = new VoiceChat({
    environment: {
      SpeechSynthesisUtterance: FakeUtterance,
      speechSynthesis: {
        getVoices: () => [{ lang: "en-US", gender: "male" }, feminineVoice, masculineVoice],
        speak: (utterance) => utterances.push(utterance),
        cancel() {},
      },
    },
  });

  assert.equal(await voice.speak("Olá, sou a Bloudia."), true);
  assert.equal(utterances[0].voice, masculineVoice);
});

test("voice mode submits combined finalized and pending speech once recognition ends", () => {
  const { SpeechRecognition, FakeRecognition } = createRecognitionEnvironment();
  const drafts = [];
  let submits = 0;
  const voice = new VoiceChat({
    environment: { SpeechRecognition },
    onDraft: (draft) => drafts.push(draft),
    onSubmit: () => { submits += 1; },
  });

  voice.startListening({ initialText: "", autoSubmit: true });
  const recognition = FakeRecognition.instance;
  recognition.onresult({ results: [
    speechResult("A resposta é", true),
    speechResult("quarenta e dois", false),
  ] });
  assert.equal(submits, 0, "do not submit while recognition still has an interim segment");
  recognition.onend();

  assert.equal(drafts.at(-1), "A resposta é quarenta e dois");
  assert.equal(submits, 1);
});

test("browser speech can be awaited for voice turn-taking and cancellation unblocks it", async () => {
  const utterances = [];
  let cancellations = 0;
  class FakeUtterance {
    constructor(text) { this.text = text; }
  }
  const voice = new VoiceChat({
    environment: {
      SpeechSynthesisUtterance: FakeUtterance,
      speechSynthesis: {
        getVoices: () => [{ lang: "pt-BR" }],
        speak: (utterance) => utterances.push(utterance),
        cancel: () => { cancellations += 1; },
      },
    },
  });

  let completedResult = null;
  const completed = voice.speak("Primeira resposta.", { waitForEnd: true }).then((result) => {
    completedResult = result;
    return result;
  });
  assert.equal(utterances.length, 1);
  await Promise.resolve();
  assert.equal(completedResult, null);
  utterances[0].onend();
  assert.equal(await completed, true);
  assert.equal(cancellations, 1);

  const cancelled = voice.speak("Resposta interrompida.", { waitForEnd: true });
  assert.equal(utterances.length, 2);
  voice.cancelSpeech();
  assert.equal(await cancelled, false);
  assert.equal(cancellations, 3);
});

test("AI voice primes Web Audio during the user gesture and plays generated audio without an Audio element", async () => {
  const sources = [];
  class FakeAudioContext {
    constructor() {
      this.state = "suspended";
      this.destination = {};
    }

    async resume() { this.state = "running"; }
    async decodeAudioData(arrayBuffer) { return { byteLength: arrayBuffer.byteLength }; }
    createBufferSource() {
      const source = {
        connect() {},
        disconnect() {},
        start() {
          this.started = true;
          sources.push(this);
          queueMicrotask(() => this.onended?.());
        },
        stop() { this.stopped = true; },
      };
      return source;
    }
  }
  const voice = new VoiceChat({
    environment: { AudioContext: FakeAudioContext },
    synthesizeSpeech: async () => new Blob(["x".repeat(80)], { type: "audio/wav" }),
  });

  assert.equal(voice.supportsAiOutput, true);
  assert.equal(voice.preparePlayback(), true);
  assert.equal(await voice.speak("Resposta preparada.", { waitForEnd: true }), true);
  assert.equal(sources.length, 1);
  assert.equal(sources[0].started, true);
  assert.equal(sources[0].stopped, undefined);
  voice.dispose();
});

test("a stalled AI speech request times out instead of leaving the voice screen waiting", async () => {
  const errors = [];
  const requestSignals = [];
  class FakeAudio {
    constructor() {}
    play() { return Promise.resolve(); }
    pause() {}
  }
  const voice = new VoiceChat({
    environment: {
      Audio: FakeAudio,
      URL: { createObjectURL: () => "blob:timeout", revokeObjectURL() {} },
    },
    speechGenerationTimeoutMs: 15,
    synthesizeSpeech: (_text, signal) => {
      requestSignals.push(signal);
      return new Promise(() => {});
    },
    onError: (error) => errors.push(error),
  });

  assert.equal(await voice.speak("Resposta que não chega.", { waitForEnd: true }), false);
  assert.equal(requestSignals[0].aborted, true);
  assert.deepEqual(errors, ["ai-speech-failed"]);
});

test("AI playback is reported only after the audio element actually starts", async () => {
  const playbackStates = [];
  let audioInstance;
  class DeferredAudio {
    constructor() { audioInstance = this; }
    play() {
      return new Promise((resolve) => {
        this.resolvePlay = () => {
          resolve();
          queueMicrotask(() => this.onended?.());
        };
      });
    }
    pause() {}
  }
  const voice = new VoiceChat({
    environment: {
      Audio: DeferredAudio,
      URL: { createObjectURL: () => "blob:deferred", revokeObjectURL() {} },
    },
    synthesizeSpeech: async () => new Blob(["x".repeat(80)], { type: "audio/wav" }),
    onPlaybackState: (state) => playbackStates.push(state),
  });
  const speech = voice.speak("Resposta curta.", { waitForEnd: true });
  await new Promise((resolve) => setImmediate(resolve));

  assert.ok(audioInstance);
  assert.deepEqual(playbackStates, []);
  audioInstance.resolvePlay();
  assert.equal(await speech, true);
  assert.deepEqual(playbackStates, ["started"]);
});

test("AI audio falls back to HTML Audio when Web Audio cannot resume", async () => {
  const audioInstances = [];
  class HangingAudioContext {
    constructor() {
      this.state = "suspended";
      this.destination = {};
    }

    resume() { return new Promise(() => {}); }
  }
  class FakeAudio {
    constructor(source) {
      this.source = source;
      audioInstances.push(this);
    }

    play() {
      this.played = true;
      queueMicrotask(() => this.onended?.());
      return Promise.resolve();
    }

    pause() {}
  }
  const voice = new VoiceChat({
    environment: {
      AudioContext: HangingAudioContext,
      Audio: FakeAudio,
      URL: {
        createObjectURL: () => "blob:voice-timeout-test",
        revokeObjectURL() {},
      },
    },
    synthesizeSpeech: async () => new Blob(["x".repeat(80)], { type: "audio/wav" }),
  });
  voice.audioContext = new HangingAudioContext();
  const session = {
    controller: new AbortController(),
    cancelled: false,
    audio: null,
    audioSource: null,
    objectUrl: "",
    finishPlayback: null,
  };

  assert.equal(await voice.playAudioBlob(new Blob(["x".repeat(80)]), session, 20), true);
  assert.equal(audioInstances.length, 1);
  assert.equal(audioInstances[0].played, true);
});

test("AI voice uses generated audio first and releases its object URL after playback", async () => {
  const audioInstances = [];
  const revokedUrls = [];
  const requestedTexts = [];
  class FakeAudio {
    constructor(source) {
      this.source = source;
      this.played = false;
      audioInstances.push(this);
    }

    play() {
      this.played = true;
      queueMicrotask(() => this.onended?.());
      return Promise.resolve();
    }

    pause() { this.paused = true; }
  }
  const environment = {
    Audio: FakeAudio,
    URL: {
      createObjectURL(blob) {
        assert.equal(blob.type, "audio/wav");
        return `blob:test-${audioInstances.length + 1}`;
      },
      revokeObjectURL(url) { revokedUrls.push(url); },
    },
  };
  const voice = new VoiceChat({
    environment,
    synthesizeSpeech: async (text, signal) => {
      requestedTexts.push(text);
      assert.equal(signal.aborted, false);
      return new Blob(["x".repeat(80)], { type: "audio/wav" });
    },
  });

  assert.equal(voice.supportsAiOutput, true);
  assert.equal(voice.supportsOutput, true);
  assert.equal(await voice.speak("## Olá\n\nResponda **assim**."), true);
  assert.deepEqual(requestedTexts, ["Olá. Responda assim."]);
  assert.equal(audioInstances.length, 1);
  assert.equal(audioInstances[0].played, true);
  assert.deepEqual(revokedUrls, ["blob:test-1"]);
});

test("AI voice splits long replies into bounded requests and overlaps synthesis with playback", async () => {
  const chunks = [];
  const playbackOrder = [];
  const audioPromises = [];
  class FakeAudio {
    constructor(source) { this.source = source; }
    play() {
      playbackOrder.push(this.source);
      queueMicrotask(() => this.onended?.());
      return Promise.resolve();
    }
    pause() {}
  }
  const voice = new VoiceChat({
    environment: {
      Audio: FakeAudio,
      URL: {
        createObjectURL: (_blob) => `blob:${chunks.length}`,
        revokeObjectURL() {},
      },
    },
    synthesizeSpeech: async (text) => {
      chunks.push(text);
      const pending = Promise.resolve(new Blob(["x".repeat(80)], { type: "audio/wav" }));
      audioPromises.push(pending);
      return pending;
    },
  });
  const text = Array.from({ length: 430 }, (_, index) => `Frase ${index + 1}.`).join(" ");

  assert.equal(await voice.speak(text), true);
  assert.ok(chunks.length > 1);
  assert.ok(chunks.every((chunk) => chunk.length <= 3001));
  assert.equal(audioPromises.length, chunks.length);
  assert.equal(playbackOrder.length, chunks.length);
});

test("cancelling AI speech aborts its pending request without a fallback error", async () => {
  const errors = [];
  let signal;
  class FakeAudio {
    constructor() {}
    play() { return Promise.resolve(); }
    pause() {}
  }
  const voice = new VoiceChat({
    environment: {
      Audio: FakeAudio,
      URL: { createObjectURL: () => "blob:pending", revokeObjectURL() {} },
    },
    synthesizeSpeech: (_text, requestSignal) => new Promise((_resolve, reject) => {
      signal = requestSignal;
      requestSignal.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")), { once: true });
    }),
    onError: (error) => errors.push(error),
  });

  const speech = voice.speak("Resposta cancelável.");
  await Promise.resolve();
  voice.cancelSpeech();
  assert.equal(await speech, false);
  assert.equal(signal.aborted, true);
  assert.deepEqual(errors, []);
});

test("browser speech is used only when Gemini audio generation fails", async () => {
  const errors = [];
  const spoken = [];
  class FakeUtterance {
    constructor(text) { this.text = text; }
  }
  class FakeAudio {
    constructor() {}
    play() { return Promise.resolve(); }
    pause() {}
  }
  const voice = new VoiceChat({
    environment: {
      Audio: FakeAudio,
      URL: { createObjectURL: () => "blob:failed", revokeObjectURL() {} },
      SpeechSynthesisUtterance: FakeUtterance,
      speechSynthesis: {
        cancel() {},
        getVoices: () => [{ lang: "pt-BR", name: "Voz local" }],
        speak: (utterance) => spoken.push(utterance),
      },
    },
    synthesizeSpeech: async () => { throw new Error("provider unavailable"); },
    onError: (error) => errors.push(error),
  });

  assert.equal(await voice.speak("Resposta natural."), true);
  assert.deepEqual(errors, ["ai-speech-fallback"]);
  assert.equal(spoken.length, 1);
  assert.equal(spoken[0].text, "Resposta natural.");
});

test("speech text is split into bounded chunks and empty text produces no audio", () => {
  const text = Array.from({ length: 35 }, (_, index) => `Frase ${index + 1}.`).join(" ");
  const chunks = splitSpeechText(text, 60);

  assert.ok(chunks.length > 1);
  assert.ok(chunks.every((chunk) => chunk.length <= 61));
  assert.deepEqual(splitSpeechText("   "), []);
  assert.equal(cleanTextForSpeech(""), "");
});
