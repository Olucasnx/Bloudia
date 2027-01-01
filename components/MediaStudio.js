import { escapeHtml, icon } from "../utils/dom.js";

const MEDIA_TYPES = [
  { id: "image", label: "Imagem", icon: "grid" },
  { id: "video", label: "Vídeo", icon: "spark" },
];

function escapeAttribute(value) {
  return escapeHtml(String(value ?? ""));
}

function schemaProperties(schema) {
  const properties = {};
  const collect = (node, depth = 0) => {
    if (!node || typeof node !== "object" || depth > 8) return;
    if (node.properties && typeof node.properties === "object" && !Array.isArray(node.properties)) Object.assign(properties, node.properties);
    for (const branchName of ["oneOf", "anyOf", "allOf"]) {
      if (Array.isArray(node[branchName])) node[branchName].slice(0, 20).forEach((branch) => collect(branch, depth + 1));
    }
  };
  collect(schema);
  return properties;
}

function schemaDefault(schema, propertyName = "", depth = 0) {
  if (!schema || typeof schema !== "object" || depth > 7) return "";
  if (schema.default !== undefined) return schema.default;
  if (Array.isArray(schema.enum) && schema.enum.length) return schema.enum[0];
  if (Array.isArray(schema.oneOf) && schema.oneOf.length) return schemaDefault(schema.oneOf[0], propertyName, depth + 1);
  if (Array.isArray(schema.anyOf) && schema.anyOf.length) return schemaDefault(schema.anyOf[0], propertyName, depth + 1);
  if (schema.type === "boolean") return false;
  if (schema.type === "number" || schema.type === "integer") return Number.isFinite(schema.minimum) ? schema.minimum : 0;
  if (schema.type === "array") {
    const requiredCount = Number.isInteger(schema.minItems) ? Math.min(3, Math.max(0, schema.minItems)) : 0;
    if (!requiredCount || !schema.items) return [];
    return Array.from({ length: requiredCount }, () => schemaDefault(schema.items, propertyName, depth + 1));
  }
  if (schema.type === "object" || schema.properties) {
    const result = {};
    const required = Array.isArray(schema.required) ? schema.required : [];
    const nested = schema.properties && typeof schema.properties === "object" ? schema.properties : {};
    for (const key of required.slice(0, 20)) {
      if (key !== "model" && Object.hasOwn(nested, key)) result[key] = schemaDefault(nested[key], key, depth + 1);
    }
    return result;
  }
  if (schema.type === "string" || !schema.type) {
    if (propertyName === "prompt") return "";
    if (/^(?:image|video|audio|reference|first|last|frame).*?(?:url|image|video|audio|frame)?s?$/i.test(propertyName)) return "https://example.com/replace-with-your-file";
    return "";
  }
  return "";
}

function createModelTemplate(model) {
  const properties = schemaProperties(model?.inputSchema);
  const required = Array.isArray(model?.required) ? model.required : [];
  const keys = new Set(required.filter((name) => name !== "model" && Object.hasOwn(properties, name)));
  if (Object.hasOwn(properties, "prompt")) keys.add("prompt");
  const template = {};
  for (const key of keys) template[key] = schemaDefault(properties[key], key);
  return JSON.stringify(template, null, 2);
}

function modelRequirements(model) {
  const required = (Array.isArray(model?.required) ? model.required : []).filter((name) => name !== "model");
  const hasPrompt = Object.hasOwn(schemaProperties(model?.inputSchema), "prompt");
  const fields = [...new Set([...required, ...(hasPrompt && !required.includes("prompt") ? ["prompt"] : [])])];
  return fields.length ? fields.join(", ") : "Parâmetros específicos disponíveis no schema";
}

