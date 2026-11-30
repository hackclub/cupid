// Serves the editor (the dist/ folder that build.py makes) on a host name of
// its own, with no dependencies. The site also serves the editor itself, at
// /editor/ (server.js), where games run in the site's sandboxed player; this
// server is for a copy apart from the site.
//
//   EDITOR_DIR   the build to serve (default: ../dist next to platform/)
//   SITE_URL     the address of the YSWS site; written into config.js, so
//                the editor publishes there
//   PORT, HOST   where to listen (default 8080 on 0.0.0.0)
//
// Every response gets security headers. HTML, JavaScript and config.js are
// checked again on each visit; the engine files carry a version in their
// address (?v=), so the browser can keep them for a year.

import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = fileURLToPath(new URL('.', import.meta.url));
const ROOT = resolve(process.env.EDITOR_DIR || join(here, '..', '..', 'dist'));
const PORT = Number(process.env.PORT || 8080);
const HOST = process.env.HOST || '0.0.0.0';
const SITE_URL = String(process.env.SITE_URL || '').replace(/\/+$/, '');

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.wasm': 'application/wasm',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.mp3': 'audio/mpeg',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.love': 'application/octet-stream',
  '.sfx': 'application/json; charset=utf-8',
  '.song': 'application/json; charset=utf-8',
  '.lua': 'text/plain; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
};

// The editor loads its own scripts, plus fflate (zip files) from jsDelivr. It
// talks to the site and to Hackatime, and it frames only its own player.
const CSP = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval' https://cdn.jsdelivr.net",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "media-src 'self' data: blob:",
  "font-src 'self' data: blob:",
  `connect-src 'self' blob: data: https://cdn.jsdelivr.net https://hackatime.hackclub.com${SITE_URL ? ` ${SITE_URL}` : ''}`,
  "worker-src 'self' blob:",
  "frame-src 'self' blob:",
  "child-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'self'",
].join('; ');

function headers(type, { https, cache }) {
  const h = {
    'Content-Type': type,
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'Permissions-Policy': 'camera=(), geolocation=(), payment=(), usb=()',
    'Cross-Origin-Opener-Policy': 'same-origin-allow-popups',
    'Cache-Control': cache,
  };
  if (type.startsWith('text/html')) h['Content-Security-Policy'] = CSP;
  if (https) h['Strict-Transport-Security'] = 'max-age=31536000';
  return h;
}

const configJs = `// Written by serve-editor.mjs from SITE_URL.\nglobalThis.CUPID_CONFIG = ${JSON.stringify(SITE_URL ? { platformUrl: SITE_URL } : {})};\n`;

const server = createServer(async (req, res) => {
  const https = req.headers['x-forwarded-proto'] === 'https';
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { Allow: 'GET, HEAD', 'Content-Type': 'text/plain' }).end('Only GET and HEAD.');
    return;
  }
  let path;
  try {
    path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  } catch {
    res.writeHead(400, { 'Content-Type': 'text/plain' }).end('That address is not valid.');
    return;
  }
  if (path === '/healthz') {
    res.writeHead(200, { 'Content-Type': 'text/plain', 'Cache-Control': 'no-store' }).end('ok');
    return;
  }
  if (path === '/config.js') {
    res.writeHead(200, headers(TYPES['.js'], { https, cache: 'no-cache' }));
    res.end(req.method === 'HEAD' ? undefined : configJs);
    return;
  }
  if (path.endsWith('/')) path += 'index.html';
  const file = normalize(join(ROOT, path));
  if (file !== ROOT && !file.startsWith(ROOT + sep)) {
    res.writeHead(404, { 'Content-Type': 'text/plain' }).end('Not found.');
    return;
  }
  try {
    const info = await stat(file);
    if (!info.isFile()) throw new Error('not a file');
    const type = TYPES[extname(file).toLowerCase()] || 'application/octet-stream';
    const versioned = /[?&]v=/.test(req.url) && /\.(wasm|mjs)$/.test(file);
    const cache = versioned ? 'public, max-age=31536000, immutable' : 'no-cache';
    res.writeHead(200, { ...headers(type, { https, cache }), 'Content-Length': info.size, 'Last-Modified': info.mtime.toUTCString() });
    res.end(req.method === 'HEAD' ? undefined : await readFile(file));
  } catch {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8', 'X-Content-Type-Options': 'nosniff' }).end('Not found.');
  }
});

server.listen(PORT, HOST, () => {
  console.log(`The editor (${ROOT}) is on http://${HOST}:${PORT}; it publishes to ${SITE_URL || 'the address in its settings'}.`);
});
