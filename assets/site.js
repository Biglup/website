'use strict';
document.documentElement.classList.remove('no-js');
(() => {
  const language = document.documentElement.lang;
  const config = window.SITE_CONFIG;
  function valueAt(path) { return path.split('.').reduce((value, key) => value && value[key], config); }
  document.querySelectorAll('[data-config]').forEach(el => {
    let value = valueAt(el.dataset.config);
    if (value && typeof value === 'object') value = value[language];
    if (value != null) el.textContent = value;
  });
  document.querySelectorAll('[data-email]').forEach(el => { el.href = 'mailto:' + config.email + (el.dataset.email ? '?subject=' + encodeURIComponent(el.dataset.email) : ''); });
  document.querySelectorAll('[data-config-href]').forEach(el => { el.href = valueAt(el.dataset.configHref); });
  document.querySelectorAll('[data-technologies]').forEach(el => {
    const items = config.technologies[el.dataset.technologies].items[language].split('·');
    el.replaceChildren(...items.map(item => { const chip = document.createElement('li'); chip.textContent = item.trim(); return chip; }));
  });
  const toggle = document.querySelector('.menu-toggle'), nav = document.querySelector('.nav');
  if (toggle && nav) {
    const close = () => { nav.classList.remove('open'); toggle.setAttribute('aria-expanded', 'false'); };
    toggle.addEventListener('click', () => { const open = nav.classList.toggle('open'); toggle.setAttribute('aria-expanded', String(open)); });
    nav.addEventListener('click', event => { if (event.target.closest && event.target.closest('a')) close(); });
    document.addEventListener('keydown', event => { if (event.key === 'Escape' && nav.classList.contains('open')) { close(); toggle.focus(); } });
    document.addEventListener('click', event => { if (!nav.contains(event.target) && !toggle.contains(event.target)) close(); });
    matchMedia('(min-width:1281px)').addEventListener('change', event => { if(event.matches) close(); });
  }
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  if ('IntersectionObserver' in window && !reducedMotion.matches) {
    const observer = new IntersectionObserver(entries => entries.forEach(entry => { if (entry.isIntersecting) { entry.target.classList.add('visible'); observer.unobserve(entry.target); } }), {threshold: .08});
    document.querySelectorAll('.reveal').forEach(el => { if (el.getBoundingClientRect().top > innerHeight) { el.classList.add('pending'); observer.observe(el); } });
  }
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
  function update(){cancelAnimationFrame(frame);frame=0;last=0;const moving=!manualPause&&!reducedMotion.matches;canvas.hidden=reducedMotion.matches;canvas.parentElement.classList.toggle('live',!reducedMotion.matches);control.hidden=reducedMotion.matches;control.textContent=language==='zh-TW'?(manualPause?'播放動態 ↗':'暫停動態 Ⅱ'):(manualPause?'Play motion ↗':'Pause motion Ⅱ');control.setAttribute('aria-pressed',String(manualPause));if(moving&&visible&&!document.hidden)frame=requestAnimationFrame(tick);}
  control.addEventListener('click',()=>{manualPause=!manualPause;update();});
  hero.addEventListener('pointermove',event=>{if(event.pointerType==='mouse'){const r=hero.getBoundingClientRect();pointerX=(event.clientX-r.left)/w-.5;pointerY=(event.clientY-r.top)/h-.5;}},{passive:true});
  hero.addEventListener('pointerleave',()=>{pointerX=pointerY=0;});
  if('IntersectionObserver' in window)new IntersectionObserver(entries=>{visible=entries[0].isIntersecting;update();}).observe(hero);
  document.addEventListener('visibilitychange',update);reducedMotion.addEventListener('change',update);
  new ResizeObserver(resize).observe(hero);control.hidden=false;resize();update();
})();

