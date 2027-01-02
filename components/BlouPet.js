import { BlouNeuralCore } from "../services/blouNeuralCore.js";
import { icon } from "../utils/dom.js";
import { BlouStyleProfile } from "../services/blouStyleProfile.js";

const LOCAL_STATE_KEY = "bloudia:blou-state:v1";
const PERSONA_PROMPT = "Você é Bloud, o mascote virtual do Bloudia. Converse em português brasileiro de forma cordial, leve e objetiva. Você é um companheiro digital, não uma pessoa; não alegue consciência, sentimentos humanos ou acesso ao dispositivo. Use somente o contexto que o usuário compartilhar nesta conversa. Não afirme que aprendeu algo permanente sem que a aprendizagem esteja ativada. Preserve limites e privacidade.";

function safeParse(value) {
  try { return JSON.parse(value); } catch { return null; }
}

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (character) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[character]);
}

function defaultState() {
  return {
    schemaVersion: 1,
    learningEnabled: false,
    voiceEnabled: false,
    neural: null,
    revision: 1,
    updatedAt: Date.now(),
  };
}

export class BlouPet {
  constructor(root, { supabaseClient, onSendMessage = () => false, onToast = () => {} } = {}) {
    this.root = root;
    this.supabaseClient = supabaseClient;
    this.onSendMessage = onSendMessage;
    this.onToast = onToast;
    this.accountId = null;
    this.storageKey = LOCAL_STATE_KEY;
    this.styleStorageKey = `${this.storageKey}:style`;
    this.styleProfile = new BlouStyleProfile(this.readLocalStyle());
    this.visible = false;
    this.panelOpen = false;
    this.analyticsOpen = false;
    this.syncTimer = null;
    this.syncWarningShown = false;
    this.syncStatus = "local";
    this.currentBehavior = "curious";
    this.conversationStats = { userMessages: 0, completedResponses: 0, averageResponseMs: null };
    this.state = this.readLocalState();
    this.neural = new BlouNeuralCore(this.state.neural);
    this.neural.setEnabled(this.state.learningEnabled);
    this.root.hidden = true;
    this.root.addEventListener("click", (event) => this.handleClick(event));
    this.root.addEventListener("submit", (event) => this.handleSubmit(event));
    this.root.addEventListener("keydown", (event) => this.handleKeydown(event));
    this.render();
  }

  readLocalState() {
    try {
      const stored = safeParse(window.localStorage.getItem(this.storageKey ?? LOCAL_STATE_KEY));
      if (!stored || typeof stored !== "object") return defaultState();
      return {
        ...defaultState(),
        learningEnabled: stored.learningEnabled === true,
        voiceEnabled: stored.voiceEnabled === true,
        neural: stored.neural && typeof stored.neural === "object" ? stored.neural : null,
        revision: Math.max(1, Math.floor(Number(stored.revision) || 1)),
        updatedAt: Number(stored.updatedAt) || Date.now(),
      };
    } catch {
      return defaultState();
    }
  }

  readLocalStyle() {
    try {
      const stored = safeParse(window.localStorage.getItem(this.styleStorageKey));
      return stored && typeof stored === "object" ? stored : null;
    } catch {
      return null;
    }
  }

  persistStyle() {
    try {
      window.localStorage.setItem(this.styleStorageKey, JSON.stringify(this.styleProfile.exportState()));
    } catch {
      this.onToast("Não foi possível salvar o perfil de estilo local do Bloud.", "error");
    }
  }

  persist() {
    this.state.neural = this.neural.exportState();
    this.state.updatedAt = Date.now();
    this.state.revision = Math.max(1, Number(this.state.revision) || 1) + 1;
    try { window.localStorage.setItem(this.storageKey, JSON.stringify(this.state)); } catch {
      this.onToast("Não foi possível salvar a memória local do Bloud.", "error");
    }
    if (this.accountId) this.scheduleSync();
  }

  setVisible(visible) {
    this.visible = Boolean(visible);
    if (!this.visible) {
      this.panelOpen = false;
      if (this.analyticsOpen) {
        this.setAnalyticsOpen(false);
        return;
      }
    }
    this.render();
  }

