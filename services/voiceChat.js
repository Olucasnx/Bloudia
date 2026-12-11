const DEFAULT_SPEECH_LANGUAGE = "pt-BR";
const SPEECH_CHUNK_LIMIT = 280;
const AI_SPEECH_CHUNK_LIMIT = 3000;

function getRecognitionConstructor(environment) {
  return environment?.SpeechRecognition ?? environment?.webkitSpeechRecognition ?? null;
}

function getAudioContextConstructor(environment) {
  return environment?.AudioContext ?? environment?.webkitAudioContext ?? null;
}

function decodeAudioData(context, arrayBuffer) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const succeed = (buffer) => {
      if (settled) return;
      settled = true;
      resolve(buffer);
    };
    const fail = (error) => {
      if (settled) return;
      settled = true;
      reject(error);
    };

    try {
      const decoded = context.decodeAudioData(arrayBuffer, succeed, fail);
      if (decoded && typeof decoded.then === "function") decoded.then(succeed, fail);
    } catch (error) {
      fail(error);
    }
  });
}

function joinDraft(initialText, recognizedText) {
  const initial = String(initialText ?? "").trim();
  const recognized = String(recognizedText ?? "").trim();
  if (!initial) return recognized;
  if (!recognized) return initial;
  return `${initial} ${recognized}`;
}

export function cleanTextForSpeech(value) {
  return String(value ?? "")
    .replace(/```[\s\S]*?```/g, " trecho de código omitido ")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/^\s{0,3}#{1,6}\s*/gm, "")
    .replace(/^\s*>\s?/gm, "")
    .replace(/^\s*(?:[-+*]\s+|\d+[.)]\s+)/gm, "")
    .replace(/<[^>]*>/g, " ")
    .replace(/[|*_~]/g, " ")
    .replace(/\r\n?/g, "\n")
    .replace(/\n+/g, ". ")
    .replace(/(?:\.\s*){2,}/g, ". ")
    .replace(/\s+([,.;:!?])/g, "$1")
    .replace(/([.!?])(?=[^\s])/g, "$1 ")
    .replace(/\s+/g, " ")
    .trim();
}

export function splitSpeechText(value, maximumLength = SPEECH_CHUNK_LIMIT) {
  const text = String(value ?? "").trim();
  const limit = Math.max(40, Number(maximumLength) || SPEECH_CHUNK_LIMIT);
  if (!text) return [];

  const chunks = [];
  let remaining = text;
  while (remaining.length > limit) {
    const punctuationPositions = [
      remaining.lastIndexOf(". ", limit),
      remaining.lastIndexOf("! ", limit),
      remaining.lastIndexOf("? ", limit),
      remaining.lastIndexOf("; ", limit),
    ];
    let splitAt = Math.max(...punctuationPositions);
    if (splitAt >= limit * 0.45) splitAt += 1;
    else splitAt = remaining.lastIndexOf(" ", limit);
    if (splitAt <= 0) splitAt = limit;

    const chunk = remaining.slice(0, splitAt).trim();
    if (chunk) chunks.push(chunk);
    remaining = remaining.slice(splitAt).trim();
  }
  if (remaining) chunks.push(remaining);
  return chunks;
}

export class VoiceChat {
  constructor({
    environment = globalThis,
    language = DEFAULT_SPEECH_LANGUAGE,
    synthesizeSpeech = null,
    onState = () => {},
    onDraft = () => {},
    onSubmit = () => {},
    onError = () => {},
  } = {}) {
    this.environment = environment;
    this.language = language;
    this.synthesizeSpeech = typeof synthesizeSpeech === "function" ? synthesizeSpeech : null;
    this.handlers = { onState, onDraft, onSubmit, onError };
    this.activeSession = null;
    this.activeSpeech = null;
    this.activeBrowserSpeech = null;
    this.audioContext = null;
  }

  get supportsInput() {
    return typeof getRecognitionConstructor(this.environment) === "function";
  }

  get supportsBrowserOutput() {
    return typeof this.environment?.SpeechSynthesisUtterance === "function"
      && typeof this.environment?.speechSynthesis?.speak === "function";
  }

  get supportsAudioContext() {
    return typeof getAudioContextConstructor(this.environment) === "function";
  }

  get supportsAudioElement() {
    return typeof this.environment?.Audio === "function"
      && typeof this.environment?.URL?.createObjectURL === "function";
  }

  get supportsAiOutput() {
    return Boolean(this.synthesizeSpeech) && (this.supportsAudioContext || this.supportsAudioElement);
  }

