// Is this game already somewhere else? A ship's Code URL is looked up in two places, both
// only read:
//
// - the unified YSWS database, with its own read-only token
//   (AIRTABLE_UNIFIED_TOKEN); rows filed under Cupid alone are left out,
//   since the next check covers those;
// - Cupid's own Airtable, leaving out the game's own records (one per
//   approved ship).
//
// Rows are fetched by a substring of the URL's canonical form and kept only
// when their canonical form is the same, so a scheme, "www.", case, a
// trailing slash, ".git" or a branch view can't dodge the check.
//
// A match holds the ship for the admins (src/ships.js). A source that
// doesn't answer is an error, never "no match": approving waits for it.

const MAX_PAGES = 5;
const TIMEOUT_MS = 20_000;
// The field's name has an en dash, not a hyphen.
const PROGRAM_FIELD = 'YSWS–Name';

/** Hosts where /owner/repo is the project and the rest of the path is a view of it. */
const CODE_HOSTS = new Set(['github.com', 'gitlab.com', 'codeberg.org', 'bitbucket.org', 'gitea.com', 'git.sr.ht', 'sr.ht']);

/**
 * One form for a project's URL, "host/path" with no scheme
 * (github.com/owner/repo). The host loses "www." and is lowercased; on
 * code hosts the path is lowercased and cut to the repository, elsewhere it
 * keeps its case. Null for anything that isn't a web address.
 */
export function canonicalUrl(raw) {
  let s = String(raw ?? '').trim();
  if (!s) return null;
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) s = `https://${s.replace(/^\/+/, '')}`;
  let u;
  try {
    u = new URL(s);
  } catch {
    return null;
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
  const host = u.hostname.toLowerCase().replace(/\.$/, '').replace(/^www\./, '');
  if (!host) return null;
  const port = u.port && !((u.protocol === 'http:' && u.port === '80') || (u.protocol === 'https:' && u.port === '443')) ? `:${u.port}` : '';
  let segments = u.pathname.split('/').filter(Boolean);
  if (CODE_HOSTS.has(host)) {
    segments = segments.map((p) => p.toLowerCase());
    // GitLab nests groups (group/sub/repo) and starts its views with "/-/".
    const dash = segments.indexOf('-');
    segments = host === 'gitlab.com' ? (dash >= 0 ? segments.slice(0, dash) : segments) : segments.slice(0, 2);
  }
  const path = segments.join('/').replace(/\.git$/i, '').replace(/\/+$/, '');
  return `${host}${port}${path ? `/${path}` : ''}`;
}

