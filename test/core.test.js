// Unit tests with a mocked network. All names here are invented.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseList, makeBlocklist, checkExtension, summarise } from '../site/lib/core.js';
import { lookalike, parseRepo, sameHandle, approxAccountCreated, osa } from '../site/lib/sig.js';

// ---- helpers ---------------------------------------------------------------

function response(status, body, headers = {}) {
  return {
    status,
    ok: status >= 200 && status < 300,
    headers: { get: (k) => headers[k.toLowerCase()] ?? null },
    json: async () => body,
  };
}

/** routes: { 'url substring': [status, body, headers?] } ; first match wins. */
function mockFetch(routes) {
  const calls = [];
  const fn = async (url) => {
    calls.push(String(url));
    for (const [needle, r] of Object.entries(routes)) {
      if (String(url).includes(needle)) return response(r[0], r[1], r[2]);
    }
    return response(404, { message: 'Not Found' });
  };
  fn.calls = calls;
  return fn;
}

function listing(over = {}) {
  return {
    namespace: 'acme', name: 'toolkit', version: '1.0.0', verified: false,
    timestamp: '2026-07-04T10:00:00Z', downloadCount: 1200, reviewCount: 0,
    allVersions: { latest: 'u', '1.0.0': 'u' },
    publishedBy: { loginName: 'acme', provider: 'github', avatarUrl: 'https://avatars.githubusercontent.com/u/1000?v=4' },
    repository: 'https://github.com/acme/toolkit',
    ...over,
  };
}

const entry = (id, version = null) => {
  const [namespace, ...rest] = id.split('.');
  return { id, namespace, name: rest.join('.'), version };
};

// ---- sig -------------------------------------------------------------------

test('lookalike finds near misses and inserted letters, not equal or unrelated handles', () => {
  assert.equal(lookalike('acme', 'acme'), null);
  assert.equal(lookalike('Acme-Corp', 'acmecorp'), null, 'same once normalised');
  assert.deepEqual(lookalike('acrne-tools', 'acme-tools')?.kind, 'edit');
  assert.equal(lookalike('acxmqe', 'acme')?.kind, 'inserted');
  assert.equal(lookalike('northwind', 'acme'), null);
  assert.equal(lookalike('ab', 'abc'), null, 'too short to judge');
});

test('osa counts a swap as one edit', () => {
  assert.equal(osa('toolkit', 'tolokit'), 1);
  assert.equal(osa('toolkit', 'toolkit'), 0);
});

test('parseRepo handles common URL shapes', () => {
  assert.deepEqual(parseRepo('https://github.com/acme/toolkit.git'), { host: 'github.com', owner: 'acme', repo: 'toolkit' });
  assert.deepEqual(parseRepo('git@github.com:acme/toolkit.git'), { host: 'github.com', owner: 'acme', repo: 'toolkit' });
  assert.deepEqual(parseRepo(null, 'https://gitlab.com/acme/toolkit/-/issues'), { host: 'gitlab.com', owner: 'acme', repo: 'toolkit' });
  assert.equal(parseRepo('https://example.org/x'), null);
});

test('sameHandle ignores case and punctuation', () => {
  assert.ok(sameHandle('Acme-Corp', 'acmecorp'));
  assert.ok(!sameHandle('', ''));
});

test('approxAccountCreated interpolates inside the calibrated range only', () => {
  assert.equal(approxAccountCreated(255000000).date, '2026-01-14');
  assert.ok(approxAccountCreated(1000).before);
  assert.ok(approxAccountCreated(999999999).after);
  assert.equal(approxAccountCreated(null), null);
});

// ---- parseList -------------------------------------------------------------

test('parseList reads --list-extensions output, with versions, comments and junk', () => {
  const { entries, skipped } = parseList(`
    acme.toolkit@1.2.3
    Northwind.data-tools
    # a comment
    acme.toolkit
    not an id
    weird..thing
  `);
  assert.deepEqual(entries.map((e) => e.id), ['acme.toolkit', 'Northwind.data-tools']);
  assert.equal(entries[0].version, '1.2.3');
  assert.ok(skipped.includes('not'));
});

test('parseList caps very long lists and reports the overflow', () => {
  const text = Array.from({ length: 12 }, (_, i) => `pub.ext${i}`).join('\n');
  const r = parseList(text, { max: 10 });
  assert.equal(r.entries.length, 10);
  assert.equal(r.truncated, 2);
});

