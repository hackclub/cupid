// A stand-in for Cloudflare R2, for the tests: a tiny S3-compatible server
// (path-style /<bucket>/<key>) with PUT (and PUT with x-amz-copy-source),
// GET (with If-None-Match), HEAD (objects and the bucket) and DELETE, kept
// in memory. It checks every request's AWS Signature Version 4 for real: it
// rebuilds the canonical request from what arrived, signs it with the
// secret key itself (this file doesn't use the site's signer), and refuses
// a mismatch with 403 SignatureDoesNotMatch, as R2 does. It also refuses a
// body whose SHA-256 isn't the signed x-amz-content-sha256, and an
// x-amz-date more than 15 minutes off.

import { createServer } from 'node:http';
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';

const sha256 = (data) => createHash('sha256').update(data).digest('hex');
const md5 = (data) => createHash('md5').update(data).digest('hex');
const EMPTY = sha256('');

function s3Error(res, status, code, message = code) {
  res.writeHead(status, { 'Content-Type': 'application/xml' });
  res.end(`<?xml version="1.0" encoding="UTF-8"?><Error><Code>${code}</Code><Message>${message}</Message></Error>`);
}

/** Checks a request's SigV4 Authorization: null if it's good, else [status, code, message]. */
function checkSignature(req, body, { accessKeyId, secretAccessKey, region }) {
  const auth = String(req.headers.authorization || '');
  const m = /^AWS4-HMAC-SHA256 Credential=([^/]+)\/(\d{8})\/([^/]+)\/s3\/aws4_request, ?SignedHeaders=([a-z0-9;-]+), ?Signature=([0-9a-f]{64})$/.exec(auth);
  if (!m) return [403, 'AccessDenied', 'Missing or malformed Authorization'];
  const [, keyId, day, reg, signedList, signature] = m;
  if (keyId !== accessKeyId) return [403, 'InvalidAccessKeyId', 'Unknown access key'];
  if (reg !== region) return [400, 'AuthorizationHeaderMalformed', `Region must be ${region}`];
  const amzDate = String(req.headers['x-amz-date'] || '');
  if (!/^\d{8}T\d{6}Z$/.test(amzDate) || amzDate.slice(0, 8) !== day) return [403, 'AccessDenied', 'Bad x-amz-date'];
  const when = Date.UTC(+amzDate.slice(0, 4), +amzDate.slice(4, 6) - 1, +amzDate.slice(6, 8), +amzDate.slice(9, 11), +amzDate.slice(11, 13), +amzDate.slice(13, 15));
  if (Math.abs(Date.now() - when) > 15 * 60_000) return [403, 'RequestTimeTooSkewed', 'x-amz-date is too far off'];
  const signed = signedList.split(';');
  for (const required of ['host', 'x-amz-date', 'x-amz-content-sha256']) {
    if (!signed.includes(required)) return [403, 'AccessDenied', `${required} must be signed`];
  }
  const payloadHash = String(req.headers['x-amz-content-sha256'] || '');
  if (payloadHash !== 'UNSIGNED-PAYLOAD' && payloadHash !== sha256(body)) return [400, 'XAmzContentSHA256Mismatch', 'The body is not what was signed'];
  const url = new URL(req.url, 'http://x');
  const enc = (s) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
  const query = [...url.searchParams].map(([k, v]) => `${enc(k)}=${enc(v)}`).sort().join('&');
  const headers = signed.map((name) => `${name}:${String(req.headers[name] ?? '').trim().replace(/\s+/g, ' ')}\n`).join('');
  const canonical = [req.method, url.pathname, query, headers, signedList, payloadHash].join('\n');
  const scope = `${day}/${region}/s3/aws4_request`;
  const toSign = `AWS4-HMAC-SHA256\n${amzDate}\n${scope}\n${sha256(canonical)}`;
  let key = Buffer.from(`AWS4${secretAccessKey}`);
  for (const part of [day, region, 's3', 'aws4_request']) key = createHmac('sha256', key).update(part).digest();
  const expected = createHmac('sha256', key).update(toSign).digest('hex');
  if (!timingSafeEqual(Buffer.from(expected), Buffer.from(signature))) return [403, 'SignatureDoesNotMatch', 'The signature does not match'];
  return null;
}

