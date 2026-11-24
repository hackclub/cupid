// Files on disk, under DATA_DIR:
//   games/<id>/game.love          the game as it is now
//   games/<id>/thumbnail.png
//   games/<id>/ships/<ship>.love  the game as it was shipped, for review
//   devlogs/<id>.<ext>            a devlog's screenshot
//   shop/<id>.<ext>               a shop item's picture
// Writes go to a temporary file first and are renamed into place, so a
// download never sees half a file.

import { createReadStream } from 'node:fs';
import { copyFile, mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { randomBytes } from 'node:crypto';

let dirs = null;

export function initStorage(config) {
  dirs = { games: config.gamesDir, devlogs: config.devlogsDir, shop: config.shopDir };
}

const dirOf = (id) => join(dirs.games, id);
export const GAME_FILE = 'game.love';
export const THUMBNAIL_FILE = 'thumbnail.png';
export const shipFile = (shipId) => `ships/${shipId}.love`;

async function writeAtomic(path, bytes) {
  const tmp = `${path}.${randomBytes(6).toString('hex')}.tmp`;
  await writeFile(tmp, bytes);
  await rename(tmp, path);
}

/** Stores a game's files. No thumbnail keeps the old one when keepThumbnail, else removes it. */
export async function storeGameFiles(id, gameBytes, thumbnail, { keepThumbnail = false } = {}) {
  await mkdir(dirOf(id), { recursive: true });
  await writeAtomic(join(dirOf(id), GAME_FILE), gameBytes);
  if (thumbnail) await writeAtomic(join(dirOf(id), THUMBNAIL_FILE), thumbnail);
  else if (!keepThumbnail) await rm(join(dirOf(id), THUMBNAIL_FILE), { force: true });
}

/** Keeps a copy of the game as it is now, for a ship. */
export async function snapshotForShip(id, shipId) {
  await mkdir(join(dirOf(id), 'ships'), { recursive: true });
  const tmp = join(dirOf(id), `${shipFile(shipId)}.${randomBytes(6).toString('hex')}.tmp`);
  await copyFile(join(dirOf(id), GAME_FILE), tmp);
  await rename(tmp, join(dirOf(id), shipFile(shipId)));
}

export async function removeGameFiles(id) {
  await rm(dirOf(id), { recursive: true, force: true });
}

export const readGameBytes = (id, name = GAME_FILE) => readFile(join(dirOf(id), name)).then((b) => new Uint8Array(b));

/**
 * A stored file as {size, etag, notModified, body}, or null if it's missing.
 * notModified: the request's If-None-Match matches. body is a stream, except
 * for HEAD requests and 304s.
 */
export async function readGameFile(id, name, request) {
  return readFileAt(join(dirOf(id), name), request);
}

async function readFileAt(path, request) {
  let info;
  try {
    info = await stat(path);
  } catch {
    return null;
  }
  const etag = `"${info.size.toString(36)}-${Math.floor(info.mtimeMs).toString(36)}"`;
  const match = (request.headers.get('If-None-Match') || '').split(',').map((s) => s.trim().replace(/^W\//, ''));
  const notModified = match.includes(etag) || match.includes('*');
  const body = notModified || request.method === 'HEAD' ? null : Readable.toWeb(createReadStream(path));
  return { size: info.size, etag, notModified, body };
}

// Devlog screenshots and shop pictures: <kind>/<id>.<ext>.
export async function storeImage(kind, id, ext, bytes) {
  await writeAtomic(join(dirs[kind], `${id}.${ext}`), bytes);
}

export async function removeImage(kind, id, ext) {
  if (ext) await rm(join(dirs[kind], `${id}.${ext}`), { force: true });
}

export const readImage = (kind, id, ext, request) => readFileAt(join(dirs[kind], `${id}.${ext}`), request);
