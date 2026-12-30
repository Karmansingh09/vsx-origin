// Extra motion, kept apart from the checker so the tool works without it.
// Everything here is skipped when the visitor asks for reduced motion.

const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
const fine = matchMedia('(hover: hover) and (pointer: fine)').matches;
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];

// ───────────────────────── headline, word by word ─────────────────────────

function splitHeadline() {
  const h1 = $('.hero h1');
  if (!h1 || reduce) return;
  let n = 0;
  const wrap = (text) => {
    const frag = document.createDocumentFragment();
    for (const part of text.split(/(\s+)/)) {
      if (!part) continue;
      if (/^\s+$/.test(part)) { frag.append(' '); continue; }
      const outer = document.createElement('span');
      outer.className = 'w';
      const inner = document.createElement('span');
      inner.className = 'wi';
      inner.textContent = part;
      inner.style.animationDelay = `${120 + n++ * 85}ms`;
      outer.append(inner);
      frag.append(outer);
    }
    return frag;
  };
  for (const node of [...h1.childNodes]) {
    if (node.nodeType === Node.TEXT_NODE) node.replaceWith(wrap(node.textContent));
    else if (node.nodeType === Node.ELEMENT_NODE) node.replaceChildren(wrap(node.textContent));
  }
  h1.classList.remove('reveal');
  h1.classList.add('is-split');
}

// ───────────────────────────── scroll progress ────────────────────────────

function scrollProgress() {
  const bar = document.createElement('div');
  bar.className = 'scrollbar';
  bar.setAttribute('aria-hidden', 'true');
  document.body.append(bar);
  let queued = false;
  const update = () => {
    queued = false;
    const max = document.documentElement.scrollHeight - innerHeight;
    bar.style.transform = `scaleX(${max > 0 ? Math.min(1, scrollY / max) : 0})`;
  };
  addEventListener('scroll', () => { if (!queued) { queued = true; requestAnimationFrame(update); } }, { passive: true });
  addEventListener('resize', update);
  update();
}

// ──────────────────────── current section in the nav ──────────────────────

function startNavSpy() {
  const links = new Map($$('.top nav a[href^="#"]').map((a) => [a.getAttribute('href').slice(1), a]));
  const sections = [...links.keys()].map((id) => document.getElementById(id)).filter(Boolean);
  if (!sections.length) return;
  const inView = new Set();
  const io = new IntersectionObserver((items) => {
    for (const it of items) { if (it.isIntersecting) inView.add(it.target.id); else inView.delete(it.target.id); }
    const here = sections.find((s) => inView.has(s.id))?.id ?? null;
    for (const [id, a] of links) a.classList.toggle('is-here', id === here);
  }, { rootMargin: '-35% 0px -55% 0px' });
  sections.forEach((s) => io.observe(s));
}

// ───────────────────── one-shot "in view" class for groups ────────────────

function inViewOnce(selector, threshold = 0.25) {
  const io = new IntersectionObserver((items) => {
    for (const it of items) {
      if (!it.isIntersecting) continue;
      it.target.classList.add('is-live');
      io.unobserve(it.target);
    }
  }, { threshold });
  $$(selector).forEach((n) => io.observe(n));
}

// ───────────────────────── pointer light on panels ────────────────────────

function pointerLight() {
  if (!fine || reduce) return;
  for (const card of $$('.step, .limits li, .docket')) {
    card.classList.add('lit');
    card.addEventListener('pointermove', (e) => {
      const r = card.getBoundingClientRect();
      card.style.setProperty('--mx', `${e.clientX - r.left}px`);
      card.style.setProperty('--my', `${e.clientY - r.top}px`);
    });
  }
}

// ───────────────────────── exhibit follows the pointer ────────────────────

function tiltExhibit() {
  const card = $('#exhibit');
  const hero = $('.hero');
  if (!card || !hero || !fine || reduce) return;
  card.classList.add('is-tilting');
  let raf = 0;
  let tx = 0, ty = 0, cx = 0, cy = 0;
  const step = () => {
    cx += (tx - cx) * 0.09;
    cy += (ty - cy) * 0.09;
    card.style.setProperty('--rx', `${(-cy * 5).toFixed(2)}deg`);
    card.style.setProperty('--ry', `${(cx * 7).toFixed(2)}deg`);
    card.style.setProperty('--sx', `${(-cx * 10 + 8).toFixed(1)}px`);
    card.style.setProperty('--sy', `${(-cy * 10 + 8).toFixed(1)}px`);
    raf = Math.abs(tx - cx) + Math.abs(ty - cy) > 0.002 ? requestAnimationFrame(step) : 0;
  };
  const kick = () => { if (!raf) raf = requestAnimationFrame(step); };
  hero.addEventListener('pointermove', (e) => {
    const r = card.getBoundingClientRect();
    tx = Math.max(-1, Math.min(1, (e.clientX - (r.left + r.width / 2)) / (innerWidth / 2)));
    ty = Math.max(-1, Math.min(1, (e.clientY - (r.top + r.height / 2)) / (innerHeight / 2)));
    kick();
  });
  hero.addEventListener('pointerleave', () => { tx = 0; ty = 0; kick(); });
}