;(function(){try{document.addEventListener('click',function(e){var a=e.target.closest&&e.target.closest('a.language,a.mobile-language,a[hreflang]');if(!a)return;var h=a.getAttribute('href')||'';var m=/(^|\/)(en|zh-TW)\//.exec(a.href);if(m)localStorage.setItem('biglup-lang',m[2])})}catch(e){}})();

// Local code examples: first panel is usable without JavaScript.
(() => {
  document.querySelectorAll('[data-code-window]').forEach(window => {
    const list = window.querySelector('.code-tabs');
    const tabs = Array.from(list.querySelectorAll('button'));
    const panels = Array.from(window.querySelectorAll('.code-sample'));
    function select(index, focus = false) {
      tabs.forEach((tab, i) => {
        tab.setAttribute('aria-selected', String(i === index));
        tab.tabIndex = i === index ? 0 : -1;
        panels[i].hidden = i !== index;
      });
      if (focus) tabs[index].focus();
    }
    tabs.forEach((tab, index) => {
      tab.addEventListener('click', () => select(index));
      tab.addEventListener('keydown', event => {
        const target = {ArrowRight:(index + 1) % tabs.length, ArrowLeft:(index + tabs.length - 1) % tabs.length, Home:0, End:tabs.length - 1}[event.key];
        if (target !== undefined) { event.preventDefault(); select(target, true); }
      });
    });
    select(0);
    list.hidden = false;
  });
})();

// Section navigation uses native anchors; scroll observation never moves focus or scrolls.
(() => {
  const sections = Array.from(document.querySelectorAll('main > section[id]'));
  if (!sections.length) return;
  const links = Array.from(document.querySelectorAll('.nav [data-section]'));
  const languages = Array.from(document.querySelectorAll('a.language, a.mobile-language'));
  const header = document.querySelector('.header');
  let current = '';
  function sectionForHash() {
    let id;
    try { id = decodeURIComponent(location.hash.slice(1)); } catch (_) { return null; }
    const target = document.getElementById(id);
    return target && sections.find(section => section === target || section.contains(target));
  }
  function syncLanguages() {
    languages.forEach(link => {
      const base = link.getAttribute('href').split('#')[0];
      link.setAttribute('href', base + location.hash);
    });
  }
  function activate(section, updateHash) {
    if (!section) return;
    links.forEach(link => {
      if (link.dataset.section === section.id) link.setAttribute('aria-current', 'true');
      else link.removeAttribute('aria-current');
    });
    if (updateHash && section.id !== current && sectionForHash() !== section) {
      // replaceState also preserves the host subdirectory, query string and Back history.
      try { history.replaceState(null, '', '#' + section.id); } catch (_) { /* file hosts may restrict history */ }
    }
    current = section.id;
    syncLanguages();
  }
  function hashChanged() { activate(sectionForHash() || sections[0], false); }
  hashChanged();
  window.addEventListener('hashchange', hashChanged);
  window.addEventListener('popstate', hashChanged);
  if (!('IntersectionObserver' in window)) return;
  let observer;
  function observeSections() {
    if (observer) observer.disconnect();
    // A thin observation strip just below the sticky bar handles arbitrarily tall sections.
    const top = Math.min((header ? header.getBoundingClientRect().height : 0) + 25, innerHeight - 2);
    observer = new IntersectionObserver(() => {
      let active = sections[0];
      for (const section of sections) {
        if (section.getBoundingClientRect().top <= top) active = section;
      }
      activate(active, true);
    }, {rootMargin: `-${top}px 0px -${Math.max(0, innerHeight - top - 1)}px 0px`, threshold: 0});
    sections.forEach(section => observer.observe(section));
  }
  observeSections();
  window.addEventListener('resize', observeSections, {passive:true});
})();

;(function(){var b=document.querySelector('.back-to-top');if(!b)return;var f=function(){b.classList.toggle('show',window.scrollY>window.innerHeight*0.8)};addEventListener('scroll',f,{passive:true});f()})();
