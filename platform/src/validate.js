// Checks for what people publish and sign up with: titles, descriptions,
// devlogs, comments, usernames, display names, the word filter, images,
// avatars, links and report reasons.

import { crc32 } from 'node:zlib';
import blocked from '../config/blocked-words.json' with { type: 'json' };
import { HttpError } from './http.js';

export const LIMITS = {
  title: 60,
  displayName: 40,
  description: 1000,
  note: 500,
  devlog: 2000,
  comment: 1000,
  feedback: 2000,
  avatarSide: 256,
  avatarBytes: 100 * 1024,
  thumbnailSide: 4096,
  imageSide: 8192,
  itemName: 80,
  itemDescription: 1000,
};

export const REPORT_REASONS = [
  { id: 'sexual', label: 'Sexual or inappropriate content' },
  { id: 'hate', label: 'Hate, bullying or harassment' },
  { id: 'violence', label: 'Graphic violence or self-harm' },
  { id: 'personal-info', label: "Shares someone's personal information" },
  { id: 'scam', label: 'Scam, spam or something misleading' },
  { id: 'stolen', label: "Copied someone else's work" },
  { id: 'other', label: 'Something else' },
];

const invalid = (field, message) => new HttpError(422, message, { field });

// ---------------------------------------------------------------------------
// Text

// Control characters (other than newlines and tabs in descriptions) and
// invisible formatting characters that can hide or reorder text.
const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f​-‏‪-‮⁠-⁤⁦-⁯﻿]/g;

// Spaces at the end of a line. The lookbehind starts a match only where a run
// of spaces starts: without it, a long run is scanned again from each of its
// spaces, and a megabyte of them would hold the server up for minutes.
const LINE_END_SPACES = /(?<![ \u00a0])[ \u00a0]+\n/g;

export function cleanTitle(value) {
  if (typeof value !== 'string') throw invalid('title', 'Give the game a title.');
  const title = value.normalize('NFC').replace(CONTROL, '').replace(/\s+/g, ' ').trim();
  if (!title) throw invalid('title', 'Give the game a title.');
  if ([...title].length > LIMITS.title) throw invalid('title', `The title is too long (${LIMITS.title} characters at most).`);
  if (!/[\p{L}\p{N}]/u.test(title)) throw invalid('title', 'The title needs at least one letter or number.');
  checkWords('title', title);
  return title;
}

