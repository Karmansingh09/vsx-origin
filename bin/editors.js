// Find installed extensions by reading each editor's extensions folder.
// This works whether or not the editor's command is on the PATH, and covers
// every VS Code-style editor on the machine in one pass.

import { readFile, readdir } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';

/** Folder under the home directory -> name shown to the user. */
export const EDITORS = [
  ['.cursor/extensions', 'Cursor'],
  ['.windsurf/extensions', 'Windsurf'],
  ['.vscode-oss/extensions', 'VSCodium'],
  ['.kiro/extensions', 'Kiro'],
  ['.antigravity/extensions', 'Antigravity'],
  ['.trae/extensions', 'Trae'],
  ['.positron/extensions', 'Positron'],
  ['.vscode/extensions', 'VS Code'],
  ['.vscode-insiders/extensions', 'VS Code Insiders'],
  ['.cursor-server/extensions', 'Cursor (remote)'],
  ['.windsurf-server/extensions', 'Windsurf (remote)'],
  ['.vscode-server/extensions', 'VS Code (remote)'],
];

const ID = /^[A-Za-z0-9][A-Za-z0-9-]*\.[A-Za-z0-9][A-Za-z0-9._-]*$/;

/** "publisher.name-1.2.3-linux-x64" -> { id, version } or null. */
export function parseFolderName(folder) {
  const m = /^(.+?)-(\d+\.\d+[^/]*)$/.exec(folder);
  const id = m ? m[1] : folder;
  if (!ID.test(id)) return null;
  const version = m ? m[2].replace(/-(linux|darwin|win32|alpine|web)-[a-z0-9]+$/i, '') : null;
  return { id, version };
}

/** Extensions in one editor folder, from its extensions.json or its sub-folders. */
export async function readEditorFolder(dir) {
  const found = new Map();
  try {
    const list = JSON.parse(await readFile(join(dir, 'extensions.json'), 'utf8'));
    for (const e of Array.isArray(list) ? list : []) {
      const id = e?.identifier?.id;
      if (typeof id === 'string' && ID.test(id)) found.set(id.toLowerCase(), { id, version: e.version ?? null });
    }
  } catch { /* no index file: fall back to the folder names */ }
  if (found.size === 0) {
    let names = [];
    try { names = (await readdir(dir, { withFileTypes: true })).filter((d) => d.isDirectory()).map((d) => d.name); } catch { return []; }
    for (const name of names) {
      const p = parseFolderName(name);
      if (p && !found.has(p.id.toLowerCase())) found.set(p.id.toLowerCase(), p);
    }
  }
  return [...found.values()];
}

/**
 * Every editor found under `home`, with its extensions.
 * Returns [{ editor, dir, extensions: [{ id, version }] }] for folders that exist.
 */
export async function findEditors(home = homedir()) {
  const out = [];
  for (const [rel, editor] of EDITORS) {
    const dir = join(home, rel);
    try { await readdir(dir); } catch { continue; }
    out.push({ editor, dir, extensions: await readEditorFolder(dir) });
  }
  return out;
}
