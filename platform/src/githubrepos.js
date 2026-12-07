// "Connect GitHub": each game gets its own public repository on its owner's
// GitHub account, which the site makes and keeps up to date, like Sprig and
// Soap do. On when GITHUB_CLIENT_ID and GITHUB_CLIENT_SECRET are set:
// register a GitHub OAuth App with the callback URL
// <PUBLIC_URL>/auth/github/callback.
//
// Connecting: /auth/github (signed in on the site) sends the browser to
// GitHub with the public_repo scope (state and PKCE), which sends it back to
// /auth/github/callback; the server swaps the code for a token and asks
// GitHub who it is. Kept: the GitHub user id, login and the token, sealed
// (seal.js). The token is never logged or sent to browsers.
//
// Pushing: a game whose version is newer than the one last pushed waits
// for the worker, which (one game at a time):
//   1. finds the game's repository by its id (so renaming it on GitHub is
//      fine), or makes one: cupid-<title>, public, with a first commit;
//   2. reads the branch's tree, and uploads only the files whose contents
//      changed (git's blob hashes are compared here);
//   3. makes a tree of the game's files (plus a README if the game has
//      none), so files removed in the editor go too, and commits it on top
//      of the branch as the person, then moves the branch.
// Nothing is committed when nothing changed. A game without a repository
// link gets the new repository's; ships then check it like any other.
// GitHub errors are kept on the game (the account page shows them) and
// tried again later, up to 8 times; a revoked token disconnects the account.

import { createHash, randomBytes } from 'node:crypto';
import { HttpError, cookie, json, readCookie, redirect } from './http.js';
import { db } from './db.js';
import { auth, requireUser } from './auth.js';
import { safeNext } from './hackclub.js';
import { seal, unseal } from './seal.js';
import { fileOf, readFile } from './storage.js';
import { inspectZip, readEntry } from './zip.js';
import { slug } from './games.js';
import { forgetRepo } from './github.js';

const FLOW_COOKIE = 'cupid_github_flow';
const FLOW_PATH = '/auth/github';
const TIMEOUT = 20_000;
const MAX_ATTEMPTS = 8;
const TICK_MS = 5_000;
const TEXT_EXT = /\.(lua|txt|md|json|csv|glsl|frag|vert|xml|toml|ini|cfg|conf)$/i;

const turnedOff = () => new HttpError(404, 'GitHub is turned off on this site.', { code: 'github-off' });
const encryptToken = (config, userId, token) => seal(config, 'github-token', userId, token);
const decryptToken = (config, userId, stored) => unseal(config, 'github-token', userId, stored);

class GitHubError extends Error {
  constructor(status, message, retryAfter = null) {
    super(message);
    this.status = status;
    this.retryAfter = retryAfter;
  }
}

// ---------------------------------------------------------------------------
// Connecting: /auth/github → GitHub → /auth/github/callback

function withParam(next, key, value) {
  const url = new URL(next, 'http://x');
  url.searchParams.set(key, value);
  return url.pathname + url.search;
}

const clearFlowCookie = (ctx) => cookie(ctx.config, FLOW_COOKIE, '', { maxAge: 0, path: FLOW_PATH });
const failed = (ctx, next, message) => redirect(withParam(next, 'error', message), 302, { 'Set-Cookie': clearFlowCookie(ctx) });

/** GET /auth/github?next=<path>: off to GitHub. Needs a session on the site. */
export function start(ctx) {
  const gh = ctx.config.githubApp;
  if (!gh) throw turnedOff();
  const next = safeNext(ctx.url.searchParams.get('next'), '/account');
  const a = auth(ctx);
  if (a?.via !== 'web') return redirect(`/signin?next=${encodeURIComponent(`/auth/github?next=${encodeURIComponent(next)}`)}`);
  const state = randomBytes(18).toString('base64url');
  const verifier = randomBytes(32).toString('base64url');
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  const flow = [state, verifier, String(a.user.id), Buffer.from(next).toString('base64url')].join('.');
  const p = new URLSearchParams({
    client_id: gh.clientId,
    redirect_uri: `${ctx.origin}/auth/github/callback`,
    scope: 'public_repo',
    state,
    code_challenge: challenge,
    code_challenge_method: 'S256',
    allow_signup: 'true',
  });
  return redirect(`${gh.url}/login/oauth/authorize?${p}`, 302, {
    'Set-Cookie': cookie(ctx.config, FLOW_COOKIE, flow, { maxAge: 600, path: FLOW_PATH }),
  });
}