// ───────────────────── hero background: a drifting graph ──────────────────
// Dots are accounts and repositories, lines are links between them. A few
// links are broken and drawn dashed in the signal colour.

function heroGraph() {
  const hero = $('.hero');
  if (!hero) return;
  const canvas = document.createElement('canvas');
  canvas.className = 'hero-graph';
  canvas.setAttribute('aria-hidden', 'true');
  hero.prepend(canvas);
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  let w = 0, h = 0, dpr = 1, nodes = [], ink = '#17160f', signal = '#c8401f';
  const pointer = { x: -9999, y: -9999, on: false };
  const LINK = 150;

  const readColours = () => {
    const cs = getComputedStyle(document.documentElement);
    ink = cs.getPropertyValue('--ink').trim() || ink;
    signal = cs.getPropertyValue('--signal').trim() || signal;
  };

  const resize = () => {
    const r = canvas.getBoundingClientRect();
    dpr = Math.min(2, devicePixelRatio || 1);
    w = r.width; h = r.height;
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const count = Math.max(16, Math.min(64, Math.round((w * h) / 15000)));
    nodes = Array.from({ length: count }, (_, i) => ({
      x: Math.random() * w,
      y: Math.random() * h,
      vx: (Math.random() - 0.5) * 0.22,
      vy: (Math.random() - 0.5) * 0.22,
      r: 1.2 + Math.random() * 1.6,
      odd: i % 9 === 0, // an account with a broken link
    }));
  };

  const draw = (move) => {
    ctx.clearRect(0, 0, w, h);
    for (const n of nodes) {
      if (move) {
        if (pointer.on) {
          const dx = pointer.x - n.x, dy = pointer.y - n.y;
          const d2 = dx * dx + dy * dy;
          if (d2 < 200 * 200 && d2 > 1) { n.vx += (dx / d2) * 0.9; n.vy += (dy / d2) * 0.9; }
        }
        n.vx = Math.max(-0.5, Math.min(0.5, n.vx)) * 0.995;
        n.vy = Math.max(-0.5, Math.min(0.5, n.vy)) * 0.995;
        if (Math.abs(n.vx) < 0.05) n.vx += (Math.random() - 0.5) * 0.02;
        if (Math.abs(n.vy) < 0.05) n.vy += (Math.random() - 0.5) * 0.02;
        n.x += n.vx; n.y += n.vy;
        if (n.x < -20) n.x = w + 20; else if (n.x > w + 20) n.x = -20;
        if (n.y < -20) n.y = h + 20; else if (n.y > h + 20) n.y = -20;
      }
    }
    ctx.lineWidth = 1;
    for (let i = 0; i < nodes.length; i++) {
      const a = nodes[i];
      for (let j = i + 1; j < nodes.length; j++) {
        const b = nodes[j];
        const dx = a.x - b.x, dy = a.y - b.y;
        const d = Math.hypot(dx, dy);
        if (d > LINK) continue;
        const broken = a.odd || b.odd;
        ctx.globalAlpha = (1 - d / LINK) * (broken ? 0.6 : 0.26);
        ctx.strokeStyle = broken ? signal : ink;
        ctx.setLineDash(broken ? [4, 5] : []);
        ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
      }
      if (pointer.on) {
        const d = Math.hypot(a.x - pointer.x, a.y - pointer.y);
        if (d < 170) {
          ctx.globalAlpha = (1 - d / 170) * 0.42;
          ctx.strokeStyle = a.odd ? signal : ink;
          ctx.setLineDash(a.odd ? [4, 5] : []);
          ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(pointer.x, pointer.y); ctx.stroke();
        }
      }
    }
    ctx.setLineDash([]);
    for (const n of nodes) {
      ctx.globalAlpha = n.odd ? 0.75 : 0.34;
      ctx.fillStyle = n.odd ? signal : ink;
      ctx.beginPath(); ctx.arc(n.x, n.y, n.r, 0, Math.PI * 2); ctx.fill();
    }
    ctx.globalAlpha = 1;
  };

  let visible = false, raf = 0;
  const loop = () => { raf = 0; if (!visible || document.hidden) return; draw(true); raf = requestAnimationFrame(loop); };
  const start = () => { if (!raf && !reduce) raf = requestAnimationFrame(loop); };

  readColours();
  resize();
  draw(false);
  requestAnimationFrame(() => canvas.classList.add('is-on'));

  new ResizeObserver(() => { resize(); draw(false); }).observe(canvas);
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => { readColours(); draw(false); });
  new IntersectionObserver(([it]) => { visible = it.isIntersecting; if (visible) start(); }).observe(canvas);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) start(); });
  if (fine) {
    hero.addEventListener('pointermove', (e) => {
      const r = canvas.getBoundingClientRect();
      pointer.x = e.clientX - r.left; pointer.y = e.clientY - r.top; pointer.on = true;
    });
    hero.addEventListener('pointerleave', () => { pointer.on = false; });
  }
}

// ──────────────────────────────── start ───────────────────────────────────

splitHeadline();
scrollProgress();
startNavSpy();
inViewOnce('.steps', 0.3);
inViewOnce('.legend', 0.2);
inViewOnce('.section-head', 0.6);
pointerLight();
tiltExhibit();
heroGraph();
