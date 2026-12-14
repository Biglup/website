'use strict';
/* Biglup Labs site behavior: menu, code tabs, active section, language switch, hero animation.
   No dependencies and no network requests. */
document.documentElement.classList.remove('no-js');

// Remember an explicit language choice; the root index.html reads 'biglup-lang'.
document.addEventListener('click', event => {
  const link = event.target.closest && event.target.closest('a[hreflang]');
  if (!link) return;
  const match = /(?:^|\/)(en|zh-TW)\//.exec(link.href);
  if (match) { try { localStorage.setItem('biglup-lang', match[1]); } catch (_) { /* storage may be blocked */ } }
});

// Mobile menu.
(() => {
  const button = document.querySelector('.menu-button'), nav = document.querySelector('.nav');
  if (!button || !nav) return;
  const setOpen = open => { nav.classList.toggle('open', open); button.setAttribute('aria-expanded', String(open)); };
  button.addEventListener('click', () => setOpen(!nav.classList.contains('open')));
  nav.addEventListener('click', event => { if (event.target.closest('a')) setOpen(false); });
  document.addEventListener('keydown', event => { if (event.key === 'Escape' && nav.classList.contains('open')) { setOpen(false); button.focus(); } });
  document.addEventListener('click', event => { if (!nav.contains(event.target) && !button.contains(event.target)) setOpen(false); });
  matchMedia('(min-width: 1161px)').addEventListener('change', event => { if (event.matches) setOpen(false); });
})();

// Code tabs (WAI-ARIA tabs pattern).
document.querySelectorAll('[data-tabs]').forEach(box => {
  const tabs = Array.from(box.querySelectorAll('[role="tab"]'));
  const select = (index, focus) => {
    tabs.forEach((tab, i) => {
      tab.setAttribute('aria-selected', String(i === index));
      tab.tabIndex = i === index ? 0 : -1;
      document.getElementById(tab.getAttribute('aria-controls')).hidden = i !== index;
    });
    if (focus) tabs[index].focus();
  };
  tabs.forEach((tab, index) => {
    tab.addEventListener('click', () => select(index, false));
    tab.addEventListener('keydown', event => {
      const next = {ArrowRight: (index + 1) % tabs.length, ArrowLeft: (index + tabs.length - 1) % tabs.length, Home: 0, End: tabs.length - 1}[event.key];
      if (next !== undefined) { event.preventDefault(); select(next, true); }
    });
  });
});

// Highlight the current section in the nav and keep it in the language switch link.
(() => {
  const sections = Array.from(document.querySelectorAll('main > section[id], .chapter-body > section[id]'));
  const links = Array.from(document.querySelectorAll('a[data-section]'));
  const switches = Array.from(document.querySelectorAll('.lang-switch'));
  const header = document.querySelector('.site-header');
  if (!sections.length) return;
  let current = null;
  const targetHash = () => {
    // A subsection hash (e.g. #cardano-c) wins while it is still the active section's content.
    let id = location.hash.slice(1);
    try { id = decodeURIComponent(id); } catch (_) { id = ''; }
    const el = id && document.getElementById(id);
    return el && current && current.contains(el) ? '#' + id : current && current.id !== 'top' ? '#' + current.id : '';
  };
  const sync = () => switches.forEach(a => { a.setAttribute('href', a.getAttribute('href').split('#')[0] + targetHash()); });
  const update = () => {
    const line = (header ? header.getBoundingClientRect().height : 0) + innerHeight * 0.25;
    let active = sections[0].parentElement.id === 'main' ? sections[0] : null;
    for (const section of sections) if (section.getBoundingClientRect().top <= line) active = section;
    if (innerHeight + scrollY >= document.documentElement.scrollHeight - 2) active = sections[sections.length - 1];
    if (active !== current) {
      current = active;
      links.forEach(a => active && a.dataset.section === active.id ? a.setAttribute('aria-current', 'true') : a.removeAttribute('aria-current'));
    }
    sync();
  };
  let queued = false;
  addEventListener('scroll', () => { if (!queued) { queued = true; requestAnimationFrame(() => { queued = false; update(); }); } }, {passive: true});
  addEventListener('resize', update, {passive: true});
  addEventListener('hashchange', update);
  update();
})();

