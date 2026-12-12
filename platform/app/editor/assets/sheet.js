// Spritesheets: cutting a sheet into a sprite's frames, and saving a
// sprite's frames as a sheet.
//
// importSheetDialog shows the sheet with a grid over it (columns, rows, the
// gap between cells and the margin around them). Cells are picked by
// clicking, or dragging across them; the frames play in the order they were
// picked. It returns a new sprite: the picked cells as a strip of frames,
// with the frame count and speed in its "cupid" chunk (png.js), which is the
// sprite editor's and cupid.sprite's format.
//
// exportSheetDialog lays a sprite's frames out in rows, with a gap and a
// scale, and downloads the PNG.

import { h } from './dom.js';
import { encodePNG, readSpriteMeta, spriteMetaText } from './png.js';
import { MAX_PAINT_SIZE } from './sprite.js';

const MAX_FRAMES = 256; // readSpriteMeta's limit
const VIEW_W = 520;
const VIEW_H = 340;

/** Image bytes (PNG, GIF, JPEG, WebP) as {width, height, data}. */
export async function decodeImage(bytes) {
  const bitmap = await createImageBitmap(new Blob([bytes]), { premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
  const c = document.createElement('canvas');
  c.width = bitmap.width; c.height = bitmap.height;
  const g = c.getContext('2d', { willReadFrequently: true });
  g.drawImage(bitmap, 0, 0);
  bitmap.close?.();
  return { width: c.width, height: c.height, data: g.getImageData(0, 0, c.width, c.height).data };
}

const gcd = (a, b) => (b ? gcd(b, a % b) : a);

/** A first guess at the grid: the sprite editor's frames, a strip of square frames, or square cells. */
export function guessGrid(width, height, frames = 1) {
  if (frames > 1 && width % frames === 0) return { cols: frames, rows: 1 };
  if (width > height && width % height === 0) return { cols: width / height, rows: 1 };
  if (height > width && height % width === 0) return { cols: 1, rows: height / width };
  const g = gcd(width, height);
  if (g >= 8 && g < Math.max(width, height)) return { cols: width / g, rows: height / g };
  return { cols: 1, rows: 1 };
}

/** The size of a cell, and where cell (c, r) starts. */
export function gridCells({ width, height }, { cols, rows, gap, margin }) {
  const fw = Math.floor((width - 2 * margin - (cols - 1) * gap) / cols);
  const fh = Math.floor((height - 2 * margin - (rows - 1) * gap) / rows);
  return { fw, fh, at: (c, r) => [margin + c * (fw + gap), margin + r * (fh + gap)] };
}

/** The picked cells (indexes, row by row) as a strip of frames. */
export function cutFrames(img, grid, picked) {
  const { fw, fh, at } = gridCells(img, grid);
  const out = new Uint8ClampedArray(fw * picked.length * fh * 4);
  const W = fw * picked.length;
  picked.forEach((k, f) => {
    const [x0, y0] = at(k % grid.cols, Math.floor(k / grid.cols));
    for (let y = 0; y < fh; y++) {
      const src = ((y0 + y) * img.width + x0) * 4;
      out.set(img.data.subarray(src, src + fw * 4), (y * W + f * fw) * 4);
    }
  });
  return { width: W, height: fh, data: out };
}

/** Frames (RGBA, fw × fh each) laid out in rows of `cols`, with a gap between them, scaled up by `scale`. */
export function layoutSheet(frames, fw, fh, { cols, gap = 0, scale = 1 }) {
  const n = frames.length;
  const rows = Math.ceil(n / cols);
  const cw = fw * scale, ch = fh * scale;
  const W = cols * cw + (cols - 1) * gap, H = rows * ch + (rows - 1) * gap;
  const out = new Uint8ClampedArray(W * H * 4);
  frames.forEach((data, f) => {
    const x0 = (f % cols) * (cw + gap), y0 = Math.floor(f / cols) * (ch + gap);
    for (let y = 0; y < ch; y++) {
      const sy = Math.floor(y / scale);
      for (let x = 0; x < cw; x++) {
        const s = (sy * fw + Math.floor(x / scale)) * 4;
        out.set(data.subarray(s, s + 4), ((y0 + y) * W + x0 + x) * 4);
      }
    }
  });
  return { width: W, height: H, data: out };
}

// The largest whole zoom that fits (pixel art stays sharp), or 1/n to shrink a big sheet.
function fitZoom(w, h, maxW = VIEW_W, maxH = VIEW_H) {
  const z = Math.floor(Math.min(maxW / w, maxH / h));
  return z >= 1 ? Math.min(z, 16) : 1 / Math.ceil(Math.max(w / maxW, h / maxH));
}

function imageCanvas({ width, height, data }) {
  const c = document.createElement('canvas');
  c.width = width; c.height = height;
  c.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(data), width, height), 0, 0);
  return c;
}