// ---- blocklist -------------------------------------------------------------

const blocklist = makeBlocklist({
  updated: '2026-12-30T00:00:00Z',
  entries: {
    'badco.toolkit': { added: '2026-03-21T00:00:00Z' },
    'oldco.thing': { added: '2025-01-01T00:00:00Z', removed: '2025-06-01T00:00:00Z' },
  },
});

test('blocklist lookups are case-insensitive and ignore delisted entries for siblings', () => {
  assert.ok(blocklist.get('BadCo.Toolkit'));
  assert.equal(blocklist.size, 1);
  assert.deepEqual(blocklist.siblings('acme', 'toolkit').map((s) => s.id), ['badco.toolkit']);
  assert.deepEqual(blocklist.siblings('badco', 'toolkit'), []);
  assert.deepEqual(blocklist.siblings('x', 'thing'), []);
});

// ---- checkExtension --------------------------------------------------------

test('blocklisted ID that the registry no longer serves is reported as blocked', async () => {
  const r = await checkExtension(entry('badco.toolkit'), { fetch: mockFetch({}), blocklist });
  assert.equal(r.status, 'blocked');
});

test('unknown ID is reported as not on Open VSX', async () => {
  const r = await checkExtension(entry('nobody.nothing'), { fetch: mockFetch({}), blocklist });
  assert.equal(r.status, 'unlisted');
});

test('verified namespace needs no GitHub requests', async () => {
  const fetch = mockFetch({ '/api/acme/toolkit': [200, listing({ verified: true, repository: 'https://github.com/someone-else/toolkit' })] });
  const r = await checkExtension(entry('acme.toolkit'), { fetch, blocklist });
  assert.equal(r.status, 'verified');
  assert.ok(!fetch.calls.some((u) => u.includes('api.github.com')));
});

test('repository owned by the namespace counts as linked', async () => {
  const fetch = mockFetch({ '/api/acme/toolkit': [200, listing()] });
  const r = await checkExtension(entry('acme.toolkit'), { fetch, blocklist });
  assert.equal(r.status, 'linked');
  assert.equal(r.trace.link, 'yes');
});

test('repository owned by the uploading account counts as linked', async () => {
  const fetch = mockFetch({
    '/api/acme/toolkit': [200, listing({ publishedBy: { loginName: 'jane-dev', provider: 'github' }, repository: 'https://github.com/jane-dev/toolkit' })],
  });
  const r = await checkExtension(entry('acme.toolkit'), { fetch, blocklist });
  assert.equal(r.status, 'linked');
});

test('uploads by the registry\'s own publishing account count as linked', async () => {
  const fetch = mockFetch({
    '/api/acme/toolkit': [200, listing({ publishedBy: { loginName: 'open-vsx', provider: 'github' }, repository: 'https://github.com/upstream/toolkit' })],
  });
  const r = await checkExtension(entry('acme.toolkit'), { fetch, blocklist });
  assert.equal(r.status, 'linked');
});

test('uploader with commits in a foreign repository counts as linked', async () => {
  const fetch = mockFetch({
    '/api/acme/toolkit': [200, listing({ publishedBy: { loginName: 'jane-dev', provider: 'github' }, repository: 'https://github.com/upstream/toolkit' })],
    '/commits?author=jane-dev': [200, [{ sha: 'abc' }], { 'x-ratelimit-remaining': '58' }],
    'raw.githubusercontent.com/upstream/toolkit': [200, { publisher: 'upstream', name: 'toolkit' }],
  });
  const r = await checkExtension(entry('acme.toolkit'), { fetch, blocklist: makeBlocklist({ entries: {} }) });
  assert.equal(r.status, 'linked');
});

test('no commits, old account, several versions: plain "no link found"', async () => {
  const fetch = mockFetch({
    '/api/northwind/toolkit': [200, listing({
      namespace: 'northwind', publishedBy: { loginName: 'northwind-bot', provider: 'github' },
      repository: 'https://github.com/upstream/toolkit', allVersions: { latest: 'u', '1.0.0': 'u', '1.1.0': 'u' },
    })],
    '/commits?author=northwind-bot': [200, []],
    '/users/northwind-bot': [200, { created_at: '2019-05-01T00:00:00Z' }],
    'raw.githubusercontent.com/upstream/toolkit': [200, { publisher: 'upstream', name: 'toolkit' }],
  });
  const r = await checkExtension(entry('northwind.toolkit'), { fetch, blocklist: makeBlocklist({ entries: {} }) });
  assert.equal(r.status, 'nolink');
  assert.equal(r.trace.link, 'no');
});

