// Page behaviour. Everything fetched from the network is treated as untrusted
// text: it is only ever placed with textContent, never parsed as HTML.

import { parseList, makeBlocklist, checkAll, summarise, STATUS } from './lib/core.js';

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Create an element. props: class, text, attrs…; children appended in order. */
function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v == null || v === false) continue;
    if (k === 'class') node.className = v;
    else if (k === 'text') node.textContent = v;
    else node.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children) if (c != null) node.append(c);
  return node;
}

/** Only ever link to https pages on hosts this tool itself builds URLs for. */
function safeLink(href, text) {
  try {
    const u = new URL(href);
    const ok = u.protocol === 'https:' && /(^|\.)(open-vsx\.org|github\.com|gitlab\.com|bitbucket\.org|codeberg\.org|githubusercontent\.com)$/.test(u.hostname);
    if (ok) return el('a', { href: u.href, target: '_blank', rel: 'noopener noreferrer', text });
  } catch { /* fall through */ }
  return document.createTextNode(text);
}

// ─────────────────────────── scroll reveal ────────────────────────────

const revealer = new IntersectionObserver((items) => {
  for (const it of items) {
    if (!it.isIntersecting) continue;
    it.target.classList.add('is-in');
    revealer.unobserve(it.target);
  }
}, { rootMargin: '0px 0px -8% 0px', threshold: 0.08 });

$$('.reveal').forEach((node) => {
  const siblings = [...node.parentElement.children].filter((c) => c.classList.contains('reveal'));
  node.style.setProperty('--d', `${Math.min(siblings.indexOf(node), 6) * 80}ms`);
  revealer.observe(node);
});

// ───────────────────────── exhibit animation ──────────────────────────

const EXHIBITS = [
  {
    link: 'yes', stamp: 'Linked', cls: 's-linked',
    listing: 'acme.toolkit', listingS: 'namespace not verified',
    w1: 'uploaded by', uploader: 'acme-dev', uploaderS: 'GitHub account since 2019',
    w2: 'owns the repository', source: 'acme-dev/toolkit', sourceS: 'repository created 2020',
  },
  {
    link: 'no', stamp: 'No link found', cls: 's-nolink',
    listing: 'northwind.sql-tools', listingS: 'namespace not verified',
    w1: 'uploaded by', uploader: 'northwind-builds', uploaderS: 'GitHub account since 2021',
    w2: 'no commits, not the owner', source: 'harbor-labs/sql-tools', sourceS: 'a community republish, most likely',
  },
  {
    link: 'review', stamp: 'Worth a look', cls: 's-review',
    listing: 'acxme.toolkit', listingS: 'one letter more than "acme"',
    w1: 'uploaded by', uploader: 'quinn-park8841', uploaderS: 'account created 6 days before the upload',
    w2: 'no commits, not the owner', source: 'acme-dev/toolkit', sourceS: 'someone else\'s project',
  },
];

function runExhibit() {
  const box = $('#exhibit');
  if (!box) return;
  let i = 0;
  const set = (id, text) => { $(id).textContent = text; };
  const show = () => {
    const x = EXHIBITS[i];
    box.dataset.link = x.link;
    set('#ex-listing', x.listing); set('#ex-listing-s', x.listingS);
    set('#ex-w1', x.w1); set('#ex-uploader', x.uploader); set('#ex-uploader-s', x.uploaderS);
    set('#ex-w2', x.w2); set('#ex-source', x.source); set('#ex-source-s', x.sourceS);
    const stamp = $('#ex-stamp');
    stamp.textContent = x.stamp;
    stamp.className = `stamp ${x.cls}`;
    set('#exhibit-count', `${i + 1} / ${EXHIBITS.length}`);
    box.classList.remove('is-out', 'is-play');
    void box.offsetWidth; // restart the CSS animations
    box.classList.add('is-play');
  };
  show();
  if (reduceMotion) return;
  let timer = null;
  const next = () => {
    box.classList.add('is-out');
    setTimeout(() => { i = (i + 1) % EXHIBITS.length; show(); }, 380);
  };
  const start = () => { timer ??= setInterval(next, 5600); };
  const stop = () => { clearInterval(timer); timer = null; };
  box.addEventListener('mouseenter', stop);
  box.addEventListener('mouseleave', start);
  document.addEventListener('visibilitychange', () => (document.hidden ? stop() : start()));
  start();
}
runExhibit();

