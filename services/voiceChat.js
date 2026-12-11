const DEFAULT_SPEECH_LANGUAGE = "pt-BR";
const SPEECH_CHUNK_LIMIT = 280;
const AI_SPEECH_CHUNK_LIMIT = 3000;
const AUDIO_PREPARE_TIMEOUT_MS = 8000;
const SPEECH_GENERATION_TIMEOUT_MS = 20000;
const MIN_AUDIO_PLAYBACK_TIMEOUT_MS = 15000;
const MAX_AUDIO_PLAYBACK_TIMEOUT_MS = 240000;

function withTimeout(promise, timeoutMs) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const timeoutId = setTimeout(() => {
      settled = true;
      reject(new Error("voice_audio_timeout"));
    }, Math.max(1, Number(timeoutMs) || AUDIO_PREPARE_TIMEOUT_MS));
    Promise.resolve(promise).then((value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeoutId);
      resolve(value);
    }, (error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeoutId);
      reject(error);
    });
  });
}

function audioPlaybackTimeout(value) {
  const estimatedDuration = 8000 + String(value ?? "").length * 105;
  return Math.max(MIN_AUDIO_PLAYBACK_TIMEOUT_MS, Math.min(MAX_AUDIO_PLAYBACK_TIMEOUT_MS, estimatedDuration));
}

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

function hasMasculineVoiceHint(voice) {
  const hints = [voice?.gender, voice?.name, voice?.voiceURI].filter(Boolean).join(" ");
  return /\b(?:male|masculine|masculino|masculina|homem|man)\b/i.test(hints);
}

