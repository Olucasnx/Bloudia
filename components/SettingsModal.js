import { normalizeIntegrationConnections } from "../services/integrationStatus.js";
import { escapeHtml, icon } from "../utils/dom.js";

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function formatTemperature(value) {
  return Number(value ?? 0.7).toFixed(1);
}

const SETTINGS_ITEMS = [
  { id: "general", label: "Geral", icon: "settings" },
  { id: "integrations", label: "Conectores", icon: "link" },
  { id: "appearance", label: "Aparência", icon: "palette" },
  { id: "history", label: "Dados locais", icon: "trash" },
  { id: "profile", label: "Perfil", icon: "user" },
  { id: "memory", label: "Memória", icon: "brain" },
  { id: "api", label: "API", icon: "code" },
];

export class SettingsModal {
  constructor(root, {
    onSave,
    onClose,
    onPreviewTheme,
    onPreviewDeviceMode,
    onClearHistory,
    onOpenConnectors,
    onOpenProfile,
    onLoadIntegrations,
    onConnectIntegration,
    onDisconnectIntegration,
    onLoadMemory,
    onToggleMemory,
    onAddMemory,
    onDeleteMemory,
    onClearMemory,
    onLoadApiKeys,
    onLoadApiUsage,
    onLoadApiKeyFeatures,
    onCreateApiKey,
    onRevokeApiKey,
    onDeleteApiKey,
  }) {
    this.root = root;
    this.handlers = {
      onSave, onClose, onPreviewTheme, onPreviewDeviceMode,
      onClearHistory, onOpenConnectors, onOpenProfile,
      onLoadIntegrations, onConnectIntegration, onDisconnectIntegration,
      onLoadMemory, onToggleMemory, onAddMemory, onDeleteMemory, onClearMemory,
      onLoadApiKeys, onLoadApiUsage, onLoadApiKeyFeatures, onCreateApiKey, onRevokeApiKey, onDeleteApiKey,
    };
    this.root.className = "settings-root";
    this.previousFocus = null;
    this.root.addEventListener("click", (event) => this.handleClick(event));
    this.root.addEventListener("input", (event) => this.handleInput(event));
    this.root.addEventListener("change", (event) => this.handleInput(event));
    this.root.addEventListener("keydown", (event) => this.handleKeydown(event));
  }

  open({ settings, hasAccount = false, profile = null, voiceAvailable = true }) {
    this.previousFocus = document.activeElement;
    this.draftSettings = clone(settings);
    this.hasAccount = Boolean(hasAccount);
    this.voiceAvailable = Boolean(voiceAvailable);
    this.profile = profile;
    this.connections = normalizeIntegrationConnections();
    this.integrationsLoading = false;
    this.integrationsError = "";
    this.memoryEnabled = false;
    this.memories = [];
    this.memoryLoading = false;
    this.memoryBusy = false;
    this.memoryError = "";
    this.apiKeys = [];
    this.apiUsage = null;
    this.apiLoading = false;
    this.apiKeyDeletionAvailable = false;
    this.apiBusy = false;
    this.apiError = "";
    this.createdApiKey = "";
    this.createdApiKeyId = "";
    this.apiCopyMessage = "";
    this.activeCategory = "home";
    this.originalTheme = settings.theme;
    this.originalDeviceMode = settings.deviceMode === "mobile" ? "mobile" : "auto";
    this.render();
    this.root.querySelector(".settings-overlay").hidden = false;
    document.body.classList.add("modal-open");
    if (this.activeCategory === "integrations") void this.loadSettingsIntegrations();
    requestAnimationFrame(() => this.root.querySelector("[data-action='close-settings']")?.focus({ preventScroll: true }));
  }

  close({ restoreTheme = true, saved = false } = {}) {
    const overlay = this.root.querySelector(".settings-overlay");
    if (overlay) overlay.hidden = true;
    this.createdApiKey = "";
    this.createdApiKeyId = "";
    this.apiCopyMessage = "";
    document.body.classList.remove("modal-open");
    if (restoreTheme && !saved) this.handlers.onPreviewTheme?.(this.originalTheme ?? "dark");
    if (!saved) this.handlers.onPreviewDeviceMode?.(this.originalDeviceMode ?? "auto");
    this.handlers.onClose?.({ saved });
    this.previousFocus?.focus?.({ preventScroll: true });
  }

  renderHome(settings) {
    const descriptions = {
      general: "Como o Bloudia responde e trabalha",
      integrations: "Serviços e contas conectadas",
      appearance: "Tema e adaptação da interface",
      history: "Conversas salvas neste dispositivo",
      profile: "Seus dados e informações da conta",
      memory: "Informações que o Bloudia pode lembrar",
      api: "Chaves, uso e integração para desenvolvedores",
    };
    return `
      <div class="settings-home" data-settings-page="home">
        <p class="settings-home-intro">Personalize sua experiência no Bloudia.</p>
        <nav class="settings-list" aria-label="Categorias de configuração">
          ${SETTINGS_ITEMS.map((item) => `
            <button class="settings-list-row" type="button" data-action="settings-category" data-category="${item.id}">
              <span class="settings-list-icon" aria-hidden="true">${icon(item.icon, 20)}</span>
              <span class="settings-list-text">
                <span class="settings-list-label">${item.label}</span>
                <span class="settings-list-description">${descriptions[item.id]}</span>
              </span>
              ${item.id === "appearance" ? `<span class="settings-list-value">${settings.theme === "light" ? "Claro" : settings.theme === "system" ? "Sistema" : "Escuro"}</span>` : ""}
              <span class="settings-list-arrow" aria-hidden="true">${icon("chevronRight", 17)}</span>
            </button>
          `).join("")}
        </nav>
      </div>
    `;
  }