// ─────────────────────────────── tape ─────────────────────────────────

function fillTape(items) {
  const tape = $('#tape');
  tape.replaceChildren();
  for (let pass = 0; pass < 2; pass++) for (const t of items) tape.append(el('span', { text: t }));
}
fillTape(['Listing metadata only', 'No package is opened', 'Your list stays in this tab', 'Open VSX and GitHub public data', 'Facts with dates, not verdicts']);

// ───────────────────────────── blocklist ──────────────────────────────

let blocklist = null;
fetch('data/blocklist.json').then((r) => (r.ok ? r.json() : null)).then((data) => {
  if (!data) return;
  blocklist = makeBlocklist(data);
  const day = (data.updated ?? '').slice(0, 10);
  $('#blocklist-note').textContent = `Registry blocklist: ${blocklist.size.toLocaleString('en-US')} IDs, last changed ${day}.`;
  fillTape([
    `${blocklist.size.toLocaleString('en-US')} IDs on the registry blocklist`, `Blocklist last changed ${day}`,
    'Listing metadata only', 'No package is opened', 'Your list stays in this tab', 'Facts with dates, not verdicts',
  ]);
}).catch(() => {});

// ─────────────────────────── editor command ───────────────────────────

$$('.tab').forEach((tab) => tab.addEventListener('click', () => {
  $$('.tab').forEach((t) => { t.classList.toggle('is-on', t === tab); t.setAttribute('aria-selected', String(t === tab)); });
  const code = $('#cmd-text');
  code.textContent = tab.dataset.any ? code.dataset.any : `${tab.dataset.cmd} --list-extensions --show-versions`;
  $('#cmd-hint').textContent = tab.dataset.any
    ? 'Linux and macOS. It only lists folder names and downloads nothing. If it prints nothing, no editor with extensions was found: try the example list.'
    : `If the terminal says "${tab.dataset.cmd}: command not found", that editor is not installed: use "Any editor" or the example list.`;
}));
$('#cmd-copy').addEventListener('click', async (e) => {
  const btn = e.currentTarget;
  try {
    await navigator.clipboard.writeText($('#cmd-text').textContent);
    btn.textContent = 'Copied';
  } catch {
    btn.textContent = 'Select it';
  }
  btn.classList.add('is-done');
  setTimeout(() => { btn.textContent = 'Copy'; btn.classList.remove('is-done'); }, 1600);
});

// ─────────────────────────────── input ────────────────────────────────

const paste = $('#paste');
const runBtn = $('#run');
const countEl = $('#paste-count');
const statusLine = $('#status-line');
let running = false;

function refreshCount() {
  const { entries, truncated } = parseList(paste.value);
  const n = entries.length;
  countEl.textContent = `${n} extension${n === 1 ? '' : 's'}${truncated ? ` (first ${n} of ${n + truncated})` : ''}`;
  countEl.classList.toggle('has', n > 0);
  runBtn.disabled = running || n === 0;
  runBtn.textContent = n > 0 ? `Check ${n} extension${n === 1 ? '' : 's'}` : 'Check';
}
paste.addEventListener('input', refreshCount);

const SAMPLE = [
  'redhat.java@1.50.0', 'ms-python.python', 'esbenp.prettier-vscode', 'dbaeumer.vscode-eslint',
  'vscodevim.vim', 'eamodio.gitlens', 'golang.Go', 'rust-lang.rust-analyzer',
  'ms-vscode.cpptools', 'github.copilot',
].join('\n');
$('#sample').addEventListener('click', () => {
  paste.value = SAMPLE;
  refreshCount();
  paste.focus();
});