  get supportsOutput() {
    return this.supportsAiOutput || this.supportsBrowserOutput;
  }

  preparePlayback() {
    const AudioContext = getAudioContextConstructor(this.environment);
    if (typeof AudioContext === "function") {
      try {
        if (!this.audioContext || this.audioContext.state === "closed") this.audioContext = new AudioContext();
        const resume = this.audioContext.resume?.();
        if (resume && typeof resume.catch === "function") resume.catch(() => {});
        return true;
      } catch {
        this.audioContext = null;
      }
    }

    try {
      this.environment?.speechSynthesis?.resume?.();
    } catch {
      // Some browsers need no explicit resume; playback will report failures separately.
    }
    return false;
  }

  get isListening() {
    return Boolean(this.activeSession);
  }

  startListening({ initialText = "", autoSubmit = false } = {}) {
    const Recognition = getRecognitionConstructor(this.environment);
    if (typeof Recognition !== "function") {
      this.handlers.onError("unsupported");
      return false;
    }
    if (this.activeSession) return false;

    this.cancelSpeech();
    let recognition;
    try {
      recognition = new Recognition();
    } catch {
      this.handlers.onError("start-failed");
      return false;
    }

    const session = {
      recognition,
      initialText: String(initialText ?? "").trim(),
      finalText: "",
      interimText: "",
      autoSubmit: Boolean(autoSubmit),
      error: "",
      cancelled: false,
    };
    this.activeSession = session;

    recognition.lang = this.language;
    recognition.continuous = false;
    recognition.interimResults = true;
    recognition.maxAlternatives = 1;
    recognition.onresult = (event) => {
      if (this.activeSession !== session) return;
      const finalParts = [];
      const interimParts = [];
      for (const result of Array.from(event?.results ?? [])) {
        const transcript = String(result?.[0]?.transcript ?? "").trim();
        if (!transcript) continue;
        (result.isFinal ? finalParts : interimParts).push(transcript);
      }
      session.finalText = finalParts.join(" ").trim();
      session.interimText = interimParts.join(" ").trim();
      this.handlers.onDraft(joinDraft(session.initialText, [session.finalText, session.interimText].filter(Boolean).join(" ")));
    };
    recognition.onerror = (event) => {
      if (this.activeSession !== session) return;
      const error = String(event?.error ?? "unknown");
      session.error = error;
      if (error !== "aborted") this.handlers.onError(error);
    };
    recognition.onend = () => {
      if (this.activeSession !== session) return;
      this.activeSession = null;
      this.handlers.onState("idle");
      const recognizedText = session.finalText || session.interimText;
      this.handlers.onDraft(joinDraft(session.initialText, recognizedText));
      if (session.autoSubmit && session.finalText && !session.error && !session.cancelled) {
        this.handlers.onSubmit();
      }
    };

    try {
      recognition.start();
    } catch (error) {
      this.activeSession = null;
      session.cancelled = true;
      this.handlers.onState("idle");
      this.handlers.onError(error?.name === "InvalidStateError" ? "already-started" : "start-failed");
      return false;
    }
    this.handlers.onState("listening");
    return true;
  }

  stopListening() {
    const session = this.activeSession;
    if (!session) return false;
    try {
      session.recognition.stop();
    } catch {
      this.cancelListening();
      return false;
    }
    return true;
  }

  cancelListening() {
    const session = this.activeSession;
    if (!session) return false;
    session.cancelled = true;
    this.activeSession = null;
    try {
      session.recognition.abort();
    } catch {
      // The recognition session may already have ended.
    }
    this.handlers.onState("idle");
    return true;
  }

  async speak(value, { waitForEnd = false } = {}) {
    const text = cleanTextForSpeech(value);
    if (!text) return false;

    this.cancelSpeech();
    if (this.supportsAiOutput) return this.speakWithAi(text, { waitForBrowserEnd: waitForEnd });
    const played = await this.speakWithBrowser(text, { waitForEnd });
    if (!played) this.handlers.onError("browser-speech-failed");
    return played;
  }

