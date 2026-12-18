// Stand-ins for the services the site talks to, for tests and for trying
// the site on your own computer (dev/run.mjs): Hack Club Auth (OAuth, OIDC
// userinfo and /api/v1/me, as https://auth.hackclub.com/docs describes
// them), Hackatime (OAuth, the /api/v1/authenticated endpoints and the
// stats the site uses, from its OpenAPI), GitHub (what the site reads about
// a repository) and Airtable (records in a table, refusing fields the YSWS
// template doesn't have, as Airtable does).
//
// Nothing here is used by the site itself in production.

import { createServer } from 'node:http';
import { createHash, randomBytes } from 'node:crypto';

const b64url = (buf) => Buffer.from(buf).toString('base64url');

function listen(server, port = 0) {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => resolve(`http://127.0.0.1:${server.address().port}`));
  });
}

async function readBody(req) {
  let body = '';
  for await (const chunk of req) body += chunk;
  return body;
}

function sender(res) {
  return (status, data, headers = {}) => {
    res.writeHead(status, { 'Content-Type': 'application/json', ...headers });
    res.end(data === null || data === undefined ? undefined : JSON.stringify(data));
  };
}

const page = (res, html) => {
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Stand-in</title>
<style>body{font:16px/1.5 system-ui,sans-serif;max-width:520px;margin:40px auto;padding:0 16px;background:#f5f1e8;color:#111014}
a.p{display:block;padding:14px 16px;margin:8px 0;background:#fff;color:inherit;text-decoration:none;font-weight:700}a.p:hover{background:#ffd43b}
small{display:block;font-weight:400;color:#57534e}h1{font-size:28px;line-height:1}.tag{display:inline-block;background:#ff3d8b;color:#fff;padding:2px 8px;font:700 12px monospace}</style>${html}`);
};

// ---------------------------------------------------------------------------
// Hack Club Auth

/** People the dev stand-in offers. Keys are what ?who= picks. */
export const DEV_PEOPLE = {
  ada: { first_name: 'Ada', last_name: 'Lovelace', slack_id: 'U0DEVADMIN', verification_status: 'verified', ysws_eligible: true, note: 'Verified · admin (ADMIN_SLACK_IDS)' },
  bea: { first_name: 'Bea', last_name: 'Builder', slack_id: 'U0DEVBEA', verification_status: 'verified', ysws_eligible: true, note: 'Verified, eligible' },
  cal: { first_name: 'Cal', last_name: 'Coder', slack_id: 'U0DEVCAL', verification_status: 'verified', ysws_eligible: true, note: 'Verified (make them a reviewer in /admin)' },
  dee: { first_name: 'Dee', last_name: 'Pending', slack_id: 'U0DEVDEE', verification_status: 'pending', ysws_eligible: true, note: 'Verification pending' },
  eli: { first_name: 'Eli', last_name: 'Older', slack_id: 'U0DEVELI', verification_status: 'verified', ysws_eligible: false, note: 'Verified, but over 18 (not eligible)' },
};

export function identityFor(key, overrides = {}) {
  const p = { ...(DEV_PEOPLE[key] || { first_name: key, last_name: 'Tester', slack_id: `U0${key.toUpperCase().slice(0, 8)}`, verification_status: 'verified', ysws_eligible: true }), ...overrides };
  return {
    id: `ident!${key}`,
    first_name: p.first_name,
    last_name: p.last_name,
    primary_email: `${key}@example.test`,
    slack_id: p.slack_id,
    birthday: p.birthday || '2009-04-12',
    verification_status: p.verification_status,
    ysws_eligible: p.ysws_eligible,
    addresses: p.addresses ?? [{
      id: `addr!${key}`, first_name: p.first_name, last_name: p.last_name, line_1: '15 Falls Road', line_2: 'Unit 2', city: 'Shelburne',
      state: 'VT', postal_code: '05482', country: 'US', phone_number: '+18028675309', primary: true,
    }],
  };
}

/**
 * Hack Club Auth. opts: {clientId, clientSecret, interactive}. With
 * interactive, /oauth/authorize shows a page to pick a person; otherwise it
 * signs in as fake.next (a key or a full identity).
 */
export function fakeHackclub({ clientId, clientSecret, interactive = false } = {}) {
  const fake = {
    next: 'bea',
    people: new Map(), // key -> identity overrides
    codes: new Map(),
    tokens: new Map(), // access -> {key, expired}
    refresh: new Map(), // refresh -> key
    meCalls: 0,
    failing: false,
    lastAuthorize: null,
    url: null,
    server: null,
    identity(key) {
      return identityFor(key, this.people.get(key) || {});
    },
    /** Makes every access token refused (so the site has to refresh). */
    expireAll() {
      for (const t of this.tokens.values()) t.expired = true;
    },
    async start(port = 0) {
      this.server = createServer(async (req, res) => {
        const url = new URL(req.url, 'http://x');
        const send = sender(res);
        try {
          if (url.pathname === '/oauth/authorize') {
            const p = Object.fromEntries(url.searchParams);
            this.lastAuthorize = p;
            if (p.client_id !== clientId || p.response_type !== 'code') return send(400, { error: 'invalid_request' });
            const who = p.who || (interactive ? null : this.next);
            if (!who) {
              const link = (k) => `/oauth/authorize?${new URLSearchParams({ ...p, who: k })}`;
              return page(res, `<span class="tag">STAND-IN</span><h1>Sign in with Hack Club</h1><p>This is a pretend Hack Club Auth for trying Cupid locally. Pick who to be:</p>
${Object.entries(DEV_PEOPLE).map(([k, v]) => `<a class="p" href="${link(k)}">${v.first_name} ${v.last_name}<small>${v.note}</small></a>`).join('')}`);
            }
            const code = randomBytes(12).toString('hex');
            this.codes.set(code, { who, challenge: p.code_challenge, redirect: p.redirect_uri, scope: p.scope });
            return send(302, null, { Location: `${p.redirect_uri}?code=${code}&state=${encodeURIComponent(p.state)}` });
          }
          if (url.pathname === '/oauth/token' && req.method === 'POST') {
            const p = Object.fromEntries(new URLSearchParams(await readBody(req)));
            if (p.client_secret !== clientSecret || p.client_id !== clientId) return send(401, { error: 'invalid_client' });
            let who;
            if (p.grant_type === 'refresh_token') {
              who = this.refresh.get(p.refresh_token);
              this.refresh.delete(p.refresh_token);
              if (!who) return send(400, { error: 'invalid_grant' });
            } else {
              const grant = this.codes.get(p.code);
              this.codes.delete(p.code);
              const challenge = b64url(createHash('sha256').update(p.code_verifier || '').digest());
              if (!grant || p.grant_type !== 'authorization_code' || p.redirect_uri !== grant.redirect || (grant.challenge && challenge !== grant.challenge)) {
                return send(400, { error: 'invalid_grant' });
              }
              who = grant.who;
            }
            const access = `idntk.${randomBytes(12).toString('hex')}`;
            const refresh = `idnrf.${randomBytes(12).toString('hex')}`;
            this.tokens.set(access, { key: who, expired: false });
            this.refresh.set(refresh, who);
            return send(200, { access_token: access, token_type: 'Bearer', expires_in: 15778800, refresh_token: refresh, scope: 'openid profile' });
          }
          if (url.pathname === '/oauth/revoke' && req.method === 'POST') {
            const p = Object.fromEntries(new URLSearchParams(await readBody(req)));
            this.tokens.delete(p.token);
            return send(200, {});
          }
          if (this.failing) return send(503, { error: 'down' });
          const t = this.tokens.get(String(req.headers.authorization || '').replace(/^Bearer /, ''));
          if (!t || t.expired) return send(401, { error: 'Unauthorized', message: 'Invalid or expired token' });
          const identity = this.identity(t.key);
          if (url.pathname === '/api/v1/me') {
            this.meCalls++;
            return send(200, { identity, scopes: ['email', 'name', 'verification_status', 'slack_id', 'basic_info', 'address'] });
          }
          if (url.pathname === '/oauth/userinfo') {
            const a = identity.addresses[0];
            return send(200, {
              sub: identity.id, name: `${identity.first_name} ${identity.last_name}`, given_name: identity.first_name, family_name: identity.last_name,
              email: identity.primary_email, email_verified: true, slack_id: identity.slack_id, verification_status: identity.verification_status,
              ysws_eligible: identity.ysws_eligible, birthdate: identity.birthday,
              address: a ? { street_address: [a.line_1, a.line_2].filter(Boolean).join('\n'), locality: a.city, region: a.state, postal_code: a.postal_code, country: a.country } : undefined,
            });
          }
          return send(404, { error: 'not found' });
        } catch (e) {
          return send(500, { error: e.message });
        }
      });
      this.url = await listen(this.server, port);
      return this;
    },
  };
  return fake;
}

// ---------------------------------------------------------------------------
// Hackatime

const TRUST_VALUES = { blue: 0, red: 1, green: 2, yellow: 0 };

/**
 * Hackatime. users: Hackatime user id -> a user, with:
 *   entries   time as Hackatime would have it from heartbeats:
 *             {project, seconds, category, at, shared}. Entries with the same
 *             shared key were tracked at the same moment in two projects, so
 *             a total over both counts them once (as Hackatime does).
 *   add(project, seconds, {category, at, shared})  adds time
 *   projects  {name: seconds}: reading gives a project's coding time in
 *             all; setting it adds (or takes away) coding time now
 *   trust     'blue' | 'green' | 'yellow' | 'red' (red: banned)
 *   heartbeats  what the site sent to heartbeats.bulk (a file named
 *             refuse-me.lua is refused one by one)
 * fake.next is the user id the next OAuth signs in as. In dev (autoHours),
 * a project nobody set gets a few hours, so shipping works out of the box.
 *
 * The site reads GET /api/v1/users/my/stats (features=projects,
 * filter_by_project, filter_by_category with total_seconds=true,
 * start_date, end_date) and /api/v1/users/my/projects/details, as
 * Hackatime's OpenAPI spec describes them; Hackatime's own stats don't
 * break time down by category. A banned account gets 401
 * {"error": "Unauthorized"} from /api/v1/authenticated/; a token that
 * doesn't work gets an empty 401 there, and 404 "User not found" from
 * /users/my/. (Real Hackatime shows other apps blue for yellow; the
 * stand-in sends what it's given.)
 */
export function fakeHackatime({ clientId, clientSecret, interactive = false, autoHours = false } = {}) {
  let nextId = 1000;
  const fake = {
    next: null,
    users: new Map(),
    codes: new Map(),
    tokens: new Map(), // access -> user id
    revoked: [],
    projectCalls: 0,
    statsQueries: [],
    failing: false,
    // Heartbeats sent with an API key: how many requests, and a status to answer every one with (429, 500…).
    bulkRequests: 0,
    bulkStatus: null,
    url: null,
    server: null,
    user(id) {
      if (!this.users.has(id)) {
        const u = { id, apiKey: `ht_${randomBytes(8).toString('hex')}`, trust: 'blue', entries: [], heartbeats: [] };
        u.add = (project, seconds, { category = 'coding', at = Date.now(), shared = null } = {}) => {
          u.entries.push({ project, seconds: Math.round(seconds), category, at, shared });
        };
        const coding = (name) => u.entries.filter((e) => e.project === name && e.category === 'coding').reduce((n, e) => n + e.seconds, 0);
        u.projects = new Proxy({}, {
          get: (_, name) => (typeof name === 'string' ? coding(name) : undefined),
          set: (_, name, value) => {
            u.add(name, Number(value) - coding(name));
            return true;
          },
          has: (_, name) => u.entries.some((e) => e.project === name),
          ownKeys: () => [...new Set(u.entries.map((e) => e.project))],
          getOwnPropertyDescriptor: (_, name) => (u.entries.some((e) => e.project === name) ? { enumerable: true, configurable: true, value: coding(name) } : undefined),
        });
        this.users.set(id, u);
      }
      return this.users.get(id);
    },
    /** Makes sure a project has time in dev (autoHours): a few hours, some of them art. */
    touch(u, name) {
      if (!autoHours || u.entries.some((e) => e.project === name)) return;
      let hash = 0;
      for (const c of name) hash = (hash * 31 + c.charCodeAt(0)) >>> 0;
      const total = Math.round((1.5 + (hash % 50) / 10) * 3600);
      const at = Date.now() - 3 * 86400_000;
      u.add(name, total * 0.85, { at });
      u.add(name, total * 0.15, { category: 'designing', at });
    },
    /** Time in a window: {total, projects: {name: seconds}, first, last}, with shared moments counted once in the total. */
    time(u, { projects = null, category = null, start = -Infinity, end = Infinity } = {}) {
      const per = {};
      const seen = new Set();
      let total = 0;
      for (const e of u.entries) {
        // end counts to the millisecond: time added just before a request is in it.
        if ((projects && !projects.includes(e.project)) || (category && e.category !== category) || e.at < start || e.at > end) continue;
        per[e.project] = (per[e.project] || 0) + e.seconds;
        if (e.shared && seen.has(e.shared)) continue;
        if (e.shared) seen.add(e.shared);
        total += e.seconds;
      }
      for (const k of Object.keys(per)) per[k] = Math.max(0, per[k]);
      return { total: Math.max(0, total), projects: per };
    },
    async start(port = 0) {
      this.server = createServer(async (req, res) => {
        const url = new URL(req.url, 'http://x');
        const send = sender(res);
        try {
          if (url.pathname === '/oauth/authorize') {
            const p = Object.fromEntries(url.searchParams);
            if (p.client_id !== clientId || p.response_type !== 'code' || p.code_challenge_method !== 'S256') return send(400, { error: 'invalid_request' });
            if (interactive && !p.ok) {
              return page(res, `<span class="tag">STAND-IN</span><h1>Connect Hackatime</h1><p>A pretend Hackatime for trying Cupid locally. Projects get a few hours each by themselves; add more at <code>/dev/add?user=&lt;id&gt;&amp;project=&lt;name&gt;&amp;hours=2&amp;category=coding</code> (or designing, or ai coding).</p><a class="p" href="/oauth/authorize?${new URLSearchParams({ ...p, ok: '1' })}">Allow</a>`);
            }
            const code = randomBytes(12).toString('hex');
            this.codes.set(code, { user: this.next ?? `${nextId++}`, challenge: p.code_challenge, redirect: p.redirect_uri });
            return send(302, null, { Location: `${p.redirect_uri}?code=${code}&state=${encodeURIComponent(p.state)}` });
          }
          if (url.pathname === '/oauth/token' && req.method === 'POST') {
            const p = Object.fromEntries(new URLSearchParams(await readBody(req)));
            const grant = this.codes.get(p.code);
            this.codes.delete(p.code);
            const challenge = b64url(createHash('sha256').update(p.code_verifier || '').digest());
            if (!grant || p.grant_type !== 'authorization_code' || p.client_secret !== clientSecret || p.client_id !== clientId
              || p.redirect_uri !== grant.redirect || challenge !== grant.challenge) {
              return send(400, { error: 'invalid_grant' });
            }
            const access = `htat_${randomBytes(16).toString('hex')}`;
            this.user(grant.user);
            this.tokens.set(access, grant.user);
            return send(200, { access_token: access, token_type: 'Bearer', expires_in: 504921600, scope: 'profile read', created_at: Math.floor(Date.now() / 1000) });
          }
          if (url.pathname === '/oauth/revoke' && req.method === 'POST') {
            const p = Object.fromEntries(new URLSearchParams(await readBody(req)));
            this.revoked.push(p.token);
            this.tokens.delete(p.token);
            return send(200, {});
          }
          if (url.pathname === '/dev/add') {
            const u = this.user(url.searchParams.get('user'));
            const name = url.searchParams.get('project');
            this.touch(u, name);
            u.add(name, Number(url.searchParams.get('hours') || 1) * 3600, { category: url.searchParams.get('category') || 'coding' });
            return send(200, { user: u.id, project: name, seconds: this.time(u, { projects: [name] }).total });
          }
          if (this.failing) return send(500, { error: 'Internal Server Error' });
          // Heartbeats, with a person's API key (the site sends the ones it keeps).
          if (url.pathname === '/api/hackatime/v1/users/current/heartbeats.bulk' && req.method === 'POST') {
            this.bulkRequests++;
            if (this.bulkStatus) return send(this.bulkStatus, { error: 'stand-in failure' }, this.bulkStatus === 429 ? { 'Retry-After': '60' } : {});
            const key = String(req.headers.authorization || '').replace(/^Bearer /, '');
            const u = [...this.users.values()].find((x) => x.apiKey === key);
            if (!u) return send(401, { error: 'Unauthorized' });
            let list;
            try {
              list = JSON.parse(await readBody(req));
            } catch {
              return send(400, { error: 'invalid json' });
            }
            if (!Array.isArray(list) || list.length > 100) return send(400, { error: 'expected up to 100 heartbeats' });
            const responses = list.map((h) => {
              if (h.entity === 'refuse-me.lua' || typeof h.time !== 'number') return [{ error: 'refused' }, 400];
              u.heartbeats.push({ ...h, userAgent: req.headers['user-agent'] });
              return [{ data: { id: u.heartbeats.length, entity: h.entity, time: h.time } }, 201];
            });
            return send(201, { responses });
          }
          const id = this.tokens.get(String(req.headers.authorization || '').replace(/^Bearer /, ''));
          const u = id ? this.user(id) : null;
          if (url.pathname.startsWith('/api/v1/authenticated/')) {
            if (!u) {
              res.writeHead(401);
              return res.end();
            }
            if (u.trust === 'red') return send(401, { error: 'Unauthorized' });
          }
          if (url.pathname.startsWith('/api/v1/users/my/') && !u) return send(404, { error: 'User not found' });
          const wanted = (url.searchParams.get('filter_by_project') || url.searchParams.get('projects') || '').split(',').filter(Boolean);
          for (const name of wanted) this.touch(u, name);
          if (url.pathname === '/api/v1/authenticated/me') {
            return send(200, { id: Number(u.id) || u.id, emails: ['someone@example.test'], slack_id: 'U0SECRET', github_username: 'someone', trust_factor: { trust_level: u.trust, trust_value: TRUST_VALUES[u.trust] ?? 0 } });
          }
          if (url.pathname === '/api/v1/authenticated/api_keys') return send(200, { token: u.apiKey });
          if (url.pathname === '/api/v1/authenticated/projects') {
            this.projectCalls++;
            this.lastProjectsQuery = Object.fromEntries(url.searchParams);
            const all = this.time(u).projects;
            const projects = Object.keys(all)
              .filter((name) => !wanted.length || wanted.includes(name))
              .map((name) => ({ name, total_seconds: all[name], most_recent_heartbeat: new Date().toISOString(), languages: ['Lua'], archived: false }));
            return send(200, { projects });
          }
          if (url.pathname === '/api/v1/users/my/stats') {
            const q = Object.fromEntries(url.searchParams);
            this.statsQueries.push(q);
            const when = (name, fallback) => {
              if (!q[name]) return fallback;
              const t = Date.parse(q[name]);
              return Number.isNaN(t) ? null : t;
            };
            const start = when('start_date', -Infinity);
            const end = when('end_date', Infinity);
            if (start === null || end === null) return send(422, { error: 'Invalid date' });
            const projects = wanted.length ? wanted : null;
            if (q.total_seconds === 'true') {
              return send(200, { total_seconds: this.time(u, { projects, category: q.filter_by_category || null, start, end }).total });
            }
            // The summary ignores filter_by_category, as Hackatime's does.
            const t = this.time(u, { projects, start, end });
            const data = { total_seconds: t.total, daily_average: 0, streak: 1 };
            if ((q.features || 'languages').split(',').includes('projects')) {
              data.projects = Object.entries(t.projects).filter(([, s]) => s > 0)
                .map(([name, s]) => ({ name, total_seconds: s, percent: t.total ? Math.round((s / t.total) * 10000) / 100 : 0 }))
                .sort((a, b) => b.total_seconds - a.total_seconds);
              if (projects) data.unique_total_seconds = t.total;
            }
            return send(200, { data, trust_factor: { trust_level: u.trust, trust_value: TRUST_VALUES[u.trust] ?? 0 } });
          }
          if (url.pathname === '/api/v1/users/my/projects/details') {
            const names = wanted.length ? wanted : [...new Set(u.entries.map((e) => e.project))];
            const projects = names.map((name) => {
              const mine = u.entries.filter((e) => e.project === name);
              const times = mine.map((e) => e.at);
              return {
                name, total_seconds: this.time(u, { projects: [name] }).total, languages: ['Lua'], repo_url: null, total_heartbeats: mine.length,
                first_heartbeat: times.length ? new Date(Math.min(...times)).toISOString() : null,
                last_heartbeat: times.length ? new Date(Math.max(...times)).toISOString() : null,
                most_recent_heartbeat: times.length ? new Date(Math.max(...times)).toISOString() : null, archived: false,
              };
            }).filter((p) => p.total_heartbeats);
            return send(200, { projects });
          }
          return send(404, { error: 'not found' });
        } catch (e) {
          return send(500, { error: e.message });
        }
      });
      this.url = await listen(this.server, port);
      return this;
    },
  };
  return fake;
}

// ---------------------------------------------------------------------------
// GitHub

/**
 * GitHub's REST API, the parts the site reads about a repository: the
 * repository (404 when it's missing or private, without a token), its
 * README, and its commits (one a page, so the Link header's last page is
 * the count; 409 for an empty repository). repos maps "owner/name" (lower
 * case) to {private, readme, commits}; any other repository is public, with
 * a README and defaultCommits commits, unless strict is set.
 */
/**
 * Slack's Web API, as much as Cupid's bot uses: chat.postMessage and
 * conversations.invite, each kept in calls. failNext makes the next call
 * fail with that error (or 429, rate limited).
 */
export function fakeSlack({ token }) {
  const fake = {
    calls: [],
    failNext: null,
    url: null,
    server: null,
    async start(port = 0) {
      this.server = createServer(async (req, res) => {
        const send = sender(res);
        const method = new URL(req.url, 'http://x').pathname.replace(/^\//, '');
        let body = {};
        try { body = JSON.parse(await readBody(req) || '{}'); } catch { return send(200, { ok: false, error: 'invalid_json' }); }
        if (req.headers.authorization !== `Bearer ${token}`) return send(200, { ok: false, error: 'invalid_auth' });
        if (this.failNext) {
          const error = this.failNext;
          this.failNext = null;
          return error === 429 ? send(429, { ok: false, error: 'ratelimited' }, { 'Retry-After': '1' }) : send(200, { ok: false, error });
        }
        if (!['chat.postMessage', 'conversations.invite'].includes(method)) return send(200, { ok: false, error: 'unknown_method' });
        this.calls.push({ method, ...body });
        send(200, { ok: true });
      });
      this.url = await listen(this.server, port);
      return this.url;
    },
  };
  return fake;
}

/** Hack Club's NDA service (nda.hackclub.com): everyone has signed, except the Slack ids in unsigned. */
export function fakeNda() {
  const fake = {
    unsigned: new Set(),
    asked: [],
    url: null,
    server: null,
    async start(port = 0) {
      this.server = createServer((req, res) => {
        const send = sender(res);
        const m = new URL(req.url, 'http://x').pathname.match(/^\/api\/v1\/nda_status\/([^/]+)$/);
        if (!m) return send(404, { error: 'not_found' });
        const id = decodeURIComponent(m[1]);
        this.asked.push(id);
        send(200, this.unsigned.has(id) ? { status: 'not_signed', slack_id: id } : { status: 'signed', signed_at: new Date().toISOString(), slack_id: id });
      });
      this.url = await listen(this.server, port);
      return this.url;
    },
  };
  return fake;
}

export function fakeGitHub({ defaultCommits = 12 } = {}) {
  const fake = {
    repos: new Map(),
    requests: [],
    strict: false,
    down: false,
    url: null,
    server: null,
    repo(full) {
      const key = full.toLowerCase();
      if (this.repos.has(key)) return this.repos.get(key);
      return this.strict ? null : { private: false, readme: true, commits: defaultCommits };
    },
    // "Connect GitHub" and the Git Data API (src/githubrepos.js): supports one
    // default user (ada-gh) or multiple test/dev users via /login/oauth/authorize.
    user: { id: 4242, login: 'ada-gh' },
    token: 'gho_cupidtest',
    nextUser: null,
    nextUserId: 5000,
    tokens: new Map(), // token → {id, login}
    codes: new Map(), // code → {id, login, token}
    git: new Map(), // repo id → {id, full, owner, objects: Map(sha → object), head, commits: [{message, files}]}
    revoked: [],
    failNext: null,
    nextRepoId: 1000,
    files(repoName) {
      const r = [...this.git.values()].find((x) => x.full.endsWith(`/${repoName}`) || x.full === repoName);
      if (!r) return null;
      const commit = r.objects.get(r.head);
      return Object.fromEntries(r.objects.get(commit.tree).tree.map((t) => [t.path, r.objects.get(t.sha).content]));
    },
    async api(req, url, send) {
      if (url.pathname === '/login/oauth/authorize' && req.method === 'GET') {
        const redirectUri = url.searchParams.get('redirect_uri');
        const state = url.searchParams.get('state') || '';
        const who = url.searchParams.get('who');
        let actor;
        if (this.nextUser) {
          actor = this.nextUser;
          this.nextUser = null;
        } else if (who) {
          actor = { id: this.nextUserId++, login: who };
        } else {
          actor = this.user;
        }
        const tok = actor.id === this.user.id && actor.login === this.user.login ? this.token : `gho_${actor.login}_${randomBytes(6).toString('hex')}`;
        const code = `ghcode_${randomBytes(8).toString('hex')}`;
        this.codes.set(code, { ...actor, token: tok });
        this.tokens.set(tok, { ...actor });
        const to = new URL(redirectUri);
        to.searchParams.set('code', code);
        to.searchParams.set('state', state);
        return send(302, '', { Location: to.href });
      }
      const body = req.method === 'GET' ? null : JSON.parse((await readBody(req)) || '{}');
      if (url.pathname === '/login/oauth/access_token') {
        const issued = this.codes.get(body.code);
        if (issued) {
          this.codes.delete(body.code);
          return send(200, { access_token: issued.token, scope: 'public_repo', token_type: 'bearer' });
        }
        return body.code === 'good-code' ? send(200, { access_token: this.token, scope: 'public_repo', token_type: 'bearer' }) : send(200, { error: 'bad_verification_code' });
      }
      if (/^\/applications\/[^/]+\/grant$/.test(url.pathname)) {
        this.revoked.push(body.access_token);
        this.tokens.delete(body.access_token);
        return send(204);
      }
      const authTok = (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
      const actor = this.tokens.get(authTok) || (authTok === this.token ? this.user : null);
      if (!actor) return send(401, { message: 'Bad credentials' });
      if (this.failNext) { const f = this.failNext; this.failNext = null; return send(f, { message: f === 403 ? 'API rate limit exceeded' : 'Server Error' }, f === 403 ? { 'Retry-After': '1' } : {}); }
      const sha = (o) => createHash('sha1').update(JSON.stringify(o)).digest('hex');
      const blobSha = (buf) => createHash('sha1').update(`blob ${buf.length}\0`).update(buf).digest('hex');
      const view = (r) => ({ id: r.id, full_name: r.full, html_url: `https://github.com/${r.full}`, default_branch: 'main', owner: r.owner || actor });
      if (url.pathname === '/user') return send(200, actor);
      if (url.pathname === '/user/repos' && req.method === 'POST') {
        const full = `${actor.login}/${body.name}`;
        if ([...this.git.values()].some((x) => x.full === full)) return send(422, { message: 'Repository creation failed.', errors: [{ resource: 'Repository', code: 'custom', field: 'name', message: 'name already exists on this account' }] });
        const r = { id: this.nextRepoId++, full, owner: actor, objects: new Map(), head: null, commits: [], homepage: body.homepage, private: body.private };
        const readme = Buffer.from(`# ${body.name}\n`);
        r.objects.set(blobSha(readme), { content: readme.toString() });
        const tree = { tree: [{ path: 'README.md', sha: blobSha(readme) }] };
        r.objects.set(sha(tree), tree);
        const c = { tree: sha(tree), parents: [], message: 'Initial commit' };
        r.head = sha(c);
        r.objects.set(r.head, c);
        this.git.set(String(r.id), r);
        this.repos.set(full.toLowerCase(), { private: false, readme: true, commits: 1 });
        return send(201, view(r));
      }
      let m = /^\/repositories\/(\d+)$/.exec(url.pathname);
      if (m) return this.git.has(m[1]) ? send(200, view(this.git.get(m[1]))) : send(404, { message: 'Not Found' });
      m = /^\/repos\/([^/]+\/[^/]+)\/git\/(.+)$/.exec(url.pathname);
      const r = m && [...this.git.values()].find((x) => x.full === decodeURIComponent(m[1]));
      if (!r) return send(404, { message: 'Not Found' });
      const [kind, ...rest] = m[2].split('/');
      if (kind === 'ref' && req.method === 'GET') return send(200, { object: { sha: r.head } });
      if (kind === 'refs' && req.method === 'PATCH') {
        const c = r.objects.get(body.sha);
        if (!c?.parents.includes(r.head)) return send(422, { message: 'Update is not a fast forward' });
        r.head = body.sha;
        r.commits.push({ message: c.message, files: this.files(r.full) });
        this.repos.get(r.full.toLowerCase()).commits += 1;
        return send(200, { object: { sha: r.head } });
      }
      if (kind === 'commits' && req.method === 'GET') return send(200, { sha: rest[0], tree: { sha: r.objects.get(rest[0]).tree } });
      if (kind === 'trees' && req.method === 'GET') return send(200, { sha: rest[0], tree: r.objects.get(rest[0]).tree.map((t) => ({ ...t, type: 'blob', mode: '100644' })) });
      if (kind === 'blobs') {
        const buf = Buffer.from(body.content, body.encoding === 'base64' ? 'base64' : 'utf8');
        r.objects.set(blobSha(buf), { content: buf.toString('latin1') });
        r.uploads = (r.uploads || 0) + 1;
        return send(201, { sha: blobSha(buf) });
      }
      if (kind === 'trees') {
        const tree = { tree: body.tree.map((t) => {
          if (t.content === undefined) return { path: t.path, sha: t.sha };
          const buf = Buffer.from(t.content);
          r.objects.set(blobSha(buf), { content: buf.toString('latin1') });
          return { path: t.path, sha: blobSha(buf) };
        }).sort((a, b) => a.path.localeCompare(b.path)) };
        r.objects.set(sha(tree), tree);
        return send(201, { sha: sha(tree) });
      }
      if (kind === 'commits') {
        const c = { tree: body.tree, parents: body.parents, message: body.message };
        r.objects.set(sha(c), c);
        return send(201, { sha: sha(c) });
      }
      return send(404, { message: 'Not Found' });
    },
    async start(port = 0) {
      this.server = createServer(async (req, res) => {
        const url = new URL(req.url, 'http://x');
        const send = sender(res);
        this.requests.push({ path: url.pathname, auth: req.headers.authorization || null, agent: req.headers['user-agent'] || null });
        if (!req.headers['user-agent']) return send(403, { message: 'Request forbidden by administrative rules. Please make sure your request has a User-Agent header.' });
        if (this.down) return send(503, { message: 'Service unavailable' });
        if (/^\/(login\/oauth\/|applications\/|user$|user\/repos$|repositories\/|repos\/[^/]+\/[^/]+\/git\/)/.test(url.pathname)) return this.api(req, url, send);
        const m = /^\/repos\/([^/]+)\/([^/]+)(\/readme|\/commits)?$/.exec(url.pathname);
        if (!m) return send(404, { message: 'Not Found' });
        const full = `${decodeURIComponent(m[1])}/${decodeURIComponent(m[2])}`;
        const repo = this.repo(full);
        if (!repo || repo.private) return send(404, { message: 'Not Found' });
        if (!m[3]) return send(200, { full_name: full, private: false, html_url: `https://github.com/${full}`, default_branch: 'main' });
        if (m[3] === '/readme') return repo.readme ? send(200, { name: 'README.md', path: 'README.md' }) : send(404, { message: 'Not Found' });
        if (!repo.commits) return send(409, { message: 'Git Repository is empty.' });
        const headers = {};
        if (repo.commits > 1) {
          const base = `${this.url}${url.pathname}?per_page=1`;
          headers.Link = `<${base}&page=2>; rel="next", <${base}&page=${repo.commits}>; rel="last"`;
        }
        return send(200, [{ sha: randomBytes(20).toString('hex') }], headers);
      });
      this.url = await listen(this.server, port);
      return this;
    },
  };
  return fake;
}

// ---------------------------------------------------------------------------
// Airtable

// The fields of the YSWS template's "YSWS Project Submission" table.
export const PROGRAM_FIELDS = new Set([
  'Code URL', 'Playable URL', 'How did you hear about this?', 'What are we doing well?', 'How can we improve?',
  'First Name', 'Last Name', 'Email', 'Screenshot', 'Description', 'GitHub Username', 'Address (Line 1)', 'Address (Line 2)',
  'City', 'State / Province', 'Country', 'ZIP / Postal Code', 'Birthday', 'Optional - Override Hours Spent',
  'Optional - Override Hours Spent Justification', 'Optional - Override Duplicate Justification',
  'Optional - Override Age Justification', 'Justification - Hackatime Project Name(s) + Date Range(s)',
  'Justification - Submitter Hackatime ID', 'Justification - Lapse Links, comma-separated',
  'Justification - Specific Technical Features', 'Justification - Deflation Justification',
  'Justification - Alternate Tracking Method', 'Justification - Additional Justification',
]);

// The fields of Cupid's Users table, which email-tools copies to Loops (src/loops.js).
export const USER_FIELDS = new Set([
  'Name', 'Email', 'First Name', 'Last Name', 'Slack ID', 'Username', 'Loops - Special - setFullName',
  'Loops - cupidSignUpAt', 'Loops - cupidCreatedProjectAt', 'Loops - cupidSubmittedProjectAt', 'Loops List - Cupid',
]);

/**
 * Airtable's records API for one base: records by table, checking the token
 * and the field names. The Users table's rows are kept apart (users), so the
 * ship tests count only YSWS records.
 */
export function fakeAirtable({ token, baseId, fields = PROGRAM_FIELDS, usersTable = 'Users', userFields = USER_FIELDS } = {}) {
  let n = 0;
  const fake = {
    records: new Map(), // id -> {table, fields}
    users: new Map(), // id -> {table, fields}: the Users table
    requests: [],
    failNext: 0,
    failReads: 0,
    url: null,
    server: null,
    async start(port = 0) {
      this.server = createServer(async (req, res) => {
        const url = new URL(req.url, 'http://x');
        const send = sender(res);
        const m = /^\/v0\/([^/]+)\/([^/]+)(?:\/([^/]+))?$/.exec(url.pathname);
        if (!m) return send(404, { error: { type: 'NOT_FOUND' } });
        if (req.headers.authorization !== `Bearer ${token}`) return send(401, { error: { type: 'AUTHENTICATION_REQUIRED' } });
        if (decodeURIComponent(m[1]) !== baseId) return send(404, { error: { type: 'NOT_FOUND' } });
        const table = decodeURIComponent(m[2]);
        let body;
        try {
          body = JSON.parse(await readBody(req) || '{}');
        } catch {
          return send(422, { error: { type: 'INVALID_REQUEST_BODY' } });
        }
        this.requests.push({ method: req.method, table, id: m[3] || null, body });
        // failNext fails writes, failReads the duplicate check's lookups.
        if (req.method === 'GET' ? this.failReads > 0 : this.failNext > 0) {
          if (req.method === 'GET') this.failReads--;
          else this.failNext--;
          return send(503, { error: { type: 'SERVICE_UNAVAILABLE' } });
        }
        const known = table === usersTable ? userFields : fields;
        const rows = table === usersTable ? this.users : this.records;
        const check = (f) => Object.keys(f || {}).find((k) => !known.has(k));
        // An upsert: a record whose merge fields match is updated, otherwise one is made.
        if (req.method === 'PATCH' && !m[3] && body.performUpsert) {
          const on = body.performUpsert.fieldsToMergeOn || [];
          const out = [];
          const created = [];
          const updated = [];
          for (const r of body.records || []) {
            const bad = check(r.fields);
            if (bad) return send(422, { error: { type: 'UNKNOWN_FIELD_NAME', message: `Unknown field name: "${bad}"` } });
            let hit = [...rows].find(([, x]) => x.table === table && on.every((k) => x.fields[k] === r.fields[k]));
            if (hit) {
              Object.assign(hit[1].fields, r.fields);
              updated.push(hit[0]);
            } else {
              hit = [`rec${String(++n).padStart(14, '0')}`, { table, fields: { ...r.fields }, createdTime: new Date().toISOString() }];
              rows.set(...hit);
              created.push(hit[0]);
            }
            out.push({ id: hit[0], fields: hit[1].fields, createdTime: hit[1].createdTime });
          }
          return send(200, { records: out, createdRecords: created, updatedRecords: updated });
        }
        if (req.method === 'POST' && !m[3]) {
          const out = [];
          for (const r of body.records || []) {
            const bad = check(r.fields);
            if (bad) return send(422, { error: { type: 'UNKNOWN_FIELD_NAME', message: `Unknown field name: "${bad}"` } });
            const id = `rec${String(++n).padStart(14, '0')}`;
            const createdTime = new Date().toISOString();
            this.records.set(id, { table, fields: r.fields, createdTime });
            out.push({ id, fields: r.fields, createdTime });
          }
          return send(200, { records: out });
        }
        if (req.method === 'GET' && !m[3]) {
          // Only the formulas src/duplicates.js sends: rows whose field, lowercased with
          // its repeated slashes collapsed, holds "/<key>" or ".<key>"; or rows whose
          // field, trimmed and lowercased, is the value.
          const formula = url.searchParams.get('filterByFormula') || '';
          const f = /FIND\("\/([^"]*)",REGEX_REPLACE\("\/"&LOWER\(\{([^}]+)\}/.exec(formula);
          const e = /^LOWER\(TRIM\(\{([^}]+)\}&""\)\)="([^"]*)"$/.exec(formula);
          if (!f && !e) return send(422, { error: { type: 'INVALID_FILTER_BY_FORMULA' } });
          const wanted = url.searchParams.getAll('fields[]');
          const records = [...this.records].filter(([, r]) => r.table === table).filter(([, r]) => {
            if (e) return String(r.fields[e[1]] ?? '').trim().toLowerCase() === e[2];
            const [, key, field] = f;
            const hay = `/${String(r.fields[field] ?? '').toLowerCase()}`.replace(/\/+/g, '/');
            return hay.includes(`/${key}`) || hay.includes(`.${key}`);
          }).map(([id, r]) => ({
            id,
            createdTime: r.createdTime || new Date(0).toISOString(),
            fields: Object.fromEntries(Object.entries(r.fields).filter(([k]) => !wanted.length || wanted.includes(k))),
          }));
          return send(200, { records });
        }
        if (req.method === 'PATCH' && m[3]) {
          const rec = rows.get(m[3]);
          if (!rec) return send(404, { error: { type: 'NOT_FOUND' } });
          const bad = check(body.fields);
          if (bad) return send(422, { error: { type: 'UNKNOWN_FIELD_NAME', message: `Unknown field name: "${bad}"` } });
          // A null clears the field, as on Airtable.
          for (const [k, v] of Object.entries(body.fields || {})) {
            if (v === null) delete rec.fields[k];
            else rec.fields[k] = v;
          }
          return send(200, { id: m[3], fields: rec.fields });
        }
        return send(404, { error: { type: 'NOT_FOUND' } });
      });
      this.url = await listen(this.server, port);
      return this;
    },
  };
  return fake;
}

// ---------------------------------------------------------------------------
// HCB (src/hcb.js): OAuth for "Connect HCB", one organization, and its card
// grants. No money is involved.

/**
 * failNext, for the next card grant call: 'refuse' (HCB answers 422 and does
 * nothing), 'drop' (no answer, nothing done) or 'lost' (it's done, but the
 * answer never arrives, as when a connection breaks).
 */
export function fakeHcb({ clientId, clientSecret, org = 'cupid', expiresIn = 7200 } = {}) {
  const fake = {
    org,
    grants: new Map(), // id → {id, email, amount_cents, status, merchant_lock, …}
    calls: [], // card grant calls: {method, path, body}
    tokens: new Set(), // live access tokens
    refreshTokens: new Map(), // refresh token → its access token
    codes: new Set(),
    refreshes: 0,
    failNext: null,
    expiresIn,
    url: null,
    server: null,
    nextId: 1,
    issue() {
      const access = `hcb_access_${randomBytes(8).toString('hex')}`;
      const refresh = `hcb_refresh_${randomBytes(8).toString('hex')}`;
      this.tokens.add(access);
      this.refreshTokens.set(refresh, access);
      return { access_token: access, refresh_token: refresh, token_type: 'Bearer', expires_in: this.expiresIn, scope: 'restricted card_grants:read card_grants:write organizations:read' };
    },
    /** Makes every access token stop working (as if they expired). */
    expireTokens() { this.tokens.clear(); },
    async start(port = 0) {
      this.server = createServer(async (req, res) => {
        const send = sender(res);
        const url = new URL(req.url, 'http://x');
        const path = url.pathname.replace(/^\/api\/v4\//, '');
        if (path === 'oauth/authorize' && req.method === 'GET') {
          if (url.searchParams.get('client_id') !== clientId) return send(400, { error: 'invalid_client' });
          const code = `hcbcode_${randomBytes(8).toString('hex')}`;
          this.codes.add(code);
          const to = new URL(url.searchParams.get('redirect_uri'));
          to.searchParams.set('code', code);
          to.searchParams.set('state', url.searchParams.get('state') || '');
          return send(302, null, { Location: to.href });
        }
        const raw = await readBody(req);
        if (path === 'oauth/token' || path === 'oauth/revoke') {
          const p = Object.fromEntries(new URLSearchParams(raw));
          if (p.client_id !== clientId || p.client_secret !== clientSecret) return send(401, { error: 'invalid_client' });
          if (path === 'oauth/revoke') {
            this.tokens.delete(p.token);
            return send(200, {});
          }
          if (p.grant_type === 'authorization_code' && this.codes.delete(p.code)) return send(200, this.issue());
          if (p.grant_type === 'refresh_token' && this.refreshTokens.has(p.refresh_token)) {
            // A refresh token works once, and the access token before it stops working.
            this.tokens.delete(this.refreshTokens.get(p.refresh_token));
            this.refreshTokens.delete(p.refresh_token);
            this.refreshes++;
            return send(200, this.issue());
          }
          return send(400, { error: 'invalid_grant' });
        }
        const token = (req.headers.authorization || '').replace(/^Bearer /, '');
        if (!this.tokens.has(token)) return send(401, { error: 'invalid_token' });
        const body = raw ? JSON.parse(raw) : {};
        if (req.method === 'GET' && path === `organizations/${this.org}`) return send(200, { id: 'org_cupid', slug: this.org, name: 'Cupid' });
        if (path.startsWith('organizations/') && !path.startsWith(`organizations/${this.org}/`)) return send(404, { error: 'not_found' });
        const m = path.match(/^card_grants\/([^/]+)(?:\/(topup|cancel))?$/);
        const making = req.method === 'POST' && path === `organizations/${this.org}/card_grants`;
        if (!making && !m) return send(404, { error: 'not_found' });
        this.calls.push({ method: req.method, path, body });
        const fail = req.method === 'GET' ? null : this.failNext;
        if (fail) this.failNext = null;
        if (fail === 'refuse') return send(422, { error: 'invalid_operation', messages: ['Insufficient balance'] });
        if (fail === 'drop') return req.socket.destroy();
        let grant;
        if (making) {
          grant = { id: `cdg_${String(this.nextId++).padStart(6, '0')}`, status: 'active', ...body };
          this.grants.set(grant.id, grant);
        } else {
          grant = this.grants.get(decodeURIComponent(m[1]));
          if (!grant) return send(404, { error: 'not_found' });
          if (m[2] && grant.status !== 'active') return send(422, { error: 'invalid_operation', messages: ['This card grant is not active'] });
          if (m[2] === 'topup') grant.amount_cents += body.amount_cents;
          else if (m[2] === 'cancel') grant.status = 'canceled';
          else if (req.method === 'PATCH') Object.assign(grant, body);
        }
        if (fail === 'lost') return req.socket.destroy();
        send(making ? 201 : 200, grant);
      });
      this.url = await listen(this.server, port);
      return this.url;
    },
  };
  return fake;
}