  renderDetail(settings, temperature) {
    if (this.activeCategory === "general") {
      return `
        <div class="settings-detail-page" data-settings-page="general">
          <section class="settings-section">
            <div class="settings-section-intro">
              <h3 class="settings-section-title">Personalização</h3>
              <p class="settings-section-copy">Defina como o Bloudia deve responder nas conversas.</p>
            </div>
            <div class="settings-field">
              <label for="settings-instructions">Instruções personalizadas</label>
              <textarea class="textarea-large" id="settings-instructions" maxlength="10000" data-setting="systemPrompt" placeholder="Ex.: Seja direto, claro e use exemplos simples.">${escapeHtml(settings.systemPrompt)}</textarea>
            </div>
            <div class="settings-choice-field">
              <label for="settings-default-mode">Modo padrão para novas conversas</label>
              <select id="settings-default-mode" data-setting="defaultMode">
                <option value="chat" ${settings.defaultMode === "chat" ? "selected" : ""}>Chat</option>
                <option value="agent" ${settings.defaultMode === "agent" ? "selected" : ""}>Agente</option>
                <option value="site" ${settings.defaultMode === "site" ? "selected" : ""}>Site</option>
              </select>
            </div>
            <label class="settings-toggle-row">
              <span class="settings-toggle-copy"><strong>Respostas faladas</strong><span>${this.voiceAvailable ? "Ative a leitura em voz alta quando estiver disponível para sua conta." : "Este navegador não oferece suporte à leitura em voz alta."}</span></span>
              <input type="checkbox" data-setting="voiceMode" ${settings.voiceMode ? "checked" : ""} ${this.voiceAvailable ? "" : "disabled"} aria-label="Ativar respostas faladas por padrão" />
            </label>
            <p class="settings-feedback" role="status" aria-live="polite"></p>
          </section>
          <section class="settings-section">
            <div class="settings-section-intro">
              <h3 class="settings-section-title">Criatividade</h3>
              <p class="settings-section-copy">Ajuste o equilíbrio entre respostas precisas e imaginativas.</p>
            </div>
            <div class="settings-range-row settings-creativity-row">
              <span class="settings-range-caption">Precisa</span>
              <input id="settings-temperature" type="range" min="0" max="2" step="0.1" value="${temperature}" data-setting="temperature" aria-label="Nível de criatividade" />
              <output class="settings-range-value" id="settings-temperature-output" for="settings-temperature">${temperature}</output>
              <span class="settings-range-caption">Criativa</span>
            </div>
          </section>
        </div>`;
    }
    if (this.activeCategory === "integrations") {
      const integrationRow = (provider, label, symbol) => {
        const connection = this.connections?.[provider];
        const connected = Boolean(connection?.connected);
        const account = typeof connection?.accountLabel === "string" ? connection.accountLabel : "";
        const status = this.integrationsLoading ? "Verificando conexão…" : connected ? `Conectado${account ? ` · ${escapeHtml(account)}` : ""}` : "Não conectado";
        return `
          <article class="settings-integration-row">
            <span class="settings-integration-symbol" aria-hidden="true">${icon(symbol, 21)}</span>
            <div class="settings-integration-info">
              <strong>${label}</strong>
              <span class="settings-integration-status${connected ? " is-connected" : ""}">${status}</span>
            </div>
            <div class="settings-integration-actions">
              <button class="button button-small${connected ? "" : " button-primary"}" type="button" data-action="settings-connect" data-provider="${provider}" ${!this.hasAccount || this.integrationsLoading ? "disabled" : ""}>${this.integrationsLoading ? "Aguarde" : connected ? "Reconectar" : "Conectar"}</button>
              ${connected ? `<button class="integration-disconnect" type="button" data-action="settings-disconnect" data-provider="${provider}" ${!this.hasAccount || this.integrationsLoading ? "disabled" : ""}>Desconectar</button>` : ""}
            </div>
          </article>`;
      };
      return `
        <div class="settings-detail-page" data-settings-page="integrations">
          <section class="settings-section settings-integrations-section">
            <div class="settings-section-intro">
              <h3 class="settings-section-title">Contas conectadas</h3>
              <p class="settings-section-copy">Conecte serviços para o Bloudia trabalhar com suas ferramentas.</p>
            </div>
            <div class="settings-integration-list">
              ${integrationRow("gmail", "Gmail", "gmail")}
              ${integrationRow("github", "GitHub", "github")}
            </div>
            ${this.integrationsError ? `<p class="integration-error" role="alert">${escapeHtml(this.integrationsError)}</p>` : ""}
            ${!this.hasAccount ? '<p class="connectors-login-notice">Entre na sua conta do Bloudia para gerenciar conectores.</p>' : ""}
            <p class="settings-integration-note">O Bloudia só acessa suas contas com sua autorização. Ações externas exigem sua confirmação.</p>
          </section>
        </div>`;
    }
    if (this.activeCategory === "memory") {
      const memoryRows = this.memories.map((memory) => {
        const categories = {
          preference: "Preferência",
          project: "Projeto",
          learning_goal: "Objetivo de aprendizado",
          workflow: "Fluxo de trabalho",
        };
        return `
          <article class="settings-memory-row">
            <div class="settings-memory-info">
              <span class="settings-memory-category">${escapeHtml(categories[memory.category] ?? "Informação")}</span>
              <p>${escapeHtml(memory.content)}</p>
            </div>
            <button class="integration-disconnect" type="button" data-action="memory-delete" data-memory-id="${escapeHtml(memory.id)}" ${this.memoryBusy ? "disabled" : ""}>Excluir</button>
          </article>`;
      }).join("");
      return `
        <div class="settings-detail-page" data-settings-page="memory">
          <section class="settings-section">
            <div class="settings-section-intro">
              <h3 class="settings-section-title">Memória persistente</h3>
              <p class="settings-section-copy">Quando ativada, o Bloudia pode usar informações que você escolher salvar para contextualizar conversas futuras. Nada é salvo automaticamente nesta versão.</p>
            </div>
            <div class="settings-memory-toggle-row">
              <div><strong>${this.memoryEnabled ? "Memória ativada" : "Memória desativada"}</strong><span>Você pode desligar e apagar os registros quando quiser.</span></div>
              <button class="button button-small${this.memoryEnabled ? "" : " button-primary"}" type="button" data-action="memory-toggle" ${this.memoryBusy || this.memoryLoading || !this.hasAccount ? "disabled" : ""}>${this.memoryEnabled ? "Desativar" : "Ativar"}</button>
            </div>
            ${!this.hasAccount ? '<p class="connectors-login-notice">Entre na sua conta para configurar a memória.</p>' : ""}
            ${this.memoryEnabled ? `
              <div class="settings-memory-form">
                <label for="memory-category">Tipo de informação</label>
                <select id="memory-category" class="settings-select">
                  <option value="preference">Preferência</option>
                  <option value="project">Projeto</option>
                  <option value="learning_goal">Objetivo de aprendizado</option>
                  <option value="workflow">Fluxo de trabalho</option>
                </select>
                <label for="memory-content">O que você quer que o Bloudia lembre?</label>
                <textarea id="memory-content" class="textarea-large" maxlength="1200" rows="3" placeholder="Escreva apenas informações que deseja guardar. Não inclua senhas, chaves ou dados confidenciais."></textarea>
                <button class="button button-primary button-small" type="button" data-action="memory-add" ${this.memoryBusy ? "disabled" : ""}>Salvar informação</button>
              </div>
              <div class="settings-memory-list">
                <div class="settings-memory-list-heading"><strong>Informações salvas</strong>${this.memories.length ? `<button class="integration-disconnect" type="button" data-action="memory-clear" ${this.memoryBusy ? "disabled" : ""}>Apagar tudo</button>` : ""}</div>
                ${this.memoryLoading ? '<p class="settings-section-copy">Carregando…</p>' : memoryRows || '<p class="settings-section-copy">Nenhuma informação salva.</p>'}
              </div>
            ` : ""}
            ${this.memoryError ? `<p class="integration-error" role="alert">${escapeHtml(this.memoryError)}</p>` : ""}
            <p class="settings-integration-note">A memória é privada da sua conta. Você decide o que salvar e pode excluir cada item ou todos eles.</p>
          </section>
        </div>`;
    }
    if (this.activeCategory === "api") {
      const summary = this.apiUsage?.summary ?? {};
      const keys = this.apiKeys.map((key) => {
        const active = key.status === "active";
        const lastUsed = key.last_used_at ? new Date(key.last_used_at).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" }) : "Nunca utilizada";
        return `
          <article class="settings-api-key-row">
            <div class="settings-api-key-main">
              <strong>${escapeHtml(key.label)}</strong>
              <code>${escapeHtml(key.key_prefix)}••••••••</code>
              <span>${active ? "Ativa" : "Revogada"} · Último uso: ${escapeHtml(lastUsed)}</span>
            </div>
            <div class="settings-api-key-actions">
              ${active ? `<button class="integration-disconnect" type="button" data-action="api-revoke" data-key-id="${escapeHtml(key.id)}" ${this.apiBusy ? "disabled" : ""}>Revogar</button>` : ""}
              <button class="integration-disconnect settings-api-key-delete" type="button" data-action="api-delete" data-key-id="${escapeHtml(key.id)}" title="${this.apiKeyDeletionAvailable ? "Excluir permanentemente esta chave" : "Exclusão permanente indisponível até a atualização do serviço"}" ${this.apiBusy || !this.apiKeyDeletionAvailable ? "disabled" : ""}>Excluir</button>
            </div>
          </article>`;
      }).join("");
      const events = (this.apiUsage?.data ?? []).slice(0, 8).map((event) => {
        const date = new Date(event.created_at).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" });
        const status = Number(event.status_code);
        return `
          <div class="settings-api-event">
            <span class="settings-api-event-status ${status >= 200 && status < 400 ? "is-success" : "is-error"}">${status}</span>
            <span class="settings-api-event-date">${escapeHtml(date)}</span>
            <span class="settings-api-event-latency">${Math.max(0, Number(event.latency_ms) || 0)} ms</span>
          </div>`;
      }).join("");
      return `
        <div class="settings-detail-page" data-settings-page="api">
          <section class="settings-section">
            <div class="settings-section-intro">
              <h3 class="settings-section-title">API do Bloudia</h3>
              <p class="settings-section-copy">Use o Bloudia Core em seus próprios projetos com uma interface compatível com o formato da API da OpenAI. O modelo público é sempre identificado como <strong>bloudia</strong>; os provedores internos ficam ocultos.</p>
            </div>
            ${!this.hasAccount ? '<p class="connectors-login-notice">Entre na sua conta para gerenciar chaves da API.</p>' : ""}
          </section>
          <section class="settings-section">
            <div class="settings-section-intro"><h3 class="settings-section-title">Chaves de API</h3><p class="settings-section-copy">Crie uma chave por projeto. O segredo completo aparece uma única vez e não pode ser recuperado depois.</p></div>
            ${this.createdApiKey ? `
              <div class="settings-api-secret" role="status">
                <strong>Copie sua chave agora</strong>
                <p>Por segurança, ela não será exibida novamente após fechar esta tela.</p>
                <div class="settings-api-secret-field"><input id="created-api-key" type="text" readonly value="${escapeHtml(this.createdApiKey)}" aria-label="Nova chave de API" /><button class="button button-small" type="button" data-action="api-copy-key">Copiar</button></div>
                <span class="settings-api-copy-message">${escapeHtml(this.apiCopyMessage)}</span>
              </div>
            ` : ""}
            <div class="settings-api-create">
              <label for="api-key-label">Nome da chave</label>
              <div class="settings-api-create-row"><input id="api-key-label" class="settings-api-input" type="text" maxlength="64" placeholder="Ex.: Meu aplicativo" ${!this.hasAccount || this.apiBusy ? "disabled" : ""} /><button class="button button-primary button-small" type="button" data-action="api-create" ${!this.hasAccount || this.apiBusy ? "disabled" : ""}>Criar chave</button></div>
            </div>
            <div class="settings-api-key-list">
              <div class="settings-api-list-heading"><strong>Suas chaves</strong><span>${this.apiKeys.length} cadastradas</span></div>
              ${this.apiLoading ? '<p class="settings-section-copy">Carregando chaves…</p>' : keys || '<p class="settings-section-copy">Nenhuma chave criada.</p>'}
            </div>
          </section>
          <section class="settings-section">
            <div class="settings-section-intro"><h3 class="settings-section-title">Uso da API</h3><p class="settings-section-copy">Resumo dos últimos 30 dias. Solicitações e latência são contabilizadas; tokens só aparecem quando o provedor fornecer uma contagem confiável.</p></div>
            <div class="settings-api-metrics">
              <div><span>Solicitações</span><strong>${Number(summary.requests) || 0}</strong></div>
              <div><span>Concluídas</span><strong>${Number(summary.successful_requests) || 0}</strong></div>
              <div><span>Latência média</span><strong>${Number(summary.average_latency_ms) || 0} ms</strong></div>
            </div>
            <div class="settings-api-token-note">${Number(summary.token_counts_measured_requests) > 0 ? `${Number(summary.total_tokens) || 0} tokens medidos em ${Number(summary.token_counts_measured_requests)} solicitações.` : "Contagem de tokens ainda indisponível — nenhum valor estimado será apresentado como real."}</div>
            <div class="settings-api-events">
              <strong>Atividade recente</strong>
              ${this.apiLoading ? '<p class="settings-section-copy">Carregando atividade…</p>' : events || '<p class="settings-section-copy">Nenhuma solicitação registrada.</p>'}
            </div>
          </section>
          ${this.apiError ? `<p class="integration-error" role="alert">${escapeHtml(this.apiError)}</p>` : ""}
          <section class="settings-section">
            <div class="settings-section-intro"><h3 class="settings-section-title">Contrato atual</h3><p class="settings-section-copy">Modelo: <code>bloudia</code> · Endpoint: <code>/v1/chat/completions</code> · Limite inicial: 30 solicitações por minuto por chave. Streaming e limite de tokens ainda não estão disponíveis.</p></div>
          </section>
        </div>`;
    }
    if (this.activeCategory === "profile") {
      const user = this.profile?.user ?? {};
      const metadata = user.user_metadata ?? {};
      const name = String(metadata.display_name ?? metadata.full_name ?? metadata.name ?? "").trim();
      const email = String(user.email ?? "");
      const avatar = String(metadata.avatar_url ?? metadata.picture ?? "");
      const initials = (name || email || "B").split(/\\s+/).slice(0, 2).map((part) => Array.from(part)[0] ?? "").join("").toLocaleUpperCase("pt-BR");
      return `
        <div class="settings-detail-page" data-settings-page="profile">
          <section class="settings-section settings-profile-section">
            <div class="settings-profile-summary">
              <span class="settings-profile-avatar">${avatar ? `<img src="${escapeHtml(avatar)}" alt="" />` : escapeHtml(initials || "B")}</span>
              <div class="settings-profile-identity">
                <strong>${escapeHtml(name || "Seu perfil")}</strong>
                <span>${escapeHtml(email || "E-mail não disponível")}</span>
              </div>
            </div>
            <div class="settings-profile-fields">
              <div class="settings-profile-field"><span>Nome</span><strong>${escapeHtml(name || "Não informado")}</strong></div>
              <div class="settings-profile-field"><span>E-mail</span><strong>${escapeHtml(email || "Não informado")}</strong></div>
            </div>
            <button class="settings-profile-edit" type="button" data-action="open-profile" ${this.hasAccount ? "" : "disabled"}> ${icon("edit", 16)} Editar perfil</button>
            ${!this.hasAccount ? '<p class="connectors-login-notice">Entre na sua conta para editar seus dados.</p>' : ""}
          </section>
        </div>`;
    }
    if (this.activeCategory === "appearance") {
      return `
        <div class="settings-detail-page" data-settings-page="appearance">
          <section class="settings-section">
            <div class="settings-section-intro"><h3 class="settings-section-title">Tema</h3><p class="settings-section-copy">Escolha a aparência do aplicativo.</p></div>
            <div class="theme-options" role="group" aria-label="Tema do aplicativo">
              <button class="theme-option${settings.theme === "system" ? " is-selected" : ""}" type="button" data-action="theme-choice" data-theme="system" aria-pressed="${settings.theme === "system"}">Sistema</button>
              <button class="theme-option${settings.theme === "light" ? " is-selected" : ""}" type="button" data-action="theme-choice" data-theme="light" aria-pressed="${settings.theme === "light"}">Claro</button>
              <button class="theme-option${settings.theme === "dark" ? " is-selected" : ""}" type="button" data-action="theme-choice" data-theme="dark" aria-pressed="${settings.theme === "dark"}">Escuro</button>
            </div>
          </section>
          <section class="settings-section settings-device-section">
            <div class="settings-section-intro"><h3 class="settings-section-title">Apresentação</h3><p class="settings-section-copy">Automática se adapta à tela. Se necessário, escolha Celular.</p></div>
            <div class="theme-options" role="group" aria-label="Modo de apresentação">
              <button class="theme-option${settings.deviceMode !== "mobile" ? " is-selected" : ""}" type="button" data-action="device-mode-choice" data-mode="auto" aria-pressed="${settings.deviceMode !== "mobile"}">Automática</button>
              <button class="theme-option${settings.deviceMode === "mobile" ? " is-selected" : ""}" type="button" data-action="device-mode-choice" data-mode="mobile" aria-pressed="${settings.deviceMode === "mobile"}">Celular</button>
            </div>
          </section>
        </div>`;
    }
    if (this.activeCategory === "history") {
      return `
        <div class="settings-detail-page" data-settings-page="history">
          <section class="settings-section settings-history-section">
            <div class="settings-history-copy"><h3 class="settings-section-title">Histórico de conversas</h3><p class="settings-section-copy">Apague as conversas salvas neste dispositivo. Suas preferências e conexões não serão alteradas.</p></div>
            <button class="settings-clear-history" type="button" data-action="clear-history">${icon("trash", 16)}<span>Apagar conversas</span></button>
          </section>
        </div>`;
    }
    const labels = Object.fromEntries(SETTINGS_ITEMS.map((item) => [item.id, item.label]));
    return `
      <div class="settings-detail-page" data-settings-page="${this.activeCategory}">
        <section class="settings-section settings-coming-soon">
          <span class="settings-coming-icon">${icon(SETTINGS_ITEMS.find((item) => item.id === this.activeCategory)?.icon ?? "settings", 24)}</span>
          <h3 class="settings-section-title">${labels[this.activeCategory] ?? "Configuração"}</h3>
          <p class="settings-section-copy">Não há opções adicionais disponíveis nesta categoria.</p>
          <span class="settings-coming-label">Em desenvolvimento</span>
        </section>
      </div>`;
  }

