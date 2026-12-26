import { icon } from "../utils/dom.js";

const EMOTIONS = {
  calmo: [53, 130, 246], feliz: [28, 190, 166], bravo: [232, 76, 76],
  triste: [105, 100, 184], surpreso: [162, 93, 236], tonto: [0, 190, 220],
};
const SAFE_FACT = /(?:senha|password|documento|cpf|rg|passaporte|cart[aã]o|banco|conta banc[aá]ria|cvv|c[oó]digo de seguran[cç]a)/i;

export class BloudCompanion {
  constructor(root, { onSend, onMemoryAction, onClose } = {}) {
    this.root = root;
    this.handlers = { onSend, onMemoryAction, onClose };
    this.messages = [];
    this.facts = [];
    this.stats = { messages: 0, touches: 0, affection: 0 };
    this.emotion = "calmo";
    this.voiceEnabled = true;
    this.learningEnabled = false;
    this.listening = false;
    this.busy = false;
    this.floating = false;
    this.position = { x: 0.5, y: 0.42 };
    this.pointer = null;
    this.lastReaction = "";
    this.reactionAt = 0;
    this.reactionTimer = null;
    this.raf = null;
    this.render();
    this.bind();
    this.startAnimation();
  }

  render() {
    this.root.hidden = false;
    this.root.innerHTML = `
      <section class="bloud-screen" aria-label="Bloud">
        <div class="bloud-stage">
          <canvas class="bloud-canvas" aria-label="Bloud, personagem interativo" role="img"></canvas>
          <button class="bloud-close" type="button" data-bloud="close" aria-label="Voltar ao chat">‹</button>
          <button class="bloud-analysis" type="button" data-bloud="analysis" aria-expanded="false">análises</button>
          <button class="bloud-float" type="button" data-bloud="float">flutuar</button>
          <div class="bloud-reaction" role="status" aria-live="polite"></div>
          <aside class="bloud-panel" hidden>
            <header class="bloud-panel-head"><div><h2>Nível <span data-level>1</span></h2><p><span data-points>0</span> pontos</p></div><strong data-mood>calmo</strong></header>
            <div class="bloud-meter" aria-hidden="true"></div>
            <dl class="bloud-stats"><dt>Conversas</dt><dd data-stat="messages">0</dd><dt>Carinhos</dt><dd data-stat="affection">0</dd><dt>Toques</dt><dd data-stat="touches">0</dd><dt>Aprendizados</dt><dd data-stat="facts">0</dd></dl>
            <h3>Humor ao longo do uso</h3><div class="bloud-mood-line" aria-label="Histórico de humor"></div>
            <h3>O que ele aprendeu</h3><label class="bloud-learning-toggle"><input type="checkbox" data-bloud="learning"> Aprendizagem ativada</label>
            <ol class="bloud-facts"></ol>
            <button class="bloud-clear-memory" type="button" data-bloud="clear-memory">Apagar tudo que aprendeu</button>
          </aside>
        </div>
        <div class="bloud-conversation">
          <div class="bloud-messages" aria-live="polite"></div>
          <form class="bloud-composer">
            <label class="visually-hidden" for="bloud-input">Mensagem para Bloud</label>
            <textarea id="bloud-input" rows="1" maxlength="12000" placeholder="Converse com o Bloud…"></textarea>
            <div class="bloud-tools">
              <button type="button" data-bloud="voice" aria-label="Ativar ou desativar voz" aria-pressed="true">${icon("volume2", 18)}</button>
              <button type="button" data-bloud="mic" aria-label="Falar com Bloud" aria-pressed="false">${icon("mic", 18)}</button>
              <button type="submit" class="bloud-send" aria-label="Enviar mensagem">${icon("arrowUp", 19)}</button>
            </div>
          </form>
        </div>
      </section>`;
    this.canvas = this.root.querySelector("canvas");
    this.context = this.canvas.getContext("2d");
    this.messageRoot = this.root.querySelector(".bloud-messages");
    this.panel = this.root.querySelector(".bloud-panel");
    this.reactionRoot = this.root.querySelector(".bloud-reaction");
    this.input = this.root.querySelector("#bloud-input");
    this.resize();
  }

