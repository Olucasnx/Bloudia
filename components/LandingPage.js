import { brandMarkMarkup } from "./BrandMark.js";

export class LandingPage {
  constructor(root, { onStart }) {
    this.root = root; this.onStart = onStart; root.className = "landing-root";
    root.addEventListener("click", (event) => {
      const start = event.target.closest("[data-landing-start]");
      if (start) this.onStart?.(start.dataset.landingStart === "signin" ? "signin" : "signup");
      const tab = event.target.closest("[data-landing-mode]");
      if (tab) this.setMode(tab.dataset.landingMode);
    });
    this.render();
  }
  show() { this.root.hidden = false; document.body.classList.add("landing-active"); this.startParticles(); }
  hide() { this.root.hidden = true; document.body.classList.remove("landing-active"); if (this.frame) cancelAnimationFrame(this.frame); this.frame=null; }
  setMode(mode) {
    const modes = {
      chat: ["Converse com suas ideias.", "Um espaço para perguntar, aprender e organizar pensamentos."],
      agent: ["Deixe o trabalho avançar.", "Pesquise, reúna informações e desenvolva tarefas com ajuda do agente."],
      site: ["Tire seu site do papel.", "Descreva o que imaginou e comece a construir um projeto web."],
      voice: ["Fale naturalmente.", "Converse por voz quando quiser uma experiência mais direta."]
    };
    const data = modes[mode] || modes.chat;
    this.root.querySelectorAll("[data-landing-mode]").forEach((b) => {
      const active = b.dataset.landingMode === mode; b.classList.toggle("is-active", active); b.setAttribute("aria-pressed", String(active));
    });
    const title = this.root.querySelector("[data-landing-mode-title]"), copy = this.root.querySelector("[data-landing-mode-copy]");
    if (title) title.textContent = data[0]; if (copy) copy.textContent = data[1];
  }
  render() {
    const mark = brandMarkMarkup({ className: "reference-brand-mark", decorative: true });
    this.root.innerHTML =
      '<section class="reference-intro" aria-label="Apresentação do Bloudia">' +
      '<header class="reference-header"><a class="reference-brand" href="./">' + mark + '<span>Bloudia</span></a><button type="button" data-landing-start="signin">Entrar</button></header>' +
      '<div class="reference-hero"><canvas class="reference-particles" data-bloudia-particles aria-label="Símbolo interativo do Bloudia"></canvas><h1>Bloudia</h1><p>Converse, pesquise e crie sites no mesmo lugar.</p><button class="reference-primary" type="button" data-landing-start="signup">Criar conta <span>↗</span></button></div>' +
      '<section class="reference-work"><p class="reference-eyebrow">UM ESPAÇO, VÁRIAS POSSIBILIDADES</p><h2>Escolha como quer trabalhar.</h2>' +
      '<div class="reference-tabs" role="group" aria-label="Modos do Bloudia"><button class="is-active" type="button" data-landing-mode="chat" aria-pressed="true">Chat</button><button type="button" data-landing-mode="agent" aria-pressed="false">Agente</button><button type="button" data-landing-mode="site" aria-pressed="false">Site</button><button type="button" data-landing-mode="voice" aria-pressed="false">Voz</button></div>' +
      '<div class="reference-mode-card"><span class="reference-mode-mark">' + mark + '</span><div><h3 data-landing-mode-title>Converse com suas ideias.</h3><p data-landing-mode-copy>Um espaço para perguntar, aprender e organizar pensamentos.</p></div></div></section>' +
      '<footer class="reference-footer"><div><p>SUAS IDEIAS MERECEM ESPAÇO.</p><h2>Comece a criar.</h2></div><button type="button" data-landing-start="signup">Criar conta <span>↗</span></button></footer></section>';
    this.setMode("chat");
  }
  startParticles() {
    const canvas = this.root.querySelector("[data-bloudia-particles]");
    if (!canvas || this.particleStarted) return;
    this.particleStarted = true;
    const ctx = canvas.getContext("2d"); if (!ctx) return;
    const paths = [
      new Path2D("M24 5C13.5 5 5 13.5 5 24s8.5 19 19 19 19-8.5 19-19H31.5c0 4.2-3.3 7.5-7.5 7.5s-7.5-3.3-7.5-7.5 3.3-7.5 7.5-7.5V5Z"),
      new Path2D("M24 17.5 29.3 6.5h13L31.3 17.5H24Zm0 12.5 7.4-12h10.8L30.5 30H24Z")
    ];
    const particles = []; let w=0,h=0, pointer=null;
    const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const resize = () => {
      const r=canvas.getBoundingClientRect(), d=Math.min(devicePixelRatio||1,1.5); w=r.width; h=r.height;
      canvas.width=Math.round(w*d); canvas.height=Math.round(h*d); ctx.setTransform(d,0,0,d,0,0); particles.length=0;
      // Rasteriza os mesmos dois paths do BrandMark.js: a silhueta da animação
      // passa a usar exatamente a geometria da logo oficial, sem aproximação.
      const mask=document.createElement("canvas"); mask.width=96; mask.height=96;
      const mctx=mask.getContext("2d"); mctx.scale(2,2); mctx.fillStyle="#fff";
      mctx.fill(paths[0]); mctx.fill(paths[1]);
      const pixels=mctx.getImageData(0,0,96,96).data;
      const s=Math.min(w*.90/48,h*.90/48), ox=(w-48*s)/2, oy=(h-48*s)/2;
      // Grade ordenada: pontos mais próximos e encorpados no topo,
      // transição gradual para pontos menores e mais finos na base.
      for(let py=5,row=0;py<88;row++) {
        const vertical=py/88;
        const stepX=1.52+vertical*.58;
        const stepY=1.52+vertical*.58;
        const offset=(row%2)*stepX*.5;
        for(let px=5+offset;px<92;px+=stepX) {
          if(pixels[(Math.round(py)*96+Math.round(px))*4+3]>100) {
            const x=px/2, y=py/2, tx=ox+x*s, ty=oy+y*s;
            const taper=1-vertical;
            const radius=.82+taper*.62;
            const depth=.48+taper*.52;
            particles.push({x:tx,y:ty,ox:tx,oy:ty,vx:0,vy:0,r:radius,depth});
          }
        }
        py+=stepY;
      }
    };
    const move=e=>{const r=canvas.getBoundingClientRect();pointer={x:e.clientX-r.left,y:e.clientY-r.top};};
    canvas.addEventListener("pointermove",move); canvas.addEventListener("pointerdown",move); canvas.addEventListener("pointerleave",()=>pointer=null);
    const draw=()=>{
      if (document.hidden || this.root.hidden) { this.frame=null; return; }
      ctx.clearRect(0,0,w,h);
      // Constrói dois caminhos por frame e preenche cada um uma única vez.
      // Isso evita milhares de operações de desenho/sombra individuais.
      ctx.beginPath();
      for(const p of particles){
        if(pointer&&!reduced){
          const dx=p.x-pointer.x,dy=p.y-pointer.y,dist=Math.hypot(dx,dy);
          if(dist<125&&dist>.01){const f=(125-dist)/125*1.45;p.vx+=dx/dist*f;p.vy+=dy/dist*f;}
        }
        p.vx+=(p.ox-p.x)*.075;p.vy+=(p.oy-p.y)*.075;
        p.vx*=.86;p.vy*=.86;p.x+=p.vx;p.y+=p.vy;
        ctx.moveTo(p.x+1.1*p.depth+p.r*1.12,p.y+1.8*p.depth);
        ctx.arc(p.x+1.1*p.depth,p.y+1.8*p.depth,p.r*1.12,0,Math.PI*2);
      }
      ctx.fillStyle="rgba(5,18,62,.34)";ctx.fill();
      ctx.beginPath();
      for(const p of particles){ctx.moveTo(p.x+p.r,p.y);ctx.arc(p.x,p.y,p.r,0,Math.PI*2);}
      ctx.fillStyle="#fff";ctx.fill();
      if(!reduced)this.frame=requestAnimationFrame(draw);
    };
    const onVisibility=()=>{if(!document.hidden&&!this.root.hidden&&!this.frame) this.frame=requestAnimationFrame(draw);};
    document.addEventListener("visibilitychange",onVisibility);
    resize(); this.resizeObserver=new ResizeObserver(resize); this.resizeObserver.observe(canvas); draw();
  }
}