  render() {
    const currentOverlay = this.root.querySelector(".settings-overlay");
    const shouldRemainOpen = Boolean(currentOverlay && !currentOverlay.hidden);
    const settings = this.draftSettings;
    const temperature = formatTemperature(settings.temperature);
    const isHome = this.activeCategory === "home";
    const activeItem = SETTINGS_ITEMS.find((item) => item.id === this.activeCategory);
    this.root.innerHTML = `
      <div class="settings-overlay" hidden>
        <section class="settings-dialog" role="dialog" aria-modal="true" aria-labelledby="settings-title">
          <header class="settings-header">
            <div class="settings-title-wrap">
              ${isHome ? "" : `<button class="settings-back-button" type="button" data-action="settings-home" aria-label="Voltar às configurações">${icon("arrowLeft", 20)}</button>`}
              <h2 class="settings-heading" id="settings-title">${isHome ? "Configurações" : escapeHtml(activeItem?.label ?? "Configurações")}</h2>
            </div>
            <button class="icon-button close-button" type="button" data-action="close-settings" aria-label="Fechar configurações">${icon("close", 19)}</button>
          </header>
          <div class="settings-content" id="settings-content" role="region" aria-label="Configurações do Bloudia">
            ${isHome ? this.renderHome(settings) : this.renderDetail(settings, temperature)}
          </div>
          <footer class="settings-footer" ${isHome || !["general", "appearance"].includes(this.activeCategory) ? "hidden" : ""}>
            <div class="settings-footer-actions">
              <button class="button button-small" type="button" data-action="cancel-settings">Cancelar</button>
              <button class="button button-primary button-small" type="button" data-action="save-settings">Salvar</button>
            </div>
          </footer>
        </section>
      </div>`;
    const nextOverlay = this.root.querySelector(".settings-overlay");
    if (nextOverlay) nextOverlay.hidden = !shouldRemainOpen;
  }