  bind() {
    this.root.addEventListener("click", (event) => {
      const button = event.target.closest("[data-bloud]");
      if (!button) return;
      const action = button.dataset.bloud;
      if (action === "close") this.handlers.onClose?.();
      if (action === "analysis") {
        this.panel.hidden = !this.panel.hidden;
        button.setAttribute("aria-expanded", String(!this.panel.hidden));
        button.textContent = this.panel.hidden ? "análises" : "voltar";
        if (!this.panel.hidden) this.updatePanel();
      }
      if (action === "float") this.setFloating(!this.floating);
      if (action === "voice") {
        this.voiceEnabled = !this.voiceEnabled;
        button.setAttribute("aria-pressed", String(this.voiceEnabled));
        if (!this.voiceEnabled) window.speechSynthesis?.cancel();
      }
      if (action === "mic") this.toggleListening(button);
      if (action === "clear-memory") this.handlers.onMemoryAction?.("clear");
    });
    this.root.querySelector(".bloud-composer").addEventListener("submit", (event) => {
      event.preventDefault();
      const value = this.input.value.trim();
      if (!value || this.busy) return;
      this.input.value = "";
      void this.send(value);
    });
    this.input.addEventListener("keydown", (event) => {
      if (event.key === "Enter" && !event.shiftKey) {
        event.preventDefault();
        this.root.querySelector(".bloud-composer").requestSubmit();
      }
    });
    this.root.querySelector("[data-bloud='learning']").addEventListener("change", (event) => {
      this.handlers.onMemoryAction?.(event.target.checked ? "enable" : "disable");
    });
    this.canvas.addEventListener("pointerdown", (event) => this.pointerDown(event));
    this.canvas.addEventListener("pointermove", (event) => this.pointerMove(event));
    this.canvas.addEventListener("pointerup", (event) => this.pointerUp(event));
    this.canvas.addEventListener("pointercancel", () => { this.pointer = null; });
    window.addEventListener("resize", this.onResize = () => this.resize(), { passive: true });
  }

  resize() {
    const rect = this.canvas.getBoundingClientRect();
    const ratio = Math.min(window.devicePixelRatio || 1, 2);
    this.width = Math.max(1, rect.width);
    this.height = Math.max(1, rect.height);
    this.canvas.width = Math.round(this.width * ratio);
    this.canvas.height = Math.round(this.height * ratio);
    this.context?.setTransform(ratio, 0, 0, ratio, 0, 0);
    this.radius = Math.min(this.width, this.height) * (this.floating ? 0.12 : 0.19);
  }

  pointerDown(event) {
    const rect = this.canvas.getBoundingClientRect();
    const x = event.clientX - rect.left, y = event.clientY - rect.top;
    const cx = this.position.x * this.width, cy = this.position.y * this.height;
    if (Math.hypot(x - cx, y - cy) > this.radius * 1.35) {
      this.position = { x: x / this.width, y: y / this.height };
      return;
    }
    this.canvas.setPointerCapture(event.pointerId);
    this.pointer = { id: event.pointerId, x, y, startX: x, startY: y, started: performance.now(), moved: false, flips: 0 };
    this.canvas.classList.add("is-held");
    this.bump(0.08);
  }

  pointerMove(event) {
    if (!this.pointer || event.pointerId !== this.pointer.id) return;
    const rect = this.canvas.getBoundingClientRect();
    const x = event.clientX - rect.left, y = event.clientY - rect.top;
    const dx = x - this.pointer.x;
    if (Math.hypot(x - this.pointer.startX, y - this.pointer.startY) > 4) this.pointer.moved = true;
    if (this.pointer.moved) {
      if (Math.abs(dx) > 12) this.pointer.flips += 1;
      this.position = { x: Math.min(.9, Math.max(.1, x / this.width)), y: Math.min(.82, Math.max(.16, y / this.height)) };
      if (this.pointer.flips > 8) this.setEmotion("tonto");
    }
    this.pointer.x = x; this.pointer.y = y;
  }

  pointerUp(event) {
    if (!this.pointer || event.pointerId !== this.pointer.id) return;
    const held = performance.now() - this.pointer.started;
    if (!this.pointer.moved && held < 450) this.touch();
    else if (!this.pointer.moved) {
      this.stats.affection += 1;
      this.setEmotion("feliz");
      this.reaction("Gostei desse carinho.");
    } else if (this.pointer.flips > 8) {
      this.setEmotion("tonto");
      this.reaction("Opa… fiquei meio tonto!");
    }
    this.pointer = null;
    this.canvas.classList.remove("is-held");
    this.updatePanel();
  }

  touch() {
    this.stats.touches += 1;
    this.bump(0.2);
    this.setEmotion(this.stats.touches % 5 === 0 ? "bravo" : "surpreso");
    this.reaction(this.stats.touches % 5 === 0 ? "Ei, pega leve com os cutucões!" : "Oi! Senti esse toque.");
    if (navigator.vibrate) navigator.vibrate(18);
    this.updatePanel();
  }

  bump(amount) { this.squash = Math.min(.28, (this.squash || 0) + amount); }

  setEmotion(emotion) {
    this.emotion = Object.hasOwn(EMOTIONS, emotion) ? emotion : "calmo";
    this.moodHistory = [...(this.moodHistory || []), this.emotion].slice(-60);
    this.updatePanel();
  }