const accent = () => getComputedStyle(document.documentElement).getPropertyValue('--pink').trim() || '#e4508f';

function numField(label, value, { min = 0, max = 4096 } = {}) {
  // No min or max on the input: the dialog's form would refuse to submit with
  // a number out of range, and say nothing. The number is kept in range here.
  const input = h('input', { type: 'number', class: 'at-num', step: '1', inputmode: 'numeric', value: String(value), 'aria-label': label });
  const read = () => Math.max(min, Math.min(max, Math.round(Number(input.value) || 0)));
  input.addEventListener('change', () => { input.value = String(read()); });
  return { input, read, row: h('label', { class: 'sh-field' }, h('span', {}, label), input) };
}

/**
 * Pick a sheet's frames. image: {width, height, data}; name: the suggested
 * path; exists(path), validate(path) (a message, or ''); frames, fps: the
 * sheet's own (readSpriteMeta), for the first guess. Resolves with
 * {path, png, frames} or null.
 */
export async function importSheetDialog({ ui, image, name, frames = 1, fps = 8, exists = () => false, validate = () => '', normalize = (p) => p }) {
  const img = image;
  const guess = guessGrid(img.width, img.height, frames);
  const cols = numField('Columns', guess.cols, { min: 1, max: img.width });
  const rows = numField('Rows', guess.rows, { min: 1, max: img.height });
  const gap = numField('Gap', 0, { max: 512 });
  const margin = numField('Margin', 0, { max: 512 });
  const speed = numField('Speed (fps)', fps, { min: 1, max: 60 });
  const sizeLabel = h('span', { class: 'at-meta' });
  const pathInput = h('input', { type: 'text', class: 'at-text', value: name, 'aria-label': 'Save as', spellcheck: 'false' });
  const err = h('p', { class: 'at-err', role: 'alert' });
  const zoom = fitZoom(img.width, img.height);
  const view = h('canvas', { class: 'sh-view', width: String(Math.round(img.width * zoom)), height: String(Math.round(img.height * zoom)) });
  const anim = h('canvas', { class: 'sh-anim', width: '96', height: '96', title: 'Preview' });
  const source = imageCanvas(img);

  let grid = null;
  let cells = null;
  let picked = [];
  let okBtn = null;

  const empty = (k) => {
    const [x0, y0] = cells.at(k % grid.cols, Math.floor(k / grid.cols));
    for (let y = y0; y < y0 + cells.fh; y++) {
      for (let x = x0; x < x0 + cells.fw; x++) if (img.data[(y * img.width + x) * 4 + 3]) return false;
    }
    return true;
  };
  const all = () => [...Array(grid.cols * grid.rows).keys()].filter((k) => !empty(k)).slice(0, MAX_FRAMES);

  const check = () => {
    const path = normalize(pathInput.value.trim());
    let msg = '';
    if (cells.fw < 1 || cells.fh < 1) msg = 'The cells don’t fit in the image. Try fewer columns or rows, or a smaller gap or margin.';
    else if (cells.fw > MAX_PAINT_SIZE || cells.fh > MAX_PAINT_SIZE) msg = `Each frame can be at most ${MAX_PAINT_SIZE} × ${MAX_PAINT_SIZE}.`;
    else if (!picked.length) msg = 'Pick at least one cell.';
    else if (!/\.png$/i.test(path)) msg = 'The name must end in .png.';
    else if (exists(path)) msg = `“${path}” already exists.`;
    else msg = validate(path) || '';
    return msg;
  };

  const draw = () => {
    const g = view.getContext('2d');
    g.imageSmoothingEnabled = false;
    g.clearRect(0, 0, view.width, view.height);
    g.drawImage(source, 0, 0, view.width, view.height);
    if (cells.fw < 1 || cells.fh < 1) return;
    const a = accent();
    g.font = '600 11px system-ui, sans-serif';
    g.textBaseline = 'top';
    for (let r = 0; r < grid.rows; r++) {
      for (let c = 0; c < grid.cols; c++) {
        const [x, y] = cells.at(c, r);
        const px = Math.round(x * zoom), py = Math.round(y * zoom);
        const pw = Math.round(cells.fw * zoom), ph = Math.round(cells.fh * zoom);
        const n = picked.indexOf(r * grid.cols + c);
        if (n >= 0) {
          g.fillStyle = 'rgba(228, 80, 143, 0.22)';
          g.fillRect(px, py, pw, ph);
          g.strokeStyle = a; g.lineWidth = 2; g.setLineDash([]);
          g.strokeRect(px + 1, py + 1, pw - 2, ph - 2);
          if (pw >= 14 && ph >= 12) {
            const label = String(n + 1);
            const tw = g.measureText(label).width + 6;
            g.fillStyle = a; g.fillRect(px + 2, py + 2, tw, 14);
            g.fillStyle = '#1a1c2c'; g.fillText(label, px + 5, py + 4);
          }
        } else {
          g.strokeStyle = 'rgba(128, 128, 128, 0.8)'; g.lineWidth = 1; g.setLineDash([3, 3]);
          g.strokeRect(px + 0.5, py + 0.5, pw - 1, ph - 1);
        }
      }
    }
    g.setLineDash([]);
  };

  const sync = ({ reset = false } = {}) => {
    grid = { cols: cols.read(), rows: rows.read(), gap: gap.read(), margin: margin.read() };
    cells = gridCells(img, grid);
    if (reset) picked = cells.fw >= 1 && cells.fh >= 1 ? all() : [];
    sizeLabel.textContent = cells.fw >= 1 && cells.fh >= 1 ? `${cells.fw} × ${cells.fh}` : '–';
    if (okBtn) okBtn.textContent = picked.length === 1 ? 'Import 1 frame' : `Import ${picked.length} frames`;
    err.textContent = '';
    draw();
  };
  for (const f of [cols, rows, gap, margin]) f.input.addEventListener('input', () => sync({ reset: true }));
  pathInput.addEventListener('input', () => { err.textContent = ''; });

  // Clicking a cell adds it to the end, or takes it out; dragging does the same to every cell it crosses.
  const cellAt = (e) => {
    const b = view.getBoundingClientRect();
    const x = (e.clientX - b.left) * (view.width / b.width) / zoom;
    const y = (e.clientY - b.top) * (view.height / b.height) / zoom;
    for (let r = 0; r < grid.rows; r++) {
      for (let c = 0; c < grid.cols; c++) {
        const [cx, cy] = cells.at(c, r);
        if (x >= cx && x < cx + cells.fw && y >= cy && y < cy + cells.fh) return r * grid.cols + c;
      }
    }
    return -1;
  };
  let dragMode = null;
  const apply = (k) => {
    if (k < 0) return;
    const i = picked.indexOf(k);
    if (dragMode === 'add' && i < 0 && picked.length < MAX_FRAMES) picked.push(k);
    if (dragMode === 'remove' && i >= 0) picked.splice(i, 1);
    sync();
  };
  view.addEventListener('pointerdown', (e) => {
    const k = cellAt(e);
    if (k < 0) return;
    view.setPointerCapture(e.pointerId);
    dragMode = picked.includes(k) ? 'remove' : 'add';
    apply(k);
  });
  view.addEventListener('pointermove', (e) => { if (dragMode) apply(cellAt(e)); });
  const end = () => { dragMode = null; };
  view.addEventListener('pointerup', end);
  view.addEventListener('pointercancel', end);

  // The animation preview.
  let raf = 0;
  const t0 = performance.now();
  const tick = (now) => {
    raf = requestAnimationFrame(tick);
    const g = anim.getContext('2d');
    g.imageSmoothingEnabled = false;
    g.clearRect(0, 0, anim.width, anim.height);
    if (!picked.length || cells.fw < 1 || cells.fh < 1) return;
    const k = picked[Math.floor(((now - t0) / 1000) * speed.read()) % picked.length];
    const [x, y] = cells.at(k % grid.cols, Math.floor(k / grid.cols));
    const z = fitZoom(cells.fw, cells.fh, anim.width, anim.height);
    const w = cells.fw * z, hh = cells.fh * z;
    g.drawImage(source, x, y, cells.fw, cells.fh, Math.round((anim.width - w) / 2), Math.round((anim.height - hh) / 2), w, hh);
  };

  const pickAll = h('button', { type: 'button', class: 'at-btn' }, 'Select all');
  pickAll.addEventListener('click', () => { picked = all(); sync(); });
  const clear = h('button', { type: 'button', class: 'at-btn' }, 'Clear');
  clear.addEventListener('click', () => { picked = []; sync(); });

  const body = h('div', { class: 'asset-tool sprite-tool sh-dialog' },
    h('div', { class: 'sh-main' },
      h('div', { class: 'sh-left' },
        h('div', { class: 'sh-view-box' }, view),
        h('p', { class: 'sh-hint' }, 'Click cells in the order you want them to play, or drag across them. Click a picked cell to take it out.'),
        h('div', { class: 'at-row' }, pickAll, clear)),
      h('div', { class: 'sh-side' },
        cols.row, rows.row,
        h('div', { class: 'sh-field' }, h('span', {}, 'Frame size'), sizeLabel),
        gap.row, margin.row,
        h('div', { class: 'sh-sep' }),
        h('div', { class: 'sh-field' }, h('span', {}, 'Preview'), anim),
        speed.row,
        h('label', { class: 'sh-path' }, h('span', {}, 'Save as'), pathInput))),
    err);

  sync({ reset: true });
  try {
    const res = await ui.openDialog({
      title: 'Import spritesheet',
      wide: true,
      body,
      actions: [
        { label: 'Cancel', value: null, ghost: true },
        { label: 'Import', value: 'ok', primary: true, submit: true, validate: () => { err.textContent = check(); return !err.textContent; } },
      ],
      onOpen: (dlg) => {
        okBtn = dlg.querySelector('.dialog-footer .btn.primary');
        sync();
        raf = requestAnimationFrame(tick);
      },
    });
    if (res !== 'ok') return null;
  } finally {
    cancelAnimationFrame(raf);
  }
  const strip = cutFrames(img, grid, picked);
  const png = await encodePNG(strip.data, strip.width, strip.height, spriteMetaText(picked.length, speed.read()));
  return { path: normalize(pathInput.value.trim()), png, frames: picked.length };
}

