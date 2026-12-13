import { escapeHtml, icon } from "../utils/dom.js";
import { buildStaticProjectPreviewDocument, normalizeStaticProjectProposal, STATIC_PROJECT_FILES, STATIC_PROJECT_MAX_TOTAL_CHARS } from "../utils/staticProject.js";
import { createStaticProjectZip, staticProjectDownloadName } from "../utils/staticProjectZip.js";

const FILE_LABELS = Object.freeze({
  "index.html": "HTML",
  "styles.css": "CSS",
  "script.js": "JavaScript",
});

function projectFileStatus(path, files, baseProject) {
  const current = files.find((file) => file.path === path)?.content ?? "";
  const base = baseProject?.files?.find((file) => file.path === path)?.content;
  if (base === undefined) return "Novo";
  return current === base ? "Sem alterações" : "Alterado";
}

function renderLibrary(projects) {
  if (!projects.length) {
    return `
      <div class="static-project-empty">
        <div class="static-project-empty-mark">${icon("file", 24)}</div>
        <h3>Nenhum site salvo ainda</h3>
        <p>Use o modo <strong>Site</strong> no campo de mensagem para criar seu primeiro projeto estático.</p>
      </div>
    `;
  }
  return `
    <div class="static-project-library-list">
      ${projects.map((project) => `
        <article class="static-project-library-card">
          <div class="static-project-library-icon">${icon("file", 19)}</div>
          <div class="static-project-library-copy">
            <h3>${escapeHtml(project.title)}</h3>
            <p>${project.files.length} arquivos · salvo localmente · ${new Date(project.updatedAt).toLocaleDateString("pt-BR")}</p>
          </div>
          <button class="static-project-button static-project-button-secondary" type="button" data-action="open-saved-project" data-project-id="${escapeHtml(project.id)}">Abrir</button>
        </article>
      `).join("")}
    </div>
  `;
}

export class StaticProjectWorkspace {
  constructor(root, { onSave, onToast } = {}) {
    this.root = root;
    this.handlers = { onSave, onToast };
    this.projects = [];
    this.view = "library";
    this.pane = "preview";
    this.activeFile = "index.html";
    this.approved = false;
    this.root.className = "static-project-root";
    this.root.addEventListener("click", (event) => this.handleClick(event));
    this.root.addEventListener("input", (event) => this.handleInput(event));
    this.root.addEventListener("keydown", (event) => this.handleKeydown(event));
  }

  openLibrary(projects = []) {
    this.projects = Array.isArray(projects) ? [...projects] : [];
    this.view = "library";
    this.previousFocus = document.activeElement;
    this.render();
    this.show();
  }

  setProjects(projects = []) {
    this.projects = Array.isArray(projects) ? [...projects] : [];
  }

  openProposal(proposal, { projectId, chatId, baseProject = null, projects = this.projects } = {}) {
    const normalized = normalizeStaticProjectProposal(proposal);
    if (!normalized) return false;
    this.view = "workspace";
    this.projects = Array.isArray(projects) ? [...projects] : [];
    this.projectId = String(projectId ?? "");
    this.chatId = String(chatId ?? "");
    this.proposal = { ...normalized, files: normalized.files.map((file) => ({ ...file })) };
    this.baseProject = baseProject;
    this.activeFile = "index.html";
    this.pane = "preview";
    this.approved = false;
    this.dirty = false;
    this.previousFocus = document.activeElement;
    this.render();
    this.show();
    return true;
  }

  openSaved(project) {
    const normalized = normalizeStaticProjectProposal(project);
    if (!normalized || typeof project?.id !== "string") return false;
    this.view = "workspace";
    this.projectId = project.id;
    this.chatId = String(project.chatId ?? "");
    this.proposal = { ...normalized, files: normalized.files.map((file) => ({ ...file })) };
    this.baseProject = { ...project, ...normalized };
    this.activeFile = "index.html";
    this.pane = "preview";
    this.approved = true;
    this.dirty = false;
    this.previousFocus = document.activeElement;
    this.render();
    this.show();
    return true;
  }