  reaction(text) {
    const now = Date.now();
    if (text === this.lastReaction || now - this.reactionAt < 4500) return;
    this.lastReaction = text;
    this.reactionAt = now;
    if (!this.reactionRoot) return;
    this.reactionRoot.textContent = text;
    this.reactionRoot.classList.add("is-visible");
    window.clearTimeout(this.reactionTimer);
    this.reactionTimer = window.setTimeout(() => {
      this.reactionRoot?.classList.remove("is-visible");
    }, 2400);
  }

  async send(text) {
    this.busy = true;
    this.appendMessage("user", text);
    try {
      const result = await this.handlers.onSend?.(text, this.messages);
      if (!result || typeof result.resposta !== "string" || !result.resposta.trim()
        || !Object.hasOwn(EMOTIONS, result.emocao) || !Array.isArray(result.aprendi)) {
        throw new Error("A resposta do Bloud veio em um formato inválido.");
      }
      this.stats.messages += 1;
      this.setEmotion(result.emocao);
      this.appendMessage("assistant", result.resposta.trim());
      for (const item of (this.learningEnabled ? result.aprendi : [])) {
        if (typeof item !== "string" || !item.trim() || SAFE_FACT.test(item)) continue;
        const fact = item.trim().slice(0, 180);
        if (!this.facts.includes(fact)) this.facts.push(fact);
      }
      if (this.voiceEnabled) this.speak(result.resposta);
      this.updatePanel();
    } catch (error) {
      this.appendMessage("assistant", error?.message || "Não consegui responder agora. Tente novamente.");
      this.setEmotion("triste");
    } finally {
      this.busy = false;
      if (this.listening && !this.voiceEnabled) window.setTimeout(() => this.startListening(), 250);
    }
  }

  appendMessage(role, content) {
    this.messages.push({ role, content });
    this.messages = this.messages.slice(-12);
    const p = document.createElement("p");
    p.className = role === "user" ? "bloud-user-message" : "bloud-assistant-message";
    p.textContent = content;
    this.messageRoot.append(p);
    while (this.messageRoot.children.length > 6) this.messageRoot.firstElementChild.remove();
    this.messageRoot.scrollTop = this.messageRoot.scrollHeight;
  }

  speak(text) {
    if (!this.voiceEnabled || !window.speechSynthesis || !window.SpeechSynthesisUtterance) return;
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = "pt-BR";
    utterance.onstart = () => this.setEmotion("feliz");
    utterance.onend = () => { if (this.listening) this.startListening(); };
    window.speechSynthesis.speak(utterance);
  }

  toggleListening(button) {
    const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (this.listening) {
      this.listening = false;
      this.recognition?.stop();
      button.setAttribute("aria-pressed", "false");
      return;
    }
    if (!Recognition) {
      this.appendMessage("assistant", "O reconhecimento de voz não está disponível neste navegador.");
      return;
    }
    this.listening = true;
    button.setAttribute("aria-pressed", "true");
    this.startListening();
  }