  handleClick(event) {
    const target = event.target.closest("[data-action]");
    if (!target) {
      if (event.target.classList.contains("settings-overlay")) this.close();
      return;
    }
    const { action } = target.dataset;
    if (action === "settings-category") {
      const category = target.dataset.category;
      if (!SETTINGS_ITEMS.some((item) => item.id === category)) return;
      this.activeCategory = category;
      this.render();
      if (category === "integrations") void this.loadSettingsIntegrations();
      if (category === "memory") void this.loadSettingsMemory();
      if (category === "api") void this.loadSettingsApi();
      return;
    }
    if (action === "settings-home") {
      this.activeCategory = "home";
      this.render();
      return;
    }
    if (action === "close-settings" || action === "cancel-settings") {
      this.close();
      return;
    }
    if (action === "save-settings") {
      this.saveAll();
      return;
    }
    if (action === "api-create") {
      void this.createSettingsApiKey();
      return;
    }
    if (action === "api-revoke") {
      void this.revokeSettingsApiKey(target.dataset.keyId);
      return;
    }
    if (action === "api-delete") {
      void this.deleteSettingsApiKey(target.dataset.keyId);
      return;
    }
    if (action === "api-copy-key") {
      void this.copySettingsApiKey();
      return;
    }
    if (action === "memory-toggle") {
      void this.toggleSettingsMemory();
      return;
    }
    if (action === "memory-add") {
      void this.addSettingsMemory();
      return;
    }
    if (action === "memory-delete") {
      void this.deleteSettingsMemory(target.dataset.memoryId);
      return;
    }
    if (action === "memory-clear") {
      if (window.confirm("Apagar todas as informações salvas na memória? Esta ação não pode ser desfeita.")) {
        void this.clearSettingsMemory();
      }
      return;
    }
    if (action === "settings-connect" || action === "settings-disconnect") {
      void this.handleSettingsIntegration(action, target.dataset.provider);
      return;
    }
    if (action === "open-connectors" || action === "open-profile") {
      this.close();
      if (action === "open-connectors") this.handlers.onOpenConnectors?.();
      else if (this.hasAccount) this.handlers.onOpenProfile?.();
      return;
    }
    if (action === "clear-history") {
      if (window.confirm("Apagar todas as conversas? Esta ação não pode ser desfeita.")) {
        this.handlers.onClearHistory?.();
      }
      return;
    }
    if (action === "theme-choice") {
      this.draftSettings.theme = ["light", "dark", "system"].includes(target.dataset.theme) ? target.dataset.theme : "system";
      this.handlers.onPreviewTheme?.(this.draftSettings.theme);
      this.render();
      return;
    }
    if (action === "device-mode-choice") {
      this.draftSettings.deviceMode = target.dataset.mode === "mobile" ? "mobile" : "auto";
      this.handlers.onPreviewDeviceMode?.(this.draftSettings.deviceMode);
      this.render();
    }
  }

