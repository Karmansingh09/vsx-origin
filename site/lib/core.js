// The checking engine. Runs unchanged in a browser and in Node 18+.
//
// For one extension ID it gathers public facts from the Open VSX registry and
// from GitHub, and answers a narrow question: is there a visible link between
// the account that uploaded the listing and the source repository the listing
// claims? It reads listing metadata only. It never downloads or inspects an
// extension package and says nothing about what an extension does.

import {
  sameHandle, lookalike, parseRepo, githubIdFromAvatar, approxAccountCreated, daysBetween,
} from './sig.js';

export const OPENVSX = 'https://open-vsx.org';
export const GITHUB_API = 'https://api.github.com';
export const GITHUB_RAW = 'https://raw.githubusercontent.com';
export const BLOCKLIST_SOURCE =
  'https://raw.githubusercontent.com/EclipseFdn/publish-extensions/master/extension-control/extensions.json';

/** Account that the registry itself uses to republish extensions. */
const REGISTRY_BOT = 'open-vsx';
/** An uploader account this many days old (or less) at publish time counts as new. */
const NEW_ACCOUNT_DAYS = 45;

export const STATUS = {
  blocked: { rank: 0, label: 'On the registry blocklist' },
  review: { rank: 1, label: 'No link found, with further signals' },
  nolink: { rank: 2, label: 'No link found' },
  unknown: { rank: 3, label: 'Could not be assessed' },
  unlisted: { rank: 4, label: 'Not on Open VSX' },
  linked: { rank: 5, label: 'Uploader linked to source' },
  verified: { rank: 6, label: 'Verified namespace' },
};

// ---------------------------------------------------------------- input ----

const ID_RE = /^([A-Za-z0-9][A-Za-z0-9-]*)\.([A-Za-z0-9][A-Za-z0-9._-]*?)(?:@([0-9][A-Za-z0-9.+-]*))?$/;

/**
 * Parse pasted text (the output of `--list-extensions`, with or without
 * `--show-versions`) into extension entries. Unrecognised tokens are returned
 * in `skipped` so the caller can show them.
 */