  setConversationStats(stats = {}) {
    this.conversationStats = {
      userMessages: Math.max(0, Math.floor(Number(stats.userMessages) || 0)),
      completedResponses: Math.max(0, Math.floor(Number(stats.completedResponses) || 0)),
      averageResponseMs: stats.averageResponseMs !== null && stats.averageResponseMs !== undefined
        && Number.isFinite(Number(stats.averageResponseMs)) && Number(stats.averageResponseMs) >= 0
        ? Number(stats.averageResponseMs)
        : null,
    };
    if (this.analyticsOpen) this.render();
  }

  setAnalyticsOpen(open) {
    const nextOpen = Boolean(open);
    if (nextOpen && !this.analyticsOpen) this.previousFocus = globalThis.document?.activeElement;
    this.analyticsOpen = nextOpen;
    this.render();
    if (nextOpen) {
      globalThis.document?.body?.classList?.add("modal-open");
      if (typeof globalThis.requestAnimationFrame === "function") {
        globalThis.requestAnimationFrame(() => this.root.querySelector("[data-blou-action='analytics-close']")?.focus?.({ preventScroll: true }));
      }
    } else {
      globalThis.document?.body?.classList?.remove("modal-open");
      this.previousFocus?.focus?.({ preventScroll: true });
      this.previousFocus = null;
    }
  }

  async setAccount(accountId) {
    const nextAccountId = typeof accountId === "string" && accountId ? accountId : null;
    if (nextAccountId === this.accountId) return;
    if (this.syncTimer) clearTimeout(this.syncTimer);
    this.syncTimer = null;
    this.syncWarningShown = false;
    this.syncStatus = "local";
    this.accountId = nextAccountId;
    this.storageKey = this.accountId ? LOCAL_STATE_KEY + ":" + this.accountId : LOCAL_STATE_KEY;
    this.styleStorageKey = `${this.storageKey}:style`;
    this.styleProfile = new BlouStyleProfile(this.readLocalStyle());
    this.state = this.readLocalState();
    this.neural = new BlouNeuralCore(this.state.neural);
    this.neural.setEnabled(this.state.learningEnabled);
    this.render();
    if (this.accountId) await this.syncFromCloud();
  }

  async syncFromCloud() {
    if (!this.accountId || !this.supabaseClient) return;
    const accountId = this.accountId;
    this.syncStatus = "syncing";
    this.render();
    try {
      const remote = await this.supabaseClient.loadBlouState(accountId);
      if (this.accountId !== accountId) return;
      if (remote?.state && typeof remote.state === "object") {
        const remoteUpdatedAt = Number(remote.state.updatedAt) || 0;
        const remoteRevision = Math.max(1, Math.floor(Number(remote.revision ?? remote.state.revision) || 1));
        if (remoteRevision > this.state.revision || (remoteRevision === this.state.revision && remoteUpdatedAt > this.state.updatedAt)) {
          this.state.learningEnabled = remote.state.learningEnabled === true;
          this.state.voiceEnabled = remote.state.voiceEnabled === true;
          this.neural.importState(remote.state.neural);
          this.neural.setEnabled(this.state.learningEnabled);
          this.state.updatedAt = remoteUpdatedAt;
          this.state.revision = remoteRevision;
          this.state.neural = this.neural.exportState();
          try { window.localStorage.setItem(this.storageKey, JSON.stringify(this.state)); } catch { /* cache local opcional */ }
          this.syncStatus = "synced";
          this.render();
          return;
        }
      }
      const synced = await this.syncNow();
      if (synced) this.syncStatus = "synced";
      this.render();
    } catch (error) {
      this.syncStatus = "unavailable";
      this.render();
      if (!this.syncWarningShown) {
        this.syncWarningShown = true;
        console.info("A memória do Bloud permanece local até a tabela de sincronização estar disponível.", error);
      }
    }
  }

  scheduleSync() {
    if (this.syncTimer) clearTimeout(this.syncTimer);
    this.syncTimer = setTimeout(() => {
      this.syncTimer = null;
      void this.syncNow();
    }, 1200);
  }

