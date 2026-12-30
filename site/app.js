// Page behaviour: the checker, the result list and the animations.
// Everything fetched from the registry is attacker-controlled text, so it is
// only ever written with textContent, never as HTML.

import { parseList, makeBlocklist, checkAll, summarise, STATUS } from './lib/core.js';

const $ = (id) => document.getElementById(id);
const el = (tag, cls, text) => {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text != null) n.textContent = text;
  return n;
};
const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const STAMP = {
  verified: 'Verified', linked: 'Linked', nolink: 'No link found', review: 'Worth a look',
  blocked: 'Blocklisted', unknown: 'Not assessed', unlisted: 'Not on Open VSX',
};
const STEP_LABEL = { blocklist: 'blocklist', registry: 'registry', source: 'source', signals: 'details', done: '' };
const STEP_ORDER = ['blocklist', 'registry', 'source', 'signals'];

// ───────────────────────────── blocklist ─────────────────────────────

let blocklist = null;
const tapeItems = ['Listing metadata only', 'No package is opened', 'Your list stays in this tab', 'Lookups go to open-vsx.org and github.com'];

function fillTape() {
  const tape = $('tape');
  tape.replaceChildren();
  for (let pass = 0; pass < 2; pass++) for (const t of tapeItems) tape.append(el('span', null, t));
}
fillTape();

fetch('data/blocklist.json')
  .then((r) => (r.ok ? r.json() : null))
  .then((data) => {
    if (!data) return;
    blocklist = makeBlocklist(data);
    const day = String(data.updated ?? '').slice(0, 10);
    tapeItems.unshift(`${blocklist.size.toLocaleString('en-US')} IDs on the registry blocklist`, `Blocklist last changed ${day}`);
    fillTape();
    $('blocklist-note').textContent = `Blocklist copy: ${blocklist.size.toLocaleString('en-US')} IDs, last changed ${day}.`;
  })
  .catch(() => {});

// ─────────────────────────── scroll reveal ───────────────────────────

const revealer = new IntersectionObserver((items) => {
  for (const it of items) {
    if (!it.isIntersecting) continue;
    it.target.classList.add('in');
    revealer.unobserve(it.target);
  }
}, { rootMargin: '0px 0px -8% 0px', threshold: 0.08 });
document.querySelectorAll('.reveal').forEach((n, i) => {
  const siblings = [...n.parentElement.children].filter((c) => c.classList.contains('reveal'));
  n.style.setProperty('--d', `${Math.min(siblings.indexOf(n), 6) * 70}ms`);
  revealer.observe(n);
});

// ──────────────────────────── hero exhibit ───────────────────────────

const CASES = [
  { cls: 'is-ok', stamp: ['Linked', 's-linked'],
    listing: ['acme.toolkit', 'namespace not verified'], w1: 'uploaded by',
    uploader: ['acme-dev', 'GitHub account since 2019'], w2: 'owns the repository',
    source: ['acme-dev/toolkit', 'repository created 2020'] },
  { cls: 'is-broken', stamp: ['No link found', 's-nolink'],
    listing: ['northwind.sql-tools', 'namespace not verified'], w1: 'uploaded by',
    uploader: ['pkg-mirror', 'GitHub account since 2021'], w2: 'no commits, not the owner',
    source: ['dataforge/sql-tools', 'repository created 2018'] },
  { cls: 'is-broken', stamp: ['Worth a look', 's-review'],
    listing: ['acrne.toolkit', 'one letter away from "acme"'], w1: 'uploaded by',
    uploader: ['quinn-park8841', 'account created 6 days earlier'], w2: 'no commits, not the owner',
    source: ['acme-dev/toolkit', 'repository created 2020'] },
];

const exhibit = $('exhibit');
let exhibitOn = false;
let exhibitRun = 0;

function showCase(c, i) {
  exhibit.classList.remove('is-ok', 'is-broken');
  exhibit.classList.add(c.cls);
  $('ex-listing').textContent = c.listing[0];
  $('ex-listing-s').textContent = c.listing[1];
  $('ex-w1').textContent = c.w1;
  $('ex-uploader').textContent = c.uploader[0];
  $('ex-uploader-s').textContent = c.uploader[1];
  $('ex-w2').textContent = c.w2;
  $('ex-source').textContent = c.source[0];
  $('ex-source-s').textContent = c.source[1];
  const stamp = $('ex-stamp');
  stamp.textContent = c.stamp[0];
  stamp.className = `stamp ${c.stamp[1]}`;
  $('exhibit-count').textContent = `${i + 1} / ${CASES.length}`;
}

