import { BlouNeuralCore } from "../services/blouNeuralCore.js";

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
    this.visible = false;
    this.panelOpen = false;
    this.syncTimer = null;
    this.syncWarningShown = false;
    this.syncStatus = "local";
    this.currentBehavior = "curious";
    this.state = this.readLocalState();
    this.neural = new BlouNeuralCore(this.state.neural);
    this.neural.setEnabled(this.state.learningEnabled);
    this.root.hidden = true;
    this.root.addEventListener("click", (event) => this.handleClick(event));
    this.root.addEventListener("submit", (event) => this.handleSubmit(event));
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
    if (!this.visible) this.panelOpen = false;
    this.render();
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

  record(eventName) {
    if (!this.state.learningEnabled) return;
    const result = this.neural.recordEvent(eventName);
    if (result.behavior) this.currentBehavior = result.behavior;
    this.persist();
    this.render();
  }

  get voiceEnabled() { return this.state.voiceEnabled === true; }

  getPersonaPrompt() {
    const behavior = this.currentBehavior;
    return PERSONA_PROMPT + " Tendência comportamental atual do mascote: " + behavior + ". Não descreva o mecanismo interno de aprendizagem, a menos que o usuário pergunte.";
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
    const button = event.target.closest("[data-blou-action]");
    if (!button) return;
    const action = button.dataset.blouAction;
    if (action === "toggle") {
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
      this.onToast(this.state.learningEnabled ? "Aprendizagem do Blou ativada." : "Aprendizagem do Blou pausada.");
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
      this.neural.reset();
      this.neural.setEnabled(this.state.learningEnabled);
      this.state.updatedAt = Date.now();
      this.persist();
      this.onToast("As associações aprendidas pelo Blou foram reiniciadas.");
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
    const sent = this.onSendMessage(message, this.getPersonaPrompt());
    if (sent) {
      this.record("message_sent");
      input.value = "";
      this.panelOpen = false;
      this.render();
    }
  }

  render() {
    if (!this.root) return;
    this.root.hidden = !this.visible;
    if (!this.visible) {
      this.root.innerHTML = "";
      return;
    }
    const stats = this.neural.getStats();
    const learningLabel = this.state.learningEnabled ? "Aprendizagem ativa" : "Aprendizagem desligada";
    const voiceSupported = "speechSynthesis" in window && "SpeechSynthesisUtterance" in window;
    const voiceLabel = !voiceSupported ? "Voz indisponível" : this.state.voiceEnabled ? "Voz ligada" : "Voz desligada";
    const syncLabel = !this.accountId ? "Memória local" : this.syncStatus === "synced" ? "Memória sincronizada" : this.syncStatus === "unavailable" ? "Memória local · sincronização pendente" : this.syncStatus === "syncing" ? "Sincronizando memória..." : "Memória local";
    this.root.innerHTML = `
      <div class="blou-widget">
        ${this.panelOpen ? `
          <section class="blou-panel" id="blou-companion-panel" aria-label="Conversa com Blou" aria-live="polite">
            <header class="blou-panel-header">
              <span class="blou-avatar blou-avatar-small" aria-hidden="true"><i></i><i></i></span>
              <div class="blou-panel-title"><strong>Blou</strong><span>Seu companheiro no Bloudia</span></div>
              <button class="blou-icon-button" type="button" data-blou-action="close" aria-label="Fechar painel">×</button>
            </header>
            <p class="blou-greeting">Oi! Estou aqui quando você quiser conversar.</p>
            <form class="blou-compose" data-blou-form>
              <input data-blou-input maxlength="4000" autocomplete="off" placeholder="Converse com o Blou..." aria-label="Mensagem para o Blou" />
              <button type="button" class="blou-icon-button" data-blou-action="mic" aria-label="Falar com o Blou">⌁</button>
              <button type="submit" class="blou-send" aria-label="Enviar mensagem">Enviar</button>
            </form>
            <div class="blou-controls">
              <button type="button" data-blou-action="learning" class="blou-setting-button">${this.state.learningEnabled ? "Pausar aprendizagem" : "Ativar aprendizagem"}</button>
              <button type="button" data-blou-action="voice" class="blou-setting-button" ${voiceSupported ? "" : "disabled"}>${voiceLabel}</button>
            </div>
            <div class="blou-status"><span>${learningLabel}</span><span>${stats.eventCount} eventos · ${stats.learnedConnections} conexões</span></div><div class="blou-sync-status">${syncLabel}</div>
            <div class="blou-feedback"><span>Como foi essa reação?</span><button type="button" data-blou-action="positive" aria-label="Gostei">👍</button><button type="button" data-blou-action="negative" aria-label="Não gostei">👎</button><button type="button" data-blou-action="reset" title="Reiniciar aprendizagem">Reiniciar</button></div>
          </section>
        ` : ""}
        <button class="blou-launcher" type="button" data-blou-action="toggle" aria-label="${this.panelOpen ? "Fechar conversa com Blou" : "Abrir conversa com Blou"}" aria-expanded="${this.panelOpen}" aria-controls="blou-companion-panel" title="Conversar com Blou">
          <span class="blou-avatar blou-avatar-large blou-behavior-${escapeHtml(this.currentBehavior)}" aria-hidden="true"><i></i><i></i><b></b></span>
          <span class="blou-launcher-label">Blou</span>
        </button>
      </div>
    `;
  }
}
