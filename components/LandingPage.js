import { icon } from "../utils/dom.js";
import { brandMarkMarkup } from "./BrandMark.js";

export class LandingPage {
  constructor(root, { onStart }) {
    this.root = root;
    this.onStart = onStart;
    this.root.className = "landing-root";
    this.root.addEventListener("click", (event) => {
      const start = event.target.closest("[data-landing-start]");
      if (start) this.onStart?.(start.dataset.landingStart === "signin" ? "signin" : "signup");
    });
    this.render();
  }

  show() {
    this.root.hidden = false;
    document.body.classList.add("landing-active");
  }

  hide() {
    this.root.hidden = true;
    document.body.classList.remove("landing-active");
  }

  render() {
    this.root.innerHTML = `
      <main class="landing-page">
        <header class="landing-header">
          <a class="landing-brand" href="./" aria-label="Bloudia, início">
            <span class="landing-brand-icon">${brandMarkMarkup({ className: "landing-brand-mark", decorative: true })}</span>
            <span>Bloudia</span>
          </a>
          <nav class="landing-nav" aria-label="Navegação principal">
            <a href="#landing-features">O que dá para fazer</a>
            <a href="#landing-how">Como começar</a>
          </nav>
          <div class="landing-header-actions">
            <button class="landing-login" type="button" data-landing-start="signin">Entrar</button>
            <button class="landing-header-cta" type="button" data-landing-start="signup">Criar conta</button>
          </div>
        </header>

        <section class="landing-hero">
          <div class="landing-hero-copy">
            <span class="landing-kicker"><span></span> MENOS ABAS. MAIS COISAS FEITAS.</span>
            <h1>Ideias boas<br><em>pedem espaço.</em></h1>
            <p>Converse, pesquise, organize os próximos passos e crie projetos sem perder o fio da ideia.</p>
            <div class="landing-hero-actions">
              <button class="landing-primary-cta" type="button" data-landing-start="signup">Criar meu espaço ${icon("arrow-up-right", 17)}</button>
              <button class="landing-secondary-cta" type="button" data-landing-start="signin">Já tenho uma conta</button>
            </div>
            <div class="landing-proof"><span class="landing-proof-mark">${icon("check", 16)}</span> Conversas e projetos no mesmo lugar.</div>
          </div>
          <div class="landing-visual" aria-label="Exemplo de conversa no Bloudia">
            <div class="landing-preview">
              <div class="landing-preview-top">
                <span class="landing-preview-app-name">Bloudia</span>
                <span class="landing-preview-title">Conversa nova</span>
              </div>
              <div class="landing-preview-body">
                <div class="landing-preview-side" aria-hidden="true">
                  <span class="landing-mini-mark">${brandMarkMarkup({ className: "landing-mini-mark-symbol", decorative: true })}</span>
                  <span class="landing-side-icon">${icon("message-square", 16)}</span>
                  <span class="landing-side-icon">${icon("folder", 16)}</span>
                  <span class="landing-side-icon">${icon("settings", 16)}</span>
                  <span class="landing-side-icon">${icon("plus", 16)}</span>
                </div>
                <div class="landing-preview-chat">
                  <div class="landing-preview-label">UMA CONVERSA, UM PRIMEIRO PASSO</div>
                  <h2>Vamos por partes.</h2>
                  <p>Não precisa ter tudo resolvido para começar.</p>
                  <div class="landing-example-question">Quero abrir uma cafeteria pequena no meu bairro. Por onde começo?</div>
                  <div class="landing-example-reply">
                    <span class="landing-example-mark">${brandMarkMarkup({ className: "landing-example-brand-mark", decorative: true })}</span>
                    <p>Podemos começar pelo público, pelos custos e por um teste simples de demanda. Qual dessas partes você já conhece?</p>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        <section class="landing-features" id="landing-features">
          <div class="landing-section-heading"><span>DO PRIMEIRO RASCUNHO AO PRÓXIMO PASSO</span><h2>Trabalhe no que importa para você.</h2></div>
          <div class="landing-feature-grid">
            <article class="landing-feature"><span class="landing-feature-icon">${icon("messages-square", 20)}</span><h3>Conversas que continuam</h3><p>Retome uma ideia, faça perguntas e mantenha o contexto junto do seu trabalho.</p></article>
            <article class="landing-feature"><span class="landing-feature-icon">${icon("search", 20)}</span><h3>Pesquisa com contexto</h3><p>Investigue um assunto e organize o que encontrou sem espalhar tudo em outras abas.</p></article>
            <article class="landing-feature"><span class="landing-feature-icon">${icon("panels-top-left", 20)}</span><h3>Projetos em construção</h3><p>Rascunhe um site, revise o resultado e avance no seu ritmo.</p></article>
          </div>
        </section>

        <section class="landing-how" id="landing-how">
          <div><span class="landing-section-kicker">COMECE SIMPLES</span><h2>Traga uma pergunta.<br>Ou só uma ideia.</h2></div>
          <p>Crie sua conta para guardar conversas e projetos. Depois, escolha o próximo passo — não precisa planejar tudo antes.</p>
          <button class="landing-primary-cta" type="button" data-landing-start="signup">Começar por aqui ${icon("arrow-up-right", 17)}</button>
        </section>

        <footer class="landing-footer"><span class="landing-footer-brand">Bloudia</span><span>Converse. Pesquise. Construa.</span><button type="button" data-landing-start="signin">Entrar na plataforma</button></footer>
      </main>
    `;
  }
}