export function cleanDescription(value) {
  if (value == null) return '';
  if (typeof value !== 'string') throw invalid('description', 'The description must be text.');
  const text = value.normalize('NFC')
    .replace(/\r\n?/g, '\n')
    .replace(CONTROL, '')
    .replace(/\t/g, ' ')
    .replace(LINE_END_SPACES, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  if ([...text].length > LIMITS.description) throw invalid('description', `The description is too long (${LIMITS.description} characters at most).`);
  checkWords('description', text);
  return text;
}

export function cleanNote(value) {
  if (value == null) return '';
  if (typeof value !== 'string') throw invalid('note', 'The note must be text.');
  const text = value.normalize('NFC').replace(/\r\n?/g, '\n').replace(CONTROL, '').trim();
  if ([...text].length > LIMITS.note) throw invalid('note', `The note is too long (${LIMITS.note} characters at most).`);
  return text;
}

// ---------------------------------------------------------------------------
// Word filter (config/blocked-words.json)

const LOOKALIKES = { 0: 'o', 1: 'i', '!': 'i', '|': 'i', 3: 'e', 4: 'a', '@': 'a', 5: 's', $: 's', 7: 't', '+': 't', 8: 'b', 9: 'g' };
const ENDINGS = ['', 's', 'es', 'ed', 'er', 'ers', 'ing', 'z'];

const WORDS = new Set(blocked.words);
const ANYWHERE = blocked.anywhere;
const PHRASES = blocked.phrases || [];

function matchesWord(token) {
  for (const end of ENDINGS) {
    if (end && !token.endsWith(end)) continue;
    if (WORDS.has(token.slice(0, token.length - end.length))) return true;
  }
  return ANYWHERE.some((w) => token.includes(w));
}

/** Returns the first blocked word or phrase in text, or null. */
export function findBlockedWord(text) {
  const base = text.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase();
  const letters = [...base].map((c) => LOOKALIKES[c] ?? c).join('');
  for (const raw of letters.split(/\s+/)) {
    if (!raw) continue;
    // "dumb-word" is checked as "dumb" and "word", "w.o.r.d" as "word", and
    // stretched letters ("wooooord") as both one and two of them.
    const parts = [...raw.split(/[^a-z]+/), raw.replace(/[^a-z]/g, '')];
    const candidates = new Set(parts.flatMap((p) => [p, p.replace(/(.)\1{2,}/g, '$1'), p.replace(/(.)\1{2,}/g, '$1$1')]));
    for (const c of candidates) if (c && matchesWord(c)) return c;
  }
  const spaced = ` ${letters.replace(/[^a-z]+/g, ' ').trim()} `;
  for (const phrase of PHRASES) if (spaced.includes(` ${phrase} `)) return phrase;
  return null;
}

function checkWords(field, text) {
  if (findBlockedWord(text)) {
    throw invalid(field, `The ${field} has a word that isn't allowed here. Please change it.`);
  }
}

// ---------------------------------------------------------------------------
// Accounts

// Names that would look official, or clash with the site's own pages.
const RESERVED = new Set([
  'admin', 'administrator', 'mod', 'moderator', 'moderators', 'staff', 'support', 'help', 'cupid', 'official', 'hearts', 'coins', 'shop', 'review', 'admin-team', 'devlogs', 'ysws',
  'hackclub', 'hack-club', 'hack_club', 'root', 'system', 'api', 'play', 'player', 'account', 'settings',
  'signin', 'signup', 'signout', 'login', 'logout', 'register', 'recover', 'reset', 'auth', 'editor', 'u', 'source',
  'user', 'users', 'games', 'game', 'new', 'null', 'undefined', 'anonymous', 'everyone', 'nobody',
]);

export const USERNAME_RULES = '3–20 characters: lowercase letters, numbers, - or _. Start with a letter or number.';

export function cleanUsername(value) {
  if (typeof value !== 'string' || !value.trim()) throw invalid('username', 'Pick a username.');
  const name = value.trim().toLowerCase();
  if (!/^[a-z0-9][a-z0-9_-]{2,19}$/.test(name)) throw invalid('username', `Use ${USERNAME_RULES}`);
  if (RESERVED.has(name)) throw invalid('username', 'That username is taken. Try another one.');
  if (findBlockedWord(name.replace(/[_-]/g, ' ')) || findBlockedWord(name)) {
    throw invalid('username', "That username has a word that isn't allowed here. Try another one.");
  }
  return name;
}

export function cleanDisplayName(value, fallback) {
  if (value == null || (typeof value === 'string' && !value.trim())) return fallback;
  if (typeof value !== 'string') throw invalid('displayName', 'The display name must be text.');
  const name = value.normalize('NFC').replace(CONTROL, '').replace(/\s+/g, ' ').trim();
  if ([...name].length > LIMITS.displayName) throw invalid('displayName', `Display names are ${LIMITS.displayName} characters at most.`);
  if (!/[\p{L}\p{N}]/u.test(name)) throw invalid('displayName', 'The display name needs at least one letter or number.');
  if (findBlockedWord(name)) throw invalid('displayName', "The display name has a word that isn't allowed here. Please change it.");
  return name;
}

export function cleanEngineVersion(value) {
  if (value == null || value === '') return '';
  if (typeof value !== 'string' || value.length > 32 || !/^[0-9A-Za-z.+-]+$/.test(value)) {
    throw invalid('engineVersion', 'engineVersion must look like "0.2.0".');
  }
  return value;
}

/** Checks a PNG's signature and header; returns {width, height}. */
export function inspectPng(bytes) {
  const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (bytes.length < 33 || sig.some((b, i) => bytes[i] !== b)) {
    throw invalid('thumbnail', 'The thumbnail must be a PNG image.');
  }
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const type = String.fromCharCode(...bytes.subarray(12, 16));
  if (dv.getUint32(8) !== 13 || type !== 'IHDR') throw invalid('thumbnail', 'The thumbnail PNG is damaged.');
  const width = dv.getUint32(16);
  const height = dv.getUint32(20);
  if (!width || !height || width > LIMITS.thumbnailSide || height > LIMITS.thumbnailSide) {
    throw invalid('thumbnail', `The thumbnail must be at most ${LIMITS.thumbnailSide}×${LIMITS.thumbnailSide} pixels.`);
  }
  return { width, height };
}

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
// Bit depths each PNG color type allows.
const PNG_DEPTHS = { 0: [1, 2, 4, 8, 16], 2: [8, 16], 3: [1, 2, 4, 8], 4: [8, 16], 6: [8, 16] };

/**
 * Checks an avatar: a real PNG (the signature, an IHDR that makes sense,
 * every chunk whole with a right checksum, image data, and nothing after
 * IEND), square, at most 256×256 pixels and 100 KB. Returns {width, height}.
 */
export function inspectAvatar(bytes) {
  const bad = () => invalid('avatar', 'The avatar must be a PNG image.');
  if (bytes.length > LIMITS.avatarBytes) throw invalid('avatar', `The avatar is too big. It can be at most ${LIMITS.avatarBytes / 1024} KB.`);
  if (bytes.length < 8 + 25 + 12 || PNG_SIGNATURE.some((b, i) => bytes[i] !== b)) throw bad();
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset = 8;
  let header = null;
  let data = false;
  for (let n = 0; ; n++) {
    if (n > 1000 || offset + 12 > bytes.length) throw bad();
    const length = dv.getUint32(offset);
    const end = offset + 8 + length;
    if (end + 4 > bytes.length) throw bad();
    const type = String.fromCharCode(...bytes.subarray(offset + 4, offset + 8));
    if (!/^[A-Za-z]{4}$/.test(type)) throw bad();
    if ((crc32(bytes.subarray(offset + 4, end)) >>> 0) !== dv.getUint32(end)) throw bad();
    if (n === 0) {
      if (type !== 'IHDR' || length !== 13) throw bad();
      const p = offset + 8;
      header = { width: dv.getUint32(p), height: dv.getUint32(p + 4), depth: bytes[p + 8], color: bytes[p + 9] };
      if (!PNG_DEPTHS[header.color]?.includes(header.depth) || bytes[p + 10] !== 0 || bytes[p + 11] !== 0 || bytes[p + 12] > 1) throw bad();
    } else if (type === 'IHDR') {
      throw bad();
    }
    if (type === 'IDAT') data = true;
    offset = end + 4;
    if (type === 'IEND') {
      if (length !== 0 || !data || offset !== bytes.length) throw bad();
      break;
    }
  }
  const { width, height } = header;
  if (!width || !height || width > LIMITS.avatarSide || height > LIMITS.avatarSide) {
    throw invalid('avatar', `The avatar can be at most ${LIMITS.avatarSide}×${LIMITS.avatarSide} pixels.`);
  }
  if (width !== height) throw invalid('avatar', 'The avatar must be square.');
  return { width, height };
}

// ---------------------------------------------------------------------------
// Longer text: devlogs, comments, reviewers' feedback, shop items

/** Multi-line text up to max characters; '' when empty unless required. */
export function cleanText(field, value, max, { required = false, words = true, label = field } = {}) {
  if (value == null) value = '';
  if (typeof value !== 'string') throw invalid(field, `The ${label} must be text.`);
  const text = value.normalize('NFC')
    .replace(/\r\n?/g, '\n')
    .replace(CONTROL, '')
    .replace(/\t/g, ' ')
    .replace(LINE_END_SPACES, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  if (required && !text) throw invalid(field, `Write the ${label} first.`);
  if ([...text].length > max) throw invalid(field, `The ${label} is too long (${max} characters at most).`);
  if (words && findBlockedWord(text)) throw invalid(field, `The ${label} has a word that isn't allowed here. Please change it.`);
  return text;
}

/** One line of text (a name), up to max characters. */
export function cleanLine(field, value, max, { required = true, label = field, words = true } = {}) {
  if (value == null) value = '';
  if (typeof value !== 'string') throw invalid(field, `The ${label} must be text.`);
  const text = value.normalize('NFC').replace(CONTROL, '').replace(/\s+/g, ' ').trim();
  if (required && !text) throw invalid(field, `Fill in the ${label}.`);
  if ([...text].length > max) throw invalid(field, `The ${label} is too long (${max} characters at most).`);
  if (words && findBlockedWord(text)) throw invalid(field, `The ${label} has a word that isn't allowed here. Please change it.`);
  return text;
}

/** A GitHub (or other https) repository link, or null for none. */
// Where a game's code can be: the YSWS database takes public repositories on these.
const REPO_HOSTS = ['github.com', 'gitlab.com', 'codeberg.org', 'bitbucket.org'];

/**
 * A link to a public code repository on GitHub, GitLab, Codeberg or
 * Bitbucket (https://github.com/you/your-game), or null for none. A link to
 * a folder or file in it becomes the link to the repository.
 */
export function cleanRepoUrl(value) {
  if (value == null || value === '') return null;
  if (typeof value !== 'string') throw invalid('githubUrl', 'The repository link must be text.');
  let url;
  try {
    url = new URL(value.trim());
  } catch {
    throw invalid('githubUrl', 'That isn’t a valid link. It should look like https://github.com/you/your-game.');
  }
  if (url.protocol !== 'https:' || url.username || url.password || url.href.length > 300) {
    throw invalid('githubUrl', 'Use an https:// link to the repository, like https://github.com/you/your-game.');
  }
  const host = url.hostname.toLowerCase().replace(/^www\./, '');
  if (!REPO_HOSTS.includes(host)) {
    throw invalid('githubUrl', 'Put the code on GitHub, GitLab, Codeberg or Bitbucket, and use the link to the repository.');
  }
  let parts = url.pathname.split('/').filter(Boolean);
  // GitLab keeps a repository's pages after "/-/"; the others after the owner and name.
  const dash = parts.indexOf('-');
  parts = host === 'gitlab.com' ? (dash >= 0 ? parts.slice(0, dash) : parts) : parts.slice(0, 2);
  if (parts.length < 2) throw invalid('githubUrl', 'Use the link to the repository itself, like https://github.com/you/your-game.');
  parts[parts.length - 1] = parts[parts.length - 1].replace(/\.git$/i, '');
  return `https://${host}/${parts.join('/')}`;
}

/** An https link to an image (shop items), or null. */
export function cleanImageUrl(value) {
  if (value == null || value === '') return null;
  let url;
  try {
    url = new URL(String(value).trim());
  } catch {
    throw invalid('imageUrl', 'The image link must be an https:// link.');
  }
  if (url.protocol !== 'https:' || url.href.length > 500) throw invalid('imageUrl', 'The image link must be an https:// link.');
  return url.href;
}

/** Checks that bytes are a PNG, JPEG, GIF or WebP image; returns {type, ext}. */
export function inspectImage(bytes, field = 'image') {
  const starts = (...sig) => sig.every((b, i) => bytes[i] === b);
  if (bytes.length > 12) {
    if (starts(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) {
      const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      if (bytes.length < 33 || dv.getUint32(16) > LIMITS.imageSide || dv.getUint32(20) > LIMITS.imageSide) throw invalid(field, 'That PNG is damaged or too big.');
      return { type: 'image/png', ext: 'png' };
    }
    if (starts(0xff, 0xd8, 0xff)) return { type: 'image/jpeg', ext: 'jpg' };
    if (starts(0x47, 0x49, 0x46, 0x38)) return { type: 'image/gif', ext: 'gif' };
    if (starts(0x52, 0x49, 0x46, 0x46) && String.fromCharCode(...bytes.subarray(8, 12)) === 'WEBP') return { type: 'image/webp', ext: 'webp' };
  }
  throw invalid(field, 'The image must be a PNG, JPEG, GIF or WebP.');
}