  async loadSettingsApi() {
    if (!this.hasAccount) return;
    this.apiLoading = true;
    this.apiError = "";
    this.render();
    try {
      const [keys, usage, features] = await Promise.all([
        this.handlers.onLoadApiKeys?.(),
        this.handlers.onLoadApiUsage?.(),
        this.handlers.onLoadApiKeyFeatures?.(),
      ]);
      this.apiKeys = Array.isArray(keys?.data) ? keys.data : [];
      this.apiUsage = usage ?? null;
      this.apiKeyDeletionAvailable = features?.features?.permanent_key_deletion === true;
    } catch (error) {
      this.apiError = error instanceof Error ? error.message : "Não foi possível carregar os dados da API.";
    } finally {
      this.apiLoading = false;
      if (this.activeCategory === "api") this.render();
    }
  }

  async createSettingsApiKey() {
    if (!this.hasAccount || this.apiBusy) return;
    const label = this.root.querySelector("#api-key-label")?.value?.trim() ?? "";
    if (!label || label.length > 64) {
      this.apiError = "Informe um nome de 1 a 64 caracteres para a chave.";
      this.render();
      return;
    }
    this.apiBusy = true;
    this.apiError = "";
    this.render();
    try {
      const result = await this.handlers.onCreateApiKey?.(label);
      if (typeof result?.key !== "string" || !result.key.startsWith("bld_live_")) throw new Error("A chave foi criada, mas não pôde ser exibida. Revogue-a antes de criar outra.");
      this.createdApiKey = result.key;
      this.createdApiKeyId = typeof result.data?.id === "string" ? result.data.id : "";
      this.apiCopyMessage = "Copie e guarde em local seguro.";
      const [keys, usage] = await Promise.all([
        this.handlers.onLoadApiKeys?.(),
        this.handlers.onLoadApiUsage?.(),
      ]);
      this.apiKeys = Array.isArray(keys?.data) ? keys.data : this.apiKeys;
      this.apiUsage = usage ?? this.apiUsage;
    } catch (error) {
      this.apiError = error instanceof Error ? error.message : "Não foi possível criar a chave.";
    } finally {
      this.apiBusy = false;
      if (this.activeCategory === "api") this.render();
    }
  }