// ────────────────────────────── results ───────────────────────────────

const STEPS = ['blocklist', 'registry', 'source', 'signals'];
const STAMP = {
  verified: ['Verified', 's-verified'], linked: ['Linked', 's-linked'], nolink: ['No link found', 's-nolink'],
  review: ['Worth a look', 's-review'], blocked: ['Blocklisted', 's-blocked'],
  unknown: ['Not assessed', 's-unknown'], unlisted: ['Not on Open VSX', 's-unlisted'],
};
const CHIP_LABEL = {
  blocked: 'Blocklisted', review: 'Worth a look', nolink: 'No link found', unknown: 'Not assessed',
  unlisted: 'Not on Open VSX', linked: 'Linked', verified: 'Verified',
};
const ORDER = Object.keys(STATUS).sort((a, b) => STATUS[a].rank - STATUS[b].rank);

const rowsEl = $('#rows');
const tallyEl = $('#tally');
let results = [];
let filter = null;

function pendingRow(entry, i) {
  const ticks = el('span', { class: 'ticks', 'aria-hidden': 'true' }, ...STEPS.map(() => el('i')));
  const head = el('div', { class: 'row-head' },
    el('span', { class: 'row-stamp' }, ticks),
    el('span', {}, el('span', { class: 'row-id', text: entry.id }), el('span', { class: 'row-sum', text: 'Waiting…' })),
    el('span', { class: 'row-chev' }));
  const row = el('li', { class: 'row is-pending', 'data-i': String(i) }, head);
  row.style.setProperty('--d', `${Math.min(i, 14) * 35}ms`);
  return row;
}

function markStep(i, step) {
  const row = rowsEl.children[i];
  if (!row?.classList.contains('is-pending')) return;
  const at = STEPS.indexOf(step);
  $$('.ticks i', row).forEach((tick, n) => {
    tick.classList.toggle('on', at === -1 || n < at);
    tick.classList.toggle('now', n === at);
  });
  const words = { blocklist: 'Checking the blocklist…', registry: 'Reading the listing…', source: 'Comparing uploader and source…', signals: 'Gathering further facts…' };
  if (words[step]) $('.row-sum', row).textContent = words[step];
}

function traceView(t) {
  const node = (label, value, href) => el('div', { class: 't-node' },
    el('span', { text: label }),
    value ? (href ? safeLink(href, value) : el('b', { text: value })) : el('b', { text: 'none stated' }));
  const ns = `${t.namespace.label}${t.namespace.verified ? ' ✓' : ''}`;
  const same = t.uploader.label && t.namespace.label && t.uploader.label.toLowerCase() === t.namespace.label.toLowerCase();
  return el('div', { class: 'trace' },
    node('Namespace', ns),
    el('i', { class: `t-wire ${same ? 'is-yes' : ''}`, 'aria-hidden': 'true' }),
    node('Uploaded by', t.uploader.label, t.uploader.href),
    el('i', { class: `t-wire w2 is-${t.link}`, 'aria-hidden': 'true' }),
    node('Claimed source', t.source.label, t.source.href));
}