function selectBrowserSpeechVoice(voices, language) {
  const requestedLanguage = String(language ?? DEFAULT_SPEECH_LANGUAGE).toLowerCase();
  const portugueseVoices = voices.filter((voice) => String(voice?.lang ?? "").toLowerCase().startsWith("pt-"));
  const exactLanguageVoices = portugueseVoices.filter((voice) => String(voice?.lang ?? "").toLowerCase() === requestedLanguage);
  const otherPortugueseVoices = portugueseVoices.filter((voice) => !exactLanguageVoices.includes(voice));
  return [...exactLanguageVoices, ...otherPortugueseVoices].find(hasMasculineVoiceHint)
    ?? exactLanguageVoices[0]
    ?? otherPortugueseVoices[0]
    ?? null;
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
    speechGenerationTimeoutMs = SPEECH_GENERATION_TIMEOUT_MS,
    onState = () => {},
    onDraft = () => {},
    onSubmit = () => {},
    onError = () => {},
    onPlaybackState = () => {},
  } = {}) {
    this.environment = environment;
    this.language = language;
    this.synthesizeSpeech = typeof synthesizeSpeech === "function" ? synthesizeSpeech : null;
    this.speechGenerationTimeoutMs = Math.max(1, Number(speechGenerationTimeoutMs) || SPEECH_GENERATION_TIMEOUT_MS);
    this.handlers = { onState, onDraft, onSubmit, onError, onPlaybackState };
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
    try {
      this.environment?.speechSynthesis?.resume?.();
    } catch {
      // Some browsers need no explicit resume; playback will report failures separately.
    }

    const AudioContext = getAudioContextConstructor(this.environment);
    if (typeof AudioContext === "function") {
      try {
        if (!this.audioContext || this.audioContext.state === "closed") this.audioContext = new AudioContext();
        const context = this.audioContext;
        const resume = context.resume?.();
        if (resume && typeof resume.catch === "function") resume.catch(() => {});
        try {
          const source = context.createBufferSource?.();
          const buffer = context.createBuffer?.(1, 1, context.sampleRate || 24000);
          if (source && buffer) {
            source.buffer = buffer;
            source.connect(context.destination);
            source.onended = () => {
              source.onended = null;
              try { source.disconnect?.(); } catch { /* source may already be disconnected */ }
            };
            source.start(0);
          }
        } catch {
          // Resuming the context is still useful even if the silent priming buffer is unsupported.
        }
        return true;
      } catch {
        this.audioContext = null;
      }
    }

    return false;
  }

  notifyPlaybackStarted(session) {
    if (!session || session.cancelled || session.playbackStarted) return;
    session.playbackStarted = true;
    try { this.handlers.onPlaybackState("started"); } catch { /* UI updates must not interrupt audio output */ }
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
      stopRequested: false,
      submitted: false,
    };
    this.activeSession = session;

    recognition.lang = this.language;
    recognition.continuous = false;
    recognition.interimResults = true;
    recognition.maxAlternatives = 1;
    recognition.onresult = (event) => {
      if (this.activeSession !== session || session.submitted) return;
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

      if (session.autoSubmit && session.finalText && !session.interimText && !session.error && !session.cancelled && !session.stopRequested) {
        session.stopRequested = true;
        try { recognition.stop(); } catch { /* recognition may already be finishing */ }
      }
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
      if (session.submitted) return;

      const recognizedText = [session.finalText, session.interimText].filter(Boolean).join(" ");
      this.handlers.onDraft(joinDraft(session.initialText, recognizedText));
      if (session.autoSubmit && session.finalText && !session.error && !session.cancelled) {
        session.submitted = true;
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
      playbackStarted: false,
      waitForBrowserEnd,
    };
    this.activeSpeech = session;

    const chunks = splitSpeechText(text, AI_SPEECH_CHUNK_LIMIT);
    let completedChunks = 0;
    const requestChunk = (chunk) => {
      const requestController = new AbortController();
      const abortFromSession = () => requestController.abort();
      if (session.controller.signal.aborted) requestController.abort();
      else session.controller.signal.addEventListener("abort", abortFromSession, { once: true });
      let timeoutId = null;
      const request = Promise.resolve().then(() => this.synthesizeSpeech(chunk, requestController.signal));
      const timeout = new Promise((_resolve, reject) => {
        timeoutId = setTimeout(() => {
          const error = new Error("speech_generation_timeout");
          error.code = "SPEECH_GENERATION_TIMEOUT";
          requestController.abort();
          reject(error);
        }, this.speechGenerationTimeoutMs);
      });

      return Promise.race([request, timeout])
        .then((blob) => ({ blob, error: null }), (error) => ({ blob: null, error }))
        .finally(() => {
          if (timeoutId) clearTimeout(timeoutId);
          session.controller.signal.removeEventListener("abort", abortFromSession);
        });
    };

    try {
      let audioResult = requestChunk(chunks[0]);
      for (let index = 0; index < chunks.length; index += 1) {
        const result = await audioResult;
        if (session.cancelled || this.activeSpeech !== session) return false;
        if (result.error) throw result.error;
        if (!result.blob || Number(result.blob.size) <= 44) throw new Error("speech_audio_empty");

        if (index + 1 < chunks.length) audioResult = requestChunk(chunks[index + 1]);
        const played = await this.playAudioBlob(result.blob, session, audioPlaybackTimeout(chunks[index]));
        if (session.cancelled) return false;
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

  async playAudioBlob(blob, session, timeoutMs = MIN_AUDIO_PLAYBACK_TIMEOUT_MS) {
    if (this.supportsAudioContext) {
      const played = await this.playAudioWithContext(blob, session, timeoutMs);
      if (played || session.cancelled || session.controller.signal.aborted) return played;
    }
    return this.playAudioWithElement(blob, session, timeoutMs);
  }

  async playAudioWithContext(blob, session, timeoutMs = MIN_AUDIO_PLAYBACK_TIMEOUT_MS) {
    let context = this.audioContext;
    if (!context || context.state === "closed") {
      this.preparePlayback();
      context = this.audioContext;
    }
    if (!context || context.state === "closed") return false;

    try {
      if (context.state !== "running") {
        const resumed = context.resume?.();
        if (resumed && typeof resumed.then === "function") {
          await withTimeout(resumed, Math.min(AUDIO_PREPARE_TIMEOUT_MS, timeoutMs));
        }
      }
      if (session.cancelled || session.controller.signal.aborted || context.state !== "running") return false;
      const prepareTimeout = Math.min(AUDIO_PREPARE_TIMEOUT_MS, timeoutMs);
      const encodedAudio = await withTimeout(blob.arrayBuffer(), prepareTimeout);
      const decodedAudio = await withTimeout(decodeAudioData(context, encodedAudio), prepareTimeout);
      if (session.cancelled || session.controller.signal.aborted) return false;

      return new Promise((resolve) => {
        let settled = false;
        let source;
        let playbackTimeoutId = null;
        const finish = (played) => {
          if (settled) return;
          settled = true;
          if (playbackTimeoutId) clearTimeout(playbackTimeoutId);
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
          playbackTimeoutId = setTimeout(() => finish(false), timeoutMs);
          source.start(0);
          this.notifyPlaybackStarted(session);
        } catch {
          finish(false);
        }
      });
    } catch {
      return false;
    }
  }

  playAudioWithElement(blob, session, timeoutMs = MIN_AUDIO_PLAYBACK_TIMEOUT_MS) {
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
      let playbackTimeoutId = null;
      const finish = (played) => {
        if (settled) return;
        settled = true;
        if (playbackTimeoutId) clearTimeout(playbackTimeoutId);
        session.finishPlayback = null;
        this.releaseAudioSession(session);
        resolve(played);
      };
      session.finishPlayback = finish;
      session.audio.onplaying = () => this.notifyPlaybackStarted(session);
      session.audio.onended = () => finish(true);
      session.audio.onerror = () => finish(false);
      playbackTimeoutId = setTimeout(() => finish(false), timeoutMs);

      try {
        const playback = session.audio.play();
        if (playback && typeof playback.then === "function") {
          playback.then(() => this.notifyPlaybackStarted(session), () => finish(false));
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
      session.audio.onplaying = null;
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
    try { speechSynthesis.resume?.(); } catch { /* speech may already be active */ }
    const chunks = splitSpeechText(value);
    if (!chunks.length) return false;

    let utterances;
    try {
      const voices = typeof speechSynthesis.getVoices === "function" ? speechSynthesis.getVoices() : [];
      const selectedVoice = selectBrowserSpeechVoice(voices, this.language);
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
      const session = { playbackStarted: false };
      try {
        for (const utterance of utterances) {
          utterance.onstart = () => this.notifyPlaybackStarted(session);
          speechSynthesis.speak(utterance);
        }
        return true;
      } catch {
        return false;
      }
    }

    return new Promise((resolve) => {
      const session = { utterances, remaining: utterances.length, finish: null, timeoutId: null, playbackStarted: false };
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
            this.notifyPlaybackStarted(session);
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
    if (session) session.cancelled = true;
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
