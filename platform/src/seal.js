// Secrets at rest: OAuth tokens (Hack Club Auth, Hackatime) and the
// shipping addresses on shop orders. AES-256-GCM with a key derived from
// SECRET for each purpose, and the row's id as associated data, so a value
// copied to another row (or another column) doesn't decrypt. Stored as
// v1.<iv>.<ciphertext>.<tag> (base64url).

import { createCipheriv, createDecipheriv, createHmac, randomBytes } from 'node:crypto';

const keys = new Map();
function keyFor(secret, purpose) {
  const id = `${purpose}\n${secret}`;
  let key = keys.get(id);
  if (!key) {
    key = createHmac('sha256', secret).update(`cupid|${purpose}|v1`).digest();
    keys.set(id, key);
  }
  return key;
}

/** Encrypts text for (purpose, id). */
export function seal(config, purpose, id, text) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', keyFor(config.secret, purpose), iv);
  cipher.setAAD(Buffer.from(`${purpose}|${id}`));
  const data = Buffer.concat([cipher.update(String(text), 'utf8'), cipher.final()]);
  return ['v1', iv, data, cipher.getAuthTag()].map((p) => (typeof p === 'string' ? p : p.toString('base64url'))).join('.');
}

/** The text, or null if it doesn't decrypt (SECRET changed, another row's value, or tampered with). */
export function unseal(config, purpose, id, stored) {
  const [version, iv, data, tag] = String(stored || '').split('.');
  if (version !== 'v1' || !iv || !data || !tag) return null;
  try {
    const decipher = createDecipheriv('aes-256-gcm', keyFor(config.secret, purpose), Buffer.from(iv, 'base64url'));
    decipher.setAAD(Buffer.from(`${purpose}|${id}`));
    decipher.setAuthTag(Buffer.from(tag, 'base64url'));
    return Buffer.concat([decipher.update(Buffer.from(data, 'base64url')), decipher.final()]).toString('utf8');
  } catch {
    return null;
  }
}

/** seal() for a JSON value. */
export const sealJson = (config, purpose, id, value) => seal(config, purpose, id, JSON.stringify(value));

/** unseal() for a JSON value; null when it doesn't decrypt or parse. */
export function unsealJson(config, purpose, id, stored) {
  const text = unseal(config, purpose, id, stored);
  if (text === null) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}
