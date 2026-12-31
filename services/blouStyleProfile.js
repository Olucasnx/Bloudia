const MIN_SAMPLES_FOR_STYLE = 3;
const MAX_SAMPLES = 100;
const MAX_TEXT_LENGTH = 1600;

function finiteRate(value) {
  const number = Number(value);
  return Number.isFinite(number) ? Math.min(1, Math.max(0, number)) : 0;
}

function normalizeProfile(candidate = {}) {
  const source = candidate && typeof candidate === "object" ? candidate : {};
  return {
    schemaVersion: 1,
    samples: Math.min(MAX_SAMPLES, Math.max(0, Math.floor(Number(source.samples) || 0))),
    averageWords: Math.min(500, Math.max(0, Number(source.averageWords) || 0)),
    casualRate: finiteRate(source.casualRate),
    formalRate: finiteRate(source.formalRate),
    emojiRate: finiteRate(source.emojiRate),
    expressiveRate: finiteRate(source.expressiveRate),
    updatedAt: Math.max(0, Number(source.updatedAt) || 0),
  };
}

function hasMarker(text, pattern) {
  return pattern.test(text);
}

function nextMean(previous, sample, samples) {
  if (samples < MAX_SAMPLES) return ((previous * samples) + sample) / (samples + 1);
  return (previous * 0.98) + (sample * 0.02);
}

export class BlouStyleProfile {
  constructor(state = null) {
    this.state = normalizeProfile(state ?? {});
  }

  recordMessage(input) {
    if (typeof input !== "string") return false;
    const text = input.slice(0, MAX_TEXT_LENGTH).trim();
    const words = text.match(/[\p{L}\p{N}]+(?:['’][\p{L}\p{N}]+)*/gu) ?? [];
    if (!words.length) return false;

    const casual = hasMarker(text, /(?:^|[^\p{L}])(?:vc|cê|tá|tô|pra|valeu|oi|kkk+|haha+)(?=$|[^\p{L}])/iu);
    const formal = hasMarker(text, /(?:^|[^\p{L}])(?:por favor|agradeço|poderia|gostaria|prezado|prezada|senhor|senhora)(?=$|[^\p{L}])/iu);
    const emoji = /\p{Extended_Pictographic}/u.test(text);
    const expressive = /[!?]{2,}|\.{3,}|\b[A-ZÁÉÍÓÚÃÕÇ]{4,}\b/u.test(text);
    const previousSamples = this.state.samples;
    const nextSamples = Math.min(MAX_SAMPLES, previousSamples + 1);
    this.state.averageWords = nextMean(this.state.averageWords, words.length, previousSamples);
    this.state.casualRate = nextMean(this.state.casualRate, Number(casual), previousSamples);
    this.state.formalRate = nextMean(this.state.formalRate, Number(formal), previousSamples);
    this.state.emojiRate = nextMean(this.state.emojiRate, Number(emoji), previousSamples);
    this.state.expressiveRate = nextMean(this.state.expressiveRate, Number(expressive), previousSamples);
    this.state.samples = nextSamples;
    this.state.updatedAt = Date.now();
    return true;
  }

  getSummary() {
    const { samples, averageWords, casualRate, formalRate, emojiRate, expressiveRate } = this.state;
    if (samples < MIN_SAMPLES_FOR_STYLE) return `Em formação · ${samples}/${MIN_SAMPLES_FOR_STYLE} mensagens`;

    const length = averageWords < 14 ? "Direto" : averageWords > 28 ? "Detalhado" : "Equilibrado";
    const tone = casualRate >= 0.38 && casualRate > formalRate
      ? "Tom informal"
      : formalRate >= 0.32 && formalRate > casualRate
        ? "Tom formal"
        : "Tom neutro";
    const cues = [length, tone];
    if (emojiRate >= 0.28) cues.push("Emojis ocasionais");
    if (expressiveRate >= 0.32) cues.push("Pontuação expressiva");
    return cues.join(" · ");
  }

  getPrompt() {
    if (this.state.samples < MIN_SAMPLES_FOR_STYLE) return "";
    const { averageWords, casualRate, formalRate, emojiRate, expressiveRate } = this.state;
    const directions = [];
    if (averageWords < 14) directions.push("prefira respostas concisas e diretas");
    else if (averageWords > 28) directions.push("inclua contexto e explicações mais completas quando forem úteis");
    else directions.push("use respostas equilibradas, sem excesso de detalhes");
    if (casualRate >= 0.38 && casualRate > formalRate) directions.push("mantenha um tom informal e cordial");
    else if (formalRate >= 0.32 && formalRate > casualRate) directions.push("prefira um tom mais formal e cordial");
    if (emojiRate >= 0.28) directions.push("use emojis com moderação, apenas quando combinarem com a conversa");
    if (expressiveRate >= 0.32) directions.push("acompanhe com leveza a pontuação expressiva, sem exagerar");
    return `Adapte sutilmente o estilo da resposta a padrões agregados de escrita: ${directions.join("; ")}. Não copie frases, erros, nomes nem dados pessoais do usuário; não deduza emoções ou personalidade a partir desses sinais.`;
  }

  exportState() {
    return { ...this.state };
  }

  reset() {
    this.state = normalizeProfile();
    return this.exportState();
  }
}

export const BLOU_STYLE_MIN_SAMPLES = MIN_SAMPLES_FOR_STYLE;