async function playExhibit() {
  const run = ++exhibitRun;
  const alive = () => run === exhibitRun && exhibitOn && !document.hidden;
  if (reduced) { showCase(CASES[2], 2); exhibit.classList.add('s1', 's2', 's3', 's4'); return; }
  for (let i = 0; ; i = (i + 1) % CASES.length) {
    exhibit.classList.remove('s1', 's2', 's3', 's4');
    await sleep(420);
    if (!alive()) return;
    showCase(CASES[i], i);
    for (const [cls, wait] of [['s1', 120], ['s2', 620], ['s3', 720], ['s4', 620]]) {
      await sleep(wait);
      if (!alive()) return;
      exhibit.classList.add(cls);
    }
    await sleep(3400);
    if (!alive()) return;
  }
}
new IntersectionObserver(([it]) => {
  exhibitOn = it.isIntersecting;
  if (exhibitOn) playExhibit(); else exhibitRun++;
}, { threshold: 0.25 }).observe(exhibit);
document.addEventListener('visibilitychange', () => { if (!document.hidden && exhibitOn) playExhibit(); });

// ─────────────────────────── terminal demo ───────────────────────────

const TERM = [
  ['p', '$ '], ['type', 'vsx-origin --from cursor'], ['nl'],
  ['d', '  checking 41/41'], ['nl'], ['nl'],
  ['r', 'NO LINK FOUND, WITH FURTHER SIGNALS'], ['', '  acrne.toolkit'], ['nl'],
  ['d', '  Uploaded by:            '], ['', 'quinn-park8841'], ['nl'],
  ['d', '  Claimed source:         '], ['', 'acme-dev/toolkit'], ['nl'],
  ['d', '  Account age at upload:  '], ['y', '6 days'], ['nl'],
  ['y', '  ! '], ['', 'The namespace "acrne" is 1 character away from "acme".'], ['nl'], ['nl'],
  ['y', 'NO LINK FOUND'], ['', '  northwind.sql-tools'], ['nl'],
  ['d', '  Common for community republishes and forks.'], ['nl'], ['nl'],
  ['', '41 checked: '], ['r', '1'], ['', ' worth a look, '], ['y', '1'], ['', ' no link found, '], ['g', '39'], ['', ' verified or linked'], ['nl'],
  ['d', 'Listing metadata only. No extension package was inspected.'], ['nl'],
];

async function playTerminal() {
  const code = $('term-code');
  code.replaceChildren();
  const caret = el('span', 'caret');
  code.append(caret);
  const put = (cls, text) => { const s = el('span', cls || null, text); caret.before(s); return s; };
  for (const [kind, text] of TERM) {
    if (kind === 'nl') { put('', '\n'); if (!reduced) await sleep(70); continue; }
    if (kind === 'type' && !reduced) {
      const s = put('', '');
      for (const ch of text) { s.textContent += ch; await sleep(34 + Math.random() * 40); }
      await sleep(380);
      continue;
    }
    put(kind === 'type' ? '' : kind, text);
  }
}
new IntersectionObserver(([it], obs) => {
  if (!it.isIntersecting) return;
  obs.disconnect();
  playTerminal();
}, { threshold: 0.35 }).observe($('term'));

// ──────────────────────────── list command ───────────────────────────

document.querySelectorAll('.tab').forEach((tab) => tab.addEventListener('click', () => {
  document.querySelectorAll('.tab').forEach((t) => {
    t.classList.toggle('is-on', t === tab);
    t.setAttribute('aria-selected', String(t === tab));
  });
  $('cmd-text').textContent = `${tab.dataset.cmd} --list-extensions --show-versions`;
}));

$('cmd-copy').addEventListener('click', async () => {
  const btn = $('cmd-copy');
  try {
    await navigator.clipboard.writeText($('cmd-text').textContent);
    btn.textContent = 'Copied';
    btn.classList.add('is-done');
  } catch {
    btn.textContent = 'Select and copy';
  }
  setTimeout(() => { btn.textContent = 'Copy'; btn.classList.remove('is-done'); }, 1600);
});

// ─────────────────────────────── checker ─────────────────────────────

const paste = $('paste');
const runBtn = $('run');
const cache = new Map(); // id (lower case) -> result, for this tab only
let running = false;
let results = [];
let filter = 'all';
let githubState = null;

function countPasted() {
  const { entries } = parseList(paste.value);
  const n = entries.length;
  const c = $('paste-count');
  c.textContent = `${n} extension${n === 1 ? '' : 's'}`;
  c.classList.toggle('has', n > 0);
  runBtn.disabled = running || n === 0;
  runBtn.textContent = n > 0 ? `Check ${n}` : 'Check';
}
paste.addEventListener('input', countPasted);

$('sample').addEventListener('click', () => {
  paste.value = [
    'redhat.java@1.50.0', 'ms-python.python', 'esbenp.prettier-vscode', 'dbaeumer.vscode-eslint',
    'vscodevim.vim', 'eamodio.gitlens', 'golang.Go', 'rust-lang.rust-analyzer',
    'ms-vscode.cpptools', 'example.not-a-real-extension',
  ].join('\n');
  countPasted();
  paste.focus();
});