  async speakWithAi(text, { waitForBrowserEnd = false } = {}) {
    const session = {
      controller: new AbortController(),
      audio: null,
      audioSource: null,
      objectUrl: "",
      finishPlayback: null,
      cancelled: false,
      playedAny: false,
      waitForBrowserEnd,
    };
    this.activeSpeech = session;

    const chunks = splitSpeechText(text, AI_SPEECH_CHUNK_LIMIT);
    let completedChunks = 0;
    const requestChunk = (chunk) => Promise.resolve()
      .then(() => this.synthesizeSpeech(chunk, session.controller.signal))
      .then((blob) => ({ blob, error: null }), (error) => ({ blob: null, error }));

    try {
      let audioResult = requestChunk(chunks[0]);
      for (let index = 0; index < chunks.length; index += 1) {
        const result = await audioResult;
        if (session.cancelled || session.controller.signal.aborted || this.activeSpeech !== session) return false;
        if (result.error) throw result.error;
        if (!result.blob || Number(result.blob.size) <= 44) throw new Error("speech_audio_empty");

        if (index + 1 < chunks.length) audioResult = requestChunk(chunks[index + 1]);
        const played = await this.playAudioBlob(result.blob, session);
        if (session.cancelled || session.controller.signal.aborted) return false;
        if (!played) throw new Error("speech_audio_playback_failed");
        session.playedAny = true;
        completedChunks = index + 1;
      }
      if (this.activeSpeech === session) this.activeSpeech = null;
      return true;
    } catch (error) {
      if (session.cancelled || session.controller.signal.aborted) return false;
      session.controller.abort();
      if (this.activeSpeech === session) this.activeSpeech = null;
      this.releaseAudioSession(session);

      const remainingText = chunks.slice(completedChunks).join(" ").trim();
      if (remainingText && this.supportsBrowserOutput) {
        this.handlers.onError("ai-speech-fallback");
        const fallback = await this.speakWithBrowser(remainingText, { waitForEnd: session.waitForBrowserEnd });
        if (!fallback) this.handlers.onError("browser-speech-failed");
        return fallback;
      }
      this.handlers.onError(session.playedAny ? "ai-speech-interrupted" : "ai-speech-failed");
      return false;
    } finally {
      if (this.activeSpeech === session) this.activeSpeech = null;
      this.releaseAudioSession(session);
    }
  }

  async playAudioBlob(blob, session) {
    if (this.supportsAudioContext) {
      const played = await this.playAudioWithContext(blob, session);
      if (played || session.cancelled || session.controller.signal.aborted) return played;
    }
    return this.playAudioWithElement(blob, session);
  }

  async playAudioWithContext(blob, session) {
    let context = this.audioContext;
    if (!context || context.state === "closed") {
      this.preparePlayback();
      context = this.audioContext;
    }
    if (!context || context.state === "closed") return false;

    try {
      if (context.state !== "running") await context.resume();
      if (session.cancelled || session.controller.signal.aborted || context.state === "closed") return false;
      const encodedAudio = await blob.arrayBuffer();
      const decodedAudio = await decodeAudioData(context, encodedAudio);
      if (session.cancelled || session.controller.signal.aborted) return false;

      return new Promise((resolve) => {
        let settled = false;
        let source;
        const finish = (played) => {
          if (settled) return;
          settled = true;
          if (session.finishPlayback === finish) session.finishPlayback = null;
          if (session.audioSource === source) session.audioSource = null;
          if (source) {
            source.onended = null;
            if (!played) {
              try { source.stop?.(); } catch { /* source may not have started or may already have ended */ }
            }
            try { source.disconnect?.(); } catch { /* audio source may already be disconnected */ }
          }
          resolve(Boolean(played));
        };

        try {
          source = context.createBufferSource();
          source.buffer = decodedAudio;
          source.connect(context.destination);
          session.audioSource = source;
          session.finishPlayback = finish;
          source.onended = () => finish(true);
          source.start(0);
        } catch {
          finish(false);
        }
      });
    } catch {
      return false;
    }
  }

  playAudioWithElement(blob, session) {
    return new Promise((resolve) => {
      let objectUrl = "";
      try {
        objectUrl = this.environment.URL.createObjectURL(blob);
        session.objectUrl = objectUrl;
        session.audio = new this.environment.Audio(objectUrl);
      } catch {
        if (objectUrl) {
          try { this.environment.URL.revokeObjectURL?.(objectUrl); } catch { /* URL revocation is best-effort */ }
        }
        session.objectUrl = "";
        session.audio = null;
        resolve(false);
        return;
      }

      let settled = false;
      const finish = (played) => {
        if (settled) return;
        settled = true;
        session.finishPlayback = null;
        this.releaseAudioSession(session);
        resolve(played);
      };
      session.finishPlayback = finish;
      session.audio.onended = () => finish(true);
      session.audio.onerror = () => finish(false);

      try {
        const playback = session.audio.play();
        if (playback && typeof playback.then === "function") {
          playback.catch(() => finish(false));
        }
      } catch {
        finish(false);
      }
    });
  }