function resultRow(r, i) {
  const [stampText, stampCls] = STAMP[r.status];
  const open = r.status === 'blocked' || r.status === 'review';
  const bodyId = `row-body-${i}`;

  const head = el('button', { class: 'row-head', type: 'button', 'aria-expanded': String(open), 'aria-controls': bodyId },
    el('span', { class: 'row-stamp' }, el('span', { class: `stamp ${stampCls}`, text: stampText })),
    el('span', {}, el('span', { class: 'row-id', text: r.id }), el('span', { class: 'row-sum', text: r.summary })),
    el('span', { class: 'row-chev', 'aria-hidden': 'true', text: '+' }));

  const pad = el('div', { class: 'row-pad' });
  if (r.trace?.uploader?.label) pad.append(traceView(r.trace));

  const strong = (r.signals ?? []).filter((s) => s.weight === 'strong');
  const context = (r.signals ?? []).filter((s) => s.weight !== 'strong');
  if (strong.length || (r.status === 'review' && context.length)) {
    pad.append(el('ul', { class: 'signals' },
      ...strong.map((s) => el('li', { class: 'strong', text: s.text })),
      ...(r.status === 'review' ? context.map((s) => el('li', { text: s.text })) : [])));
  }
  if (r.facts?.length) {
    pad.append(el('dl', { class: 'facts' }, ...r.facts.map((f) => el('div', { class: `fact t-${f.tone}` },
      el('dt', { text: f.label }),
      el('dd', {}, f.href ? safeLink(f.href, f.value) : document.createTextNode(f.value ?? ''))))));
  }
  for (const note of r.notes ?? []) pad.append(el('p', { class: 'row-note', text: note }));
  const links = el('div', { class: 'row-links' });
  if (r.status !== 'unlisted' && r.urls?.listing) links.append(safeLink(r.urls.listing, 'Listing on Open VSX'));
  if (r.trace?.source?.href) links.append(safeLink(r.trace.source.href, 'Claimed source'));
  if (links.childNodes.length) pad.append(links);

  const body = el('div', { class: 'row-body', id: bodyId }, el('div', { class: 'row-inner' }, pad));
  const row = el('li', { class: 'row', 'data-i': String(i), 'data-status': r.status, 'data-open': open ? '1' : '0' }, head, body);
  head.addEventListener('click', () => {
    const now = row.dataset.open !== '1';
    row.dataset.open = now ? '1' : '0';
    head.setAttribute('aria-expanded', String(now));
  });
  return row;
}