/** The canonical form in lowercase, to search with; null when it can't go in an Airtable string. */
export function canonicalUrlSearchKey(raw) {
  const key = canonicalUrl(raw)?.toLowerCase() ?? null;
  return key && !/["\\]/.test(key) ? key : null;
}

/**
 * A value as a double-quoted Airtable string, or null when it holds
 * anything that could end the string early (quotes, backslashes, control
 * characters). Every value in a formula goes through here: refusing is
 * safer than escaping, since Airtable doesn't document its escapes.
 */
export function airtableString(value) {
  return /["\\\u0000-\u001f\u007f]/.test(value) ? null : `"${value}"`;
}

/**
 * A formula for the rows whose field might be this URL: the canonical form,
 * right after a "/" or a ".", in the field lowercased with its repeated
 * slashes collapsed. It fetches more than it needs; callers keep only the
 * rows whose canonical form is the same.
 */
export function urlClause(field, raw) {
  const key = canonicalUrlSearchKey(raw);
  const afterSlash = key && airtableString(`/${key}`);
  const afterDot = key && airtableString(`.${key}`);
  if (!afterSlash || !afterDot) return null;
  const haystack = `REGEX_REPLACE("/"&LOWER({${field}}&""),"/+","/")`;
  return `OR(FIND(${afterSlash},${haystack}),FIND(${afterDot},${haystack}))`;
}

/** Names in a list field, whatever shape Airtable gives them. */
function names(value) {
  const list = Array.isArray(value) ? value : value == null ? [] : [value];
  return list
    .map((x) => (typeof x === 'string' ? x : x && typeof x === 'object' ? String(x.name ?? x.Name ?? '') : ''))
    .map((s) => s.trim())
    .filter(Boolean);
}

async function listRecords(source, formula, fields) {
  const out = [];
  let offset = '';
  for (let page = 0; page < MAX_PAGES; page++) {
    const params = new URLSearchParams({ filterByFormula: formula, pageSize: '100' });
    for (const f of fields) params.append('fields[]', f);
    if (offset) params.set('offset', offset);
    let res;
    try {
      res = await fetch(`${source.url}/v0/${encodeURIComponent(source.baseId)}/${encodeURIComponent(source.table)}?${params}`, {
        headers: { Authorization: `Bearer ${source.token}`, Accept: 'application/json' },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (e) {
      throw new Error(e?.name === 'TimeoutError' ? `no answer in ${TIMEOUT_MS / 1000} s` : 'couldn’t reach Airtable');
    }
    if (!res.ok) throw new Error(`Airtable returned error ${res.status}`);
    const data = await res.json().catch(() => null);
    if (!data || !Array.isArray(data.records)) throw new Error('Airtable’s answer wasn’t a list of records');
    out.push(...data.records);
    offset = typeof data.offset === 'string' ? data.offset : '';
    if (!offset) break;
  }
  return out;
}

const text = (v) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, 300) : null);

/** Rows of other programs in the unified database with this Code URL. */
async function unifiedMatches(config, repo, codeUrl) {
  const u = config.unified;
  const clause = urlClause('Code URL', codeUrl);
  if (!clause) return [];
  const own = u.program.toLowerCase();
  const rows = await listRecords(u, clause, [PROGRAM_FIELD, 'Code URL', 'Playable URL', 'Approved At']);
  return rows
    .filter((r) => typeof r?.id === 'string' && canonicalUrl(r.fields?.['Code URL']) === repo)
    .map((r) => ({
      source: 'unified',
      id: r.id,
      programs: names(r.fields[PROGRAM_FIELD]),
      codeUrl: text(r.fields['Code URL']),
      playableUrl: text(r.fields['Playable URL']),
      approvedAt: text(r.fields['Approved At']),
    }))
    .filter((r) => !(r.programs.length && r.programs.every((p) => p.toLowerCase() === own)));
}

/** Records of other games in Cupid's own Airtable with this Code URL. */
async function cupidMatches(config, repo, codeUrl, { gameId, recordIds }) {
  const clause = urlClause('Code URL', codeUrl);
  if (!clause) return [];
  const ownPage = canonicalUrl(`${config.publicOrigin}/play/${gameId}`);
  const rows = await listRecords(config.airtable, clause, ['Code URL', 'Playable URL']);
  return rows
    .filter((r) => typeof r?.id === 'string' && !recordIds.includes(r.id) && canonicalUrl(r.fields?.['Code URL']) === repo)
    .filter((r) => canonicalUrl(r.fields?.['Playable URL']) !== ownPage)
    .map((r) => ({
      source: 'cupid',
      id: r.id,
      programs: ['Cupid'],
      codeUrl: text(r.fields['Code URL']),
      playableUrl: text(r.fields['Playable URL']),
      approvedAt: text(r.createdTime),
    }));
}

/**
 * Looks for a game's Code URL in both databases. Returns {status, matches,
 * errors}: status is 'match', 'error' (a source didn't answer and nothing
 * matched), 'ok', or 'off' (neither database is set up).
 */
export async function findDuplicates(config, { codeUrl, gameId, recordIds = [] }) {
  const sources = [];
  if (config.unified) sources.push(['Unified YSWS', (repo) => unifiedMatches(config, repo, codeUrl)]);
  if (config.airtable) sources.push(['Cupid', (repo) => cupidMatches(config, repo, codeUrl, { gameId, recordIds })]);
  if (!sources.length) return { status: 'off', matches: [], errors: [] };
  const repo = canonicalUrl(codeUrl);
  if (!repo) return { status: 'ok', matches: [], errors: [] };
  const results = await Promise.allSettled(sources.map(([, find]) => find(repo)));
  const matches = [];
  const errors = [];
  results.forEach((r, i) => {
    if (r.status === 'fulfilled') matches.push(...r.value);
    else errors.push(`${sources[i][0]}: ${String(r.reason?.message || r.reason).slice(0, 120)}`);
  });
  return { status: matches.length ? 'match' : errors.length ? 'error' : 'ok', matches, errors };
}

// ---------------------------------------------------------------------------
// A maker's approved projects in the unified YSWS database, for reviewers:
// the rows whose Email is theirs, in every program, Cupid's included. Rows
// with the same Code URL are one project (each approved update is a row),
// and the game under review is left out. Kept a few minutes per maker.

const PAST_TTL_MS = 10 * 60_000;
const PAST_KEEP = 500;
const pastRows = new Map(); // maker → {at, rows}

/**
 * {status, count, programs: [{name, count}], since, truncated}: status is
 * 'ok', 'off' (no unified token) or 'unknown' (no usable email). getEmail is
 * only called when the maker's rows aren't kept already. Throws when
 * Airtable doesn't answer.
 */
export async function approvedProjects(config, { maker, getEmail, codeUrl }) {
  if (!config.unified) return { status: 'off' };
  let kept = pastRows.get(maker);
  if (!kept || Date.now() - kept.at > PAST_TTL_MS) {
    const email = String((await getEmail()) ?? '').trim().toLowerCase();
    const quoted = email.includes('@') ? airtableString(email) : null;
    if (!quoted) return { status: 'unknown' };
    const rows = await listRecords(config.unified, `LOWER(TRIM({Email}&""))=${quoted}`, [PROGRAM_FIELD, 'Code URL', 'Approved At']);
    kept = { at: Date.now(), rows: rows.filter((r) => typeof r?.id === 'string') };
    pastRows.delete(maker);
    if (pastRows.size >= PAST_KEEP) pastRows.delete(pastRows.keys().next().value);
    pastRows.set(maker, kept);
  }
  const own = canonicalUrl(codeUrl);
  const projects = new Map(); // project → programs
  let since = null;
  for (const r of kept.rows) {
    const repo = canonicalUrl(r.fields?.['Code URL']);
    if (own && repo === own) continue;
    const key = repo || r.id;
    const programs = projects.get(key) || new Set();
    for (const p of names(r.fields?.[PROGRAM_FIELD])) programs.add(p);
    projects.set(key, programs);
    const at = text(r.fields?.['Approved At']);
    if (at && (!since || at < since)) since = at;
  }
  const counts = new Map();
  for (const programs of projects.values()) {
    for (const p of programs.size ? programs : ['Unknown program']) counts.set(p, (counts.get(p) || 0) + 1);
  }
  return {
    status: 'ok',
    count: projects.size,
    programs: [...counts].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name)),
    since,
    truncated: kept.rows.length >= MAX_PAGES * 100,
  };
}

/** Where a match is, in words, for notes: "Boba Drops in the unified YSWS database (approved 2025-03-01)". */
export function describeMatch(m) {
  if (m.source === 'cupid') return `another Cupid game in Cupid’s Airtable${m.playableUrl ? ` (${m.playableUrl})` : ''}`;
  const programs = m.programs.length ? m.programs.join(', ') : 'an unnamed program';
  return `${programs} in the unified YSWS database${m.approvedAt ? ` (approved ${m.approvedAt.slice(0, 10)})` : ''}`;
}