  async syncNow() {
    if (!this.accountId || !this.supabaseClient) return false;
    const accountId = this.accountId;
    this.syncStatus = "syncing";
    try {
      this.state.neural = this.neural.exportState();
      const saved = await this.supabaseClient.saveBlouState(this.state, accountId);
      if (this.accountId !== accountId) return false;
      if (saved?.revision) this.state.revision = Math.max(this.state.revision, Number(saved.revision) || 1);
      try { window.localStorage.setItem(this.storageKey, JSON.stringify(this.state)); } catch { /* cache local opcional */ }
      this.syncStatus = "synced";
      this.render();
      return true;
    } catch (error) {
      this.syncStatus = "unavailable";
      this.render();
      if (!this.syncWarningShown) {
        this.syncWarningShown = true;
        console.info("A sincronização do Bloud ainda não está disponível neste ambiente.", error);
      }
      return false;
    }
  }

  record(eventName, userText = "") {
    if (!this.state.learningEnabled) return;
    const result = this.neural.recordEvent(eventName);
    if (result.behavior) this.currentBehavior = result.behavior;
    const learnedStyle = eventName === "message_sent" && this.styleProfile.recordMessage(userText);
    this.persist();
    if (learnedStyle) this.persistStyle();
    this.render();
  }

  getStyleSummary() { return this.styleProfile.getSummary(); }

  get voiceEnabled() { return this.state.voiceEnabled === true; }

  getPersonaPrompt() {
    const behavior = this.currentBehavior;
    const behaviorPrompt = PERSONA_PROMPT + " Tendência comportamental atual do mascote: " + behavior + ". Não descreva o mecanismo interno de aprendizagem, a menos que o usuário pergunte.";
    const learnedStylePrompt = this.state.learningEnabled ? this.styleProfile.getPrompt() : "";
    return [behaviorPrompt, learnedStylePrompt].filter(Boolean).join(" ");
  }

  speak(text) {
    if (!this.state.voiceEnabled || !("speechSynthesis" in window) || !("SpeechSynthesisUtterance" in window)) return false;
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(String(text ?? "").slice(0, 1800));
    utterance.lang = "pt-BR";
    utterance.rate = 1;
    window.speechSynthesis.speak(utterance);
    return true;
  }