/** A sprite file's bytes as importSheetDialog's image and first guess. */
export async function sheetFromBytes(bytes) {
  const image = await decodeImage(bytes);
  let meta = { frames: 1, fps: 8 };
  try { meta = readSpriteMeta(bytes); } catch { /* not a PNG */ }
  return { image, frames: meta.frames, fps: meta.fps };
}

/**
 * Save a sprite's frames as a spritesheet: frames (RGBA, fw × fh each),
 * name (the sprite's file name), fps. Downloads the PNG.
 */
export async function exportSheetDialog({ ui, frames, fw, fh, fps = 8, name = 'sprite.png' }) {
  const n = frames.length;
  const cols = numField('Columns', n, { min: 1, max: n });
  const gap = numField('Gap', 0, { max: 64 });
  const scale = numField('Scale', 1, { min: 1, max: 8 });
  const sizeLabel = h('span', { class: 'at-meta' });
  const view = h('canvas', { class: 'sh-view' });
  const opts = () => ({ cols: cols.read(), gap: gap.read(), scale: scale.read() });
  const sync = () => {
    const sheet = layoutSheet(frames, fw, fh, opts());
    sizeLabel.textContent = `${sheet.width} × ${sheet.height}`;
    const z = fitZoom(sheet.width, sheet.height);
    view.width = Math.max(1, Math.round(sheet.width * z));
    view.height = Math.max(1, Math.round(sheet.height * z));
    const g = view.getContext('2d');
    g.imageSmoothingEnabled = false;
    g.drawImage(imageCanvas(sheet), 0, 0, view.width, view.height);
  };
  for (const f of [cols, gap, scale]) f.input.addEventListener('input', sync);
  const body = h('div', { class: 'asset-tool sprite-tool sh-dialog' },
    h('div', { class: 'sh-main' },
      h('div', { class: 'sh-left' }, h('div', { class: 'sh-view-box' }, view)),
      h('div', { class: 'sh-side' },
        cols.row, gap.row, scale.row,
        h('div', { class: 'sh-field' }, h('span', {}, 'Size'), sizeLabel))));
  sync();
  const res = await ui.openDialog({
    title: 'Export spritesheet',
    wide: true,
    body,
    actions: [
      { label: 'Cancel', value: null, ghost: true },
      { label: 'Download', value: 'ok', primary: true, submit: true },
    ],
  });
  if (res !== 'ok') return false;
  const o = opts();
  const sheet = layoutSheet(frames, fw, fh, o);
  // One row, no gap, its own size: still a sprite the editor and cupid.sprite can read.
  const plain = o.cols === n && o.gap === 0 && o.scale === 1;
  const png = await encodePNG(sheet.data, sheet.width, sheet.height, plain ? spriteMetaText(n, fps) : undefined);
  const a = h('a', { href: URL.createObjectURL(new Blob([png], { type: 'image/png' })), download: name.replace(/^.*\//, '').replace(/\.png$/i, '') + '-sheet.png' });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
  return true;
}
