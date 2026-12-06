import { PROVIDER_DEFINITIONS } from "../services/modelRegistry.js";
import { escapeHtml, icon, makeId } from "../utils/dom.js";

const MAX_FILE_BYTES = 80 * 1024;
const TEXT_FILE_EXTENSIONS = new Set(["txt", "md", "markdown", "csv", "json", "log", "xml", "yaml", "yml", "ini", "js", "ts", "css", "html", "py", "java", "sql"]);

function isTextFile(file) {
  const extension = file.name.split(".").pop()?.toLowerCase() ?? "";
  return file.type.startsWith("text/") || file.type === "application/json" || file.type === "application/xml" || TEXT_FILE_EXTENSIONS.has(extension);
}

function modelLabel(model) {
  const provider = PROVIDER_DEFINITIONS[model.provider]?.label ?? model.provider;
  return `${model.name} · ${provider}`;
}

export class Composer {
  constructor(root, { onSubmit, onStop, onSelectModel, onFileError }) {
    this.root = root;
    this.handlers = { onSubmit, onStop, onSelectModel, onFileError };
    this.attachments = [];
    this.isGenerating = false;
    this.models = [];
    this.modelId = "";

    this.root.innerHTML = `
      <div class="composer-shell">
        <div class="composer-frame">
          <form class="composer-card" id="composer-form" autocomplete="off">
            <div class="composer-attachments" id="composer-attachments" hidden></div>
            <label class="visually-hidden" for="message-input">Sua mensagem</label>
            <textarea class="composer-textarea" id="message-input" rows="1" maxlength="30000" placeholder="Escreva sua mensagem..." enterkeyhint="send" autocapitalize="sentences" spellcheck="true"></textarea>
            <div class="composer-toolbar">
              <input class="file-input-hidden" id="context-file-input" type="file" accept=".txt,.md,.markdown,.csv,.json,.log,.xml,.yaml,.yml,.ini,.js,.ts,.css,.html,.py,.java,.sql,text/*,application/json" multiple />
              <button class="composer-tool-button" type="button" data-action="attach-file" aria-label="Anexar arquivo de texto" title="Anexar contexto">${icon("paperclip", 18)}<span class="attach-label">Anexar</span></button>
              <label class="composer-model">
                ${icon("spark", 15)}
                <span class="visually-hidden">Modelo para esta mensagem</span>
                <select data-model-select="composer" aria-label="Selecionar modelo de IA"></select>
              </label>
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
    this.modelSelect = this.root.querySelector('[data-model-select="composer"]');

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
    this.modelSelect.addEventListener("change", () => this.handlers.onSelectModel?.(this.modelSelect.value));
    this.root.addEventListener("click", (event) => this.handleClick(event));
    this.updateSubmitButton();
  }

  setModels(models, selectedId) {
    this.models = Array.isArray(models) ? models.filter((model) => model.enabled) : [];
    this.modelId = this.models.some((model) => model.id === selectedId) ? selectedId : (this.models[0]?.id ?? "");
    this.modelSelect.innerHTML = this.models.length
      ? this.models.map((model) => `
          <option value="${escapeHtml(model.id)}"${model.id === this.modelId ? " selected" : ""}>${escapeHtml(modelLabel(model))}</option>
        `).join("")
      : `<option value="">Nenhuma API Gemini ou Groq conectada</option>`;
    this.modelSelect.disabled = this.models.length < 2;
    const hint = this.root.querySelector("#composer-hint");
    if (hint) hint.textContent = this.models.length
      ? "Enter para enviar · Shift + Enter para nova linha"
      : "Configure uma chave Gemini ou Groq no servidor para iniciar o chat.";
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
    this.submitButton.disabled = !hasContent || this.models.length === 0;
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
    if (target.dataset.action === "remove-attachment") {
      this.attachments = this.attachments.filter((attachment) => attachment.id !== target.dataset.id);
      this.renderAttachments();
      this.updateSubmitButton();
    }
  }
}