  show() {
    const overlay = this.root.querySelector(".static-project-overlay");
    if (!overlay) return;
    overlay.hidden = false;
    document.body.classList.add("modal-open");
    requestAnimationFrame(() => this.root.querySelector("#static-project-title")?.focus({ preventScroll: true }));
  }

  close() {
    const overlay = this.root.querySelector(".static-project-overlay");
    if (!overlay || overlay.hidden) return;
    if (this.dirty && typeof window.confirm === "function" && !window.confirm("Descartar as alterações de código que ainda não foram salvas?")) return;
    overlay.hidden = true;
    document.body.classList.remove("modal-open");
    const focusTarget = this.previousFocus;
    if (focusTarget?.isConnected) focusTarget.focus({ preventScroll: true });
  }

  renderWorkspace() {
    const status = this.approved
      ? "Salvo neste dispositivo"
      : this.baseProject
        ? "Revisão de alterações · ainda não aprovada"
        : "Proposta · ainda não salva";
    const fileItems = STATIC_PROJECT_FILES.map((path) => {
      const change = projectFileStatus(path, this.proposal.files, this.baseProject);
      return `
        <button class="static-project-file-option${path === this.activeFile ? " is-active" : ""}" type="button" data-action="select-project-file" data-file-path="${path}" aria-pressed="${path === this.activeFile}">
          <span class="static-project-file-type">${FILE_LABELS[path]}</span>
          <span class="static-project-file-copy"><span>${path}</span><small>${change}</small></span>
        </button>
      `;
    }).join("");
    const activeContent = this.proposal.files.find((file) => file.path === this.activeFile)?.content ?? "";
    const invalid = !normalizeStaticProjectProposal(this.proposal);
    const canDownload = this.approved && !invalid;
    return `
      <div class="static-project-overlay" hidden>
        <section class="static-project-dialog" role="dialog" aria-modal="true" aria-labelledby="static-project-title" aria-describedby="static-project-description">
          <header class="static-project-header">
            <div class="static-project-header-copy">
              <span class="static-project-eyebrow">${this.baseProject ? "Revisão de projeto" : "Criador de sites"}</span>
              <h2 id="static-project-title" tabindex="-1">${escapeHtml(this.proposal.title)}</h2>
              <p id="static-project-description">${escapeHtml(status)} · HTML, CSS e JavaScript</p>
            </div>
            <div class="static-project-header-actions">
              <button class="static-project-button static-project-button-secondary static-project-download" type="button" data-action="download-project" ${canDownload ? "" : "disabled"}>Baixar ZIP</button>
              <button class="icon-button static-project-close" type="button" data-action="close-static-project" aria-label="Fechar projeto">${icon("close", 19)}</button>
            </div>
          </header>
          <div class="static-project-workspace">
            <aside class="static-project-sidebar" aria-label="Arquivos do projeto">
              <div class="static-project-sidebar-heading"><span>Arquivos</span><span>${this.proposal.files.length}</span></div>
              <nav class="static-project-file-list">${fileItems}</nav>
              <p class="static-project-local-note">${icon("lock", 14)}<span>O projeto fica salvo apenas neste dispositivo.</span></p>
            </aside>
            <section class="static-project-main" aria-label="Revisão do site">
              <div class="static-project-toolbar">
                <div class="static-project-pane-switch" role="group" aria-label="Visualização do projeto">
                  <button type="button" class="${this.pane === "preview" ? "is-active" : ""}" data-action="set-project-pane" data-pane="preview" aria-pressed="${this.pane === "preview"}">Prévia</button>
                  <button type="button" class="${this.pane === "code" ? "is-active" : ""}" data-action="set-project-pane" data-pane="code" aria-pressed="${this.pane === "code"}">Código</button>
                </div>
                <span class="static-project-active-file">${escapeHtml(this.activeFile)}</span>
                <button class="static-project-button static-project-button-primary static-project-approve" type="button" data-action="approve-project" ${invalid || this.approved ? "disabled" : ""}>${this.approved ? "Salvo" : this.baseProject ? "Aprovar alterações" : "Aprovar e salvar"}</button>
              </div>
              <div class="static-project-content${this.pane === "code" ? " is-code" : " is-preview"}">
                ${this.pane === "code"
                  ? `<textarea class="static-project-editor" data-project-editor data-file-path="${escapeHtml(this.activeFile)}" aria-label="Editar ${escapeHtml(this.activeFile)}" spellcheck="false" autocapitalize="off" autocomplete="off" wrap="off" maxlength="${STATIC_PROJECT_MAX_TOTAL_CHARS}">${escapeHtml(activeContent)}</textarea>`
                  : `<div class="static-project-preview-wrap"><div class="static-project-preview-note">Prévia isolada · sem acesso à rede ou à página principal</div><iframe class="static-project-preview-frame" title="Prévia de ${escapeHtml(this.proposal.title)}" sandbox="allow-scripts" referrerpolicy="no-referrer"></iframe></div>`}
              </div>
              <footer class="static-project-footer"><span class="static-project-footer-note">${invalid ? "Os arquivos excedem o limite ou estão incompletos." : this.approved ? "Aprovação salva localmente. Você pode baixar o ZIP." : "Revise a prévia e o código; salvar exige sua aprovação."}</span><span class="static-project-footer-limit">Sem publicação automática</span></footer>
            </section>
          </div>
        </section>
      </div>
    `;
  }