function renderTask(task) {
  const label = task.mediaType === "video" ? "Vídeo" : "Imagem";
  const statusLabels = { queued: "Na fila", processing: "Gerando", succeeded: "Concluído", failed: "Falhou" };
  const media = task.status === "succeeded" ? task.media.map((item) => item.type === "video"
    ? `<video controls preload="metadata" src="${escapeAttribute(item.url)}"></video>`
    : `<img loading="lazy" src="${escapeAttribute(item.url)}" alt="Resultado gerado: ${escapeAttribute(task.model)}">`).join("") : "";
  const links = task.status === "succeeded" ? task.media.map((item, index) => `<a class="media-result-link" href="${escapeAttribute(item.url)}" target="_blank" rel="noopener noreferrer">Abrir resultado ${index + 1}</a>`).join("") : "";
  const error = task.status === "failed" ? `<p class="media-task-error">${escapeHtml(task.errorMessage || task.errorCode || "A tarefa não foi concluída.")}</p>` : "";
  const billing = task.usage?.creditsCharged !== null && task.usage?.creditsCharged !== undefined
    ? `<small>Créditos usados: ${escapeHtml(String(task.usage.creditsCharged))} USD</small>`
    : "";
  const active = task.status === "queued" || task.status === "processing";
  return `<article class="media-task-card" data-task-id="${escapeAttribute(task.id)}">
    <header><div><span class="media-task-kind">${label}</span><h3>${escapeHtml(task.model)}</h3></div><span class="media-task-status is-${escapeAttribute(task.status)}" role="status">${statusLabels[task.status] ?? "Atualizando"}</span></header>
    ${active ? `<div class="media-task-progress" aria-label="Geração em andamento"><span></span></div><p class="media-task-wait">A geração está em andamento. Esta área será atualizada automaticamente.</p>` : ""}
    ${error}${media ? `<div class="media-task-results">${media}</div>` : ""}
    ${links ? `<div class="media-result-links">${links}</div>` : ""}<small class="media-task-id">ID da tarefa: ${escapeHtml(task.id)}</small>${billing}
  </article>`;
}

export class MediaStudio {
  constructor(root, { client, onBackToChat = () => {} } = {}) {
    this.root = root;
    this.client = client;
    this.onBackToChat = onBackToChat;
    this.mediaType = "image";
    this.models = [];
    this.modelId = "";
    this.loading = false;
    this.generating = false;
    this.error = "";
    this.formValues = { inputJson: "{}" };
    this.tasks = [];
    this.pollTimers = new Map();
    this.active = false;
    this.render();
    this.root.addEventListener("click", (event) => this.handleClick(event));
    this.root.addEventListener("change", (event) => this.handleChange(event));
    this.root.addEventListener("input", (event) => this.handleInput(event));
    this.root.addEventListener("submit", (event) => this.handleSubmit(event));
  }

  selectCatalogModel(mediaType, modelId) {
    if (!["image", "video"].includes(mediaType) || typeof modelId !== "string") return;
    if (this.mediaType !== mediaType || (this.models.length && !this.models.some((model) => model.id === modelId))) this.models = [];
    this.mediaType = mediaType;
    this.modelId = modelId;
    if (this.models.some((model) => model.id === modelId)) {
      this.formValues.inputJson = createModelTemplate(this.models.find((model) => model.id === modelId));
    }
  }

  show() {
    this.active = true;
    this.root.hidden = false;
    this.root.setAttribute("aria-hidden", "false");
    if (!this.models.length) void this.loadModels();
    else this.render();
  }

  hide() {
    this.active = false;
    this.root.hidden = true;
    this.root.setAttribute("aria-hidden", "true");
  }

  async loadModels() {
    this.loading = true;
    this.error = "";
    this.render();
    try {
      const result = await this.client.requestBeatMedia("beat-media-models", { mediaType: this.mediaType });
      this.models = Array.isArray(result?.models) ? result.models : [];
      if (!this.models.some((model) => model.id === this.modelId)) this.modelId = this.models[0]?.id ?? "";
      this.formValues.inputJson = createModelTemplate(this.models.find((model) => model.id === this.modelId));
    } catch (error) {
      this.models = [];
      this.error = error instanceof Error ? error.message : "Não foi possível carregar os modelos agora.";
    } finally {
      this.loading = false;
      this.render();
    }
  }

  renderTasks() {
    const root = this.root.querySelector("#media-task-list");
    if (!root) return;
    root.innerHTML = this.tasks.length
      ? this.tasks.map(renderTask).join("")
      : `<div class="media-empty-tasks"><span>${icon("spark", 22)}</span><p>Suas gerações recentes aparecerão aqui.</p></div>`;
  }

