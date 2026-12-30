#!/usr/bin/env node
// vsx-origin: check installed Open VSX extensions from the command line.

import { readFile } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { parseList, makeBlocklist, checkAll, summarise, STATUS } from '../site/lib/core.js';
import { findEditors } from './editors.js';

const HELP = `vsx-origin: who uploaded the Open VSX extensions you have installed?

Usage
  vsx-origin                                 find every editor on this machine
                                             and check what is installed
  vsx-origin <publisher.name> [more ids]     check the IDs given
  vsx-origin --demo                          check a short example list
  cursor --list-extensions | vsx-origin -    read the list from standard input
  vsx-origin --file extensions.txt           read the list from a file

With no arguments it reads the extensions folders of Cursor, Windsurf,
VSCodium, Kiro, VS Code and similar editors directly, so the editor's own
command does not need to be installed or on the PATH.

Options
  --from <editor>   run "<editor> --list-extensions --show-versions"
                    (cursor, codium, windsurf, kiro, code, or any command)
  --file <path>     read IDs from a file, one per line
  --demo            check a few well-known extensions, to see the output
  --json            print the full results as JSON
  --all             show every extension, not only the ones worth a look
  --token <token>   GitHub token (or set GITHUB_TOKEN); raises GitHub's
                    limit from 60 to 5,000 requests an hour
  --no-color        plain output
  -h, --help        this text

Exit status
  0  nothing on the blocklist and nothing flagged for review
  2  at least one extension is on the blocklist or flagged for review
  1  the check could not run

This tool reads public listing data from open-vsx.org and github.com. It does
not download or inspect extension packages and makes no claim about what an
extension does.`;

function parseArgs(argv) {
  const o = { ids: [], demo: false, from: null, file: null, stdin: false, json: false, all: false, color: process.stdout.isTTY && !process.env.NO_COLOR, token: process.env.GITHUB_TOKEN ?? null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '-h' || a === '--help') o.help = true;
    else if (a === '--json') o.json = true;
    else if (a === '--demo') o.demo = true;
    else if (a === '--all') o.all = true;
    else if (a === '--no-color') o.color = false;
    else if (a === '-') o.stdin = true;
    else if (a === '--from') o.from = argv[++i];
    else if (a === '--file') o.file = argv[++i];
    else if (a === '--token') o.token = argv[++i];
    else if (a.startsWith('-')) throw new Error(`unknown option ${a}`);
    else o.ids.push(a);
  }
  return o;
}

async function readStdin() {
  let s = '';
  for await (const chunk of process.stdin) s += chunk;
  return s;
}

const TONE = { blocked: 31, review: 31, nolink: 33, unknown: 90, unlisted: 90, linked: 32, verified: 32 };