/** GET /auth/github/callback?code=&state= */
export async function callback(ctx) {
  const { config } = ctx;
  const gh = config.githubApp;
  if (!gh) throw turnedOff();
  const [state, verifier, userId, nextB64] = (readCookie(ctx.request, FLOW_COOKIE) || '').split('.');
  const next = safeNext(Buffer.from(nextB64 || '', 'base64url').toString(), '/account');
  const params = ctx.url.searchParams;
  if (params.get('error')) return failed(ctx, next, 'Connecting GitHub was cancelled.');
  if (!state || params.get('state') !== state || !params.get('code')) {
    return failed(ctx, next, 'That attempt to connect GitHub expired, or it didn’t start on this site. Please try again.');
  }
  const a = auth(ctx);
  const user = a?.via === 'web' ? a.user : null;
  if (!user || String(user.id) !== userId) return failed(ctx, '/account', 'Sign in on this site first, then connect GitHub from your account page.');

  let token;
  let me;
  try {
    const r = await fetch(`${gh.url}/login/oauth/access_token`, {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json', 'User-Agent': 'cupid-ysws' },
      body: JSON.stringify({ client_id: gh.clientId, client_secret: gh.clientSecret, code: params.get('code'), redirect_uri: `${ctx.origin}/auth/github/callback`, code_verifier: verifier }),
      signal: AbortSignal.timeout(TIMEOUT),
    });
    const data = await r.json().catch(() => ({}));
    token = data.access_token;
    if (typeof token !== 'string' || !token) throw new Error(`the token endpoint answered ${r.status} ${data.error || ''}`);
    if (!String(data.scope || '').split(',').includes('public_repo')) {
      return failed(ctx, next, 'GitHub didn’t allow making repositories. Please connect again and allow it.');
    }
    me = await call(config, token, 'GET', '/user');
  } catch (e) {
    console.error('GitHub: connecting failed:', e.name === 'TimeoutError' ? 'timed out' : e.message);
    return failed(ctx, next, "We couldn't reach GitHub just now. Please try again.");
  }

  // A GitHub account is connected to one account here at a time.
  const now = Date.now();
  await db.tx(async () => {
    await db.run('UPDATE users SET github_id = NULL, github_login = NULL, github_token = NULL, github_connected_at = NULL WHERE github_id = $1 AND id <> $2', String(me.id), user.id);
    await db.run('UPDATE users SET github_id = $1, github_login = $2, github_token = $3, github_connected_at = $4, updated_at = $4 WHERE id = $5',
      String(me.id), String(me.login).slice(0, 100), encryptToken(config, user.id, token), now, user.id);
    // Their games are pushed now (and again after each publish).
    await db.run('UPDATE games SET github_attempts = 0, github_next_at = 0, github_error = NULL WHERE owner_id = $1', user.id);
  });
  return redirect(withParam(next, 'connected', 'github'), 302, { 'Set-Cookie': clearFlowCookie(ctx) });
}

/** Forgets the link and revokes the token at GitHub (the repositories stay). */
export async function forgetUser(config, user) {
  const token = user.github_token ? decryptToken(config, user.id, user.github_token) : null;
  await db.run('UPDATE users SET github_id = NULL, github_login = NULL, github_token = NULL, github_connected_at = NULL WHERE id = $1', user.id);
  if (token && config.githubApp) {
    const { clientId, clientSecret } = config.githubApp;
    await fetch(`${config.github.apiUrl}/applications/${clientId}/grant`, {
      method: 'DELETE',
      headers: { Authorization: `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString('base64')}`, Accept: 'application/vnd.github+json', 'User-Agent': 'cupid-ysws', 'Content-Type': 'application/json' },
      body: JSON.stringify({ access_token: token }),
      signal: AbortSignal.timeout(TIMEOUT),
    }).catch(() => {});
  }
}

/** DELETE /api/account/github: disconnects. The repositories stay on GitHub. */
export async function disconnect(ctx) {
  const user = requireUser(ctx, { editor: true });
  const was = Boolean(user.github_id);
  await forgetUser(ctx.config, user);
  return json({ ok: true, disconnected: was });
}

/** POST /api/games/<id>/github: try pushing the game again now (its owner). */
export async function retry(ctx, id) {
  const user = requireUser(ctx, { editor: true });
  const row = await db.get('UPDATE games SET github_attempts = 0, github_next_at = 0, github_error = NULL WHERE id = $1 AND owner_id = $2 RETURNING id', id, user.id);
  if (!row) throw new HttpError(404, "This game doesn't exist, or it was deleted.");
  return json({ ok: true });
}

