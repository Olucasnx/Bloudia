export function makeReviewedStaticSiteProject({ title = "Ateliê Aurora", brand = false } = {}) {
  const subject = brand ? "Bloudia" : "Ateliê Aurora";
  return {
    title,
    files: [
      {
        path: "index.html",
        content: `<!doctype html>
<html lang="pt-BR">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="description" content="Uma apresentação editorial com identidade visual própria.">
  <title>${subject} — apresentação independente</title>
  <link rel="stylesheet" href="./styles.css">
  <script src="./script.js" defer></script>
</head>
<body>
  <header class="site-header">
    <a class="wordmark" href="#inicio" aria-label="${subject}, início">${subject}</a>
    <button class="nav-toggle" type="button" data-nav-toggle aria-expanded="false" aria-controls="site-nav">Menu</button>
    <nav id="site-nav" data-nav aria-label="Navegação principal">
      <a href="#historia">Visão</a>
      <a href="#principios">Princípios</a>
      <a href="#contato">Contato</a>
    </nav>
  </header>
  <main>
    <section class="hero" id="inicio" aria-labelledby="hero-title">
      <div class="hero-copy">
        <p class="eyebrow">Uma apresentação independente</p>
        <h1 id="hero-title">Ideias claras. Espaço para criar.</h1>
        <p class="hero-intro">Uma visão editorial sobre ferramentas que aproximam intenção, linguagem e trabalho criativo.</p>
        <a class="hero-link" href="#historia">Conheça a visão <span aria-hidden="true">→</span></a>
      </div>
      <figure class="hero-art" aria-labelledby="art-title">
        <svg viewBox="0 0 640 520" role="img" aria-labelledby="art-title art-description" xmlns="http://www.w3.org/2000/svg">
          <title id="art-title">Composição abstrata em camadas</title>
          <desc id="art-description">Formas sobrepostas em azul profundo, âmbar e marfim representam ideias em movimento.</desc>
          <defs><linearGradient id="panel-light" x1="0" y1="0" x2="1" y2="1"><stop stop-color="#f4c77d"/><stop offset="1" stop-color="#e88956"/></linearGradient></defs>
          <rect width="640" height="520" rx="28" fill="#18334a"/>
          <circle cx="440" cy="130" r="102" fill="url(#panel-light)"/>
          <path d="M70 375 250 105l120 190 70-80 130 160H70Z" fill="#dce8de"/>
          <path d="m165 375 190-168 205 168H165Z" fill="#608b80" opacity=".9"/>
          <circle cx="155" cy="120" r="16" fill="#f4c77d"/>
        </svg>
        <figcaption>Uma linguagem visual própria, sem depender de serviços externos.</figcaption>
      </figure>
    </section>
    <section class="story" id="historia">
      <p class="eyebrow">01 / Visão</p>
      <h2>Uma experiência feita para ampliar possibilidades.</h2>
      <p>O ponto de partida é simples: ferramentas úteis devem deixar as pessoas mais livres para pensar, explorar e construir.</p>
    </section>
    <section class="principles" id="principios">
      <p class="eyebrow">02 / Princípios</p>
      <div><h2>Menos ruído. Mais intenção.</h2><p>Um sistema visual editorial, direto e acolhedor, com espaço para o conteúdo e para quem o utiliza.</p></div>
    </section>
  </main>
  <footer id="contato"><span>${subject} · uma perspectiva independente</span><a href="mailto:oi@example.com">Fale conosco</a></footer>
</body>
</html>`,
      },
      {
        path: "styles.css",
        content: `:root { color-scheme: light; --ink: #18334a; --paper: #f5f1e8; --accent: #d9794e; --space: clamp(1rem, 4vw, 4rem); }
* { box-sizing: border-box; }
html { scroll-behavior: smooth; }
body { margin: 0; background: var(--paper); color: var(--ink); font: 400 1rem/1.65 system-ui, sans-serif; }
a { color: inherit; }
a:focus-visible, button:focus-visible { outline: 3px solid var(--accent); outline-offset: 4px; }
.site-header { display: flex; align-items: center; justify-content: space-between; padding: 1.25rem var(--space); border-bottom: 1px solid #18334a22; }
.wordmark { font-weight: 750; letter-spacing: -.04em; text-decoration: none; }
nav { display: flex; gap: 1.5rem; }
nav a { text-decoration: none; }
.nav-toggle { display: none; }
.hero { display: grid; grid-template-columns: minmax(0, .85fr) minmax(20rem, 1.15fr); align-items: center; gap: var(--space); min-height: 78vh; padding: 5rem var(--space); }
.hero h1 { max-width: 11ch; margin: .5rem 0 1.25rem; font-size: clamp(3rem, 7.4vw, 7.5rem); line-height: .94; letter-spacing: -.075em; }
.hero-intro { max-width: 34rem; color: #405b6b; font-size: clamp(1.05rem, 1.5vw, 1.3rem); }
.eyebrow { color: #a65032; font-size: .75rem; font-weight: 750; letter-spacing: .14em; text-transform: uppercase; }
.hero-link { display: inline-flex; gap: .6rem; margin-top: 1.5rem; font-weight: 700; text-decoration-thickness: 1px; text-underline-offset: .3em; transition: transform .2s ease; }
.hero-link:hover { transform: translateX(4px); }
.hero-art { margin: 0; transform: perspective(1100px) rotateY(-5deg); }
.hero-art svg { display: block; width: 100%; height: auto; border-radius: 1.75rem; box-shadow: 0 2rem 5rem #18334a24; }
figcaption { margin-top: .75rem; color: #536a75; font-size: .85rem; }
.story, .principles { padding: 6rem var(--space); border-top: 1px solid #18334a22; }
.story h2, .principles h2 { max-width: 16ch; font-size: clamp(2rem, 4vw, 4rem); line-height: 1.05; letter-spacing: -.055em; }
.story > p:last-child, .principles p:last-child { max-width: 42rem; color: #405b6b; }
.principles { display: grid; grid-template-columns: .6fr 1.4fr; gap: var(--space); background: #e9e4d9; }
footer { display: flex; justify-content: space-between; gap: 1rem; padding: 2rem var(--space); border-top: 1px solid #18334a22; }
@media (max-width: 760px) {
  .site-header { flex-wrap: wrap; gap: 1rem; }
  .nav-toggle { display: inline-flex; border: 1px solid currentColor; border-radius: 999px; padding: .55rem .9rem; background: transparent; color: inherit; font: inherit; }
  nav { display: none; width: 100%; flex-direction: column; gap: .75rem; padding: .5rem 0; }
  nav.is-open { display: flex; }
  .hero { grid-template-columns: 1fr; min-height: auto; padding-top: 4rem; }
  .hero-art { max-width: 40rem; }
  .principles { grid-template-columns: 1fr; }
}
@media (prefers-reduced-motion: reduce) { *, *::before, *::after { scroll-behavior: auto !important; animation-duration: .01ms !important; animation-iteration-count: 1 !important; transition-duration: .01ms !important; } }`,
      },
      {
        path: "script.js",
        content: `const toggle = document.querySelector("[data-nav-toggle]");
const navigation = document.querySelector("[data-nav]");
toggle?.addEventListener("click", () => {
  const isOpen = toggle.getAttribute("aria-expanded") === "true";
  toggle.setAttribute("aria-expanded", String(!isOpen));
  navigation?.classList.toggle("is-open", !isOpen);
});`,
      },
    ],
  };
}