  render() {
    if (!this.root) return;
    const models = this.models.map((model) => {
      const availabilityLabel = model.availability && model.availability !== "available" ? ` · ${model.availability}` : "";
      const topupLabel = model.requiresTopup ? " · pode exigir recarga" : "";
      return `<option value="${escapeAttribute(model.id)}"${model.id === this.modelId ? " selected" : ""}>${escapeHtml(model.name)}${escapeHtml(availabilityLabel + topupLabel)}</option>`;
    }).join("");
    const model = this.models.find((entry) => entry.id === this.modelId);
    const activeType = MEDIA_TYPES.find((type) => type.id === this.mediaType) ?? MEDIA_TYPES[0];
    const inputModes = model?.inputModes?.length ? model.inputModes.join(" · ") : "parâmetros próprios do modelo";
    const schemaNote = model
      ? `<div class="media-schema-note"><span>Entradas:</span> ${escapeHtml(inputModes)}<br><span>Campos exigidos no JSON:</span> ${escapeHtml(modelRequirements(model))}${model.availability && model.availability !== "available" ? `<br><strong>Disponibilidade informada: ${escapeHtml(model.availability)}</strong>` : ""}</div>`
      : "";
    this.root.innerHTML = `<main class="media-studio" aria-labelledby="media-title">
      <header class="media-studio-header">
        <button class="media-back-button" type="button" data-action="back-chat">${icon("arrowLeft", 18)}<span>Voltar ao chat</span></button>
        <div class="media-studio-brand"><span class="media-studio-mark">${icon("spark", 18)}</span><span>Bloudia <b>· Mídia</b></span></div>
      </header>
      <div class="media-studio-layout">
        <section class="media-create-panel" aria-label="Criar imagem ou vídeo">
          <div class="media-eyebrow">CATÁLOGO BEATAPI</div>
          <h1 id="media-title">Todos os modelos. Sua ideia.</h1>
          <p class="media-intro">Escolha qualquer modelo de imagem ou vídeo listado pela API da conta. Os parâmetros seguem o schema publicado para cada modelo.</p>
          <div class="media-type-switch" role="tablist" aria-label="Tipo de mídia">
            ${MEDIA_TYPES.map((type) => `<button type="button" role="tab" aria-selected="${type.id === this.mediaType}" class="${type.id === this.mediaType ? "is-active" : ""}" data-action="select-type" data-type="${type.id}">${icon(type.icon, 17)}<span>${type.label}</span></button>`).join("")}
          </div>
          ${this.error ? `<div class="media-error" role="alert">${escapeHtml(this.error)}<button type="button" data-action="retry-models">Tentar novamente</button></div>` : ""}
          <form id="media-create-form" class="media-create-form">
            <label class="media-field"><span>Modelo (${this.models.length} disponíveis)</span><select name="model" id="media-model" ${this.loading || !this.models.length ? "disabled" : ""}>${models || `<option value="">${this.loading ? "Carregando catálogo…" : "Nenhum modelo retornado pela API"}</option>`}</select></label>
            ${schemaNote}
            <label class="media-field media-prompt-field"><span>Parâmetros do modelo (JSON)</span><textarea name="inputJson" rows="12" maxlength="50000" required spellcheck="false" autocapitalize="off" autocomplete="off">${escapeHtml(this.formValues.inputJson ?? "{}")}</textarea><small>O editor é montado a partir dos campos exigidos no schema. Complete os valores, listas ou objetos. Para referências, informe URLs HTTPS acessíveis pela BeatAPI.</small></label>
            ${model?.requiresTopup ? `<p class="media-credit-notice media-model-warning">Este modelo pode exigir uma recarga na conta BeatAPI antes de aceitar tarefas.</p>` : ""}
            <p class="media-credit-notice">Gerações podem consumir o saldo compartilhado da conta. Modelos com arquivos de referência precisam receber URLs; upload local ainda não está integrado.</p>
            <button class="media-generate-button" type="submit" ${this.generating || this.loading || !model ? "disabled" : ""}>${this.generating ? "Enviando…" : `Gerar ${activeType.label.toLocaleLowerCase("pt-BR")}`} ${icon("arrow-up-right", 17)}</button>
          </form>
          <p class="media-input-limit">O catálogo inclui todas as entradas image/video retornadas por <code>/v1/media/models</code>. A validação final dos parâmetros é feita pela BeatAPI.</p>
        </section>
        <section class="media-results-panel" aria-labelledby="media-results-title">
          <div class="media-results-heading"><div><div class="media-eyebrow">ESTÚDIO</div><h2 id="media-results-title">Suas criações</h2></div><span>${this.tasks.length} ${this.tasks.length === 1 ? "tarefa" : "tarefas"}</span></div>
          <div id="media-task-list" class="media-task-list" aria-live="polite"></div>
          <p class="media-expiration-note">Os links de resultado da BeatAPI ficam disponíveis por pelo menos 72 horas. Abra e salve os arquivos que quiser manter.</p>
        </section>
      </div>
    </main>`;
    this.renderTasks();
  }

