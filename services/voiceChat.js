const DEFAULT_SPEECH_LANGUAGE = "pt-BR";
const SPEECH_CHUNK_LIMIT = 280;

function getRecognitionConstructor(environment) {
  return environment?.SpeechRecognition ?? environment?.webkitSpeechRecognition ?? null;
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
    onState = () => {},
    onDraft = () => {},
    onSubmit = () => {},
    onError = () => {},
  } = {}) {
    this.environment = environment;
    this.language = language;
    this.handlers = { onState, onDraft, onSubmit, onError };
    this.activeSession = null;
  }

  get supportsInput() {
    return typeof getRecognitionConstructor(this.environment) === "function";
  }

  get supportsOutput() {
    return typeof this.environment?.SpeechSynthesisUtterance === "function"
      && typeof this.environment?.speechSynthesis?.speak === "function";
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

  speak(value) {
    if (!this.supportsOutput) return false;
    const speechSynthesis = this.environment.speechSynthesis;
    const Utterance = this.environment.SpeechSynthesisUtterance;
    const chunks = splitSpeechText(cleanTextForSpeech(value));
    if (!chunks.length) return false;

    try {
      speechSynthesis.cancel();
      const voices = typeof speechSynthesis.getVoices === "function" ? speechSynthesis.getVoices() : [];
      const selectedVoice = voices.find((voice) => voice.lang?.toLowerCase() === this.language.toLowerCase())
        ?? voices.find((voice) => voice.lang?.toLowerCase().startsWith("pt-"));
      for (const chunk of chunks) {
        const utterance = new Utterance(chunk);
        utterance.lang = this.language;
        if (selectedVoice) utterance.voice = selectedVoice;
        speechSynthesis.speak(utterance);
      }
      return true;
    } catch {
      return false;
    }
  }

  cancelSpeech() {
    try {
      this.environment?.speechSynthesis?.cancel?.();
    } catch {
      // Audio output may be unavailable or already closed by the browser.
    }
  }

  dispose() {
    this.cancelListening();
    this.cancelSpeech();
  }
}
