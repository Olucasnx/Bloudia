import { escapeHtml, icon, makeId } from "../utils/dom.js";

const MAX_FILE_BYTES = 80 * 1024;
const QUICK_PROMPTS = [
  { label: "Explicar", prompt: "Explique um tema complexo em linguagem simples, com um exemplo." },
  { label: "Escrever", prompt: "Ajude-me a escrever uma mensagem clara e natural sobre…" },
  { label: "Planejar", prompt: "Transforme meu objetivo em um plano simples, passo a passo." },
  { label: "Ideias", prompt: "Dê-me algumas ideias criativas para…" },
];
const TEXT_FILE_EXTENSIONS = new Set(["txt", "md", "markdown", "csv", "json", "log", "xml", "yaml", "yml", "ini", "js", "ts", "css", "html", "py", "java", "sql"]);

function isTextFile(file) {
  const extension = file.name.split(".").pop()?.toLowerCase() ?? "";
  return file.type.startsWith("text/") || file.type === "application/json" || file.type === "application/xml" || TEXT_FILE_EXTENSIONS.has(extension);
}

export class Composer {
  constructor(root, { onSubmit, onPrompt, onStop, onFileError }) {
    this.root = root;
    this.handlers = { onSubmit, onPrompt, onStop, onFileError };
    this.attachments = [];
    this.isGenerating = false;
    this.canChat = false;

    this.root.innerHTML = `
      <div class="composer-shell">
        <div class="composer-frame">
          <div class="quick-prompt-row" role="group" aria-label="Sugestões de prompt">
            <span class="quick-prompt-label">Tente</span>
            ${QUICK_PROMPTS.map((item) => `<button class="quick-prompt-chip" type="button" data-action="quick-prompt" data-prompt="${escapeHtml(item.prompt)}">${escapeHtml(item.label)}</button>`).join("")}
          </div>
          <form class="composer-card" id="composer-form" autocomplete="off">
            <div class="composer-attachments" id="composer-attachments" hidden></div>
            <label class="visually-hidden" for="message-input">Sua mensagem</label>
            <textarea class="composer-textarea" id="message-input" rows="1" maxlength="30000" placeholder="Escreva sua mensagem..." enterkeyhint="send" autocapitalize="sentences" spellcheck="true"></textarea>
            <div class="composer-toolbar">
              <input class="file-input-hidden" id="context-file-input" type="file" accept=".txt,.md,.markdown,.csv,.json,.log,.xml,.yaml,.yml,.ini,.js,.ts,.css,.html,.py,.java,.sql,text/*,application/json" multiple />
              <button class="composer-tool-button" type="button" data-action="attach-file" aria-label="Anexar arquivo de texto" title="Anexar contexto">${icon("paperclip", 18)}<span class="attach-label">Anexar</span></button>
              <div class="composer-assistant" id="composer-assistant" aria-label="Perfil do assistente">
                <span class="composer-assistant-mark"><img src="./assets/app-icon.svg" alt="" width="24" height="24" /></span>
                <span class="composer-assistant-copy"><strong id="composer-profile-name">Bloudia Auto</strong><small id="composer-profile-model">Gemini · Groq</small></span>
                <span class="composer-assistant-status" id="composer-assistant-status">Conectando</span>
              </div>
              <button class="composer-submit" type="submit" id="composer-submit" aria-label="Enviar mensagem" title="Enviar mensagem">${icon("send", 18)}</button>
            </div>
          </form>
          <div class="composer-hint" id="composer-hint">Enter para enviar · Shift + Enter para nova linha</div>
        </div>
      </div>
    `;

    this.form = this.root.querySelector("#composer-form");
    this.textarea = this.root.querySelector("#message-input");
    this.submitButton = this.root.querySelector("#composer-submit");
    this.fileInput = this.root.querySelector("#context-file-input");
    this.attachmentsRoot = this.root.querySelector("#composer-attachments");
    this.assistantStatus = this.root.querySelector("#composer-assistant-status");

    this.form.addEventListener("submit", (event) => {
      event.preventDefault();
      this.submit();
    });
    this.textarea.addEventListener("input", () => {
      this.resizeTextarea();
      this.updateSubmitButton();
    });
    this.textarea.addEventListener("keydown", (event) => {
      if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
        event.preventDefault();
        this.submit();
      }
    });
    this.fileInput.addEventListener("change", () => this.handleFiles(this.fileInput.files));
    this.root.addEventListener("click", (event) => this.handleClick(event));
    this.updateSubmitButton();
  }

  setAssistantStatus({ assistantConfigured = false, proxyStatusReady = false, demoMode = false, selectedProfile } = {}) {
    const profileAvailable = Boolean(selectedProfile?.available);
    this.canChat = Boolean(demoMode || (proxyStatusReady && assistantConfigured && profileAvailable));
    const isConfigured = proxyStatusReady && assistantConfigured && profileAvailable && !demoMode;
    this.assistantStatus.textContent = demoMode
      ? "Demonstração"
      : !proxyStatusReady
        ? "Conectando"
        : !assistantConfigured
          ? "Indisponível"
          : profileAvailable
            ? "Pronto"
            : "Configure a rota";
    this.assistantStatus.classList.toggle("is-configured", isConfigured);
    const profileName = this.root.querySelector("#composer-profile-name");
    const profileModel = this.root.querySelector("#composer-profile-model");
    const assistant = this.root.querySelector("#composer-assistant");
    const model = selectedProfile?.model;
    if (profileName) profileName.textContent = selectedProfile?.name ?? "Bloudia Auto";
    if (profileModel) profileModel.textContent = model
      ? (model.id === "auto" ? model.endpointLabel : `${model.name} · ${model.endpointLabel}`)
      : (demoMode ? "Exemplos locais" : "Gateway Bloudia");
    if (assistant) assistant.setAttribute("aria-label", `Perfil ${selectedProfile?.name ?? "Bloudia Auto"}; ${model?.name ?? "Gateway Bloudia"}`);

    const hint = this.root.querySelector("#composer-hint");
    if (hint) {
      hint.textContent = demoMode
        ? "Demonstração local · Enter para enviar · Shift + Enter para nova linha"
        : !proxyStatusReady
          ? "Preparando seu assistente…"
          : !assistantConfigured
            ? "O gateway está indisponível no momento. Tente novamente mais tarde."
            : !profileAvailable
              ? "Este perfil ainda não tem uma rota configurada. Escolha outro perfil nas configurações."
              : "Enter para enviar · Shift + Enter para nova linha";
    }
    this.updateSubmitButton();
  }

  setGenerating(isGenerating) {
    this.isGenerating = Boolean(isGenerating);
    this.updateSubmitButton();
  }

  setDraft(text) {
    this.textarea.value = String(text ?? "");
    this.resizeTextarea();
    this.updateSubmitButton();
    this.textarea.focus({ preventScroll: true });
    const end = this.textarea.value.length;
    this.textarea.setSelectionRange(end, end);
  }

  async handleFiles(fileList) {
    const files = Array.from(fileList ?? []);
    this.fileInput.value = "";
    if (!files.length) return;

    const accepted = [];
    for (const file of files) {
      if (!isTextFile(file)) {
        this.handlers.onFileError?.(`${file.name}: anexe arquivos de texto (.txt, .md, .csv, .json ou código).`);
        continue;
      }
      if (file.size > MAX_FILE_BYTES) {
        this.handlers.onFileError?.(`${file.name}: o limite por arquivo é de 80 KB.`);
        continue;
      }
      try {
        const text = await file.text();
        accepted.push({ id: makeId("attachment"), name: file.name, type: file.type || "text/plain", size: file.size, text });
      } catch {
        this.handlers.onFileError?.(`Não foi possível ler ${file.name}.`);
      }
    }
    this.attachments = [...this.attachments, ...accepted].slice(0, 5);
    this.renderAttachments();
  }

  renderAttachments() {
    this.attachmentsRoot.hidden = this.attachments.length === 0;
    this.attachmentsRoot.innerHTML = this.attachments.map((attachment) => `
      <span class="attachment-chip" title="${escapeHtml(attachment.name)}">
        ${icon("file", 14)}<span class="attachment-chip-name">${escapeHtml(attachment.name)}</span>
        <button class="attachment-chip-remove" type="button" data-action="remove-attachment" data-id="${escapeHtml(attachment.id)}" aria-label="Remover ${escapeHtml(attachment.name)}">${icon("close", 14)}</button>
      </span>
    `).join("");
  }

  resizeTextarea() {
    this.textarea.style.height = "auto";
    this.textarea.style.height = `${Math.min(this.textarea.scrollHeight, 168)}px`;
  }

  updateSubmitButton() {
    if (this.isGenerating) {
      this.submitButton.disabled = false;
      this.submitButton.classList.add("is-stop");
      this.submitButton.setAttribute("aria-label", "Parar geração");
      this.submitButton.setAttribute("title", "Parar geração");
      this.submitButton.innerHTML = icon("stop", 18);
      return;
    }
    const hasContent = Boolean(this.textarea?.value.trim() || this.attachments.length);
    this.submitButton.disabled = !hasContent || !this.canChat;
    this.submitButton.classList.remove("is-stop");
    this.submitButton.setAttribute("aria-label", "Enviar mensagem");
    this.submitButton.setAttribute("title", "Enviar mensagem");
    this.submitButton.innerHTML = icon("send", 18);
  }

  submit() {
    if (this.isGenerating) {
      this.handlers.onStop?.();
      return;
    }
    const text = this.textarea.value.trim();
    if (!text && this.attachments.length === 0) return;
    const accepted = this.handlers.onSubmit?.(text, [...this.attachments]);
    if (accepted === false) return;
    this.textarea.value = "";
    this.attachments = [];
    this.renderAttachments();
    this.resizeTextarea();
    this.updateSubmitButton();
  }

  handleClick(event) {
    const target = event.target.closest("[data-action]");
    if (!target) return;
    if (target.dataset.action === "attach-file") {
      this.fileInput.click();
      return;
    }
    if (target.dataset.action === "quick-prompt") {
      this.handlers.onPrompt?.(target.dataset.prompt ?? "");
      return;
    }
    if (target.dataset.action === "remove-attachment") {
      this.attachments = this.attachments.filter((attachment) => attachment.id !== target.dataset.id);
      this.renderAttachments();
      this.updateSubmitButton();
    }
  }
}