  async revokeSettingsApiKey(keyId) {
    if (!this.hasAccount || this.apiBusy || !keyId) return;
    const key = this.apiKeys.find((item) => item.id === keyId);
    if (!key || key.status !== "active") return;
    if (!window.confirm(`Revogar a chave "${key.label}"? Os aplicativos que usam essa chave perderão o acesso.`)) return;
    this.apiBusy = true;
    this.apiError = "";
    this.render();
    try {
      await this.handlers.onRevokeApiKey?.(keyId);
      this.apiKeys = this.apiKeys.map((item) => item.id === keyId ? { ...item, status: "revoked" } : item);
    } catch (error) {
      this.apiError = error instanceof Error ? error.message : "Não foi possível revogar a chave.";
    } finally {
      this.apiBusy = false;
      if (this.activeCategory === "api") this.render();
    }
  }

  async deleteSettingsApiKey(keyId) {
    if (!this.hasAccount || !this.apiKeyDeletionAvailable || this.apiBusy || !keyId) return;
    const key = this.apiKeys.find((item) => item.id === keyId);
    if (!key) return;
    if (!window.confirm(`Excluir permanentemente a chave "${key.label}"? O histórico de uso vinculado também será apagado. Esta ação não pode ser desfeita.`)) return;
    this.apiBusy = true;
    this.apiError = "";
    this.render();
    try {
      await this.handlers.onDeleteApiKey?.(keyId);
      this.apiKeys = this.apiKeys.filter((item) => item.id !== keyId);
      if (this.createdApiKeyId === keyId) {
        this.createdApiKey = "";
        this.createdApiKeyId = "";
        this.apiCopyMessage = "";
      }
      try { this.apiUsage = await this.handlers.onLoadApiUsage?.() ?? this.apiUsage; } catch { /* deletion succeeded; usage summary can refresh later */ }
    } catch (error) {
      this.apiError = error instanceof Error ? error.message : "Não foi possível excluir a chave.";
    } finally {
      this.apiBusy = false;
      if (this.activeCategory === "api") this.render();
    }
  }