function buildRow(entry, index) {
  const row = el('li', 'row');
  row.dataset.id = entry.id.toLowerCase();
  row.style.animationDelay = `${Math.min(index, 14) * 45}ms`;

  const head = el('button', 'row-head');
  head.type = 'button';
  head.setAttribute('aria-expanded', 'false');

  const stampCell = el('span', 'row-stamp');
  const ticks = el('span', 'ticks');
  for (const s of STEP_ORDER) { const i = el('i'); i.dataset.step = s; ticks.append(i); }
  ticks.append(el('span', null, 'queued'));
  stampCell.append(ticks);

  const id = el('span', 'row-id', entry.id);
  const trace = el('span', 'row-trace');
  head.append(stampCell, id, trace, el('span', 'row-caret'));

  const body = el('div', 'row-body');
  const wrap = el('div');
  wrap.append(el('div', 'row-inner'));
  body.append(wrap);

  head.addEventListener('click', () => {
    if (!row.classList.contains('is-done')) return;
    const open = row.classList.toggle('is-open');
    head.setAttribute('aria-expanded', String(open));
  });
  row.append(head, body);
  return row;
}

function setStep(row, step) {
  const at = STEP_ORDER.indexOf(step);
  row.querySelectorAll('.ticks i').forEach((i, n) => {
    i.classList.toggle('on', at > n);
    i.classList.toggle('now', at === n);
  });
  const label = row.querySelector('.ticks span');
  if (label) label.textContent = STEP_LABEL[step] ?? '';
}

function traceNode(text, none) {
  const n = el('span', `t-node${none ? ' is-none' : ''}`, text);
  n.title = text;
  return n;
}