  handleClick(event) {
    const target = event.target.closest("[data-action]");
    if (!target) return;
    if (target.dataset.action === "back-chat") {
      this.onBackToChat();
    } else if (target.dataset.action === "retry-models") {
      void this.loadModels();
    } else if (target.dataset.action === "select-type") {
      const nextType = target.dataset.type;
      if (!MEDIA_TYPES.some(({ id }) => id === nextType) || nextType === this.mediaType) return;
      this.mediaType = nextType;
      this.models = [];
      this.modelId = "";
      this.formValues = { inputJson: "{}" };
      void this.loadModels();
    }
  }

  handleInput(event) {
    const field = event.target;
    if (field instanceof HTMLTextAreaElement && field.name === "inputJson") this.formValues.inputJson = field.value;
  }

  handleChange(event) {
    const field = event.target;
    if (!(field instanceof HTMLSelectElement) || field.name !== "model") return;
    this.modelId = field.value;
    this.formValues.inputJson = createModelTemplate(this.models.find((model) => model.id === this.modelId));
    this.render();
  }

  async handleSubmit(event) {
    if (event.target?.id !== "media-create-form") return;
    event.preventDefault();
    if (this.generating) return;
    const model = this.models.find((entry) => entry.id === this.modelId);
    if (!model) return;
    let parameters;
    try {
      parameters = JSON.parse(String(new FormData(event.target).get("inputJson") ?? ""));
      if (!parameters || typeof parameters !== "object" || Array.isArray(parameters)) throw new Error("JSON precisa ser um objeto");
    } catch {
      this.error = "O JSON dos parâmetros não é válido. Confira vírgulas, aspas e chaves.";
      this.render();
      return;
    }
    const taskInput = { ...parameters, model: this.modelId };
    this.formValues.inputJson = JSON.stringify(parameters, null, 2);
    this.generating = true;
    this.error = "";
    this.render();
    try {
      const result = await this.client.requestBeatMedia("beat-media-create", { mediaType: this.mediaType, taskInput });
      const task = result?.task;
      if (!task?.id) throw new Error("A BeatAPI não retornou uma tarefa válida.");
      this.tasks.unshift(task);
      this.tasks = this.tasks.slice(0, 10);
      this.render();
      if (task.status === "queued" || task.status === "processing") this.schedulePoll(task);
    } catch (error) {
      this.error = error instanceof Error ? error.message : "Não foi possível iniciar a geração.";
      this.render();
    } finally {
      this.generating = false;
      this.render();
    }
  }

  schedulePoll(task) {
    if (this.pollTimers.has(task.id)) clearTimeout(this.pollTimers.get(task.id));
    const timer = setTimeout(() => void this.pollTask(task.id), Math.max(2, task.pollAfterSeconds || 5) * 1000);
    this.pollTimers.set(task.id, timer);
  }

  async pollTask(taskId) {
    this.pollTimers.delete(taskId);
    try {
      const result = await this.client.requestBeatMedia("beat-media-task", { taskId });
      const updated = result?.task;
      if (!updated?.id) return;
      const index = this.tasks.findIndex((task) => task.id === taskId);
      if (index >= 0) this.tasks[index] = updated;
      this.renderTasks();
      if (updated.status === "queued" || updated.status === "processing") this.schedulePoll(updated);
    } catch {
      const task = this.tasks.find((entry) => entry.id === taskId);
      if (task) this.schedulePoll(task);
    }
  }
}
