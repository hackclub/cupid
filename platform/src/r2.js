// Cloudflare R2 (S3-compatible), for uploaded files (storage.js). Requests
// are signed with AWS Signature Version 4 here, with node:crypto, instead of
// pulling in an AWS SDK: path-style URLs on
// https://<account>.r2.cloudflarestorage.com/<bucket>/<key>, region "auto".
// The bucket stays private; the site fetches objects and passes them on.
//
// https://docs.aws.amazon.com/IAM/latest/UserGuide/reference_sigv-create-signed-request.html
// https://developers.cloudflare.com/r2/api/s3/api/

import { createHash, createHmac } from 'node:crypto';

export const EMPTY_SHA256 = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';
const TIMEOUT = 15_000;
const UPLOAD_TIMEOUT = 120_000;

const sha256Hex = (data) => createHash('sha256').update(data).digest('hex');
const hmac = (key, data) => createHmac('sha256', key).update(data).digest();

/** Percent-encoding as SigV4 wants it: everything but A-Z a-z 0-9 - . _ ~ (and / in paths). */
export function uriEncode(text, { keepSlash = false } = {}) {
  return [...Buffer.from(String(text), 'utf8')].map((b) => {
    const c = String.fromCharCode(b);
    if (/[A-Za-z0-9\-._~]/.test(c) || (keepSlash && c === '/')) return c;
    return `%${b.toString(16).toUpperCase().padStart(2, '0')}`;
  }).join('');
}

/**
 * Signs a request: returns the headers to send, with x-amz-date,
 * x-amz-content-sha256 and Authorization added. url is absolute; headers
 * are lower-case names (host is taken from the URL); payloadHash is the
 * body's SHA-256 in hex (EMPTY_SHA256 for none). Every header given is signed.
 */
export function signRequest({ method, url, headers = {}, payloadHash = EMPTY_SHA256, accessKeyId, secretAccessKey, region, service = 's3', date = new Date() }) {
  const u = new URL(url);
  const amzDate = date.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  const day = amzDate.slice(0, 8);
  const all = { ...headers, host: u.host, 'x-amz-date': amzDate };
  if (service === 's3') all['x-amz-content-sha256'] = payloadHash;
  const names = Object.keys(all).map((n) => n.toLowerCase()).sort();
  const lower = Object.fromEntries(Object.entries(all).map(([k, v]) => [k.toLowerCase(), v]));
  const canonicalHeaders = names.map((n) => `${n}:${String(lower[n]).trim().replace(/\s+/g, ' ')}\n`).join('');
  const signedHeaders = names.join(';');
  const query = [...u.searchParams].map(([k, v]) => [uriEncode(k), uriEncode(v)])
    .sort(([a, x], [b, y]) => (a < b ? -1 : a > b ? 1 : x < y ? -1 : x > y ? 1 : 0))
    .map(([k, v]) => `${k}=${v}`).join('&');
  // The path is already encoded (objectUrl does it), and S3 doesn't encode it twice.
  const canonical = [method, u.pathname || '/', query, canonicalHeaders, signedHeaders, payloadHash].join('\n');
  const scope = `${day}/${region}/${service}/aws4_request`;
  const toSign = ['AWS4-HMAC-SHA256', amzDate, scope, sha256Hex(canonical)].join('\n');
  const key = hmac(hmac(hmac(hmac(`AWS4${secretAccessKey}`, day), region), service), 'aws4_request');
  const signature = createHmac('sha256', key).update(toSign).digest('hex');
  return {
    ...all,
    authorization: `AWS4-HMAC-SHA256 Credential=${accessKeyId}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
  };
}

/** An error from R2, with its HTTP status and S3 error code. */
async function failure(res, what, body = null) {
  const text = body ?? await res.text().catch(() => '');
  const code = /<Code>([^<]{1,80})<\/Code>/.exec(text)?.[1];
  const err = new Error(`R2 ${what} answered ${res.status}${code ? ` (${code})` : ''}`);
  err.status = res.status;
  err.code = code;
  return err;
}

/** A client for one bucket: {put, get, head, delete, copy, checkBucket}. */
export function r2Client(cfg) {
  const objectUrl = (key) => `${cfg.endpoint}/${uriEncode(cfg.bucket)}/${uriEncode(key, { keepSlash: true })}`;
  const send = async (method, url, { headers = {}, body, payloadHash, timeout = TIMEOUT } = {}) => {
    const signed = signRequest({ method, url, headers, payloadHash, accessKeyId: cfg.accessKeyId, secretAccessKey: cfg.secretAccessKey, region: cfg.region });
    delete signed.host;
    // The timeout covers the answer's headers; a body being streamed to a
    // slow visitor may take longer.
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(new Error(`R2 ${method} timed out`)), timeout);
    try {
      return await fetch(url, { method, headers: signed, body, signal: abort.signal, duplex: body ? 'half' : undefined });
    } finally {
      clearTimeout(timer);
    }
  };
  return {
    /** Uploads bytes; sha256 is their hex SHA-256 (signed, and checked by R2). */
    async put(key, bytes, contentType, sha256) {
      const res = await send('PUT', objectUrl(key), {
        headers: { 'content-type': contentType }, body: bytes, payloadHash: sha256, timeout: UPLOAD_TIMEOUT,
      });
      if (!res.ok) throw await failure(res, `PUT ${key}`);
      await res.arrayBuffer().catch(() => {});
    },
    /** The object as a fetch Response (stream its body), or null if there's none. */
    async get(key) {
      const res = await send('GET', objectUrl(key));
      if (res.status === 404) {
        await res.body?.cancel().catch(() => {});
        return null;
      }
      if (!res.ok) throw await failure(res, `GET ${key}`);
      return res;
    },
    /** {size, etag, contentType}, or null if there's no such object. */
    async head(key) {
      const res = await send('HEAD', objectUrl(key));
      if (res.status === 404) return null;
      if (!res.ok) throw await failure(res, `HEAD ${key}`);
      return { size: Number(res.headers.get('content-length')), etag: res.headers.get('etag'), contentType: res.headers.get('content-type') };
    },
    /** Deletes an object (one that's already gone is fine). */
    async delete(key) {
      const res = await send('DELETE', objectUrl(key));
      if (!res.ok && res.status !== 404) throw await failure(res, `DELETE ${key}`);
      await res.arrayBuffer().catch(() => {});
    },
    /** Copies an object inside the bucket (no bytes go through the site). */
    async copy(fromKey, toKey) {
      const res = await send('PUT', objectUrl(toKey), {
        headers: { 'x-amz-copy-source': `/${uriEncode(cfg.bucket)}/${uriEncode(fromKey, { keepSlash: true })}` },
        timeout: UPLOAD_TIMEOUT,
      });
      const text = await res.text().catch(() => '');
      // S3 can answer 200 with an error in the body for a copy.
      if (!res.ok || /<Error>/.test(text)) throw await failure(res, `copy ${fromKey}`, text);
    },
    /** Throws unless the bucket is there and the keys can reach it. */
    async checkBucket() {
      const res = await send('HEAD', `${cfg.endpoint}/${uriEncode(cfg.bucket)}`);
      if (!res.ok) throw await failure(res, `HEAD bucket ${cfg.bucket}`);
    },
  };
}