  releaseAudioSession(session) {
    if (session?.audioSource) {
      session.audioSource.onended = null;
      try { session.audioSource.stop?.(); } catch { /* source may have already ended */ }
      try { session.audioSource.disconnect?.(); } catch { /* source may already be disconnected */ }
      session.audioSource = null;
    }
    if (session?.audio) {
      session.audio.onended = null;
      session.audio.onerror = null;
      try { session.audio.pause?.(); } catch { /* playback may already be stopped */ }
      session.audio = null;
    }
    if (session?.objectUrl) {
      try { this.environment.URL?.revokeObjectURL?.(session.objectUrl); } catch { /* URL revocation is best-effort */ }
      session.objectUrl = "";
    }
  }

  speakWithBrowser(value, { waitForEnd = false } = {}) {
    if (!this.supportsBrowserOutput) return false;
    const speechSynthesis = this.environment.speechSynthesis;
    const Utterance = this.environment.SpeechSynthesisUtterance;
    const chunks = splitSpeechText(value);
    if (!chunks.length) return false;

    let utterances;
    try {
      const voices = typeof speechSynthesis.getVoices === "function" ? speechSynthesis.getVoices() : [];
      const selectedVoice = voices.find((voice) => voice.lang?.toLowerCase() === this.language.toLowerCase())
        ?? voices.find((voice) => voice.lang?.toLowerCase().startsWith("pt-"));
      utterances = chunks.map((chunk) => {
        const utterance = new Utterance(chunk);
        utterance.lang = this.language;
        if (selectedVoice) utterance.voice = selectedVoice;
        return utterance;
      });
    } catch {
      return false;
    }

    if (!waitForEnd) {
      try {
        for (const utterance of utterances) speechSynthesis.speak(utterance);
        return true;
      } catch {
        return false;
      }
    }

    return new Promise((resolve) => {
      const session = { utterances, remaining: utterances.length, finish: null, timeoutId: null };
      const clearPlaybackTimer = () => {
        if (!session.timeoutId) return;
        clearTimeout(session.timeoutId);
        session.timeoutId = null;
      };
      const schedulePlaybackTimeout = (duration) => {
        clearPlaybackTimer();
        session.timeoutId = setTimeout(fail, duration);
      };
      const finish = (played) => {
        if (!session.finish) return;
        session.finish = null;
        clearPlaybackTimer();
        for (const utterance of utterances) {
          utterance.onstart = null;
          utterance.onend = null;
          utterance.onerror = null;
        }
        if (this.activeBrowserSpeech === session) this.activeBrowserSpeech = null;
        resolve(Boolean(played));
      };
      session.finish = finish;
      this.activeBrowserSpeech = session;

      const fail = () => {
        finish(false);
        try { speechSynthesis.cancel?.(); } catch { /* playback may already be stopped */ }
      };

      try {
        schedulePlaybackTimeout(12_000);
        for (const utterance of utterances) {
          utterance.onstart = () => {
            const expectedDuration = Math.max(12_000, Math.min(45_000, String(utterance.text ?? "").length * 80 + 5_000));
            schedulePlaybackTimeout(expectedDuration);
          };
          utterance.onend = () => {
            session.remaining -= 1;
            if (session.remaining <= 0) finish(true);
          };
          utterance.onerror = fail;
          speechSynthesis.speak(utterance);
        }
      } catch {
        fail();
      }
    });
  }

  cancelSpeech() {
    const session = this.activeSpeech;
    this.activeSpeech = null;
    if (session) {
      session.cancelled = true;
      try { session.controller.abort(); } catch { /* request may already be complete */ }
      try { session.finishPlayback?.(false); } catch { /* playback may already have ended */ }
      this.releaseAudioSession(session);
    }
    this.cancelBrowserSpeech();
  }

  cancelBrowserSpeech() {
    const session = this.activeBrowserSpeech;
    this.activeBrowserSpeech = null;
    try { session?.finish?.(false); } catch { /* speech session may already have ended */ }
    try {
      this.environment?.speechSynthesis?.cancel?.();
    } catch {
      // Audio output may be unavailable or already closed by the browser.
    }
  }

  dispose() {
    this.cancelListening();
    this.cancelSpeech();
    try { this.audioContext?.close?.(); } catch { /* audio context may already be closed */ }
    this.audioContext = null;
  }
}
