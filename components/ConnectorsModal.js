import { normalizeIntegrationConnections } from "../services/integrationStatus.js";
import { escapeHtml, icon } from "../utils/dom.js";

function renderIntegrationCard(provider, label, connection, { canManage, loading }) {
  const connected = Boolean(connection?.connected);
  const accountLabel = typeof connection?.accountLabel === "string" ? connection.accountLabel : "";
  const status = loading
    ? "Verificando conexão…"
    : connected
      ? `Conectado${accountLabel ? ` como ${escapeHtml(accountLabel)}` : ""}`
      : "Não conectado";
  const buttonLabel = loading ? "Aguarde" : connected ? "Reconectar" : "Conectar";
  return `
    <article class="integration-card">
      <div class="integration-card-copy">
        <span class="integration-card-title">${label}</span>
        <span class="integration-card-status${connected ? " is-connected" : ""}" role="status">${status}</span>
      </div>
      <div class="integration-card-actions">
        <button class="button button-small${connected ? "" : " button-primary"}" type="button" data-action="connect-integration" data-provider="${provider}" ${!canManage || loading ? "disabled" : ""}>${buttonLabel}</button>
        ${connected ? `<button class="integration-disconnect" type="button" data-action="disconnect-integration" data-provider="${provider}" ${!canManage || loading ? "disabled" : ""}>Desconectar</button>` : ""}
      </div>
    </article>
  `;
}

export class ConnectorsModal {
  constructor(root, { onClose, onLoadIntegrations, onConnectIntegration, onDisconnectIntegration }) {
    this.root = root;
    this.root.className = "connectors-root";
    this.handlers = { onClose, onLoadIntegrations, onConnectIntegration, onDisconnectIntegration };
    this.connections = { gmail: null, github: null };
    this.loading = false;
    this.error = "";
    this.canManageIntegrations = false;
    this.root.addEventListener("click", (event) => this.handleClick(event));
    this.root.addEventListener("keydown", (event) => this.handleKeydown(event));
  }

  open({ canManageIntegrations = false } = {}) {
    this.canManageIntegrations = Boolean(canManageIntegrations);
    this.loading = this.canManageIntegrations;
    this.error = "";
    if (!this.canManageIntegrations) this.connections = normalizeIntegrationConnections();
    this.render();
    this.root.querySelector(".connectors-overlay").hidden = false;
    document.body.classList.add("modal-open");
    if (this.canManageIntegrations) void this.loadIntegrations();
    requestAnimationFrame(() => this.root.querySelector("#connectors-title")?.focus({ preventScroll: true }));
  }

  renderIfOpen() {
    const overlay = this.root.querySelector(".connectors-overlay");
    if (overlay && !overlay.hidden) this.render();
  }

  render() {
    const currentOverlay = this.root.querySelector(".connectors-overlay");
    const shouldRemainOpen = Boolean(currentOverlay && !currentOverlay.hidden);
    const previousScrollTop = shouldRemainOpen ? this.root.querySelector("#connectors-content")?.scrollTop ?? 0 : 0;
    const restoreTitleFocus = shouldRemainOpen && document.activeElement?.id === "connectors-title";
    const integrationsNotice = this.error
      ? `<p class="integration-error" role="alert">${escapeHtml(this.error)}</p>`
      : !this.canManageIntegrations
        ? '<p class="connectors-login-notice" role="note">Entre na sua conta do Bloudia para conectar seus serviços.</p>'
        : "";

    this.root.innerHTML = `
      <div class="connectors-overlay" hidden>
        <section class="connectors-dialog" role="dialog" aria-modal="true" aria-labelledby="connectors-title" aria-describedby="connectors-description">
          <header class="connectors-header">
            <div class="connectors-header-inner">
              <div class="connectors-heading-copy">
                <span class="connectors-eyebrow">Integrações</span>
                <h2 class="connectors-heading" id="connectors-title" tabindex="-1">Conectores</h2>
                <p class="connectors-description" id="connectors-description">Conecte suas contas do Gmail e GitHub para o agente consultar informações.</p>
              </div>
              <button class="icon-button connectors-close" type="button" data-action="close-connectors" aria-label="Fechar conectores">${icon("close", 19)}</button>
            </div>
          </header>
          <div class="connectors-content" id="connectors-content">
            <section class="connectors-section" aria-labelledby="connectors-accounts-title">
              <h3 class="connectors-section-title" id="connectors-accounts-title">Contas disponíveis</h3>
              <div class="integration-list">
                ${renderIntegrationCard("gmail", "Gmail", this.connections.gmail, { canManage: this.canManageIntegrations, loading: this.loading })}
                ${renderIntegrationCard("github", "GitHub", this.connections.github, { canManage: this.canManageIntegrations, loading: this.loading })}
              </div>
              ${integrationsNotice}
            </section>
            <p class="connectors-safety-note">O agente pedirá sua aprovação antes de enviar e-mails ou criar e alterar conteúdo no GitHub.</p>
          </div>
        </section>
      </div>
    `;
    const nextOverlay = this.root.querySelector(".connectors-overlay");
    if (nextOverlay) nextOverlay.hidden = !shouldRemainOpen;
    if (shouldRemainOpen) {
      const nextContent = this.root.querySelector("#connectors-content");
      if (nextContent) nextContent.scrollTop = previousScrollTop;
      if (restoreTitleFocus) this.root.querySelector("#connectors-title")?.focus({ preventScroll: true });
    }
  }