/** What the account page shows about a game's repository. */
export function repoView(row) {
  if (!row.github_repo && !row.github_error) return null;
  return {
    url: row.github_repo ? `https://github.com/${row.github_repo}` : null,
    upToDate: row.github_pushed_version === row.version,
    error: row.github_error || null,
  };
}

// ---------------------------------------------------------------------------
// GitHub's API

async function call(config, token, method, path, body) {
  let r;
  try {
    r = await fetch(`${config.github.apiUrl}${path}`, {
      method,
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'User-Agent': 'cupid-ysws', 'X-GitHub-Api-Version': '2022-11-28', ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(TIMEOUT),
    });
  } catch (e) {
    throw new GitHubError(0, e.name === 'TimeoutError' ? 'GitHub took too long to answer' : 'GitHub couldn’t be reached');
  }
  const data = r.status === 204 ? null : await r.json().catch(() => null);
  if (r.ok) return data;
  const retryAfter = Number(r.headers.get('retry-after')) || (r.headers.get('x-ratelimit-remaining') === '0' ? Math.max(60, Number(r.headers.get('x-ratelimit-reset')) - Date.now() / 1000) : null);
  const detail = [data?.message, ...(Array.isArray(data?.errors) ? data.errors.map((x) => x?.message || x?.code) : [])].filter(Boolean).join(': ');
  throw new GitHubError(r.status, detail || `GitHub answered ${r.status}`, retryAfter);
}

/** The bytes as text, or null when they aren't UTF-8. */
function utf8(bytes) {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
}

/** Git's id for a file's contents. */
const blobSha = (bytes) => createHash('sha1').update(`blob ${bytes.length}\0`).update(bytes).digest('hex');

/**
 * The README for a game that has none of its own: its title, its cover (the
 * thumbnail on Cupid, linked to its page) and its description. cover is the
 * thumbnail's SHA-256 (or null): the link changes only when the picture
 * does, so a new version with the same picture doesn't change the README.
 */
export function readme(row, origin, cover = null) {
  const desc = (row.description || '').trim();
  const page = `${origin}/play/${row.id}`;
  const title = String(row.title).replace(/[[\]]/g, '');
  const pic = cover ? `[![${title}](${origin}/api/games/${row.id}/thumbnail.png?v=${cover.slice(0, 12)})](${page})\n\n` : '';
  return `# ${row.title}\n\n${pic}${desc ? `${desc}\n\n` : ''}**[Play it on Cupid](${page})**\n\n`
    + `Made with [Cupid](${origin}), a Hack Club program, in [LÖVE](https://love2d.org). `
    + 'Cupid updates this repository each time a devlog is posted from the game’s editor, so changes made here on GitHub are replaced by the next one. '
    + 'To write your own README, add a README.md to the game in the editor.\n';
}

/** Makes the game's repository: cupid-<title>, or with a number when that's taken. */
async function makeRepo(config, token, row, origin) {
  const base = `cupid-${slug(row.title)}`.slice(0, 90);
  for (const name of [base, `${base}-${row.id.slice(0, 6).toLowerCase()}`, `${base}-${randomBytes(3).toString('hex')}`]) {
    try {
      return await call(config, token, 'POST', '/user/repos', {
        name,
        description: `${row.title}, a LÖVE game made with Cupid`.slice(0, 350),
        homepage: `${origin}/play/${row.id}`,
        private: false,
        auto_init: true,
        has_wiki: false,
      });
    } catch (e) {
      if (!(e.status === 422 && /already exists/i.test(e.message))) throw e;
    }
  }
  throw new GitHubError(422, 'Every repository name we tried is taken on your GitHub account');
}

