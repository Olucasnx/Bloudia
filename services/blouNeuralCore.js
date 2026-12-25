const EVENTS = Object.freeze(["pet_open", "pet_click", "chat_open", "message_sent", "voice_used"]);
const BEHAVIORS = Object.freeze(["curious", "attentive", "playful", "calm"]);
const EVENT_INDEX = new Map(EVENTS.map((event, index) => [event, index]));
const DEFAULT_BIASES = Object.freeze([0.12, 0.08, 0.04, 0]);

function clamp(value, minimum, maximum) {
  return Math.min(maximum, Math.max(minimum, Number(value) || 0));
}

function matrix(rows, columns, source) {
  return Array.from({ length: rows }, (_, row) => Array.from(
    { length: columns },
    (_, column) => clamp(source?.[row]?.[column], -1, 1),
  ));
}

function normalizeState(candidate = {}) {
  const source = candidate && typeof candidate === "object" ? candidate : {};
  return {
    schemaVersion: 1,
    enabled: source.enabled === true,
    weights: matrix(BEHAVIORS.length, EVENTS.length, source.weights),
    eligibility: matrix(BEHAVIORS.length, EVENTS.length, source.eligibility),
    lastPostAt: Array.from({ length: BEHAVIORS.length }, (_, index) => (
      source.lastPostAt?.[index] !== null && source.lastPostAt?.[index] !== undefined && Number.isFinite(Number(source.lastPostAt[index])) ? Number(source.lastPostAt[index]) : null
    )),
    lastInput: Number.isInteger(source.lastInput) && source.lastInput >= 0 && source.lastInput < EVENTS.length
      ? source.lastInput : null,
    eventCount: Math.max(0, Math.floor(Number(source.eventCount) || 0)),
    feedbackCount: Math.max(0, Math.floor(Number(source.feedbackCount) || 0)),
    behaviorCounts: Object.fromEntries(BEHAVIORS.map((name) => [
      name,
      Math.max(0, Math.floor(Number(source.behaviorCounts?.[name]) || 0)),
    ])),
    updatedAt: Number(source.updatedAt) || Date.now(),
  };
}

export class BlouNeuralCore {
  constructor(state = null) {
    this.state = normalizeState(state ?? {});
  }

  setEnabled(enabled) {
    this.state.enabled = Boolean(enabled);
    this.state.updatedAt = Date.now();
    return this.state.enabled;
  }

  recordEvent(eventName, timestamp = Date.now()) {
    const input = EVENT_INDEX.get(String(eventName));
    if (input === undefined || !this.state.enabled) {
      return { learned: false, behavior: this.chooseBehavior(eventName) };
    }

    const scores = BEHAVIORS.map((_, output) => (
      this.state.weights[output][input] + DEFAULT_BIASES[output]
    ));
    let selected = 0;
    for (let index = 1; index < scores.length; index += 1) {
      if (scores[index] > scores[selected]) selected = index;
    }

    for (let output = 0; output < BEHAVIORS.length; output += 1) {
      const previousPost = this.state.lastPostAt[output];
      if (previousPost === null) continue;
      const delta = previousPost - timestamp;
      const change = delta >= 0
        ? 0.035 * Math.exp(-delta / 1200)
        : -0.028 * Math.exp(delta / 1200);
      this.state.eligibility[output][input] = clamp(
        this.state.eligibility[output][input] + change,
        -1,
        1,
      );
    }

    // The selected output fires after the input event: a zero-lag potentiation trace.
    this.state.eligibility[selected][input] = clamp(
      this.state.eligibility[selected][input] + 0.035,
      -1,
      1,
    );
    this.state.lastPostAt[selected] = timestamp;
    this.state.lastInput = input;
    this.state.eventCount += 1;
    this.state.behaviorCounts[BEHAVIORS[selected]] += 1;
    this.state.updatedAt = timestamp;

    return { learned: true, behavior: BEHAVIORS[selected], outputIndex: selected };
  }

  recordFeedback(value) {
    if (!this.state.enabled || this.state.lastInput === null) return false;
    const reward = value === "positive" ? 1 : value === "negative" ? -1 : 0;
    if (!reward) return false;

    for (let output = 0; output < BEHAVIORS.length; output += 1) {
      const trace = this.state.eligibility[output][this.state.lastInput];
      this.state.weights[output][this.state.lastInput] = clamp(
        this.state.weights[output][this.state.lastInput] + (0.12 * reward * trace),
        -1,
        1,
      );
      this.state.eligibility[output][this.state.lastInput] *= 0.35;
    }
    this.state.feedbackCount += 1;
    this.state.updatedAt = Date.now();
    return true;
  }

  chooseBehavior(eventName = "pet_open") {
    const input = EVENT_INDEX.get(String(eventName)) ?? 0;
    let selected = 0;
    let best = Number.NEGATIVE_INFINITY;
    for (let output = 0; output < BEHAVIORS.length; output += 1) {
      const score = this.state.weights[output][input] + DEFAULT_BIASES[output];
      if (score > best) {
        best = score;
        selected = output;
      }
    }
    return BEHAVIORS[selected];
  }

  getStats() {
    return {
      eventCount: this.state.eventCount,
      feedbackCount: this.state.feedbackCount,
      learnedConnections: this.state.weights.flat().filter((weight) => Math.abs(weight) > 0.0001).length,
    };
  }

  exportState() {
    return JSON.parse(JSON.stringify(this.state));
  }

  importState(candidate) {
    this.state = normalizeState(candidate);
    return this.exportState();
  }

  reset() {
    this.state = normalizeState({ enabled: this.state.enabled });
    return this.exportState();
  }
}

export const BLOU_NEURAL_EVENTS = EVENTS;
export const BLOU_BEHAVIORS = BEHAVIORS;