  startListening() {
    if (!this.listening || this.busy) return;
    const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!Recognition) return;
    const recognition = new Recognition();
    this.recognition = recognition;
    recognition.lang = "pt-BR";
    recognition.interimResults = false;
    recognition.continuous = false;
    recognition.onresult = (event) => {
      const text = event.results?.[0]?.[0]?.transcript?.trim();
      if (text) {
        void this.send(text);
      }
    };
    recognition.onend = () => {
      if (this.listening && !this.busy) window.setTimeout(() => this.startListening(), 350);
    };
    recognition.onerror = () => {
      this.listening = false;
      this.root.querySelector("[data-bloud='mic']")?.setAttribute("aria-pressed", "false");
    };
    try { recognition.start(); this.setEmotion("calmo"); } catch { this.listening = false; }
  }

  setFloating(value) {
    this.floating = Boolean(value);
    this.root.querySelector(".bloud-screen")?.classList.toggle("is-floating", this.floating);
    this.root.querySelector("[data-bloud='float']").textContent = this.floating ? "abrir" : "flutuar";
    this.resize();
  }

  setMemoryState({ enabled = false, facts = [] } = {}) {
    this.learningEnabled = enabled === true;
    const toggle = this.panel?.querySelector("[data-bloud=learning]");
    if (toggle) toggle.checked = this.learningEnabled;
    this.facts = (Array.isArray(facts) ? facts : []).map((item) => typeof item === "string" ? item : item?.content).filter((item) => typeof item === "string");
    this.updatePanel();
  }

  updatePanel() {
    if (!this.panel) return;
    const points = this.stats.messages * 5 + this.facts.length * 10 + this.stats.affection * 2 + this.stats.touches;
    const level = Math.floor(Math.sqrt(points / 25)) + 1;
    this.panel.querySelector("[data-level]").textContent = String(level);
    this.panel.querySelector("[data-points]").textContent = String(points);
    this.panel.querySelector("[data-mood]").textContent = this.emotion;
    for (const key of ["messages", "affection", "touches"]) this.panel.querySelector(`[data-stat="${key}"]`).textContent = String(this.stats[key]);
    this.panel.querySelector('[data-stat="facts"]').textContent = String(this.facts.length);
    this.panel.querySelector(".bloud-meter").style.setProperty("--progress", `${(points % 25) / 25 * 100}%`);
    this.panel.querySelector(".bloud-mood-line").innerHTML = (this.moodHistory || []).map((mood) => `<i data-mood="${mood}"></i>`).join("");
    const list = this.panel.querySelector(".bloud-facts");
    list.replaceChildren();
    this.facts.forEach((fact, index) => {
      const li = document.createElement("li"), span = document.createElement("span"), button = document.createElement("button");
      span.textContent = fact;
      button.type = "button"; button.textContent = "esquecer";
      button.addEventListener("click", () => {
        this.facts.splice(index, 1);
        this.handlers.onMemoryAction?.("delete", fact);
        this.updatePanel();
      });
      li.append(span, button); list.append(li);
    });
  }

  startAnimation() {
    if (this.raf) return;
    const frame = (time) => {
      if (!this.root.isConnected || this.root.hidden) {
        this.raf = null;
        return;
      }
      const ctx = this.context, width = this.width, height = this.height;
      const cx = this.position.x * width, cy = this.position.y * height;
      const radius = this.radius;
      const color = EMOTIONS[this.emotion];
      ctx.clearRect(0, 0, width, height);
      this.squash = (this.squash || 0) * .88;
      const pulse = 1 + Math.sin(time / 620) * .018;
      const gradient = ctx.createRadialGradient(cx - radius * .22, cy - radius * .3, radius * .04, cx, cy, radius * 1.35);
      gradient.addColorStop(0, `rgba(255,255,255,.2)`);
      gradient.addColorStop(.55, `rgba(${color.join(",")},.17)`);
      gradient.addColorStop(1, `rgba(${color.join(",")},0)`);
      ctx.fillStyle = gradient; ctx.beginPath(); ctx.arc(cx, cy, radius * 1.35, 0, Math.PI * 2); ctx.fill();
      for (let ring = 0; ring < 3; ring++) {
        ctx.beginPath(); ctx.strokeStyle = `rgba(${color.join(",")},${.12 - ring * .025})`;
        ctx.lineWidth = 1; ctx.ellipse(cx, cy, radius * (1.12 + ring * .12), radius * (.28 + ring * .035), time / 2800 + ring, 0, Math.PI * 2); ctx.stroke();
      }
      const count = 1050;
      for (let i = 0; i < count; i++) {
        const y = 1 - 2 * (i + .5) / count;
        const ring = Math.sqrt(1 - y * y);
        const angle = i * 2.39996 + time / 6500;
        const wobble = 1 + Math.sin(time / 480 + angle * 2) * .018;
        const x = Math.cos(angle) * ring * radius * wobble * (1 - this.squash * .4);
        const z = Math.sin(angle) * ring;
        const py = y * radius * wobble * (1 + this.squash * .3);
        ctx.globalAlpha = .24 + (z + 1) * .32;
        ctx.fillStyle = z > .5 ? "#d8efff" : `rgb(${color.join(",")})`;
        ctx.beginPath(); ctx.arc(cx + x, cy + py, .45 + (z + 1) * .42, 0, Math.PI * 2); ctx.fill();
      }
      ctx.globalAlpha = 1;
      const lookX = this.pointer ? (this.pointer.x - cx) * .001 : Math.sin(time / 1900) * 2;
      const lookY = this.pointer ? (this.pointer.y - cy) * .001 : Math.sin(time / 1100) * 1.5;
      for (const side of [-1, 1]) {
        const ex = cx + side * radius * .23 + lookX, ey = cy - radius * .04 + lookY;
        ctx.fillStyle = "#fff";
        ctx.beginPath(); ctx.ellipse(ex, ey, radius * .055, radius * .12, 0, 0, Math.PI * 2); ctx.fill();
      }
      ctx.globalAlpha = 1;
      this.raf = requestAnimationFrame(frame);
    };
    this.raf = requestAnimationFrame(frame);
  }

  activate() {
    this.root.hidden = false;
    this.resize();
    this.startAnimation();
  }

  deactivate() {
    cancelAnimationFrame(this.raf);
    this.raf = null;
    this.listening = false;
    this.recognition?.abort?.();
    this.recognition = null;
    window.speechSynthesis?.cancel();
    this.root.querySelector("[data-bloud='mic']")?.setAttribute("aria-pressed", "false");
    this.root.hidden = true;
  }

  destroy() {
    this.deactivate();
    window.clearTimeout(this.reactionTimer);
    window.removeEventListener("resize", this.onResize);
    this.root.replaceChildren();
  }
}