/** Pushes one game. Returns {pushed: true|false} or throws a GitHubError. */
export async function pushGame(config, gameId) {
  const row = await db.get(`SELECT g.*, u.github_token, u.github_id FROM games g JOIN users u ON u.id = g.owner_id
    WHERE g.id = $1 AND u.github_token IS NOT NULL`, gameId);
  if (!row) return { pushed: false };
  const token = decryptToken(config, row.owner_id, row.github_token);
  const origin = config.publicOrigin;

  let repo = row.github_repo_id ? await call(config, token, 'GET', `/repositories/${row.github_repo_id}`).catch((e) => {
    if (e.status === 404) return null;
    throw e;
  }) : null;
  if (repo && String(repo.owner?.id) !== String(row.github_id)) repo = null; // moved to another account
  if (!repo) {
    repo = await makeRepo(config, token, row, origin);
    await db.run('UPDATE games SET github_repo_id = $1, github_repo = $2, github_url = $3 WHERE id = $4',
      String(repo.id), repo.full_name, repo.html_url, row.id);
  } else if (repo.full_name !== row.github_repo || repo.html_url !== row.github_url) {
    await db.run('UPDATE games SET github_repo = $1, github_url = $2 WHERE id = $3', repo.full_name, repo.html_url, row.id);
  }
  const full = repo.full_name;
  const branch = repo.default_branch || 'main';

  const ref = await call(config, token, 'GET', `/repos/${full}/git/ref/heads/${encodeURIComponent(branch)}`);
  const head = ref.object.sha;
  const commit = await call(config, token, 'GET', `/repos/${full}/git/commits/${head}`);
  const old = await call(config, token, 'GET', `/repos/${full}/git/trees/${commit.tree.sha}?recursive=1`);
  const have = new Map((old.tree || []).filter((t) => t.type === 'blob').map((t) => [t.path, t.sha]));

  const bytes = await readFile('source', row.id);
  if (!bytes) throw new GitHubError(0, "The game's file is missing");
  const { entries } = inspectZip(bytes);
  const files = entries.filter((e) => !e.name.endsWith('/')).map((e) => ({ path: e.name, data: readEntry(bytes, entries, e.name) }));
  if (!files.some((f) => /^readme(\.md)?$/i.test(f.path))) {
    const cover = row.has_thumbnail ? (await fileOf('thumbnail', row.id))?.sha256 || null : null;
    files.push({ path: 'README.md', data: Buffer.from(readme(row, origin, cover)) });
  }

  const tree = [];
  for (const f of files) {
    const sha = blobSha(f.data);
    if (have.get(f.path) === sha) {
      tree.push({ path: f.path, mode: '100644', type: 'blob', sha });
    } else if (TEXT_EXT.test(f.path) && f.data.length < 256 * 1024 && utf8(f.data) !== null) {
      tree.push({ path: f.path, mode: '100644', type: 'blob', content: utf8(f.data) });
    } else {
      const blob = await call(config, token, 'POST', `/repos/${full}/git/blobs`, { content: Buffer.from(f.data).toString('base64'), encoding: 'base64' });
      tree.push({ path: f.path, mode: '100644', type: 'blob', sha: blob.sha });
    }
  }
  const made = await call(config, token, 'POST', `/repos/${full}/git/trees`, { tree });
  if (made.sha !== commit.tree.sha) {
    const message = row.github_pushed_version ? `Version ${row.version} from Cupid` : `“${row.title}” from Cupid`;
    const next = await call(config, token, 'POST', `/repos/${full}/git/commits`, { message, tree: made.sha, parents: [head] });
    await call(config, token, 'PATCH', `/repos/${full}/git/refs/heads/${encodeURIComponent(branch)}`, { sha: next.sha });
  }
  await db.run('UPDATE games SET github_pushed_version = $1, github_error = NULL, github_attempts = 0 WHERE id = $2', row.version, row.id);
  forgetRepo(repo.html_url);
  return { pushed: made.sha !== commit.tree.sha, url: repo.html_url };
}

/**
 * Ensures a game has been pushed to GitHub before shipping (e.g. if the maker
 * clicks Ship right after publishing, before the 5s background worker runs).
 * Returns { ok: true } or { ok: false, error }; throws 409 if the GitHub token
 * was revoked and needs reconnecting.
 */
