#!/usr/bin/env node
// Keeps site/data/blocklist.json in step with Open VSX's public blocklist.
//
// The registry publishes a bare list of blocked extension IDs with no dates.
// This script remembers when each ID first appeared on the list and when it
// left, so the checker can say "listed since …". Run daily by GitHub Actions.
//
//   node scripts/update-blocklist.mjs            fetch the live list and update
//   node scripts/update-blocklist.mjs --seed f   import a dated history file
//                                                ({ id: [[added|removed, iso, sha], …] })

import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { BLOCKLIST_SOURCE } from '../site/lib/core.js';

const OUT = fileURLToPath(new URL('../site/data/blocklist.json', import.meta.url));

async function load() {
  try { return JSON.parse(await readFile(OUT, 'utf8')); } catch { return { updated: null, source: BLOCKLIST_SOURCE, entries: {} }; }
}

function seedFrom(history) {
  const entries = {};
  for (const [id, events] of Object.entries(history)) {
    const sorted = [...events].sort((a, b) => a[1].localeCompare(b[1]));
    let added = null;
    let removed = null;
    for (const [kind, when] of sorted) {
      if (kind === 'added') { added = when; removed = null; }
      else if (kind === 'removed') removed = when;
    }
    if (!added) continue;
    entries[id.toLowerCase()] = removed ? { added, removed } : { added };
  }
  return entries;
}

const args = process.argv.slice(2);
const data = await load();
const now = new Date().toISOString().replace(/\.\d+Z$/, 'Z');

if (args[0] === '--seed') {
  const history = JSON.parse(await readFile(args[1], 'utf8'));
  data.entries = { ...seedFrom(history), ...data.entries };
  console.log(`seeded ${Object.keys(data.entries).length} dated entries`);
}

const res = await fetch(BLOCKLIST_SOURCE);
if (!res.ok) {
  console.error(`blocklist fetch failed: ${res.status}`);
  process.exit(1);
}
const live = new Set(((await res.json()).malicious ?? []).map((id) => String(id).toLowerCase()));
if (live.size === 0) {
  console.error('the live blocklist is empty; refusing to overwrite');
  process.exit(1);
}

let added = 0;
let removed = 0;
let restored = 0;
for (const id of live) {
  const e = data.entries[id];
  if (!e) { data.entries[id] = { added: now }; added += 1; }
  else if (e.removed) { data.entries[id] = { added: now, previously: e.added }; restored += 1; }
}
for (const [id, e] of Object.entries(data.entries)) {
  if (!live.has(id) && !e.removed) { e.removed = now; removed += 1; }
}

const sorted = Object.fromEntries(Object.entries(data.entries).sort(([a], [b]) => a.localeCompare(b)));
const changed = added + removed + restored > 0 || args[0] === '--seed' || !data.updated;
const out = { updated: changed ? now : data.updated, source: BLOCKLIST_SOURCE, entries: sorted };
await writeFile(OUT, JSON.stringify(out, null, 0).replace(/},"/g, '},\n"') + '\n');
console.log(`live ${live.size} | new ${added} | left the list ${removed} | re-listed ${restored}`);