function fillRow(row, r) {
  row.dataset.status = r.status;
  row.classList.add('is-done');

  const stampCell = row.querySelector('.row-stamp');
  stampCell.replaceChildren(el('span', `stamp s-${r.status}`, STAMP[r.status]));

  const id = row.querySelector('.row-id');
  id.replaceChildren(document.createTextNode(r.id));
  if (r.displayName) id.append(el('small', null, r.displayName));

  const trace = row.querySelector('.row-trace');
  trace.replaceChildren();
  if (r.status !== 'unlisted' && r.trace.uploader.label) {
    const w1 = el('span', 't-wire w1');
    const w2 = el('span', `t-wire w2 ${r.trace.link}`);
    trace.append(
      traceNode(r.trace.namespace.label),
      w1,
      traceNode(r.trace.uploader.label),
      w2,
      traceNode(r.trace.source.label ?? 'no source named', !r.trace.source.label),
    );
  }

  const inner = row.querySelector('.row-inner');
  inner.replaceChildren(el('p', 'row-summary', r.summary));

  const strong = r.signals.filter((s) => s.weight === 'strong');
  if (strong.length) {
    const ul = el('ul', 'signals');
    for (const s of strong) ul.append(el('li', null, s.text));
    inner.append(ul);
  }

  if (r.facts.length) {
    const dl = el('dl', 'facts');
    for (const f of r.facts) {
      const dd = el('dd', f.tone !== 'neutral' ? f.tone : null);
      if (f.href && /^https:\/\//.test(f.href)) {
        const a = el('a', null, f.value);
        a.href = f.href; a.target = '_blank'; a.rel = 'noopener noreferrer';
        dd.append(a);
      } else dd.textContent = f.value;
      dl.append(el('dt', null, f.label), dd);
    }
    inner.append(dl);
  }

  for (const n of r.notes) inner.append(el('p', 'row-note', n));

  const links = el('div', 'row-links');
  const link = (text, href) => {
    if (!href || !/^https:\/\//.test(href)) return;
    const a = el('a', null, text);
    a.href = href; a.target = '_blank'; a.rel = 'noopener noreferrer';
    links.append(a);
  };
  if (r.status !== 'unlisted') link('Open VSX listing', r.urls.listing);
  link('Claimed source', r.trace.source.href);
  link('Uploading account', r.trace.uploader.href);
  if (links.children.length) inner.append(links);

  if (r.status === 'blocked' || r.status === 'review') {
    row.classList.add('is-open');
    row.querySelector('.row-head').setAttribute('aria-expanded', 'true');
  }
}

function animateNumber(node, to) {
  const from = Number(node.textContent) || 0;
  if (reduced || from === to) { node.textContent = String(to); return; }
  const start = performance.now();
  const tick = (now) => {
    const t = Math.min(1, (now - start) / 420);
    node.textContent = String(Math.round(from + (to - from) * (1 - (1 - t) ** 3)));
    if (t < 1) requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}

function renderTally(total) {
  const tally = $('tally');
  const counts = summarise(results.filter(Boolean));
  const order = ['all', ...Object.keys(STATUS).sort((a, b) => STATUS[a].rank - STATUS[b].rank)];
  for (const key of order) {
    let chip = tally.querySelector(`[data-s="${key}"]`);
    if (!chip) {
      chip = el('button', 'chip');
      chip.type = 'button';
      chip.dataset.s = key;
      chip.append(el('b', null, '0'), document.createTextNode(key === 'all' ? 'Checked' : STAMP[key]));
      chip.addEventListener('click', () => { filter = filter === key ? 'all' : key; applyFilter(); });
      tally.append(chip);
    }
    const n = key === 'all' ? results.filter(Boolean).length : counts[key];
    animateNumber(chip.querySelector('b'), n);
    chip.classList.toggle('is-zero', n === 0 && key !== 'all');
    chip.hidden = key !== 'all' && n === 0;
  }
  $('progress-bar').style.transform = `scaleX(${total ? results.filter(Boolean).length / total : 0})`;
  applyFilter();
}

function applyFilter() {
  document.querySelectorAll('.chip').forEach((c) => {
    c.classList.toggle('is-on', c.dataset.s === filter);
    c.setAttribute('aria-pressed', String(c.dataset.s === filter));
  });
  document.querySelectorAll('.row').forEach((row) => {
    row.hidden = filter !== 'all' && row.dataset.status !== filter;
  });
}

async function run() {
  const { entries, skipped, truncated } = parseList(paste.value);
  if (!entries.length || running) return;
  running = true;
  filter = 'all';
  results = new Array(entries.length);
  countPasted();
  runBtn.textContent = 'Checking…';

  const rowsEl = $('rows');
  rowsEl.replaceChildren();
  $('tally').replaceChildren();
  $('results').hidden = false;
  $('results-foot').hidden = true;
  const rows = entries.map((e, i) => { const r = buildRow(e, i); rowsEl.append(r); return r; });
  renderTally(entries.length);
  $('results').scrollIntoView({ behavior: reduced ? 'auto' : 'smooth', block: 'start' });

  const status = $('status-line');
  const notes = [];
  if (skipped.length) notes.push(`${skipped.length} line${skipped.length === 1 ? '' : 's'} ignored`);
  if (truncated) notes.push(`first ${entries.length} checked, ${truncated} left out`);
  status.textContent = notes.join(' · ');

  const token = $('token').value.trim() || null;
  const ctx = { blocklist, githubToken: token, github: token ? undefined : githubState ?? undefined };
  if (ctx.github?.limited && ctx.github.reset && Date.now() > ctx.github.reset) ctx.github.limited = false;

  // Results already fetched in this tab are reused, so a second run costs nothing.
  const pending = [];
  entries.forEach((e, i) => {
    const hit = cache.get(e.id.toLowerCase());
    if (hit && !hit.limited) { results[i] = { ...hit, installedVersion: e.version ?? null }; fillRow(rows[i], results[i]); }
    else pending.push(i);
  });
  renderTally(entries.length);

  await checkAll(pending.map((i) => entries[i]), ctx, {
    onStep: (_, n, step) => setStep(rows[pending[n]], step),
    onResult: (r, n) => {
      const i = pending[n];
      results[i] = r;
      cache.set(entries[i].id.toLowerCase(), r);
      fillRow(rows[i], r);
      renderTally(entries.length);
    },
  });
  if (!token) githubState = ctx.github ?? null;

  // Put the ones that need attention first.
  const order = entries.map((_, i) => i).sort((a, b) =>
    STATUS[results[a].status].rank - STATUS[results[b].status].rank || results[a].id.localeCompare(results[b].id));
  for (const i of order) { rows[i].style.animationDelay = '0ms'; rowsEl.append(rows[i]); }

  const flagged = results.filter((r) => r.status === 'blocked' || r.status === 'review').length;
  const limited = results.some((r) => r.limited);
  status.textContent = [
    flagged ? `${flagged} worth a look` : 'Nothing blocklisted or flagged',
    limited ? 'GitHub limit reached: add a token and run again' : null,
    ...notes,
  ].filter(Boolean).join(' · ');
  $('read-at').textContent = new Date().toISOString().replace('T', ' ').slice(0, 16) + ' UTC';
  $('results-foot').hidden = false;
  running = false;
  countPasted();
}
runBtn.addEventListener('click', run);
paste.addEventListener('keydown', (e) => { if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') run(); });

$('export').addEventListener('click', () => {
  const blob = new Blob([JSON.stringify({
    checkedAt: new Date().toISOString(),
    blocklistUpdated: blocklist?.updated ?? null,
    counts: summarise(results),
    results,
  }, null, 2)], { type: 'application/json' });
  const a = el('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'vsx-origin-results.json';
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
});

countPasted();