  render({ focusSelector = "" } = {}) {
    const wasOpen = Boolean(this.root.querySelector(".static-project-overlay") && !this.root.querySelector(".static-project-overlay").hidden);
    this.root.innerHTML = this.view === "library"
      ? `
        <div class="static-project-overlay" hidden>
          <section class="static-project-dialog static-project-library-dialog" role="dialog" aria-modal="true" aria-labelledby="static-project-title" aria-describedby="static-project-description">
            <header class="static-project-header">
              <div class="static-project-header-copy">
                <span class="static-project-eyebrow">Seu espaço local</span>
                <h2 id="static-project-title" tabindex="-1">Sites salvos</h2>
                <p id="static-project-description">Projetos disponíveis apenas neste dispositivo.</p>
              </div>
              <button class="icon-button static-project-close" type="button" data-action="close-static-project" aria-label="Fechar sites salvos">${icon("close", 19)}</button>
            </header>
            <div class="static-project-library-content">${renderLibrary(this.projects)}</div>
          </section>
        </div>
      `
      : this.renderWorkspace();
    const overlay = this.root.querySelector(".static-project-overlay");
    if (overlay) overlay.hidden = !wasOpen;
    if (wasOpen) {
      document.body.classList.add("modal-open");
      requestAnimationFrame(() => this.root.querySelector(focusSelector || "#static-project-title")?.focus({ preventScroll: true }));
    }
    if (this.view === "workspace" && this.pane === "preview") this.updatePreview();
    this.updateActionState();
  }

  updatePreview() {
    const frame = this.root.querySelector(".static-project-preview-frame");
    if (!frame) return;
    frame.srcdoc = buildStaticProjectPreviewDocument(this.proposal);
  }

  updateActionState() {
    const invalid = !normalizeStaticProjectProposal(this.proposal);
    const saveButton = this.root.querySelector('[data-action="approve-project"]');
    const downloadButton = this.root.querySelector('[data-action="download-project"]');
    if (saveButton) {
      saveButton.disabled = invalid || this.approved;
      saveButton.textContent = this.approved ? "Salvo" : this.baseProject ? "Aprovar alterações" : "Aprovar e salvar";
    }
    if (downloadButton) downloadButton.disabled = invalid || !this.approved;
    const status = this.root.querySelector("#static-project-description");
    if (status && this.view === "workspace") {
      status.textContent = `${this.approved ? "Salvo neste dispositivo" : this.baseProject ? "Revisão de alterações · ainda não aprovada" : "Proposta · ainda não salva"} · HTML, CSS e JavaScript`;
    }
    const footer = this.root.querySelector(".static-project-footer-note");
    if (footer && this.view === "workspace") {
      footer.textContent = invalid
        ? "Os arquivos excedem o limite ou estão incompletos."
        : this.approved
          ? "Aprovação salva localmente. Você pode baixar o ZIP."
          : "Revise a prévia e o código; salvar exige sua aprovação.";
    }
  }