  startVoiceInput() {
    const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!Recognition) {
      this.onToast("O reconhecimento de voz não é compatível com este navegador.", "error");
      return;
    }
    const recognition = new Recognition();
    recognition.lang = "pt-BR";
    recognition.interimResults = false;
    recognition.maxAlternatives = 1;
    recognition.onresult = (event) => {
      const transcript = event.results?.[0]?.[0]?.transcript;
      const input = this.root.querySelector("[data-blou-input]");
      if (input && transcript) {
        input.value = transcript;
        input.focus();
        this.record("voice_used");
      }
    };
    recognition.onerror = () => this.onToast("Não foi possível reconhecer a voz. Verifique a permissão do microfone.", "error");
    try { recognition.start(); } catch {
      this.onToast("O microfone não pôde ser iniciado. Tente novamente.", "error");
    }
  }

  handleClick(event) {
    if (event.target.classList?.contains("blou-analytics")) {
      this.setAnalyticsOpen(false);
      return;
    }
    const button = event.target.closest("[data-blou-action]");
    if (!button) return;
    const action = button.dataset.blouAction;
    if (action === "analytics-close") {
      this.setAnalyticsOpen(false);
    } else if (action === "toggle") {
      this.panelOpen = !this.panelOpen;
      if (this.panelOpen) this.record("pet_open");
      this.render();
    } else if (action === "close") {
      this.panelOpen = false;
      this.render();
    } else if (action === "learning") {
      this.state.learningEnabled = !this.state.learningEnabled;
      this.neural.setEnabled(this.state.learningEnabled);
      this.persist();
      if (this.state.learningEnabled && this.accountId) void this.syncFromCloud();
      this.onToast(this.state.learningEnabled ? "Aprendizagem do estilo do Bloud ativada." : "Aprendizagem do estilo do Bloud pausada.");
      this.render();
    } else if (action === "voice") {
      this.state.voiceEnabled = !this.state.voiceEnabled;
      this.persist();
      if (!this.state.voiceEnabled && "speechSynthesis" in window) window.speechSynthesis.cancel();
      this.onToast(this.state.voiceEnabled ? "Voz do Blou ativada." : "Voz do Blou desativada.");
      this.render();
    } else if (action === "mic") {
      this.startVoiceInput();
    } else if (action === "positive" || action === "negative") {
      const updated = this.neural.recordFeedback(action === "positive" ? "positive" : "negative");
      if (updated) {
        this.persist();
        this.onToast("Feedback aplicado à aprendizagem do Bloud.");
        this.render();
      }
    } else if (action === "reset") {
      const confirmed = typeof window.confirm === "function"
        && window.confirm("Apagar as tendências e o estilo de escrita aprendidos pelo Bloud? As tendências comportamentais podem ser sincronizadas; o perfil de escrita é local.");
      if (!confirmed) return;
      this.neural.reset();
      this.neural.setEnabled(this.state.learningEnabled);
      this.styleProfile.reset();
      this.persist();
      this.persistStyle();
      this.onToast("As tendências e o estilo de escrita aprendidos foram apagados.");
      this.render();
    }
  }

  handleSubmit(event) {
    const form = event.target.closest("[data-blou-form]");
    if (!form) return;
    event.preventDefault();
    const input = form.querySelector("[data-blou-input]");
    const message = String(input?.value ?? "").trim();
    if (!message) return;
    const sent = this.onSendMessage(message);
    if (sent) {
      input.value = "";
      this.panelOpen = false;
      this.render();
    }
  }

  render() {
    if (!this.root) return;
    if (!this.analyticsOpen) {
      this.root.hidden = true;
      this.root.innerHTML = "";
      return;
    }
    this.root.hidden = false;
    const focusedAction = globalThis.document?.activeElement?.dataset?.blouAction;
    const stats = this.neural.getStats();
    const voiceSupported = "speechSynthesis" in window && "SpeechSynthesisUtterance" in window;
    const syncLabel = !this.accountId ? "Tendências e perfil de escrita ficam neste dispositivo." : this.syncStatus === "synced" ? "Tendências comportamentais sincronizadas; o perfil de escrita fica neste dispositivo." : this.syncStatus === "unavailable" ? "Sincronização indisponível; tendências e perfil permanecem neste dispositivo." : this.syncStatus === "syncing" ? "Sincronizando tendências comportamentais… O perfil de escrita permanece local." : "Tendências e perfil de escrita ficam neste dispositivo.";
    const styleSummary = this.styleProfile.getSummary();
    const behaviorLabels = { curious: "Curioso", attentive: "Atento", playful: "Brincalhão", calm: "Calmo" };
    const behaviors = Object.keys(behaviorLabels);
    const counts = Object.fromEntries(behaviors.map((behavior) => [behavior, Number(this.neural.state.behaviorCounts?.[behavior]) || 0]));
    const maxCount = Math.max(1, ...Object.values(counts));
    const currentBehavior = stats.eventCount > 0 ? behaviorLabels[this.currentBehavior] ?? "Calmo" : "Sem dados";
    const responseTime = this.conversationStats.averageResponseMs === null
      ? "—"
      : this.conversationStats.averageResponseMs < 1000
        ? `${Math.round(this.conversationStats.averageResponseMs)} ms`
        : `${(this.conversationStats.averageResponseMs / 1000).toFixed(1).replace(".", ",")} s`;
    this.root.innerHTML = `
      <section class="blou-analytics" role="dialog" aria-modal="true" aria-label="Estatísticas do Bloud">
        <div class="blou-analytics-inner">
          <header class="blou-analytics-header"><div><h2>Resumo</h2><p>Expressões e desempenho da sua conversa.</p></div><button type="button" class="blou-analytics-close" data-blou-action="analytics-close" aria-label="Voltar à conversa">${icon("close", 18)}</button></header>
          <section class="blou-insights-section" aria-labelledby="blou-expression-title">
            <div class="blou-insights-section-heading"><div><h3 id="blou-expression-title">Expressões registradas</h3><p>Estados comportamentais, não sentimentos humanos.</p></div><span class="blou-current-expression">${currentBehavior}</span></div>
            <div class="blou-analytics-bars" aria-label="Expressões registradas durante as interações">${behaviors.map((behavior) => `<div class="blou-analytics-bar"><span>${behaviorLabels[behavior]}</span><i><b style="--bar-width:${counts[behavior] / maxCount * 100}%"></b></i><small>${counts[behavior]}</small></div>`).join("")}</div>
            ${this.state.learningEnabled ? `<p class="blou-insights-footnote">${stats.eventCount} interações usadas para formar estas tendências.</p>` : `<p class="blou-insights-footnote">Ative a aprendizagem nas preferências para registrar tendências. Ela fica desativada até você permitir.</p>`}
          </section>
          <section class="blou-insights-section blou-style-insights" aria-labelledby="blou-style-title">
            <div class="blou-insights-section-heading"><div><h3 id="blou-style-title">Seu jeito de conversar</h3><p>Bloud pode ajustar o tom e o nível de detalhe usando sinais gerais da sua escrita.</p></div></div>
            <p class="blou-style-summary">${escapeHtml(styleSummary)}</p>
            <p class="blou-insights-footnote">${this.state.learningEnabled ? "Aprendizagem ativa. O perfil guarda médias e contagens, não o texto das mensagens." : "Aprendizagem desligada. Ative-a para permitir a adaptação; nada é analisado enquanto estiver pausada."}</p>
            <button type="button" class="blou-style-toggle" data-blou-action="learning" aria-pressed="${this.state.learningEnabled}">${this.state.learningEnabled ? "Pausar aprendizagem" : "Aprender meu estilo"}</button>
          </section>
          <section class="blou-insights-section" aria-labelledby="blou-performance-title">
            <div class="blou-insights-section-heading"><div><h3 id="blou-performance-title">Desempenho</h3><p>Métricas desta conversa, calculadas neste dispositivo.</p></div></div>
            <div class="blou-performance-grid"><div><span>Mensagens suas</span><strong>${this.conversationStats.userMessages}</strong></div><div><span>Respostas concluídas</span><strong>${this.conversationStats.completedResponses}</strong></div><div><span>Tempo médio</span><strong>${responseTime}</strong></div></div>
          </section>
          <details class="blou-analytics-preferences"><summary>Privacidade e outras preferências</summary><div class="blou-preference-actions"><button type="button" data-blou-action="voice" aria-pressed="${this.state.voiceEnabled}" ${voiceSupported ? "" : "disabled"}>${this.state.voiceEnabled ? "Desativar voz" : "Ativar voz"}</button><button type="button" class="blou-analytics-reset" data-blou-action="reset">Apagar tendências e estilo</button></div><p>${syncLabel}</p><p>O perfil agregado fica neste dispositivo; apenas orientações resumidas de estilo acompanham a mensagem enviada ao modelo. Não detecta gestos físicos, câmera ou tela.</p></details>
          <p class="blou-analytics-disclaimer">As métricas usam somente esta conversa. As tendências comportamentais não representam sentimentos humanos.</p>
        </div>
      </section>
    `;
    if (focusedAction && typeof globalThis.requestAnimationFrame === "function") {
      globalThis.requestAnimationFrame(() => this.root.querySelector(`[data-blou-action="${focusedAction}"]`)?.focus?.({ preventScroll: true }));
    }
  }

  handleKeydown(event) {
    if (!this.analyticsOpen) return;
    if (event.key === "Escape") {
      event.preventDefault();
      this.setAnalyticsOpen(false);
      return;
    }
    if (event.key !== "Tab") return;
    const controls = [...(this.root.querySelectorAll?.("button:not([disabled]), [href], input:not([disabled]), [tabindex]:not([tabindex='-1'])") ?? [])];
    if (!controls.length) return;
    const first = controls[0];
    const last = controls.at(-1);
    if (event.shiftKey && globalThis.document?.activeElement === first) {
      event.preventDefault();
      last.focus?.({ preventScroll: true });
    } else if (!event.shiftKey && globalThis.document?.activeElement === last) {
      event.preventDefault();
      first.focus?.({ preventScroll: true });
    }
  }
}
