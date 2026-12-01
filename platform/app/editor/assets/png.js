// PNG files for the sprite editor: an encoder (RGBA, 8 bits per channel) with
// an optional tEXt chunk, and a reader for the size and text chunks. Pixels
// are decoded by the browser (createImageBitmap) in the editor, not here.
//
// Animation frames live in a tEXt chunk with the keyword "cupid":
//   {"frames": 4, "fps": 8}
// The image is a horizontal strip of equal frames. LÖVE ignores the chunk,
// so a sprite is still one plain PNG.
//
// DOM-free, so the tests run it in Node.

const SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];
export const META_KEYWORD = 'cupid';

let CRC_TABLE = null;
function crcTable() {
  if (CRC_TABLE) return CRC_TABLE;
  CRC_TABLE = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    CRC_TABLE[n] = c >>> 0;
  }
  return CRC_TABLE;
}

export function crc32(bytes, start = 0, end = bytes.length) {
  const t = crcTable();
  let c = 0xffffffff;
  for (let i = start; i < end; i++) c = t[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function adler32(bytes) {
  let a = 1, b = 0;
  for (let i = 0; i < bytes.length;) {
    const end = Math.min(i + 5552, bytes.length);
    for (; i < end; i++) { a += bytes[i]; b += a; }
    a %= 65521; b %= 65521;
  }
  return ((b << 16) | a) >>> 0;
}

/** zlib data with stored (uncompressed) deflate blocks: synchronous and tiny code. */
function zlibStored(data) {
  const blocks = Math.max(1, Math.ceil(data.length / 65535));
  const out = new Uint8Array(2 + data.length + blocks * 5 + 4);
  out[0] = 0x78; out[1] = 0x01;
  let o = 2;
  for (let b = 0; b < blocks; b++) {
    const start = b * 65535;
    const len = Math.min(65535, data.length - start);
    out[o++] = b === blocks - 1 ? 1 : 0;
    out[o++] = len & 0xff; out[o++] = len >> 8;
    out[o++] = ~len & 0xff; out[o++] = (~len >> 8) & 0xff;
    out.set(data.subarray(start, start + len), o);
    o += len;
  }
  const ad = adler32(data);
  out[o++] = ad >>> 24; out[o++] = (ad >>> 16) & 0xff; out[o++] = (ad >>> 8) & 0xff; out[o++] = ad & 0xff;
  return out;
}

async function zlibCompress(data) {
  if (typeof CompressionStream === 'function') {
    try {
      const stream = new Blob([data]).stream().pipeThrough(new CompressionStream('deflate'));
      return new Uint8Array(await new Response(stream).arrayBuffer());
    } catch { /* fall back */ }
  }
  return zlibStored(data);
}

/** Rows with a filter byte each: Sub for every row (good for pixel art, cheap). */
function filterRows(rgba, width, height) {
  const stride = width * 4;
  const out = new Uint8Array((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    const src = y * stride;
    const dst = y * (stride + 1);
    out[dst] = 1; // Sub
    for (let x = 0; x < stride; x++) {
      out[dst + 1 + x] = (rgba[src + x] - (x >= 4 ? rgba[src + x - 4] : 0)) & 0xff;
    }
  }
  return out;
}

function chunk(type, data) {
  const out = new Uint8Array(12 + data.length);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  dv.setUint32(8 + data.length, crc32(out, 4, 8 + data.length));
  return out;
}

function latin1(s) {
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i) & 0xff;
  return out;
}

function assemble(width, height, idat, text) {
  const ihdr = new Uint8Array(13);
  const dv = new DataView(ihdr.buffer);
  dv.setUint32(0, width);
  dv.setUint32(4, height);
  ihdr[8] = 8;  // bit depth
  ihdr[9] = 6;  // RGBA
  const parts = [Uint8Array.from(SIGNATURE), chunk('IHDR', ihdr)];
  for (const [key, value] of Object.entries(text || {})) {
    // JSON is ASCII-safe once non-Latin-1 characters are escaped.
    const safe = String(value).replace(/[^\x20-\x7e]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);
    const body = latin1(`${key}\0${safe}`);
    parts.push(chunk('tEXt', body));
  }
  parts.push(chunk('IDAT', idat), chunk('IEND', new Uint8Array(0)));
  const total = parts.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(total);
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

/** RGBA pixels -> PNG bytes (async: uses CompressionStream when there is one). text: {keyword: string}. */
export async function encodePNG(rgba, width, height, text) {
  return assemble(width, height, await zlibCompress(filterRows(rgba, width, height)), text);
}

/** The same, synchronously (uncompressed deflate): for new files made on the spot. */
export function encodePNGSync(rgba, width, height, text) {
  return assemble(width, height, zlibStored(filterRows(rgba, width, height)), text);
}

/** {width, height, text: {keyword: string}} or null when bytes aren't a PNG. */
export function readPngInfo(bytes) {
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  if (u8.length < 33 || SIGNATURE.some((b, i) => u8[i] !== b)) return null;
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  const info = { width: 0, height: 0, text: {} };
  for (let o = 8; o + 8 <= u8.length;) {
    const len = dv.getUint32(o);
    const type = String.fromCharCode(u8[o + 4], u8[o + 5], u8[o + 6], u8[o + 7]);
    const body = o + 8;
    if (body + len > u8.length) break;
    if (type === 'IHDR') {
      info.width = dv.getUint32(body);
      info.height = dv.getUint32(body + 4);
    } else if (type === 'tEXt') {
      let z = body;
      while (z < body + len && u8[z] !== 0) z++;
      let key = '', value = '';
      for (let i = body; i < z; i++) key += String.fromCharCode(u8[i]);
      for (let i = z + 1; i < body + len; i++) value += String.fromCharCode(u8[i]);
      info.text[key] = value;
    } else if (type === 'IEND') break;
    o = body + len + 4;
  }
  return info;
}

/** The animation of a sprite PNG: {frames, fps}, frames 1 when it has none (or it doesn't fit the width). */
export function readSpriteMeta(bytes) {
  const info = readPngInfo(bytes);
  const meta = { frames: 1, fps: 8 };
  if (!info) return meta;
  try {
    const raw = JSON.parse(info.text[META_KEYWORD] || '{}');
    const frames = Math.round(Number(raw.frames));
    const fps = Number(raw.fps);
    if (frames >= 1 && frames <= 256 && info.width % frames === 0) meta.frames = frames;
    if (fps > 0 && fps <= 60) meta.fps = fps;
  } catch { /* not ours */ }
  return meta;
}

/** The tEXt to write for a sprite: none for a single frame. */
export function spriteMetaText(frames, fps) {
  return frames > 1 ? { [META_KEYWORD]: JSON.stringify({ frames, fps }) } : undefined;
}