  async copySettingsApiKey() {
    if (!this.createdApiKey) return;
    try {
      await navigator.clipboard.writeText(this.createdApiKey);
      this.apiCopyMessage = "Chave copiada.";
    } catch {
      const input = this.root.querySelector("#created-api-key");
      input?.focus();
      input?.select();
      this.apiCopyMessage = "Selecione o campo e copie a chave manualmente.";
    }
    if (this.activeCategory === "api") this.render();
  }

  async loadSettingsMemory() {
    if (!this.hasAccount || typeof this.handlers.onLoadMemory !== "function") return;
    this.memoryLoading = true;
    this.memoryError = "";
    this.render();
    try {
      const result = await this.handlers.onLoadMemory();
      this.memoryEnabled = result?.enabled === true;
      this.memories = Array.isArray(result?.memories) ? result.memories : [];
    } catch (error) {
      this.memoryError = error instanceof Error ? error.message : "Não foi possível carregar a memória.";
    } finally {
      this.memoryLoading = false;
      if (this.activeCategory === "memory") this.render();
    }
  }

  async toggleSettingsMemory() {
    if (!this.hasAccount || this.memoryBusy) return;
    this.memoryBusy = true;
    this.memoryError = "";
    this.render();
    try {
      const result = await this.handlers.onToggleMemory?.(!this.memoryEnabled);
      this.memoryEnabled = result?.enabled === true;
      this.memories = Array.isArray(result?.memories) ? result.memories : [];
    } catch (error) {
      this.memoryError = error instanceof Error ? error.message : "Não foi possível atualizar a memória.";
    } finally {
      this.memoryBusy = false;
      if (this.activeCategory === "memory") this.render();
    }
  }

