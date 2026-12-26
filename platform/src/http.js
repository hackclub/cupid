// Responses, errors, cookies, security headers and CORS. Handlers work with
// the web's Request and Response (as Node's fetch does); server.js converts
// to and from Node's http module.

import { createHash } from 'node:crypto';

/** An error with an HTTP status and a message that's safe to show people. */
export class HttpError extends Error {
  constructor(status, message, extra = {}) {
    super(message);
    this.status = status;
    this.extra = extra;
  }
}

export function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...headers,
    },
  });
}

export function redirect(location, status = 302, headers = {}) {
  return new Response(null, { status, headers: { Location: location, 'Cache-Control': 'no-store', ...headers } });
}

export function errorResponse(e) {
  if (e instanceof HttpError) {
    const headers = {};
    if (e.extra.retryAfter) headers['Retry-After'] = String(e.extra.retryAfter);
    if (e.extra.allow) headers.Allow = e.extra.allow;
    const { retryAfter, allow, ...rest } = e.extra;
    return json({ error: e.message, ...rest }, e.status, headers);
  }
  console.error(e?.stack || e);
  return json({ error: 'Something went wrong on our side. Please try again.' }, 500);
}

/** The request's JSON body (at most 16 KB, or max bytes), or a 4xx. */
export async function readJson(request, max = 16 * 1024) {
  if (!/^application\/json/i.test(request.headers.get('Content-Type') || '')) {
    throw new HttpError(415, 'The request must be JSON (Content-Type: application/json).');
  }
  if (Number(request.headers.get('Content-Length') || 0) > max) throw new HttpError(413, 'That request is too big.');
  let text;
  try {
    text = await request.text();
  } catch {
    throw new HttpError(400, "The request couldn't be read.");
  }
  if (text.length > max) throw new HttpError(413, 'That request is too big.');
  try {
    const body = JSON.parse(text);
    if (body && typeof body === 'object' && !Array.isArray(body)) return body;
  } catch { /* below */ }
  throw new HttpError(400, 'The request must be a JSON object.');
}

/** A JSON body if there is one, else {} (for POSTs whose body is optional). */
export async function readOptionalJson(request, max) {
  if (!request.headers.get('Content-Type')) {
    try { await request.text(); } catch { /* nothing to read */ }
    return {};
  }
  return readJson(request, max);
}