async function main() {
  let opts;
  try { opts = parseArgs(process.argv.slice(2)); } catch (err) { console.error(err.message); console.error('Try vsx-origin --help'); return 1; }
  if (opts.help) { console.log(HELP); return 0; }

  let text = opts.ids.join('\n');
  if (opts.from) {
    try {
      const { stdout } = await promisify(execFile)(opts.from, ['--list-extensions', '--show-versions'], { maxBuffer: 8 << 20 });
      text += `\n${stdout}`;
    } catch (err) {
      console.error(`Could not run "${opts.from} --list-extensions": ${err.message}`);
      return 1;
    }
  }
  if (opts.file) {
    try { text += `\n${await readFile(opts.file, 'utf8')}`; } catch (err) { console.error(`Could not read ${opts.file}: ${err.message}`); return 1; }
  }
  if (opts.stdin || (!text.trim() && !opts.demo && process.stdin.isTTY === false && !process.env.CI)) text += `\n${await readStdin()}`;

  const DEMO = ['redhat.java', 'ms-python.python', 'esbenp.prettier-vscode', 'eamodio.gitlens', 'vscodevim.vim', 'ms-vscode.cpptools'];
  if (opts.demo) text += `\n${DEMO.join('\n')}`;

  // Nothing given: look for editors on this machine.
  let editors = null;
  if (!text.trim()) {
    editors = await findEditors();
    const withAny = editors.filter((e) => e.extensions.length > 0);
    if (!opts.json) {
      for (const e of editors) {
        console.error(`  ${e.editor}: ${e.extensions.length} extension${e.extensions.length === 1 ? '' : 's'}`);
      }
    }
    if (withAny.length === 0) {
      console.error(editors.length === 0
        ? 'No VS Code-style editor was found on this machine.'
        : 'An editor was found, but it has no extensions installed.');
      console.error('To see what a check looks like, run:  vsx-origin --demo');
      console.error('To check specific extensions, run:    vsx-origin publisher.name another.extension');
      return 1;
    }
    text = withAny.flatMap((e) => e.extensions.map((x) => (x.version ? `${x.id}@${x.version}` : x.id))).join('\n');
  }

  const { entries, skipped } = parseList(text);
  let blocklist = null;
  try {
    const path = fileURLToPath(new URL('../site/data/blocklist.json', import.meta.url));
    blocklist = makeBlocklist(JSON.parse(await readFile(path, 'utf8')));
  } catch { /* the check still works without the dated blocklist */ }

  const c = (code, s) => (opts.color ? `\x1b[${code}m${s}\x1b[0m` : s);
  const progress = !opts.json && process.stderr.isTTY;
  let done = 0;
  const ctx = { githubToken: opts.token, blocklist };
  const results = await checkAll(entries, ctx, {
    onResult() {
      done += 1;
      if (progress) process.stderr.write(`\r  checking ${done}/${entries.length}`);
    },
  });
  if (progress) process.stderr.write('\r' + ' '.repeat(40) + '\r');

  if (opts.json) {
    console.log(JSON.stringify({ checked: results.length, counts: summarise(results), blocklistUpdated: blocklist?.updated ?? null, results }, null, 2));
  } else {
    const ordered = [...results].sort((a, b) => STATUS[a.status].rank - STATUS[b.status].rank || a.id.localeCompare(b.id));
    const quiet = new Set(['linked', 'verified']);
    const shown = opts.all ? ordered : ordered.filter((r) => !quiet.has(r.status));
    for (const r of shown) {
      console.log(`\n${c(`1;${TONE[r.status]}`, STATUS[r.status].label.toUpperCase())}  ${c(1, r.id)}`);
      console.log(`  ${r.summary}`);
      for (const f of r.facts) {
        if (f.key === 'link') continue;
        console.log(`  ${c(90, (f.label + ':').padEnd(30))} ${f.value}`);
      }
      for (const s of r.signals) if (s.weight === 'strong') console.log(`  ${c(33, '!')} ${s.text}`);
      for (const n of r.notes) console.log(`  ${c(90, n)}`);
      console.log(`  ${c(90, r.urls.listing)}`);
    }
    const counts = summarise(results);
    const parts = Object.entries(counts).filter(([, n]) => n > 0)
      .sort(([a], [b]) => STATUS[a].rank - STATUS[b].rank)
      .map(([k, n]) => `${c(TONE[k], n)} ${STATUS[k].label.toLowerCase()}`);
    console.log(`\n${results.length} checked: ${parts.join(', ')}`);
    if (!opts.all && shown.length < results.length) console.log(c(90, `${results.length - shown.length} with a verified namespace or a linked uploader are hidden; use --all to list them.`));
    if (skipped.length) console.log(c(90, `Ignored ${skipped.length} line${skipped.length === 1 ? '' : 's'} that did not look like an extension ID.`));
    console.log(c(90, 'Listing metadata only. No extension package was inspected.'));
  }

  return results.some((r) => r.status === 'blocked' || r.status === 'review') ? 2 : 0;
}

main().then((code) => { process.exitCode = code; }, (err) => { console.error(err); process.exitCode = 1; });