test('no commits plus a look-alike namespace and a brand-new account: review', async () => {
  const fetch = mockFetch({
    '/api/upstxream/toolkit': [200, listing({
      namespace: 'upstxream', publishedBy: { loginName: 'sam-jones4412', provider: 'github' },
      repository: 'https://github.com/upstream/toolkit',
    })],
    '/commits?author=sam-jones4412': [200, []],
    '/users/sam-jones4412': [200, { created_at: '2026-06-27T00:00:00Z' }],
    'raw.githubusercontent.com/upstream/toolkit': [200, { publisher: 'upstream', name: 'toolkit' }],
  });
  const r = await checkExtension(entry('upstxream.toolkit'), { fetch, blocklist });
  assert.equal(r.status, 'review');
  const keys = r.signals.map((s) => s.key);
  assert.ok(keys.includes('lookalike'));
  assert.ok(keys.includes('new'));
  assert.ok(keys.includes('sibling'), 'badco.toolkit is on the test blocklist');
  assert.match(r.summary, /not a statement about what the extension does/);
});

test('GitHub rate limit yields "could not be assessed", never a finding', async () => {
  const fetch = mockFetch({
    '/api/northwind/toolkit': [200, listing({
      namespace: 'northwind', publishedBy: { loginName: 'northwind-bot', provider: 'github' },
      repository: 'https://github.com/upstream/toolkit',
    })],
    'api.github.com': [403, { message: 'API rate limit exceeded' }, { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': '1798630066' }],
  });
  const ctx = { fetch, blocklist };
  const r = await checkExtension(entry('northwind.toolkit'), ctx);
  assert.equal(r.status, 'unknown');
  assert.ok(r.limited);
  assert.ok(ctx.github.limited);
  const before = fetch.calls.length;
  await checkExtension(entry('northwind.toolkit'), ctx);
  assert.ok(!fetch.calls.slice(before).some((u) => u.includes('api.github.com')), 'no further GitHub calls once limited');
});

test('listing with no repository cannot be assessed', async () => {
  const fetch = mockFetch({ '/api/acme/toolkit': [200, listing({ repository: null })] });
  const r = await checkExtension(entry('acme.toolkit'), { fetch, blocklist });
  assert.equal(r.status, 'unknown');
});

test('summarise counts every status', () => {
  const c = summarise([{ status: 'linked' }, { status: 'linked' }, { status: 'review' }]);
  assert.equal(c.linked, 2);
  assert.equal(c.review, 1);
  assert.equal(c.blocked, 0);
});

// ---- editor discovery ------------------------------------------------------

import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { findEditors, parseFolderName } from '../bin/editors.js';

test('parseFolderName splits ID from version and platform suffix', () => {
  assert.deepEqual(parseFolderName('acme.toolkit-1.2.3'), { id: 'acme.toolkit', version: '1.2.3' });
  assert.deepEqual(parseFolderName('acme.tool-kit-0.9.1-linux-x64'), { id: 'acme.tool-kit', version: '0.9.1' });
  assert.equal(parseFolderName('.obsolete'), null);
});

test('findEditors reads extensions.json, falls back to folder names, skips missing editors', async () => {
  const home = await mkdtemp(join(tmpdir(), 'vsx-origin-'));
  await mkdir(join(home, '.cursor/extensions'), { recursive: true });
  await writeFile(join(home, '.cursor/extensions/extensions.json'), JSON.stringify([
    { identifier: { id: 'acme.toolkit' }, version: '1.2.3' },
    { identifier: { id: 'not an id' }, version: '1' },
  ]));
  await mkdir(join(home, '.vscode-oss/extensions/northwind.sql-tools-2.0.0'), { recursive: true });
  await mkdir(join(home, '.vscode/extensions'), { recursive: true });

  const found = await findEditors(home);
  const by = Object.fromEntries(found.map((e) => [e.editor, e.extensions]));
  assert.deepEqual(by.Cursor, [{ id: 'acme.toolkit', version: '1.2.3' }]);
  assert.deepEqual(by.VSCodium, [{ id: 'northwind.sql-tools', version: '2.0.0' }]);
  assert.deepEqual(by['VS Code'], []);
  assert.ok(!('Windsurf' in by));
});
