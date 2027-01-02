import { brandMarkMarkup } from "./BrandMark.js";

export class LandingPage {
  constructor(root, { onStart } = {}) {
    this.root = root;
    this.onStart = onStart;
    this.root.className = "landing-root";
    this.handleClick = (event) => {
      const start = event.target.closest?.("[data-landing-start]");
      if (!start) return;
      event.preventDefault();
      this.onStart?.(start.dataset.landingStart === "signin" ? "signin" : "signup");
    };
    this.root.addEventListener("click", this.handleClick);
    this.render();
  }

  show() {
    this.root.hidden = false;
    globalThis.document?.body?.classList?.add("landing-active");
  }

  hide() {
    this.root.hidden = true;
    globalThis.document?.body?.classList?.remove("landing-active");
  }

  render() {
    this.root.innerHTML = `
      <div class="landing-page">
        <header class="pad landing-nav-header">
          <a class="landing-brand-lockup" href="./" aria-label="Bloudia, início">
            ${brandMarkMarkup({ className: "landing-hero-symbol", decorative: true })}<b>Bloudia</b>
          </a>
          <nav aria-label="Acesso"><a href="#entrar" data-landing-start="signin">Entrar</a></nav>
        </header>
        <main class="landing-editorial">
          <section class="hero" aria-labelledby="landing-title">
            <div class="landing-hero-copy">
              <h1 id="landing-title">Do primeiro rascunho ao <em>próximo passo.</em></h1>
              <p class="intro-copy">Converse, pesquise e crie sites no mesmo lugar — com espaço para desenvolver suas ideias com clareza.</p>
              <div class="landing-hero-actions">
                <a class="go" href="#cadastro" data-landing-start="signup">Criar conta</a>
              </div>
              <section class="landing-download-options" aria-label="Disponibilidade do aplicativo Bloudia">
                <p><strong>Aplicativo Bloudia</strong><span>Downloads disponíveis no lançamento</span></p>
                <div class="landing-download-platforms" role="group" aria-label="Plataformas previstas">
                  <span class="landing-download-platform"><span>Android</span><small>Em breve</small></span>
                  <span class="landing-download-platform"><span>iOS</span><small>Em breve</small></span>
                </div>
              </section>
            </div>
          </section>
          <section class="landing-workspace" aria-labelledby="landing-capabilities-title">
            <header class="landing-capabilities-intro">
              <p class="landing-capabilities-kicker">Recursos</p>
              <h2 id="landing-capabilities-title">O que você pode fazer com a Bloudia</h2>
              <p class="landing-capabilities-lead">Comece com uma ideia, escolha a ferramenta certa e mantenha as decisões importantes nas suas mãos.</p>
            </header>
            <div class="landing-capabilities-list">
              <article class="landing-capability-item">
                <h3 class="landing-capability-title">Chat e modelos</h3>
                <p class="landing-capability-copy">Escolha entre os modelos disponíveis na sua conta. Tire dúvidas, desenvolva ideias ou trabalhe em textos dentro da mesma conversa.</p>
              </article>
              <article class="landing-capability-item">
                <h3 class="landing-capability-title">Conversa com Bloud</h3>
                <p class="landing-capability-copy">Abra um espaço próprio para conversar com o Bloud. Essa conversa mantém seu histórico separado do chat principal.</p>
              </article>
              <article class="landing-capability-item">
                <h3 class="landing-capability-title">Pesquisa com o Agente</h3>
                <p class="landing-capability-copy">Consulte a web e os serviços conectados para reunir informações e preparar tarefas. Você revisa e aprova ações externas antes que sejam executadas.</p>
              </article>
              <article class="landing-capability-item">
                <h3 class="landing-capability-title">Criação de sites</h3>
                <p class="landing-capability-copy">Descreva o objetivo e o estilo do site. Receba uma proposta em HTML, CSS e JavaScript para revisar antes de aprovar e salvar.</p>
              </article>
              <article class="landing-capability-item">
                <h3 class="landing-capability-title">Conversa por voz</h3>
                <p class="landing-capability-copy">Fale pelo microfone, revise uma transcrição em modo de ditado ou ouça respostas narradas. A disponibilidade depende do navegador e do serviço de voz.</p>
              </article>
              <article class="landing-capability-item">
                <h3 class="landing-capability-title">Arquivos e referências</h3>
                <p class="landing-capability-copy">Anexe textos, código ou imagens para dar contexto ao pedido. As referências visuais acompanham a tarefa sem serem adicionadas ao histórico local.</p>
              </article>
            </div>
          </section>
        </main>
        <footer class="pad landing-footer"><p>Converse, pesquise e crie no seu ritmo.</p></footer>
      </div>`;
  }
}