  async addSettingsMemory() {
    if (!this.memoryEnabled || this.memoryBusy) return;
    const content = this.root.querySelector("#memory-content")?.value ?? "";
    const category = this.root.querySelector("#memory-category")?.value ?? "preference";
    if (!content.trim()) {
      this.memoryError = "Escreva a informação que deseja salvar.";
      this.render();
      return;
    }
    this.memoryBusy = true;
    this.memoryError = "";
    this.render();
    try {
      await this.handlers.onAddMemory?.({ content, category });
      const result = await this.handlers.onLoadMemory?.();
      this.memories = Array.isArray(result?.memories) ? result.memories : [];
      this.memoryEnabled = result?.enabled === true;
    } catch (error) {
      this.memoryError = error instanceof Error ? error.message : "Não foi possível salvar a informação.";
    } finally {
      this.memoryBusy = false;
      if (this.activeCategory === "memory") this.render();
    }
  }

  async deleteSettingsMemory(memoryId) {
    if (!this.memoryEnabled || this.memoryBusy || !memoryId) return;
    this.memoryBusy = true;
    this.memoryError = "";
    this.render();
    try {
      await this.handlers.onDeleteMemory?.(memoryId);
      this.memories = this.memories.filter((memory) => memory.id !== memoryId);
    } catch (error) {
      this.memoryError = error instanceof Error ? error.message : "Não foi possível excluir a informação.";
    } finally {
      this.memoryBusy = false;
      if (this.activeCategory === "memory") this.render();
    }
  }

  async clearSettingsMemory() {
    if (!this.memoryEnabled || this.memoryBusy) return;
    this.memoryBusy = true;
    this.memoryError = "";
    this.render();
    try {
      await this.handlers.onClearMemory?.();
      this.memories = [];
    } catch (error) {
      this.memoryError = error instanceof Error ? error.message : "Não foi possível apagar a memória.";
    } finally {
      this.memoryBusy = false;
      if (this.activeCategory === "memory") this.render();
    }
  }

  async loadSettingsIntegrations() {
    if (!this.hasAccount || typeof this.handlers.onLoadIntegrations !== "function") return;
    this.integrationsLoading = true;
    this.integrationsError = "";
    this.render();
    try {
      const result = await this.handlers.onLoadIntegrations();
      this.connections = normalizeIntegrationConnections(result?.connections);
    } catch (error) {
      this.integrationsError = error instanceof Error ? error.message : "Não foi possível carregar os conectores.";
    } finally {
      this.integrationsLoading = false;
      if (this.activeCategory === "integrations") this.render();
    }
  }

  async handleSettingsIntegration(action, provider) {
    if (!this.hasAccount || this.integrationsLoading || !["gmail", "github"].includes(provider)) return;
    if (action === "settings-disconnect") {
      const label = provider === "gmail" ? "Gmail" : "GitHub";
      if (!window.confirm(`Desconectar ${label} do Bloudia?`)) return;
    }
    this.integrationsLoading = true;
    this.integrationsError = "";
    this.render();
    try {
      if (action === "settings-connect") {
        await this.handlers.onConnectIntegration?.(provider);
      } else {
        const result = await this.handlers.onDisconnectIntegration?.(provider);
        this.connections = normalizeIntegrationConnections(result?.connections);
      }
    } catch (error) {
      this.integrationsError = error instanceof Error ? error.message : "Não foi possível atualizar a conexão.";
    } finally {
      this.integrationsLoading = false;
      if (this.activeCategory === "integrations") this.render();
    }
  }

  handleInput(event) {
    const target = event.target;
    if (target.dataset.setting === "systemPrompt") {
      this.draftSettings.systemPrompt = target.value.slice(0, 10000);
    }
    if (target.dataset.setting === "temperature") {
      this.draftSettings.temperature = Number(target.value);
      const output = this.root.querySelector("#settings-temperature-output");
      if (output) {
        output.value = formatTemperature(target.value);
        output.textContent = formatTemperature(target.value);
      }
    }
    if (target.dataset.setting === "defaultMode") {
      this.draftSettings.defaultMode = ["chat", "agent", "site"].includes(target.value) ? target.value : "chat";
    }
    if (target.dataset.setting === "voiceMode") this.draftSettings.voiceMode = target.checked === true;
    if (target.dataset.setting) {
      const feedback = this.root.querySelector(".settings-feedback");
      if (feedback) feedback.textContent = "Alterações pendentes — salve para aplicar.";
    }
  }

  handleKeydown(event) {
    if (event.key === "Escape" && !this.root.querySelector(".settings-overlay")?.hidden) {
      event.preventDefault();
      this.close();
    }
  }

  saveAll() {
    this.handlers.onSave?.({ settings: this.draftSettings });
    this.close({ restoreTheme: false, saved: true });
  }
}