export async function ensureGamePushed(config, gameId) {
  if (!config.githubApp) return { ok: false, error: 'GitHub is turned off' };
  const deadline = Date.now() + 4_000;
  for (;;) {
    const now = Date.now();
    const row = await db.get('SELECT id, version, github_url, github_pushed_version, github_locked_until FROM games WHERE id = $1', gameId);
    if (!row) return { ok: false, error: 'Missing game' };
    if (row.github_url && row.github_pushed_version === row.version) return { ok: true };
    const leased = await db.get(
      'UPDATE games SET github_locked_until = $2 WHERE id = $1 AND github_locked_until <= $3 RETURNING id, github_attempts',
      gameId, now + 5 * 60_000, now,
    );
    if (!leased) {
      if (Date.now() >= deadline) return { ok: false, error: 'Sync still in progress' };
      await new Promise((r) => setTimeout(r, 120));
      continue;
    }
    try {
      await pushGame(config, gameId);
      return { ok: true };
    } catch (e) {
      const attempts = leased.github_attempts + 1;
      if (e.status === 401) {
        const owner = await db.get('SELECT u.id FROM games g JOIN users u ON u.id = g.owner_id WHERE g.id = $1', gameId);
        if (owner) await db.run('UPDATE users SET github_id = NULL, github_login = NULL, github_token = NULL, github_connected_at = NULL WHERE id = $1', owner.id);
        await db.run('UPDATE games SET github_attempts = $1, github_next_at = $2, github_error = $3 WHERE id = $4',
          attempts, Date.now() + 60_000, 'GitHub connection expired', gameId);
        throw new HttpError(409, 'Your GitHub connection expired. Connect GitHub to create repositories automatically.', { code: 'github-not-connected' });
      }
      const wait = e.retryAfter ? e.retryAfter * 1000 : Math.min(6 * 3600_000, 60_000 * 2 ** attempts);
      const message = e instanceof GitHubError ? e.message : 'Something went wrong on our side';
      if (!(e instanceof GitHubError)) console.error('GitHub: pushing failed:', e?.stack || e);
      await db.run('UPDATE games SET github_attempts = $1, github_next_at = $2, github_error = $3 WHERE id = $4',
        attempts, Date.now() + wait, String(message).slice(0, 300), gameId);
      return { ok: false, error: message };
    } finally {
      await db.run('UPDATE games SET github_locked_until = 0 WHERE id = $1', gameId);
    }
  }
}

// ---------------------------------------------------------------------------
// The worker: one game at a time, leased so two copies of the site don't
// push the same game.

const DUE = `FROM games g JOIN users u ON u.id = g.owner_id
  WHERE u.github_token IS NOT NULL AND g.status = 'public'
    AND (g.github_pushed_version IS NULL OR g.github_pushed_version < g.version)
    AND g.github_attempts < ${MAX_ATTEMPTS} AND g.github_next_at <= $1 AND g.github_locked_until <= $1`;

/** Pushes the next game that's due. Returns true when there was one. */
export async function runGithubOnce(config) {
  if (!config.githubApp) return false;
  const now = Date.now();
  const job = await db.get(`UPDATE games SET github_locked_until = $2 WHERE id = (
      SELECT g.id ${DUE} ORDER BY g.github_next_at, g.updated_at LIMIT 1 FOR UPDATE OF g SKIP LOCKED
    ) RETURNING id, github_attempts`, now, now + 5 * 60_000);
  if (!job) return false;
  try {
    await pushGame(config, job.id);
  } catch (e) {
    const attempts = job.github_attempts + 1;
    if (e.status === 401) {
      // The token was revoked on GitHub: disconnect, so the account page asks again.
      const owner = await db.get('SELECT u.* FROM games g JOIN users u ON u.id = g.owner_id WHERE g.id = $1', job.id);
      if (owner) await db.run('UPDATE users SET github_id = NULL, github_login = NULL, github_token = NULL, github_connected_at = NULL WHERE id = $1', owner.id);
    }
    const wait = e.retryAfter ? e.retryAfter * 1000 : Math.min(6 * 3600_000, 60_000 * 2 ** attempts);
    const message = e instanceof GitHubError ? e.message : 'Something went wrong on our side';
    if (!(e instanceof GitHubError)) console.error('GitHub: pushing failed:', e?.stack || e);
    await db.run('UPDATE games SET github_attempts = $1, github_next_at = $2, github_error = $3 WHERE id = $4',
      attempts, Date.now() + wait, String(message).slice(0, 300), job.id);
  } finally {
    await db.run('UPDATE games SET github_locked_until = 0 WHERE id = $1', job.id);
  }
  return true;
}

let timer = null;
let running = false;
export function startGithubWorker(config) {
  if (!config.githubApp || timer) return;
  timer = setInterval(async () => {
    if (running) return;
    running = true;
    try {
      while (await runGithubOnce(config));
    } catch (e) {
      console.error('GitHub worker:', e?.stack || e);
    } finally {
      running = false;
    }
  }, TICK_MS);
  timer.unref?.();
}
export function stopGithubWorker() {
  clearInterval(timer);
  timer = null;
}