/** decodeURIComponent, or null for malformed percent-encoding (/%E0) instead of throwing. */
export function decodePart(s) {
  try {
    return decodeURIComponent(s);
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Cookies

export function readCookie(request, name) {
  for (const part of (request.headers.get('Cookie') || '').split(';')) {
    const i = part.indexOf('=');
    if (i <= 0 || part.slice(0, i).trim() !== name) continue;
    // A value that isn't valid percent-encoding counts as no cookie:
    // throwing would fail every request from that browser.
    const value = decodePart(part.slice(i + 1).trim());
    if (value !== null) return value;
  }
  return null;
}

/** A Set-Cookie value: HttpOnly, SameSite=Lax, Secure on https. maxAge in seconds (0 deletes it). Host-only (no Domain), so a player host never gets it. */
export function cookie(config, name, value, { maxAge, path = '/' } = {}) {
  const parts = [`${name}=${encodeURIComponent(value)}`, `Path=${path}`, 'HttpOnly', 'SameSite=Lax'];
  if (maxAge != null) parts.push(`Max-Age=${maxAge}`);
  if (config.secureCookies) parts.push('Secure');
  return parts.join('; ');
}

// ---------------------------------------------------------------------------
// Security headers

// The site's pages (Nuxt's): only this site's own scripts and images, plus
// the few inline scripts Nuxt writes into a page, allowed by their hashes
// (scriptHashes); games run in the player, in an iframe (from PLAYER_URL
// when it's set). Vue sets some style attributes, hence 'unsafe-inline' for
// styles only.
function siteCsp(config, scriptHashes = []) {
  const frames = ["'self'", config.playerOrigin].filter(Boolean).join(' ');
  const hashes = scriptHashes.map((h) => ` '${h}'`).join('');
  return [
    "default-src 'self'",
    `script-src 'self'${hashes}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob: https:",
    "font-src 'self'",
    "connect-src 'self'",
    `frame-src ${frames}`,
    "media-src 'none'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join('; ');
}

// The player runs the engine (WebAssembly, plus the JIT compiling Lua to
// WebAssembly at run time, hence 'wasm-unsafe-eval'). player.html has one
// inline handler (oncontextmenu="event.preventDefault()"), allowed by hash.
// connect-src: the game file and the engine, from this server.
// sandbox: the same as the frames that hold the player, with
// allow-same-origin only on the player's own host.
function playerCsp(config, onPlayerHost) {
  const self = ["'self'", config.publicOrigin, config.playerOrigin].filter(Boolean).join(' ');
  return [
    "default-src 'self'",
    `script-src ${self} 'wasm-unsafe-eval' 'unsafe-hashes' 'sha256-cwPror8N/Ds4hiaerviPOQ1rJd1zjNrEPnNZvr5x7Z8='`,
    `style-src ${self} 'unsafe-inline'`,
    "img-src 'self' data: blob:",
    "media-src 'self' data: blob:",
    `connect-src ${self}`,
    "worker-src 'self' blob:",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
    `frame-ancestors ${config.publicOrigin}`,
    `sandbox allow-scripts allow-pointer-lock allow-downloads${onPlayerHost ? ' allow-same-origin' : ''}`,
  ].join('; ');
}

// The editor (Nuxt's page at /editor): this site's own scripts, plus the
// inline scripts Nuxt writes into the page, by hash (scriptHashes); from
// jsDelivr only the zip library it pins (app/editor/exporter.js). It talks
// only to this site, and it frames only the player, which runs games in a
// sandbox (or on PLAYER_URL's host).
const FFLATE = 'https://cdn.jsdelivr.net/npm/fflate@0.8.2/';
function editorCsp(config, scriptHashes = []) {
  const frames = ["'self'", config.playerOrigin].filter(Boolean).join(' ');
  const hashes = scriptHashes.map((h) => ` '${h}'`).join('');
  return [
    "default-src 'self'",
    `script-src 'self'${hashes} ${FFLATE}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "media-src 'self' data: blob:",
    "font-src 'self' data: blob:",
    `connect-src 'self' blob: data: ${FFLATE}`,
    "worker-src 'self' blob:",
    `frame-src ${frames} blob:`,
    `child-src ${frames} blob:`,
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'self'",
  ].join('; ');
}

// JSON, game files and images are never documents.
const FILE_CSP = "default-src 'none'; frame-ancestors 'none'; sandbox";

// Games get no camera, microphone or location (LÖVE's audio recording would
// ask for the microphone).
const PERMISSIONS = 'camera=(), microphone=(), geolocation=(), payment=(), usb=(), serial=(), hid=(), display-capture=()';

/**
 * Adds the headers every response gets. kind: 'site' | 'auth' | 'player' | 'editor' | 'file'.
 * extra.scriptHashes: for 'editor', 'site' and 'auth', the hashes of the
 * page's inline scripts. extra.onPlayerHost: for 'player', whether it's
 * served from PLAYER_URL's host.
 * 'auth' pages (sign-in, the editor's sign-in popup) are like 'site' pages
 * but without Cross-Origin-Opener-Policy, which would cut the popup off from
 * the editor that opened it.
 */
export function withSecurityHeaders(res, kind, config, extra = {}) {
  const h = res.headers;
  h.set('X-Content-Type-Options', 'nosniff');
  h.set('Referrer-Policy', kind === 'auth' ? 'no-referrer' : 'strict-origin-when-cross-origin');
  h.set('Permissions-Policy', PERMISSIONS);
  if (kind === 'player') {
    h.set('Content-Security-Policy', playerCsp(config, extra.onPlayerHost));
  } else if (kind === 'editor') {
    // The editor opens pop-outs and the sign-in popup, so it keeps its
    // openers (same-origin-allow-popups).
    h.set('Content-Security-Policy', editorCsp(config, extra.scriptHashes));
    h.set('X-Frame-Options', 'SAMEORIGIN');
    h.set('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
  } else if (kind === 'site' || kind === 'auth') {
    h.set('Content-Security-Policy', siteCsp(config, extra.scriptHashes));
    h.set('X-Frame-Options', 'DENY');
    if (kind === 'site') h.set('Cross-Origin-Opener-Policy', 'same-origin');
  } else {
    h.set('Content-Security-Policy', FILE_CSP);
    h.set('X-Frame-Options', 'DENY');
  }
  if (config.secureCookies) h.set('Strict-Transport-Security', 'max-age=31536000');
  return res;
}

/**
 * The headers for one of the site's pages (Nuxt renders them:
 * server/plugins/security.ts), as an object: 'editor' for the editor's
 * pages, 'auth' for the sign-in pages (no Cross-Origin-Opener-Policy, so the
 * editor's sign-in window can answer it), 'site' for the rest. html: the
 * page, for the hashes of its inline scripts.
 */
export function pageHeaders(kind, config, html = '') {
  const scriptHashes = [];
  for (const m of String(html).matchAll(/<script(\s[^>]*)?>([\s\S]*?)<\/script>/gi)) {
    const attrs = m[1] || '';
    if (/\ssrc\s*=/i.test(attrs)) continue;
    // JSON (Nuxt's payload) is data, not a script, and needs no hash. Import
    // maps (type="importmap") do: the browser checks them against script-src.
    const type = /\stype\s*=\s*["']?([^"'\s>]+)/i.exec(attrs)?.[1]?.toLowerCase();
    if (type === 'application/json' || type?.endsWith('+json')) continue;
    scriptHashes.push(`sha256-${createHash('sha256').update(m[2]).digest('base64')}`);
  }
  const res = withSecurityHeaders(new Response(null), kind, config, { scriptHashes: [...new Set(scriptHashes)] });
  return Object.fromEntries(res.headers.entries());
}

// ---------------------------------------------------------------------------
// CORS: the editor runs on another origin and publishes, updates, deletes
// and remixes games with an editor token (never cookies: no
// Access-Control-Allow-Credentials). Only EDITOR_ORIGINS get CORS headers.

export function allowedOrigin(request, config) {
  const origin = request.headers.get('Origin');
  if (!origin) return null;
  return config.editorOrigins.includes(origin) || config.editorOrigins.includes('*') ? origin : null;
}

export function withCors(res, request, config) {
  const origin = allowedOrigin(request, config);
  res.headers.append('Vary', 'Origin');
  if (origin) {
    res.headers.set('Access-Control-Allow-Origin', origin);
    res.headers.set('Access-Control-Expose-Headers', 'Retry-After');
  }
  return res;
}

/**
 * Public files the sandboxed player fetches (the engine, a game's .love):
 * the sandbox has no origin of its own, so they need CORS for everyone.
 * Never with credentials, so no cookie ever goes along.
 */
export function withPublicCors(res) {
  res.headers.set('Access-Control-Allow-Origin', '*');
  res.headers.set('Cross-Origin-Resource-Policy', 'cross-origin');
  return res;
}

export function preflight(request, config) {
  const origin = allowedOrigin(request, config);
  if (!origin) return new Response(null, { status: 403, headers: { Vary: 'Origin' } });
  return new Response(null, {
    status: 204,
    headers: {
      'Access-Control-Allow-Origin': origin,
      'Access-Control-Allow-Methods': 'GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS',
      'Access-Control-Allow-Headers': 'Authorization, Content-Type',
      'Access-Control-Max-Age': '600',
      Vary: 'Origin',
    },
  });
}
