// Small, dependency-free helpers: handle comparison, repository URL parsing,
// and a rough GitHub account-age estimate. Used by the browser and the CLI.

/** Lower-case and strip everything that is not a letter or digit. */
export function norm(s) {
  return String(s ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
}

/** Optimal string alignment distance (edits + adjacent swaps), capped. */
export function osa(a, b, cap = 3) {
  if (a === b) return 0;
  if (Math.abs(a.length - b.length) >= cap) return cap;
  let prev2 = null;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let v = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        v = Math.min(v, prev2[j - 2] + 1);
      }
      cur.push(v);
    }
    prev2 = prev;
    prev = cur;
  }
  return Math.min(prev[b.length], cap);
}

/** Longest common subsequence length. */
export function lcs(a, b) {
  let prev = new Array(b.length + 1).fill(0);
  for (const ca of a) {
    const cur = [0];
    for (let j = 1; j <= b.length; j++) {
      cur.push(ca === b[j - 1] ? prev[j - 1] + 1 : Math.max(prev[j], cur[j - 1]));
    }
    prev = cur;
  }
  return prev[b.length];
}

/**
 * Do two handles look alike without being the same?
 * Returns null when they are equal, empty or unrelated, otherwise a short
 * description of how they differ.
 */
export function lookalike(a, b) {
  const na = norm(a);
  const nb = norm(b);
  if (!na || !nb || na === nb) return null;
  const shorter = Math.min(na.length, nb.length);
  const longer = Math.max(na.length, nb.length);

  if (shorter >= 5) {
    const d = osa(na, nb);
    if (d === 1) return { kind: 'edit', distance: 1 };
    if (d === 2 && shorter >= 9) return { kind: 'edit', distance: 2 };
  }
  // One handle is the other with a few letters inserted.
  if (shorter >= 3 && longer - shorter <= 5) {
    const common = lcs(na, nb);
    if (common / shorter >= 0.85 && common / longer >= 0.4) {
      return { kind: 'inserted', extra: longer - common };
    }
  }
  return null;
}

/** Same handle once case and punctuation are ignored. */
export function sameHandle(a, b) {
  const na = norm(a);
  return na !== '' && na === norm(b);
}

const HOSTS = /(github\.com|gitlab\.com|bitbucket\.org|codeberg\.org)[/:]+([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)/;

/** { host, owner, repo } from a repository URL, or null. */
export function parseRepo(...urls) {
  for (const u of urls) {
    if (!u) continue;
    const m = HOSTS.exec(String(u));
    if (m) return { host: m[1], owner: m[2], repo: m[3].replace(/\.git$/, '') };
  }
  return null;
}

/** GitHub numeric user id from an avatar URL (…/u/12345?v=4). */
export function githubIdFromAvatar(avatarUrl) {
  const m = /\/u\/(\d+)/.exec(String(avatarUrl ?? ''));
  return m ? Number(m[1]) : null;
}

// GitHub user ids are handed out in order, so an id gives a rough creation
// date. Calibration points: [id, ISO date of an account with about that id].
const ID_CALIBRATION = [
  [100000000, '2022-02-18'],
  [150000000, '2023-11-06'],
  [180000000, '2024-08-31'],
  [200000001, '2025-02-19'],
  [220000000, '2025-07-09'],
  [240000000, '2025-10-24'],
  [255000000, '2026-01-14'],
  [270000000, '2026-03-21'],
  [285000000, '2026-05-15'],
  [297589712, '2026-06-28'],
  [310000000, '2026-07-28'],
  [325000000, '2026-09-04'],
];

/**
 * Rough creation date for a GitHub user id, by linear interpolation between
 * calibration points. Returns { date, approximate: true } or null when the id
 * is outside the calibrated range (older than 2022 or beyond the last point).
 */
export function approxAccountCreated(id) {
  if (!Number.isFinite(id)) return null;
  const first = ID_CALIBRATION[0];
  const last = ID_CALIBRATION[ID_CALIBRATION.length - 1];
  if (id < first[0]) return { before: first[1], approximate: true };
  if (id >= last[0]) return { after: last[1], approximate: true };
  for (let i = 0; i < ID_CALIBRATION.length - 1; i++) {
    const [id0, d0] = ID_CALIBRATION[i];
    const [id1, d1] = ID_CALIBRATION[i + 1];
    if (id >= id0 && id < id1) {
      const t0 = Date.parse(d0);
      const t1 = Date.parse(d1);
      const t = t0 + ((id - id0) / (id1 - id0)) * (t1 - t0);
      return { date: new Date(t).toISOString().slice(0, 10), approximate: true };
    }
  }
  return null;
}

/** Whole days between two ISO dates (b - a), or null. */
export function daysBetween(a, b) {
  const ta = Date.parse(a);
  const tb = Date.parse(b);
  if (Number.isNaN(ta) || Number.isNaN(tb)) return null;
  return Math.round((tb - ta) / 86400000);
}