  async loadIntegrations() {
    if (!this.canManageIntegrations || typeof this.handlers.onLoadIntegrations !== "function") return;
    this.loading = true;
    this.error = "";
    this.renderIfOpen();
    try {
      const result = await this.handlers.onLoadIntegrations();
      this.connections = normalizeIntegrationConnections(result?.connections);
    } catch (error) {
      this.error = error instanceof Error ? error.message : "Não foi possível carregar as conexões.";
    } finally {
      this.loading = false;
      this.renderIfOpen();
    }
  }

  async connectIntegration(provider) {
    if (!this.canManageIntegrations || this.loading || typeof this.handlers.onConnectIntegration !== "function") return;
    this.error = "";
    this.loading = true;
    this.renderIfOpen();
    try {
      await this.handlers.onConnectIntegration(provider);
    } catch (error) {
      this.error = error instanceof Error ? error.message : "Não foi possível iniciar a conexão.";
    } finally {
      this.loading = false;
      this.renderIfOpen();
    }
  }

  async disconnectIntegration(provider) {
    if (!this.canManageIntegrations || this.loading || typeof this.handlers.onDisconnectIntegration !== "function") return;
    const label = provider === "gmail" ? "Gmail" : "GitHub";
    if (!window.confirm(`Desconectar ${label} do Bloudia?`)) return;
    this.error = "";
    this.loading = true;
    this.renderIfOpen();
    try {
      const result = await this.handlers.onDisconnectIntegration(provider);
      this.connections = normalizeIntegrationConnections(result?.connections);
    } catch (error) {
      this.error = error instanceof Error ? error.message : "Não foi possível desconectar o app.";
    } finally {
      this.loading = false;
      this.renderIfOpen();
    }
  }

  close() {
    const overlay = this.root.querySelector(".connectors-overlay");
    if (!overlay || overlay.hidden) return;
    overlay.hidden = true;
    document.body.classList.remove("modal-open");
    this.handlers.onClose?.();
    document.getElementById("topbar-menu-button")?.focus({ preventScroll: true });
  }

  handleClick(event) {
    const target = event.target.closest("[data-action]");
    if (!target) {
      if (event.target.classList.contains("connectors-overlay")) this.close();
      return;
    }
    const { action, provider } = target.dataset;
    if (action === "close-connectors") {
      this.close();
      return;
    }
    if (target.disabled) return;
    if (action === "connect-integration" && (provider === "gmail" || provider === "github")) {
      void this.connectIntegration(provider);
      return;
    }
    if (action === "disconnect-integration" && (provider === "gmail" || provider === "github")) {
      void this.disconnectIntegration(provider);
    }
  }

  handleKeydown(event) {
    if (event.key === "Escape" && !this.root.querySelector(".connectors-overlay")?.hidden) {
      event.preventDefault();
      this.close();
    }
  }
}