/**
 * fakeR2({accessKeyId, secretAccessKey, bucket}): {start(port), url, objects,
 * requests, refused, failWhen, server}. objects maps key → {body, type, etag}.
 * failWhen(method, key), when set, picks one request to answer with a 503.
 */
export function fakeR2({ accessKeyId, secretAccessKey, bucket, region = 'auto' }) {
  const fake = {
    objects: new Map(),
    requests: [],
    refused: [],
    failWhen: null,
    server: null,
    url: null,
    async start(port = 0) {
      fake.server = createServer((req, res) => handle(req, res).catch((e) => s3Error(res, 500, 'InternalError', e.message)));
      await new Promise((resolve, reject) => {
        fake.server.once('error', reject);
        fake.server.listen(port, '127.0.0.1', resolve);
      });
      fake.url = `http://127.0.0.1:${fake.server.address().port}`;
      return fake;
    },
  };

  async function handle(req, res) {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const body = Buffer.concat(chunks);
    const problem = checkSignature(req, body, { accessKeyId, secretAccessKey, region });
    const path = new URL(req.url, 'http://x').pathname;
    const [, b, ...rest] = path.split('/');
    const key = rest.map(decodeURIComponent).join('/');
    fake.requests.push({ method: req.method, key, ifNoneMatch: req.headers['if-none-match'] || null });
    if (problem) {
      fake.refused.push({ method: req.method, key, code: problem[1] });
      return s3Error(res, ...problem);
    }
    if (decodeURIComponent(b || '') !== bucket) return s3Error(res, 404, 'NoSuchBucket');
    if (fake.failWhen?.(req.method, key)) {
      fake.failWhen = null;
      return s3Error(res, 503, 'ServiceUnavailable', 'Please try again');
    }
    if (!key) {
      if (req.method === 'HEAD') return res.writeHead(200).end();
      return s3Error(res, 501, 'NotImplemented');
    }
    const obj = fake.objects.get(key);
    if (req.method === 'PUT') {
      const source = req.headers['x-amz-copy-source'];
      if (source) {
        const [, sb, ...sk] = decodeURIComponent(String(source)).split('/');
        const from = sb === bucket ? fake.objects.get(sk.join('/')) : null;
        if (!from) return s3Error(res, 404, 'NoSuchKey', 'The copy source does not exist');
        fake.objects.set(key, { ...from });
        res.writeHead(200, { 'Content-Type': 'application/xml' });
        return res.end(`<?xml version="1.0" encoding="UTF-8"?><CopyObjectResult><ETag>"${from.etag}"</ETag></CopyObjectResult>`);
      }
      const etag = md5(body);
      fake.objects.set(key, { body, type: req.headers['content-type'] || 'application/octet-stream', etag });
      res.writeHead(200, { ETag: `"${etag}"` });
      return res.end();
    }
    if (req.method === 'DELETE') {
      fake.objects.delete(key);
      return res.writeHead(204).end();
    }
    if (req.method === 'GET' || req.method === 'HEAD') {
      if (!obj) return req.method === 'HEAD' ? res.writeHead(404).end() : s3Error(res, 404, 'NoSuchKey');
      const headers = { 'Content-Type': obj.type, 'Content-Length': String(obj.body.length), ETag: `"${obj.etag}"` };
      if (req.headers['if-none-match'] === `"${obj.etag}"`) return res.writeHead(304, { ETag: headers.ETag }).end();
      res.writeHead(200, headers);
      return res.end(req.method === 'HEAD' ? undefined : obj.body);
    }
    return s3Error(res, 405, 'MethodNotAllowed');
  }

  return fake;
}

export { EMPTY as EMPTY_SHA256 };
