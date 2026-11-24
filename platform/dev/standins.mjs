// Stand-ins for the services the site talks to, for tests and for trying
// the site on your own computer (dev/run.mjs): Hack Club Auth (OAuth, OIDC
// userinfo and /api/v1/me, as https://auth.hackclub.com/docs describes
// them), Hackatime (OAuth and the /api/v1/authenticated endpoints the site
// uses, from its OpenAPI) and Airtable (records in a table, refusing
// fields the YSWS template doesn't have, as Airtable does).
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

/**
 * Hackatime. users: Hackatime user id -> {apiKey, projects: {name: seconds}}.
 * fake.next is the user id the next OAuth signs in as. In dev (autoHours),
 * a project nobody set gets a few hours, so shipping works out of the box.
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
    failing: false,
    url: null,
    server: null,
    user(id) {
      if (!this.users.has(id)) this.users.set(id, { id, apiKey: `ht_${randomBytes(8).toString('hex')}`, projects: {}, trust: 'blue' });
      return this.users.get(id);
    },
    seconds(u, name) {
      if (!(name in u.projects) && autoHours) {
        let hash = 0;
        for (const c of name) hash = (hash * 31 + c.charCodeAt(0)) >>> 0;
        u.projects[name] = Math.round((1.5 + (hash % 50) / 10) * 3600);
      }
      return u.projects[name] ?? 0;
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
              return page(res, `<span class="tag">STAND-IN</span><h1>Connect Hackatime</h1><p>A pretend Hackatime for trying Cupid locally. Projects get a few hours each by themselves; add more at <code>/dev/add?user=&lt;id&gt;&amp;project=&lt;name&gt;&amp;hours=2</code>.</p><a class="p" href="/oauth/authorize?${new URLSearchParams({ ...p, ok: '1' })}">Allow</a>`);
            }
            const code = randomBytes(12).toString('hex');
            this.codes.set(code, { user: this.next ?? `u${nextId++}`, challenge: p.code_challenge, redirect: p.redirect_uri });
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
            u.projects[name] = this.seconds(u, name) + Math.round(Number(url.searchParams.get('hours') || 1) * 3600);
            return send(200, { user: u.id, project: name, seconds: u.projects[name] });
          }
          if (this.failing) return send(500, { error: 'Internal Server Error' });
          const id = this.tokens.get(String(req.headers.authorization || '').replace(/^Bearer /, ''));
          if (url.pathname.startsWith('/api/v1/authenticated/') && !id) return send(401, { error: 'Unauthorized' });
          const u = this.user(id);
          if (url.pathname === '/api/v1/authenticated/me') {
            return send(200, { id: u.id, emails: ['someone@example.test'], slack_id: 'U0SECRET', github_username: 'someone', trust_factor: { trust_level: u.trust, trust_value: 0 } });
          }
          if (url.pathname === '/api/v1/authenticated/api_keys') return send(200, { token: u.apiKey });
          if (url.pathname === '/api/v1/authenticated/projects') {
            this.projectCalls++;
            this.lastProjectsQuery = Object.fromEntries(url.searchParams);
            const wanted = (url.searchParams.get('projects') || '').split(',').filter(Boolean);
            for (const name of wanted) this.seconds(u, name);
            const projects = Object.keys(u.projects)
              .filter((name) => !wanted.length || wanted.includes(name))
              .map((name) => ({ name, total_seconds: u.projects[name], most_recent_heartbeat: new Date().toISOString(), languages: ['Lua'], archived: false }));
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
// Airtable

// The fields of the YSWS template's "YSWS Project Submission" table.
export const PROGRAM_FIELDS = new Set([
  'Code URL', 'Playable URL', 'How did you hear about this?', 'What are we doing well?', 'How can we improve?',
  'First Name', 'Last Name', 'Email', 'Screenshot', 'Description', 'GitHub Username', 'Address (Line 1)', 'Address (Line 2)',
  'City', 'State / Province', 'Country', 'ZIP / Postal Code', 'Birthday', 'Optional - Override Hours Spent',
  'Optional - Override Hours Spent Justification',
]);

/** Airtable's records API for one base: records by table, checking the token and the field names. */
export function fakeAirtable({ token, baseId, fields = PROGRAM_FIELDS } = {}) {
  let n = 0;
  const fake = {
    records: new Map(), // id -> {table, fields}
    requests: [],
    failNext: 0,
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
        if (this.failNext > 0) {
          this.failNext--;
          return send(503, { error: { type: 'SERVICE_UNAVAILABLE' } });
        }
        const check = (f) => Object.keys(f || {}).find((k) => !fields.has(k));
        if (req.method === 'POST' && !m[3]) {
          const out = [];
          for (const r of body.records || []) {
            const bad = check(r.fields);
            if (bad) return send(422, { error: { type: 'UNKNOWN_FIELD_NAME', message: `Unknown field name: "${bad}"` } });
            const id = `rec${String(++n).padStart(14, '0')}`;
            this.records.set(id, { table, fields: r.fields });
            out.push({ id, fields: r.fields, createdTime: new Date().toISOString() });
          }
          return send(200, { records: out });
        }
        if (req.method === 'PATCH' && m[3]) {
          const rec = this.records.get(m[3]);
          if (!rec) return send(404, { error: { type: 'NOT_FOUND' } });
          const bad = check(body.fields);
          if (bad) return send(422, { error: { type: 'UNKNOWN_FIELD_NAME', message: `Unknown field name: "${bad}"` } });
          Object.assign(rec.fields, body.fields);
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