function countUp(node, to) {
  const from = Number(node.textContent) || 0;
  if (from === to || reduceMotion) { node.textContent = String(to); return; }
  const t0 = performance.now();
  const tick = (t) => {
    const p = Math.min(1, (t - t0) / 450);
    node.textContent = String(Math.round(from + (to - from) * (1 - (1 - p) ** 3)));
    if (p < 1) requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}

function buildTally() {
  tallyEl.replaceChildren(...ORDER.map((k) => {
    const chip = el('button', { class: 'chip', type: 'button', 'data-k': k, 'data-n': '0', 'aria-pressed': 'false' },
      el('b', { text: '0' }), el('span', { text: CHIP_LABEL[k] }));
    chip.addEventListener('click', () => {
      filter = filter === k ? null : k;
      $$('.chip', tallyEl).forEach((c) => c.setAttribute('aria-pressed', String(c.dataset.k === filter)));
      applyFilter();
    });
    return chip;
  }));
}

function refreshTally() {
  const counts = summarise(results);
  for (const chip of $$('.chip', tallyEl)) {
    const n = counts[chip.dataset.k] ?? 0;
    chip.dataset.n = String(n);
    countUp($('b', chip), n);
  }
}

function applyFilter() {
  for (const row of rowsEl.children) {
    row.hidden = Boolean(filter) && row.dataset.status !== filter;
  }
}

async function run() {
  const { entries } = parseList(paste.value);
  if (!entries.length || running) return;
  running = true;
  refreshCount();
  results = new Array(entries.length);
  filter = null;

  $('#results').hidden = false;
  $('#results-foot').hidden = true;
  buildTally();
  rowsEl.replaceChildren(...entries.map(pendingRow));
  const bar = $('#progress-bar');
  bar.style.transform = 'scaleX(0)';
  $('#results').scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'start' });

  const token = $('#token').value.trim() || null;
  const ctx = { blocklist, githubToken: token };
  let done = 0;
  statusLine.textContent = `0 of ${entries.length}`;

  await checkAll(entries, ctx, {
    onStep: (_e, i, step) => markStep(i, step),
    onResult: (r, i) => {
      results[i] = r;
      done += 1;
      const fresh = resultRow(r, i);
      rowsEl.children[i].replaceWith(fresh);
      if (filter) fresh.hidden = r.status !== filter;
      bar.style.transform = `scaleX(${done / entries.length})`;
      statusLine.textContent = `${done} of ${entries.length}`;
      refreshTally();
    },
  });

  // Put what matters first once everything is in.
  const sorted = [...rowsEl.children].sort((a, b) =>
    STATUS[a.dataset.status].rank - STATUS[b.dataset.status].rank || Number(a.dataset.i) - Number(b.dataset.i));
  sorted.forEach((row, n) => { row.style.setProperty('--d', `${Math.min(n, 14) * 30}ms`); });
  rowsEl.replaceChildren(...sorted);

  const counts = summarise(results);
  const flagged = counts.blocked + counts.review;
  statusLine.textContent = flagged
    ? `Done. ${flagged} worth your attention.`
    : 'Done. Nothing blocklisted and nothing flagged.';
  if (ctx.github?.limited) statusLine.textContent += ' GitHub\'s hourly limit was reached; some could not be assessed.';
  $('#read-at').textContent = new Date().toISOString().slice(0, 16).replace('T', ' ') + ' UTC';
  $('#results-foot').hidden = false;
  running = false;
  refreshCount();
}
runBtn.addEventListener('click', run);
paste.addEventListener('keydown', (e) => { if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') run(); });

$('#export').addEventListener('click', () => {
  const blob = new Blob([JSON.stringify({ checkedAt: new Date().toISOString(), counts: summarise(results), results }, null, 2)], { type: 'application/json' });
  const a = el('a', { href: URL.createObjectURL(blob), download: 'vsx-origin-results.json' });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
});

// ───────────────────────── terminal animation ─────────────────────────

const TERM = [
  ['cmd', 'node bin/vsx-origin.js'],
  ['out', ''],
  ['red', 'NO LINK FOUND, WITH FURTHER SIGNALS  acxme.toolkit'],
  ['out', '  Namespace:              acxme (not verified)'],
  ['out', '  Uploaded by:            quinn-park8841'],
  ['out', '  Versions on Open VSX:   1 (single upload)'],
  ['out', '  Claimed source:         acme-dev/toolkit'],
  ['amb', '  ! The namespace "acxme" reads as "acme" with 1 extra letter.'],
  ['amb', '  ! The uploading account was created 6 days before this upload.'],
  ['out', ''],
  ['out', '41 checked: 1 no link found, with further signals,'],
  ['grn', '            3 uploader linked to source, 37 verified namespace'],
  ['dim', 'Listing metadata only. No extension package was inspected.'],
  ['dim', '(names in this example are invented)'],
];

function runTerminal() {
  const code = $('#term-code');
  const term = $('#term');
  if (!code || !term) return;
  const line = (cls, text) => el('span', { class: cls === 'out' || cls === 'cmd' ? '' : cls, text: `${text}\n` });
  if (reduceMotion) {
    code.replaceChildren(el('span', { class: 'dim', text: '$ ' }), ...TERM.map(([c, t]) => line(c, t)));
    return;
  }
  let started = false;
  const play = async () => {
    if (started) return;
    started = true;
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const caret = el('span', { class: 'caret' });
    const typed = el('span');
    code.replaceChildren(el('span', { class: 'dim', text: '$ ' }), typed, caret);
    for (const ch of TERM[0][1]) { typed.textContent += ch; await sleep(34 + Math.random() * 40); }
    await sleep(420);
    typed.textContent += '\n';
    for (const [cls, text] of TERM.slice(1)) {
      caret.before(line(cls, text));
      await sleep(text ? 110 : 190);
    }
    caret.before(el('span', { class: 'dim', text: '$ ' }));
  };
  new IntersectionObserver((items, obs) => {
    if (items.some((i) => i.isIntersecting)) { play(); obs.disconnect(); }
  }, { threshold: 0.35 }).observe(term);
}
runTerminal();

refreshCount();