  async approve() {
    if (this.approved || !normalizeStaticProjectProposal(this.proposal) || typeof this.handlers.onSave !== "function") return;
    const previousProject = this.projects.find((project) => project.id === this.projectId);
    const record = {
      id: this.projectId,
      chatId: this.chatId,
      title: this.proposal.title,
      files: this.proposal.files.map((file) => ({ ...file })),
      createdAt: previousProject?.createdAt ?? this.baseProject?.createdAt ?? Date.now(),
      updatedAt: Date.now(),
    };
    const saved = await this.handlers.onSave(record);
    if (!saved) return;
    this.approved = true;
    this.dirty = false;
    this.baseProject = saved === true ? record : saved;
    this.projects = [this.baseProject, ...this.projects.filter((project) => project.id !== this.projectId)];
    this.updateActionState();
    this.handlers.onToast?.("Projeto aprovado e salvo neste dispositivo.");
  }

  download() {
    if (!this.approved) return;
    try {
      const bytes = createStaticProjectZip(this.proposal);
      const blob = new Blob([bytes], { type: "application/zip" });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = staticProjectDownloadName(this.proposal.title);
      anchor.hidden = true;
      document.body.append(anchor);
      anchor.click();
      anchor.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch {
      this.handlers.onToast?.("Não foi possível preparar o ZIP deste projeto.", "error");
    }
  }

  handleInput(event) {
    const editor = event.target.closest?.("[data-project-editor]");
    if (!editor || this.view !== "workspace") return;
    const file = this.proposal.files.find((item) => item.path === editor.dataset.filePath);
    if (!file) return;
    file.content = editor.value;
    this.approved = false;
    this.dirty = true;
    this.updateActionState();
    if (this.pane === "preview") this.updatePreview();
  }

  handleClick(event) {
    const target = event.target.closest?.("[data-action]");
    if (!target) {
      if (event.target.classList?.contains("static-project-overlay")) this.close();
      return;
    }
    if (target.disabled) return;
    const { action } = target.dataset;
    if (action === "close-static-project") {
      this.close();
      return;
    }
    if (action === "open-saved-project") {
      const project = this.projects.find((item) => item.id === target.dataset.projectId);
      if (project) this.openSaved(project);
      return;
    }
    if (action === "select-project-file" && STATIC_PROJECT_FILES.includes(target.dataset.filePath)) {
      this.activeFile = target.dataset.filePath;
      this.render({ focusSelector: `[data-action="select-project-file"][data-file-path="${this.activeFile}"]` });
      return;
    }
    if (action === "set-project-pane" && (target.dataset.pane === "preview" || target.dataset.pane === "code")) {
      this.pane = target.dataset.pane;
      this.render({ focusSelector: `[data-action="set-project-pane"][data-pane="${this.pane}"]` });
      return;
    }
    if (action === "approve-project") {
      void this.approve();
      return;
    }
    if (action === "download-project") this.download();
  }

  handleKeydown(event) {
    const overlay = this.root.querySelector(".static-project-overlay");
    if (!overlay || overlay.hidden) return;
    if (event.key === "Escape") {
      event.preventDefault();
      this.close();
      return;
    }
    if (event.key !== "Tab") return;
    const focusable = [...overlay.querySelectorAll('button:not([disabled]), textarea:not([disabled]), [href], [tabindex]:not([tabindex="-1"])')];
    if (!focusable.length) return;
    const first = focusable[0];
    const last = focusable.at(-1);
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus({ preventScroll: true });
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus({ preventScroll: true });
    }
  }
}