export function parseList(text, { max = 400 } = {}) {
  const entries = [];
  const skipped = [];
  const seen = new Set();
  for (const rawLine of String(text ?? '').split(/\r?\n/)) {
    const line = rawLine.replace(/#.*$/, '').trim();
    if (!line) continue;
    for (const token of line.split(/[\s,;]+/)) {
      if (!token) continue;
      const m = ID_RE.exec(token);
      if (!m) { skipped.push(token); continue; }
      const id = `${m[1]}.${m[2]}`;
      const key = id.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      entries.push({ id, namespace: m[1], name: m[2], version: m[3] ?? null });
    }
  }
  return { entries: entries.slice(0, max), skipped, truncated: Math.max(0, entries.length - max) };
}

// ------------------------------------------------------------ blocklist ----

/**
 * Index the dated blocklist (site/data/blocklist.json).
 * get(id) -> { added, removed } | null ; siblings(ns, name) -> ids on the
 * blocklist that share the extension name under another namespace.
 */
export function makeBlocklist(data) {
  const entries = data?.entries ?? {};
  const byName = new Map();
  for (const [id, e] of Object.entries(entries)) {
    if (e.removed) continue;
    const dot = id.indexOf('.');
    if (dot < 0) continue;
    const name = id.slice(dot + 1);
    if (!byName.has(name)) byName.set(name, []);
    byName.get(name).push({ id, added: e.added ?? null });
  }
  return {
    updated: data?.updated ?? null,
    size: [...Object.values(entries)].filter((e) => !e.removed).length,
    get(id) {
      const e = entries[String(id).toLowerCase()];
      return e ?? null;
    },
    siblings(namespace, name) {
      const self = `${namespace}.${name}`.toLowerCase();
      return (byName.get(String(name).toLowerCase()) ?? []).filter((s) => s.id !== self);
    },
  };
}

// ----------------------------------------------------------------- http ----

class GitHubLimit extends Error {
  constructor(reset) { super('GitHub rate limit reached'); this.reset = reset; }
}

function makeHttp(ctx) {
  const doFetch = ctx.fetch ?? globalThis.fetch;
  if (!ctx.github) ctx.github = { remaining: null, reset: null, limited: false, calls: 0 };

  async function json(url, init) {
    const res = await doFetch(url, init);
    let body = null;
    if (res.status !== 204) {
      try { body = await res.json(); } catch { body = null; }
    }
    return { status: res.status, ok: res.ok, body, headers: res.headers };
  }

  return {
    registry: (path) => json(`${OPENVSX}/api/${path}`, { headers: { Accept: 'application/json' } }),

    async github(path) {
      const gh = ctx.github;
      if (gh.limited) throw new GitHubLimit(gh.reset);
      const headers = { Accept: 'application/vnd.github+json' };
      if (ctx.githubToken) headers.Authorization = `Bearer ${ctx.githubToken}`;
      const r = await json(`${GITHUB_API}/${path}`, { headers });
      gh.calls += 1;
      const remaining = r.headers?.get?.('x-ratelimit-remaining');
      const reset = r.headers?.get?.('x-ratelimit-reset');
      if (remaining != null) gh.remaining = Number(remaining);
      if (reset != null) gh.reset = Number(reset) * 1000;
      if ((r.status === 403 || r.status === 429) && (gh.remaining === 0 || /rate limit/i.test(r.body?.message ?? ''))) {
        gh.limited = true;
        throw new GitHubLimit(gh.reset);
      }
      return r;
    },

    /** Raw file from a public GitHub repository. Does not count against the API limit. */
    async rawJson(owner, repo, file) {
      try {
        return await json(`${GITHUB_RAW}/${owner}/${repo}/HEAD/${file}`);
      } catch {
        return { status: 0, ok: false, body: null };
      }
    },
  };
}

// ---------------------------------------------------------------- check ----

const fmtDate = (iso) => (iso ? String(iso).slice(0, 10) : null);
const versionCount = (d) =>
  Object.keys(d.allVersions ?? {}).filter((v) => !['latest', 'pre-release'].includes(v)).length;

/**
 * Check one extension.
 * ctx: { fetch?, githubToken?, blocklist?, github? (shared rate-limit state) }
 * onStep(stepName) is called as each stage starts: 'blocklist', 'registry',
 * 'source', 'signals', 'done'.
 */
export async function checkExtension(entry, ctx = {}, onStep = () => {}) {
  const http = makeHttp(ctx);
  const result = {
    id: entry.id,
    namespace: entry.namespace,
    name: entry.name,
    installedVersion: entry.version ?? null,
    status: 'unknown',
    summary: '',
    facts: [],
    signals: [],
    notes: [],
    trace: {
      namespace: { label: entry.namespace, verified: null },
      uploader: { label: null, href: null },
      source: { label: null, href: null },
      link: 'unknown', // 'yes' | 'no' | 'unknown'
      reason: null,
    },
    urls: { listing: `${OPENVSX}/extension/${entry.namespace}/${entry.name}` },
  };
  const fact = (key, label, value, tone = 'neutral', extra = {}) =>
    result.facts.push({ key, label, value, tone, ...extra });
  const finish = (status, summary) => {
    result.status = status;
    result.summary = summary;
    onStep('done');
    return result;
  };

  // 1. Registry blocklist -------------------------------------------------
  onStep('blocklist');
  const listed = ctx.blocklist?.get(entry.id) ?? null;
  const blocked = Boolean(listed && !listed.removed);
  if (blocked) {
    fact('blocklist', 'Registry blocklist',
      listed.added ? `Listed since ${fmtDate(listed.added)}` : 'Listed', 'bad',
      { href: BLOCKLIST_SOURCE });
  } else if (listed?.removed) {
    fact('blocklist', 'Registry blocklist',
      `Was listed ${fmtDate(listed.added) ?? ''}, taken off the list ${fmtDate(listed.removed)}`.replace('  ', ' '),
      'neutral', { href: BLOCKLIST_SOURCE });
  }

  // 2. Registry listing ---------------------------------------------------
  onStep('registry');
  let reg;
  try {
    reg = await http.registry(`${encodeURIComponent(entry.namespace)}/${encodeURIComponent(entry.name)}`);
  } catch (err) {
    result.notes.push(`Open VSX could not be reached (${err.message}).`);
    return finish(blocked ? 'blocked' : 'unknown',
      blocked ? 'This ID is on the Open VSX blocklist.' : 'Open VSX could not be reached, so nothing was checked.');
  }
  if (reg.status === 404) {
    if (blocked) return finish('blocked', 'This ID is on the Open VSX blocklist and is no longer served by the registry.');
    return finish('unlisted',
      'Open VSX has no listing with this ID. It may come from another marketplace, be built into the editor, or have been removed.');
  }
  if (!reg.ok || !reg.body) {
    result.notes.push(`Open VSX answered with status ${reg.status}.`);
    return finish(blocked ? 'blocked' : 'unknown',
      blocked ? 'This ID is on the Open VSX blocklist.' : 'Open VSX did not return this listing, so nothing was checked.');
  }

  const d = reg.body;
  const namespace = d.namespace ?? entry.namespace;
  const name = d.name ?? entry.name;
  result.id = `${namespace}.${name}`;
  result.displayName = d.displayName ?? null;
  result.urls.listing = `${OPENVSX}/extension/${namespace}/${name}`;

  const verified = d.verified === true;
  const uploader = d.publishedBy?.loginName ?? null;
  const provider = d.publishedBy?.provider ?? null;
  const versions = versionCount(d);
  const published = d.timestamp ?? null;
  const trusted = d.publishedWithTrustedPublishing === true;
  const repo = parseRepo(d.repository, d.homepage, d.bugs);
  const uploaderIsBot = sameHandle(uploader, REGISTRY_BOT);
  const uploaderOnGitHub = provider === 'github' && Boolean(uploader);

  result.trace.namespace = { label: namespace, verified };
  result.trace.uploader = {
    label: uploader ?? 'unknown',
    href: uploaderOnGitHub ? `https://github.com/${uploader}` : null,
  };
  result.trace.source = repo
    ? { label: `${repo.owner}/${repo.repo}`, href: `https://${repo.host}/${repo.owner}/${repo.repo}` }
    : { label: null, href: null };

  fact('namespace', 'Namespace', verified ? `${namespace} (verified by Open VSX)` : `${namespace} (not verified)`,
    verified ? 'good' : 'neutral');
  fact('uploader', 'Uploaded by',
    uploader ? (sameHandle(uploader, namespace) ? `${uploader} (same as the namespace)` : uploader) : 'not stated',
    'neutral', { href: result.trace.uploader.href });
  if (trusted) fact('trusted', 'Trusted publishing', 'Latest version was published from the project\'s own build pipeline', 'good');
  fact('versions', 'Versions on Open VSX',
    versions === 1 ? '1 (single upload)' : versions >= 100 ? '100 or more' : String(versions), 'neutral');
  if (d.version) {
    const behind = result.installedVersion && result.installedVersion !== d.version;
    fact('latest', 'Latest version',
      `${d.version}${published ? `, published ${fmtDate(published)}` : ''}${behind ? ` (you have ${result.installedVersion})` : ''}`);
  }
  if (Number.isFinite(d.downloadCount)) {
    fact('downloads', 'Downloads shown',
      `${d.downloadCount.toLocaleString('en-US')}${Number.isFinite(d.reviewCount) ? `, ${d.reviewCount} review${d.reviewCount === 1 ? '' : 's'}` : ''}`);
  }
  fact('source', 'Claimed source', repo ? `${repo.owner}/${repo.repo}` : 'none stated',
    'neutral', { href: result.trace.source.href });
  if (d.deprecated) fact('deprecated', 'Deprecated', 'Marked deprecated on Open VSX', 'warn');

  // 3. Link between uploader and claimed source ----------------------------
  onStep('source');
  const setLink = (link, reason) => { result.trace.link = link; result.trace.reason = reason; };
  let upstream = null; // { publisher, name } from the repository's package.json
  let limited = false;

  if (trusted) {
    setLink('yes', 'Published through trusted publishing, which ties the upload to the project\'s own repository.');
  } else if (uploaderIsBot) {
    setLink('yes', 'Republished by Open VSX\'s own publishing service, not by an individual account.');
  } else if (!repo) {
    setLink('unknown', 'The listing names no source repository, so there is nothing to compare the uploader with.');
  } else if (sameHandle(repo.owner, namespace)) {
    setLink('yes', 'The claimed repository belongs to an account with the same name as the namespace.');
  } else if (sameHandle(repo.owner, uploader)) {
    setLink('yes', 'The claimed repository belongs to the uploading account.');
  } else if (repo.host !== 'github.com') {
    setLink('unknown', `The claimed repository is on ${repo.host}, which this tool does not query.`);
  } else if (!uploaderOnGitHub) {
    setLink('unknown', 'The uploading account is not a GitHub account, so it cannot be compared with the repository.');
  } else if (verified) {
    // Namespace ownership is verified by the registry; do not spend GitHub requests.
    setLink('unknown', 'The claimed repository belongs to a different account. Not examined further because the namespace is verified.');
  } else {
    // Unverified namespace, repository owned by neither the namespace nor the uploader.
    const pkg = await http.rawJson(repo.owner, repo.repo, 'package.json');
    if (pkg.ok && pkg.body && typeof pkg.body === 'object') {
      upstream = { publisher: pkg.body.publisher ?? null, name: pkg.body.name ?? null };
    }
    try {
      const commits = await http.github(
        `repos/${repo.owner}/${repo.repo}/commits?author=${encodeURIComponent(uploader)}&per_page=1`);
      if (commits.status === 200 && Array.isArray(commits.body)) {
        if (commits.body.length > 0) {
          setLink('yes', 'The uploading account has commits in the claimed repository. A single small commit is enough to pass this test.');
        } else {
          setLink('no', 'The uploading account has no commits in the claimed repository and does not own it.');
        }
      } else if (commits.status === 404 || commits.status === 451) {
        setLink('unknown', 'The claimed repository is not publicly reachable.');
      } else if (commits.status === 409) {
        setLink('unknown', 'The claimed repository is empty.');
      } else {
        setLink('unknown', `GitHub answered with status ${commits.status} for the claimed repository.`);
      }
    } catch (err) {
      if (!(err instanceof GitHubLimit)) throw err;
      limited = true;
      setLink('unknown', 'GitHub\'s request limit was reached before the repository could be compared.');
    }
  }

  if (upstream?.publisher) {
    const same = sameHandle(upstream.publisher, namespace);
    fact('declared', 'Publisher named in the source',
      same ? `${upstream.publisher} (matches the namespace)` : upstream.publisher,
      'neutral');
  }
  fact('link', 'Uploader and source', result.trace.reason,
    result.trace.link === 'yes' ? 'good' : result.trace.link === 'no' ? 'warn' : 'neutral');

  if (verified) {
    return finish('verified', 'Open VSX has verified who owns this namespace.');
  }
  if (result.trace.link === 'yes') {
    return finish('linked', 'The namespace is not verified, but the uploader is visibly connected to the claimed source.');
  }
  if (result.trace.link === 'unknown') {
    if (limited) {
      result.notes.push(limitNote(ctx));
      result.limited = true;
    }
    return finish('unknown', result.trace.reason);
  }

  // 4. No link found: gather further facts ---------------------------------
  onStep('signals');
  const signals = [];

  if (versions === 1) signals.push({ key: 'single', weight: 'context', text: 'Only one version has ever been uploaded.' });
  if (uploader && !sameHandle(uploader, namespace)) {
    signals.push({ key: 'persona', weight: 'context', text: `The namespace (${namespace}) is not the uploader's account name (${uploader}).` });
  }

  // Namespace resembles the real owner or declared publisher without matching it.
  for (const ref of [upstream?.publisher, repo.owner]) {
    if (!ref) continue;
    const alike = lookalike(namespace, ref);
    if (alike) {
      const text = alike.kind === 'edit'
        ? `The namespace "${namespace}" is ${alike.distance} character${alike.distance === 1 ? '' : 's'} away from "${ref}".`
        : `The namespace "${namespace}" reads as "${ref}" with ${alike.extra} extra letter${alike.extra === 1 ? '' : 's'}.`;
      signals.push({ key: 'lookalike', weight: 'strong', text });
      fact('lookalike', 'Namespace resemblance', `"${namespace}" closely resembles "${ref}"`, 'warn');
      break;
    }
  }

  // Same extension name already on the blocklist under another namespace.
  const siblings = ctx.blocklist?.siblings(namespace, name) ?? [];
  if (siblings.length) {
    const shown = siblings.slice(0, 3).map((s) => `${s.id}${s.added ? ` (${fmtDate(s.added)})` : ''}`).join(', ');
    signals.push({ key: 'sibling', weight: 'strong', text: `An extension with the same name is on the blocklist under another namespace: ${shown}.` });
    fact('sibling', 'Blocklisted namesake', shown + (siblings.length > 3 ? `, and ${siblings.length - 3} more` : ''), 'warn',
      { href: BLOCKLIST_SOURCE });
  }

  // Age of the uploading account when the listing was published.
  let created = null;
  let approximate = false;
  let accountGone = false;
  try {
    const user = await http.github(`users/${encodeURIComponent(uploader)}`);
    if (user.status === 200 && user.body?.created_at) created = user.body.created_at;
    else if (user.status === 404) accountGone = true;
  } catch (err) {
    if (!(err instanceof GitHubLimit)) throw err;
    limited = true;
  }
  if (!created) {
    const est = approxAccountCreated(githubIdFromAvatar(d.publishedBy?.avatarUrl));
    if (est?.date) { created = est.date; approximate = true; }
  }
  if (accountGone) {
    signals.push({ key: 'gone', weight: 'context', text: 'The uploading account no longer exists on GitHub.' });
    fact('account', 'Uploading account', 'No longer exists on GitHub', 'warn');
  }
  if (created && published) {
    const age = daysBetween(created, published);
    const when = `${approximate ? 'about ' : ''}${fmtDate(created)}`;
    if (age != null && age >= 0 && age <= NEW_ACCOUNT_DAYS && versions === 1) {
      signals.push({ key: 'new', weight: 'strong', text: `The uploading account was created ${when}, ${age} day${age === 1 ? '' : 's'} before this upload.` });
      fact('account-age', 'Account age at upload', `${age} day${age === 1 ? '' : 's'} (created ${when})`, 'warn');
    } else if (!accountGone) {
      fact('account-age', 'Uploading account created', when, 'neutral');
    }
  }

  // Is the same extension name published under the real owner's name?
  const tried = new Set([namespace.toLowerCase()]);
  for (const ref of [upstream?.publisher, repo.owner]) {
    if (!ref || tried.has(ref.toLowerCase()) || !/^[A-Za-z0-9][A-Za-z0-9-]*$/.test(ref)) continue;
    tried.add(ref.toLowerCase());
    try {
      const other = await http.registry(`${encodeURIComponent(ref)}/${encodeURIComponent(name)}`);
      if (other.status === 200 && other.body?.name) {
        const v = other.body.verified ? 'verified' : 'not verified';
        fact('original', 'Same name elsewhere', `${ref}.${name} also exists on Open VSX (${v})`, 'neutral',
          { href: `${OPENVSX}/extension/${ref}/${name}` });
        signals.push({ key: 'original', weight: 'context', text: `${ref}.${name} is also listed on Open VSX (${v}).` });
        break;
      }
    } catch { /* not essential */ }
  }

  if (limited) {
    result.notes.push(limitNote(ctx));
    result.limited = true;
  }
  result.signals = signals;
  const strong = signals.filter((s) => s.weight === 'strong').length;
  if (strong > 0) {
    return finish('review',
      'No link was found between the uploader and the claimed source, and other details of the listing are unusual. This is not a statement about what the extension does.');
  }
  return finish('nolink',
    'No link was found between the uploader and the claimed source. This is common for community republishes and forks.');
}

function limitNote(ctx) {
  const reset = ctx.github?.reset ? new Date(ctx.github.reset).toISOString().slice(11, 16) + ' UTC' : 'within the hour';
  return ctx.githubToken
    ? `GitHub's request limit was reached; it resets at ${reset}.`
    : `GitHub allows 60 anonymous requests an hour and that limit was reached (resets at ${reset}). A GitHub token raises it to 5,000.`;
}

/**
 * Check many extensions with a small worker pool. Open VSX asks clients to
 * stay under 3 requests a second, so concurrency is kept low and each worker
 * pauses briefly between extensions.
 */
export async function checkAll(entries, ctx = {}, { concurrency = 2, pauseMs = 250, onStart, onStep, onResult } = {}) {
  const results = new Array(entries.length);
  let next = 0;
  async function worker() {
    for (;;) {
      const i = next++;
      if (i >= entries.length) return;
      onStart?.(entries[i], i);
      try {
        results[i] = await checkExtension(entries[i], ctx, (step) => onStep?.(entries[i], i, step));
      } catch (err) {
        results[i] = {
          ...entries[i], installedVersion: entries[i].version ?? null, status: 'unknown',
          summary: `The check failed: ${err.message}`, facts: [], signals: [], notes: [],
          trace: { namespace: { label: entries[i].namespace, verified: null }, uploader: { label: null }, source: { label: null }, link: 'unknown', reason: null },
          urls: { listing: `${OPENVSX}/extension/${entries[i].namespace}/${entries[i].name}` },
        };
      }
      onResult?.(results[i], i);
      if (pauseMs) await new Promise((r) => setTimeout(r, pauseMs));
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, entries.length) }, worker));
  return results;
}

/** Counts per status, in display order. */
export function summarise(results) {
  const counts = Object.fromEntries(Object.keys(STATUS).map((k) => [k, 0]));
  for (const r of results) if (r) counts[r.status] = (counts[r.status] ?? 0) + 1;
  return counts;
}