// Hero animation. Paused off-screen, when the tab is hidden, on request, or for reduced motion.
(() => {
  const language = document.documentElement.lang;
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  const canvas = document.querySelector('#network');
  if (!canvas) return;
  const ctx = canvas.getContext('2d', { alpha: true });
  if (!ctx) return;
  const hero = document.querySelector('.hero');
  const control = document.querySelector('#motion-toggle');
  let w = 0, h = 0, frame = 0, visible = true, manualPause = false, time = 0, last = 0, pointerX = 0, pointerY = 0;
  const texture = document.createElement('canvas'), ink = texture.getContext('2d');
  const grain = (n) => { const x = Math.sin(n * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); };
  function point(u, v) {
    const ripple = .018*Math.sin(11*u+3*v)+.012*Math.sin(23*u-5*v);
    const radius = 1.65 + (.43+ripple) * Math.cos(v);
    const x = radius * Math.cos(u), y = radius * Math.sin(u), z = (.43+ripple) * Math.sin(v) + .28 * Math.sin(3*u);
    const sx=x*.94+y*.21, sy=y*.34+z*.8;
    return {x:sx*.94+sy*.34, y:-sx*.34+sy*.94, z:y*.8-z*.34};
  }
  function paintTexture() {
    texture.width = Math.round(w * Math.min(devicePixelRatio || 1, 1.5)); texture.height = Math.round(h * Math.min(devicePixelRatio || 1, 1.5));
    ink.setTransform(texture.width / w, 0, 0, texture.height / h, 0, 0);
    const scale = Math.max(w * .235, 195), cx = w * .68, cy = h * .43;
    const paths = [];
    for (let band = 0; band < 160; band++) {
      const v = band / 160 * Math.PI * 2;
      const points = [];
      for (let i = 0; i <= 240; i++) {
        const u = i / 240 * Math.PI * 2;
        const p = point(u, v);
        points.push({x:cx+p.x*scale,y:cy+p.y*scale,z:p.z});
      }
      paths.push(points);
    }
    // Render a dense, curved filament surface once; animate its optical depth below.
    ink.globalCompositeOperation = 'screen';
    paths.forEach((points,b) => {
      ink.beginPath(); points.forEach((p,i) => i ? ink.lineTo(p.x,p.y) : ink.moveTo(p.x,p.y));
      ink.strokeStyle = `rgba(190,231,198,${.08 + .2 * Math.pow(Math.sin(b/160*Math.PI),6)})`; ink.lineWidth = .65; ink.stroke();
    });
    for(let i=0;i<100;i++) {
      const u=i/100*Math.PI*2;
      ink.beginPath();
      for(let j=0;j<=40;j++) {const p=point(u,j/40*Math.PI*2),x=cx+p.x*scale,y=cy+p.y*scale; j?ink.lineTo(x,y):ink.moveTo(x,y);}
      ink.strokeStyle='rgba(182,234,196,.1)';ink.lineWidth=.55;ink.stroke();
    }
    for (let i = 0; i < 2600; i++) {
      const p = point(grain(i)*Math.PI*2,grain(i+4000)*Math.PI*2),x=cx+p.x*scale,y=cy+p.y*scale;
      ink.beginPath();ink.arc(x,y,.3+grain(i+7000)*.7,0,Math.PI*2);ink.fillStyle=`rgba(211,249,222,${.12+grain(i+5000)*.48})`;ink.fill();
      if(i%65===0){const glow=ink.createRadialGradient(x,y,0,x,y,18);glow.addColorStop(0,'#d6ffe0b3');glow.addColorStop(.15,'#b2edc54d');glow.addColorStop(1,'#92e6ab00');ink.fillStyle=glow;ink.fillRect(x-18,y-18,36,36);}
    }
  }
  function resize() {w=hero.clientWidth;h=hero.clientHeight;const dpr=Math.min(devicePixelRatio||1,1.5);canvas.width=Math.round(w*dpr);canvas.height=Math.round(h*dpr);ctx.setTransform(dpr,0,0,dpr,0,0);paintTexture();draw();}
  function draw() {
    ctx.clearRect(0,0,w,h);
    const cx=w*.68,cy=h*.43;
    const glow=ctx.createRadialGradient(cx,cy,15,cx,cy,w*.49);glow.addColorStop(0,'rgba(66,107,75,.40)');glow.addColorStop(.55,'rgba(25,60,36,.24)');glow.addColorStop(1,'rgba(0,0,0,0)');ctx.fillStyle=glow;ctx.fillRect(0,0,w,h);
    ctx.save();ctx.translate(pointerX*9+Math.sin(time*.15)*7,pointerY*6+Math.cos(time*.2)*5);ctx.globalAlpha=.84+Math.sin(time*.3)*.08;ctx.drawImage(texture,0,0,w,h);ctx.restore();
    // Fine vertical sampling field and a sparse peer graph.
    for(let i=0;i<58;i++){let x=w*.40+i*w*.0085;let envelope=Math.sin(i/58*Math.PI);ctx.strokeStyle=`rgba(196,233,207,${.04+envelope*.05})`;ctx.lineWidth=.6;ctx.beginPath();ctx.moveTo(x,h*.43-envelope*h*.29);ctx.lineTo(x,h*.43+envelope*h*.29);ctx.stroke();}
    const peers=[];
    for(let i=0;i<24;i++){peers.push({x:grain(i+1000)*w+Math.sin(time*.13+i)*5,y:grain(i+1100)*h*.8+h*.06});}
    peers.forEach((p,i)=>{ctx.fillStyle='#bfe6cc66';ctx.beginPath();ctx.arc(p.x,p.y,1.4,0,7);ctx.fill();for(let j=i+1;j<peers.length;j++){const q=peers[j],dist=Math.hypot(p.x-q.x,p.y-q.y);if(dist<w*.19){ctx.strokeStyle=`rgba(154,211,173,${.1*(1-dist/(w*.19))})`;ctx.beginPath();ctx.moveTo(p.x,p.y);ctx.lineTo(q.x,q.y);ctx.stroke();}}});
    for(let i=0;i<8;i++){const p=point(time*.06+i*.78,i*.8),scale=Math.max(w*.235,195),x=cx+p.x*scale,y=cy+p.y*scale;const glow=ctx.createRadialGradient(x,y,0,x,y,8);glow.addColorStop(0,'#dcffeccc');glow.addColorStop(.2,'#bcffd666');glow.addColorStop(1,'#bcffd600');ctx.fillStyle=glow;ctx.fillRect(x-8,y-8,16,16);}
  }
  function tick(now){frame=0;if(last)time+=Math.min((now-last)/1000,.05);last=now;draw();frame=requestAnimationFrame(tick);}
  function update(){cancelAnimationFrame(frame);frame=0;last=0;const moving=!manualPause&&!reducedMotion.matches;canvas.hidden=reducedMotion.matches;canvas.parentElement.classList.toggle('live',!reducedMotion.matches);control.hidden=reducedMotion.matches;control.textContent=language==='zh-TW'?(manualPause?'播放動畫':'暫停動畫'):(manualPause?'Play animation':'Pause animation');if(moving&&visible&&!document.hidden)frame=requestAnimationFrame(tick);}
  control.addEventListener('click',()=>{manualPause=!manualPause;update();});
  hero.addEventListener('pointermove',event=>{if(event.pointerType==='mouse'){const r=hero.getBoundingClientRect();pointerX=(event.clientX-r.left)/w-.5;pointerY=(event.clientY-r.top)/h-.5;}},{passive:true});
  hero.addEventListener('pointerleave',()=>{pointerX=pointerY=0;});
  if('IntersectionObserver' in window)new IntersectionObserver(entries=>{visible=entries[0].isIntersecting;update();}).observe(hero);
  document.addEventListener('visibilitychange',update);reducedMotion.addEventListener('change',update);
  new ResizeObserver(resize).observe(hero);control.hidden=false;resize();update();
})();
