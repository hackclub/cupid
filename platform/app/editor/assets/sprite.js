// The sprite editor: a lite pixel editor for PNG files.
//
// One image, or a horizontal strip of equal frames for an animation (the
// frame count and speed ride along in the PNG's "cupid" tEXt chunk, see
// png.js). Tools: pencil, eraser, fill, line, rectangle, circle, select,
// move and eyedropper, with a brush size and mirror drawing left-right and
// top-bottom; a palette (Sweetie 16 plus your own colors) and a color picker
// of its own; zoom, pan, grid, onion skin (frames before and after), undo
// and redo; the canvas size, or scaling the drawing; frames with a preview,
// and flipping, turning and clearing a frame. A selection can be moved,
// nudged, copied, cut, pasted (into another frame or sprite) and cleared, and
// a picture copied in another app can be pasted.
//
// It all works from the keyboard too: the arrow keys move a pixel cursor, and
// Enter uses the tool there (keydown).

import { h, icon, button, pulse, copyLuaButton, luaName, isEditorKey } from './dom.js';
import { encodePNG, readSpriteMeta, spriteMetaText } from './png.js';
import { importSheetDialog, exportSheetDialog, decodeImage } from './sheet.js';

export const NEW_SPRITE_SIZE = 32;
export const MAX_PAINT_SIZE = 1024;
const MAX_UNDO_BYTES = 96 * 1024 * 1024;
const ZOOMS = [0.25, 0.5, 1, 2, 3, 4, 6, 8, 12, 16, 20, 24, 32, 40, 48, 64];

// Sweetie 16 by GrafxKid.
export const SWEETIE_16 = [
  '#1a1c2c', '#5d275d', '#b13e53', '#ef7d57', '#ffcd75', '#a7f070', '#38b764', '#257179',
  '#29366f', '#3b5dc9', '#41a6f6', '#73eff7', '#f4f4f4', '#94b0c2', '#566c86', '#333c57',
];
const COLOR_NAMES = [
  'Black', 'Purple', 'Red', 'Orange', 'Yellow', 'Light green', 'Green', 'Teal',
  'Dark blue', 'Blue', 'Light blue', 'Cyan', 'White', 'Light gray', 'Gray', 'Dark gray',
];
const CUSTOM_KEY = 'cupid.sprite.customColors';
const PREFS_KEY = 'cupid.sprite.prefs';
export const BRUSH_MAX = 16;
export const BRUSH_PRESETS = [1, 2, 4, 8];
const PREF_DEFAULTS = { brush: 1, brushRound: false, onionBefore: 1, onionAfter: 0, onionOpacity: 0.3, onionTint: false, onionLoop: true };

const TOOLS = [
  { id: 'pencil', name: 'Pencil', icon: 'pencil', label: 'Pencil', key: 'b' },
  { id: 'eraser', name: 'Eraser', icon: 'eraser', label: 'Eraser', key: 'e' },
  { id: 'fill', name: 'Fill', icon: 'fill', label: 'Fill', key: 'g' },
  { id: 'line', name: 'Line', icon: 'line', label: 'Line', key: 'l' },
  { id: 'rect', name: 'Rectangle', icon: 'rect', label: 'Rectangle (click it again to draw filled rectangles)', key: 'r' },
  { id: 'circle', name: 'Circle', icon: 'circle', label: 'Circle (click it again to draw filled circles; Shift keeps it round)', key: 'c' },
  { id: 'select', name: 'Select', icon: 'select', label: 'Select (drag the selection to move it; Ctrl+C copies it and Ctrl+V pastes it)', key: 's' },
  { id: 'move', name: 'Move', icon: 'move', label: 'Move the frame’s pixels (arrow keys nudge them)', key: 'v' },
  { id: 'picker', name: 'Eyedropper', icon: 'picker', label: 'Eyedropper', key: 'i' },
];

const TRANSPARENT = [0, 0, 0, 0];

// What Ctrl+C or Ctrl+X took, for Ctrl+V in any frame of any sprite: { data, w, h, x, y }.
let clipboard = null;
const hexToRgba = (hex) => {
  const m = /^#?([0-9a-f]{6})([0-9a-f]{2})?$/i.exec(hex || '');
  if (!m) return [0, 0, 0, 255];
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255, m[2] ? parseInt(m[2], 16) : 255];
};
const rgbaToHex = (c) => `#${c.slice(0, 3).map((v) => v.toString(16).padStart(2, '0')).join('')}`;
const sameColor = (a, b) => a[3] === 0 && b[3] === 0 ? true : a[0] === b[0] && a[1] === b[1] && a[2] === b[2] && a[3] === b[3];
/** A color in words: 'Red #b13e53' for the palette's own, '#123456' for others, or 'Transparent'. */
export function colorName(c) {
  if (c[3] === 0) return 'Transparent';
  const hex = rgbaToHex(c);
  const i = SWEETIE_16.indexOf(hex);
  return i < 0 ? hex : `${COLOR_NAMES[i]} ${hex}`;
}
const colorCss = (c) => (c[3] === 0 ? 'transparent' : `rgba(${c[0]},${c[1]},${c[2]},${c[3] / 255})`);

/** [h 0–360, s 0–1, v 0–1] from [r, g, b] (0–255). */
export function rgbToHsv([r, g, b]) {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
  let hue = 0;
  if (d) {
    if (max === r) hue = ((g - b) / d) % 6;
    else if (max === g) hue = (b - r) / d + 2;
    else hue = (r - g) / d + 4;
    hue *= 60;
    if (hue < 0) hue += 360;
  }
  return [hue, max ? d / max : 0, max];
}

/** [r, g, b, 255] from [h 0–360, s 0–1, v 0–1]. */
export function hsvToRgb([hue, s, v]) {
  const f = (n) => {
    const k = (n + hue / 60) % 6;
    return Math.round(255 * (v - v * s * Math.max(0, Math.min(k, 4 - k, 1))));
  };
  return [f(5), f(3), f(1), 255];
}

/** Whether pixel (x, y) is inside the ellipse that fills the box lx..rx, ty..by. */
function inEllipse(x, y, lx, rx, ty, by) {
  const cx = (lx + rx) / 2, cy = (ty + by) / 2, ax = (rx - lx) / 2 + 0.5, ay = (by - ty) / 2 + 0.5;
  const dx = (x - cx) / ax, dy = (y - cy) / ay;
  return dx * dx + dy * dy <= 1.0001;
}

function loadPrefs() {
  try {
    const p = { ...PREF_DEFAULTS, ...JSON.parse(localStorage.getItem(PREFS_KEY) || '{}') };
    p.brush = Number.isInteger(p.brush) && p.brush >= 1 && p.brush <= BRUSH_MAX ? p.brush : 1;
    p.brushRound = p.brushRound === true;
    p.onionBefore = Math.max(0, Math.min(3, p.onionBefore | 0));
    p.onionAfter = Math.max(0, Math.min(3, p.onionAfter | 0));
    p.onionOpacity = Math.max(0.1, Math.min(0.8, Number(p.onionOpacity) || PREF_DEFAULTS.onionOpacity));
    return p;
  } catch { return { ...PREF_DEFAULTS }; }
}

/** The square brush around (x, y): from x - before to x + after (an even size leans right and down). */
export function brushSpan(size) {
  const before = Math.floor((size - 1) / 2);
  return [before, size - 1 - before];
}

/**
 * The pixels the brush covers, as [dx, dy] offsets from its top-left corner (see brushSpan).
 * A round brush keeps the cells whose centers fall inside a circle the size of the box.
 */
export function brushMask(size, round) {
  // The 0 floor keeps the single cell of a size 1 brush.
  const cells = [], r = size / 2, limit = Math.max(0, r * r - 0.5);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = x + 0.5 - r, dy = y + 0.5 - r;
      if (!round || dx * dx + dy * dy <= limit) cells.push([x, y]);
    }
  }
  return cells;
}

/** The outside edges of a round brush, as [x1, y1, x2, y2, nx, ny] in cells, with (nx, ny) pointing into the brush. */
function brushEdges(size) {
  const cells = brushMask(size, true), on = new Set(cells.map(([x, y]) => `${x},${y}`));
  const edges = [];
  for (const [x, y] of cells) {
    if (!on.has(`${x},${y - 1}`)) edges.push([x, y, x + 1, y, 0, 1]);
    if (!on.has(`${x},${y + 1}`)) edges.push([x, y + 1, x + 1, y + 1, 0, -1]);
    if (!on.has(`${x - 1},${y}`)) edges.push([x, y, x, y + 1, 1, 0]);
    if (!on.has(`${x + 1},${y}`)) edges.push([x + 1, y, x + 1, y + 1, -1, 0]);
  }
  return edges;
}

/** A copy of a frame flipped left-right ('x') or top-bottom ('y'). */
export function flipFrame(src, w, hgt, axis) {
  const dst = new Uint8ClampedArray(src.length);
  for (let y = 0; y < hgt; y++) {
    for (let x = 0; x < w; x++) {
      const tx = axis === 'x' ? w - 1 - x : x, ty = axis === 'y' ? hgt - 1 - y : y;
      const i = (y * w + x) * 4;
      dst.set(src.subarray(i, i + 4), (ty * w + tx) * 4);
    }
  }
  return dst;
}

/** A copy of a square frame turned a quarter clockwise. */
export function rotateFrame(src, n) {
  const dst = new Uint8ClampedArray(src.length);
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const i = (y * n + x) * 4;
      dst.set(src.subarray(i, i + 4), (x * n + (n - 1 - y)) * 4);
    }
  }
  return dst;
}

/** Paints every pixel of (x, y)'s color, not only the touching ones. Returns false when nothing changes. */
export function replaceColor(data, w, x, y, color) {
  const i0 = (y * w + x) * 4;
  const target = [data[i0], data[i0 + 1], data[i0 + 2], data[i0 + 3]];
  if (sameColor(target, color) && target[3] === color[3]) return false;
  for (let i = 0; i < data.length; i += 4) {
    const hit = target[3] === 0 ? data[i + 3] === 0
      : data[i] === target[0] && data[i + 1] === target[1] && data[i + 2] === target[2] && data[i + 3] === target[3];
    if (hit) data.set(color, i);
  }
  return true;
}

function loadCustom() {
  try {
    const list = JSON.parse(localStorage.getItem(CUSTOM_KEY) || '[]');
    return Array.isArray(list) ? list.filter((c) => /^#[0-9a-f]{6}$/i.test(c)).slice(0, 32) : [];
  } catch { return []; }
}
function saveCustom(list) {
  try { localStorage.setItem(CUSTOM_KEY, JSON.stringify(list)); } catch { /* private mode */ }
}

/** Bresenham's line between two pixels. */
export function linePoints(x0, y0, x1, y1) {
  const pts = [];
  const dx = Math.abs(x1 - x0), dy = -Math.abs(y1 - y0);
  const sx = x0 < x1 ? 1 : -1, sy = y0 < y1 ? 1 : -1;
  let err = dx + dy;
  for (;;) {
    pts.push([x0, y0]);
    if (x0 === x1 && y0 === y1) break;
    const e2 = 2 * err;
    if (e2 >= dy) { err += dy; x0 += sx; }
    if (e2 <= dx) { err += dx; y0 += sy; }
  }
  return pts;
}

/** Scanline flood fill of the area of (x, y)'s color, 4-connected. Returns false when nothing changes. */
export function floodFill(data, w, hgt, x, y, color) {
  const i0 = (y * w + x) * 4;
  const target = [data[i0], data[i0 + 1], data[i0 + 2], data[i0 + 3]];
  if (sameColor(target, color) && target[3] === color[3]) return false;
  const match = (i) => (target[3] === 0 ? data[i + 3] === 0
    : data[i] === target[0] && data[i + 1] === target[1] && data[i + 2] === target[2] && data[i + 3] === target[3]);
  const seen = new Uint8Array(w * hgt);
  const stack = [[x, y]];
  while (stack.length) {
    const [sx, sy] = stack.pop();
    if (seen[sy * w + sx]) continue;
    let lx = sx;
    while (lx > 0 && !seen[sy * w + lx - 1] && match((sy * w + lx - 1) * 4)) lx--;
    let rx = sx;
    while (rx < w - 1 && !seen[sy * w + rx + 1] && match((sy * w + rx + 1) * 4)) rx++;
    for (let px = lx; px <= rx; px++) {
      const k = sy * w + px;
      seen[k] = 1;
      data.set(color, k * 4);
      for (const ny of [sy - 1, sy + 1]) {
        if (ny < 0 || ny >= hgt) continue;
        const nk = ny * w + px;
        if (!seen[nk] && match(nk * 4)) {
          // Push only the start of each run, so the stack stays short.
          if (px === lx || seen[nk - 1] || !match((nk - 1) * 4)) stack.push([px, ny]);
        }
      }
    }
  }
  return true;
}

export class SpriteEditor {
  constructor(host) {
    this.host = host;
    this.fw = NEW_SPRITE_SIZE;
    this.fh = NEW_SPRITE_SIZE;
    this.frames = [];
    this.current = 0;
    this.fps = 8;
    this.tool = 'pencil';
    this.rectFill = false;
    this.circleFill = false;
    this.fillAll = false;  // fill every pixel of the clicked color, not only the ones that touch
    this.mirror = false;   // left and right, across the middle column
    this.mirrorY = false;  // top and bottom, across the middle row
    this.grid = true;
    this.onion = false;
    // The brush size and the onion skin settings stay for the next sprite.
    Object.assign(this, loadPrefs());
    this.lastPaint = null; // where the pencil or eraser last painted, for Shift-click lines
    this.primary = hexToRgba(SWEETIE_16[0]);
    this.secondary = TRANSPARENT.slice();
    this.custom = loadCustom();
    this.recent = [];
    this.zoom = 8;
    this.panX = 0;
    this.panY = 0;
    this.undoStack = [];
    this.redoStack = [];
    this.dirty = false;
    this.preview = null;   // frame data with a line, shape or move being dragged
    this.sel = null;       // the selection, { x, y, w, h }
    this.float = null;     // pixels moved or pasted that can still move: { data, w, h, x, y, base }
    this.hover = null;     // [x, y] under the pointer
    this.drag = null;
    this.spaceDown = false;
    this.playing = true;
    this.disposed = false;
    this.tooBig = false;

    // An application: screen readers then leave the arrow and letter keys to it.
    this.el = h('div', {
      class: 'asset-tool sprite-tool', tabindex: '0', role: 'application',
      'aria-label': 'Sprite editor. The arrow keys move over the pixels, and Enter uses the tool.',
    });
    this.el.append(h('div', { class: 'at-loading' }, 'Opening sprite…'));
    this.load().catch((e) => {
      this.el.replaceChildren(h('div', { class: 'at-empty' }, h('strong', {}, "This image couldn't be opened."), h('span', {}, String(e.message || e))));
    });
  }

  // -------------------------------------------------------------------------
  // Loading and saving

  async load() {
    const bytes = this.host.read(this.host.path);
    if (bytes && bytes.length) {
      const u8 = bytes instanceof Uint8Array ? bytes : new TextEncoder().encode(bytes);
      const meta = readSpriteMeta(u8);
      const bitmap = await createImageBitmap(new Blob([u8], { type: 'image/png' }), { premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
      const W = bitmap.width, H = bitmap.height;
      const frames = meta.frames;
      this.fw = Math.floor(W / frames);
      this.fh = H;
      this.fps = meta.fps;
      if (this.fw > MAX_PAINT_SIZE || this.fh > MAX_PAINT_SIZE) {
        bitmap.close?.();
        this.tooBig = true;
        this.buildTooBig(u8, W, H);
        return;
      }
      const c = document.createElement('canvas');
      c.width = W; c.height = H;
      const g = c.getContext('2d', { willReadFrequently: true });
      g.drawImage(bitmap, 0, 0);
      bitmap.close?.();
      const all = g.getImageData(0, 0, W, H).data;
      this.frames = [];
      for (let f = 0; f < frames; f++) {
        const data = new Uint8ClampedArray(this.fw * this.fh * 4);
        for (let y = 0; y < H; y++) {
          const src = (y * W + f * this.fw) * 4;
          data.set(all.subarray(src, src + this.fw * 4), y * this.fw * 4);
        }
        this.frames.push(data);
      }
    } else {
      this.frames = [new Uint8ClampedArray(this.fw * this.fh * 4)];
    }
    this.playing = this.frames.length > 1;
    this.build();
  }

  /** Every frame side by side, as the file stores them. */
  stripImage() {
    const W = this.fw * this.frames.length, H = this.fh;
    const all = new Uint8ClampedArray(W * H * 4);
    this.frames.forEach((data, f) => {
      for (let y = 0; y < H; y++) all.set(data.subarray(y * this.fw * 4, (y + 1) * this.fw * 4), (y * W + f * this.fw) * 4);
    });
    return { width: W, height: H, data: all };
  }

  /** Picks frames from this image as a spritesheet (sheet.js), saved as a new sprite next to it. */
  async cutIntoFrames(image) {
    const base = this.host.path.replace(/\.png$/i, '');
    let name = `${base}-frames.png`;
    for (let n = 2; this.host.exists(name); n++) name = `${base}-frames-${n}.png`;
    try {
      const res = await importSheetDialog({ ui: this.host.ui, image, name, frames: this.frames.length || 1, fps: this.fps, exists: (p) => this.host.exists(p) });
      if (!res) return;
      await this.host.write(res.path, res.png);
      await this.host.open?.(res.path);
    } catch (e) {
      this.host.toast(`Couldn't cut this image into frames: ${e.message}`, { type: 'error' });
    }
  }

  async save() {
    if (this.tooBig || !this.frames.length) return;
    const W = this.fw * this.frames.length, H = this.fh;
    const all = new Uint8ClampedArray(W * H * 4);
    this.frames.forEach((data, f) => {
      for (let y = 0; y < H; y++) all.set(data.subarray(y * this.fw * 4, (y + 1) * this.fw * 4), (y * W + f * this.fw) * 4);
    });
    const png = await encodePNG(all, W, H, spriteMetaText(this.frames.length, this.fps));
    await this.host.write(this.host.path, png);
    this.dirty = false;
    this.host.setDirty(false);
    this.flashSaved();
  }

  savePrefs() {
    const p = {};
    for (const k of Object.keys(PREF_DEFAULTS)) p[k] = this[k];
    try { localStorage.setItem(PREFS_KEY, JSON.stringify(p)); } catch { /* private mode */ }
  }

  changed() {
    if (!this.dirty) {
      this.dirty = true;
      this.host.setDirty(true);
    }
  }

  // -------------------------------------------------------------------------
  // Building the UI

  buildTooBig(bytes, W, H) {
    const url = URL.createObjectURL(new Blob([bytes], { type: 'image/png' }));
    this.objectUrl = url;
    this.el.replaceChildren(h('div', { class: 'at-empty at-too-big' },
      h('img', { src: url, alt: '' }),
      h('strong', {}, `This image is ${W} × ${H}, which is too big to edit here.`),
      h('span', {}, `In the sprite editor, you can paint frames up to ${MAX_PAINT_SIZE} × ${MAX_PAINT_SIZE}. LÖVE can still load this image as it is.`),
      button({ icon: 'grid', label: 'Cut into frames…', title: 'Pick frames from this spritesheet, as a new sprite', onClick: async () => this.cutIntoFrames(await decodeImage(bytes)) })));
  }

  build() {
    const toolBtns = TOOLS.map((t) => {
      const b = button({ icon: t.icon, title: `${t.label} (${t.key.toUpperCase()})`, cls: 'at-tool', onClick: () => this.setTool(t.id) });
      b.dataset.tool = t.id;
      return b;
    });
    this.toolBtns = toolBtns;

    // The tool options bar: what the current tool can do, above the canvas.
    const seg = (cls, items, onPick) => h('div', { class: `at-seg ${cls}` }, ...items.map(([value, label, title, ico]) => {
      // With an icon, the label is only the tooltip.
      const b = h('button', { type: 'button', class: 'at-btn', 'data-value': String(value), title: title || label, 'aria-label': ico ? label : null }, ico || label);
      b.addEventListener('click', () => onPick(value));
      return b;
    }));
    const group = (label, ...kids) => h('div', { class: 'sp-ob-group' }, label ? h('span', { class: 'sp-ob-label' }, label) : null, ...kids);
    this.obName = h('span', { class: 'sp-ob-name' });
    this.brushRange = h('input', { type: 'range', min: '1', max: String(BRUSH_MAX), step: '1', 'aria-label': 'Brush size', title: 'Brush size ([ and ])' });
    this.brushRange.addEventListener('input', () => this.setBrush(Number(this.brushRange.value), true));
    this.brushVal = h('span', { class: 'sp-ob-val' });
    this.brushPresets = seg('sp-sizes', BRUSH_PRESETS.map((n) => [n, String(n), `${n} × ${n} pixels`]), (n) => this.setBrush(n));
    this.brushShape = seg('sp-shapes', [[false, 'Square', 'Square brush', h('span', { class: 'sp-shape-ico' })], [true, 'Round', 'Round brush', h('span', { class: 'sp-shape-ico round' })]],
      (round) => { this.brushRound = round; this.savePrefs(); this.syncButtons(); this.render(); });
    this.shapeMode = seg('sp-shape-mode', [[false, 'Outline', 'Outline', icon('rect')], [true, 'Filled', 'Filled', icon('rectFill')]], (filled) => this.setShapeFill(this.tool, filled));
    this.fillMode = seg('sp-fill-mode', [[false, 'Touching pixels', 'Fill the pixels of that color that touch the one you click'], [true, 'Every pixel of that color', 'Fill every pixel of that color in the frame (or Shift-click)']],
      (all) => { this.fillAll = all; this.syncButtons(); });
    this.mirrorBtn = button({ icon: 'mirror', label: 'Left–right', title: 'Mirror left and right (M)', cls: 'at-toggle', onClick: () => this.toggle('mirror') });
    this.mirrorYBtn = button({ icon: 'mirrorY', label: 'Top–bottom', title: 'Mirror top and bottom (Shift+M)', cls: 'at-toggle', onClick: () => this.toggle('mirrorY') });
    this.obBrush = group('Size', this.brushRange, this.brushVal, this.brushPresets, this.brushShape);
    this.obShape = group(null, this.shapeMode);
    this.obFill = group(null, this.fillMode);
    this.obMirror = group('Mirror', h('div', { class: 'at-group' }, this.mirrorBtn, this.mirrorYBtn));
    this.obHint = h('span', { class: 'sp-ob-hint' });
    const optBar = h('div', { class: 'sp-optbar', role: 'toolbar', 'aria-label': 'Tool options' },
      this.obName, this.obBrush, this.obShape, this.obFill, this.obMirror, this.obHint);

    // Top bar
    this.sizeLabel = h('span', { class: 'at-meta' });
    this.zoomLabel = h('span', { class: 'at-zoom-label' });
    this.savedLabel = h('span', { class: 'at-saved', 'aria-live': 'polite' });
    this.gridBtn = button({ icon: 'grid', title: 'Pixel grid (#)', cls: 'at-toggle', onClick: () => this.toggle('grid') });
    this.onionBtn = button({ icon: 'onion', label: 'Onion skin', title: 'Onion skin: show the frames before and after this one (O)', cls: 'at-toggle', onClick: () => this.toggle('onion') });
    this.onionOptsBtn = button({ icon: 'down', title: 'Onion skin options', cls: 'sp-opts', onClick: () => this.openOnionPop() });
    this.frameMenuBtn = h('button', { type: 'button', class: 'at-btn sp-menu-btn', title: 'Move, flip, turn or clear this frame', 'aria-haspopup': 'menu' },
      h('span', { class: 'at-btn-label' }, 'Frame'), icon('down'));
    this.frameMenuBtn.addEventListener('click', () => this.openFrameMenu());
    this.undoBtn = button({ icon: 'undo', title: 'Undo (Ctrl+Z)', onClick: () => this.undo() });
    this.redoBtn = button({ icon: 'redo', title: 'Redo (Ctrl+Shift+Z)', onClick: () => this.redo() });
    this.resizeBtn = button({ icon: 'resize', label: 'Canvas size', title: 'Change the canvas size, or scale the drawing', onClick: () => this.openResize() });
    const top = h('div', { class: 'at-bar' },
      h('span', { class: 'at-title' }, h('span', { class: 'at-tag' }, 'Sprite'), this.sizeLabel),
      h('span', { class: 'at-spacer' }),
      h('div', { class: 'at-group' },
        button({ icon: 'zoomOut', title: 'Zoom out (-)', onClick: () => this.zoomBy(-1) }),
        this.zoomLabel,
        button({ icon: 'zoomIn', title: 'Zoom in (+)', onClick: () => this.zoomBy(1) }),
        button({ icon: 'fit', title: 'Zoom to fit (0)', onClick: () => this.fit() })),
      h('div', { class: 'at-group' }, this.gridBtn),
      h('div', { class: 'at-group' }, this.undoBtn, this.redoBtn),
      this.resizeBtn,
      copyLuaButton(() => this.luaSnippet(), this.host),
      this.savedLabel);

    // Canvas
    this.view = h('canvas', { class: 'sp-canvas', 'aria-label': 'Sprite canvas' });
    this.viewport = h('div', { class: 'sp-viewport' }, this.view);
    this.coords = h('span', { class: 'sp-coords' });
    this.live = h('span', { class: 'sp-live', 'aria-live': 'polite' }); // what the pixel cursor is on, for screen readers
    this.viewport.append(this.coords, this.live);

    // Colors
    // Marked L and R (CSS), as the palette marks the swatches they're set to.
    this.primarySw = h('button', { type: 'button', class: 'sp-big primary', title: 'Primary color (left click)', dataset: { mouse: 'L' } });
    this.secondarySw = h('button', { type: 'button', class: 'sp-big secondary', title: 'Secondary color (right click)', dataset: { mouse: 'R' } });
    this.primarySw.addEventListener('click', () => this.openColorPop(0));
    this.secondarySw.addEventListener('click', () => this.openColorPop(1));
    this.colorPop = null;
    this.paletteEl = h('div', { class: 'sp-palette', role: 'listbox', 'aria-label': 'Palette' });
    this.recentEl = h('div', { class: 'sp-palette sp-recent', 'aria-label': 'Recent colors' });
    const side = h('aside', { class: 'sp-side' },
      h('div', { class: 'sp-colors' },
        h('div', { class: 'sp-bigs' }, this.secondarySw, this.primarySw),
        button({ icon: 'swap', title: 'Swap colors (X)', cls: 'sp-swap', onClick: () => this.swapColors() })),
      h('div', { class: 'c-label' }, 'Palette'),
      this.paletteEl,
      h('div', { class: 'sp-side-actions' },
        button({ icon: 'plus', label: 'Add color', title: 'Add the primary color to the palette', onClick: () => this.addCustom() })),
      h('div', { class: 'c-label' }, 'Recent'),
      this.recentEl,
      h('p', { class: 'sp-hint' }, 'Left click paints with the primary color, and right click paints with the secondary color. To remove a color that you added, shift-click it.'));

    // Frames
    this.framesEl = h('div', { class: 'sp-frames', role: 'listbox', 'aria-label': 'Frames' });
    this.animCanvas = h('canvas', { class: 'sp-anim', width: 72, height: 72, title: 'Animation preview' });
    this.fpsInput = h('input', { type: 'number', min: '1', max: '60', step: '1', class: 'at-num', 'aria-label': 'Frames per second' });
    this.fpsInput.value = String(this.fps);
    this.fpsInput.addEventListener('change', () => {
      const v = Math.max(1, Math.min(60, Math.round(Number(this.fpsInput.value) || 8)));
      this.fpsInput.value = String(v);
      if (v !== this.fps) { this.fps = v; this.changed(); }
    });
    this.playBtn = button({ icon: 'play', title: 'Play the animation', cls: 'at-toggle', onClick: () => { this.playing = !this.playing; this.syncButtons(); this.animate(); } });
    const bottom = h('div', { class: 'sp-bottom' },
      h('div', { class: 'sp-frame-actions' },
        h('span', { class: 'c-label' }, 'Frames'),
        h('div', { class: 'sp-fa-row' },
          button({ icon: 'plus', title: 'New frame', onClick: () => this.addFrame(false) }),
          button({ icon: 'copy', title: 'Duplicate frame', onClick: () => this.addFrame(true) }),
          button({ icon: 'trash', title: 'Delete frame', onClick: () => this.deleteFrame() }),
          this.frameMenuBtn),
        h('div', { class: 'sp-fa-row' }, this.onionBtn, this.onionOptsBtn)),
      this.framesEl,
      h('div', { class: 'sp-anim-box' }, this.animCanvas,
        h('div', { class: 'sp-anim-ctl' }, this.playBtn, h('label', { class: 'sp-fps' }, this.fpsInput, h('span', {}, 'fps')))));

    // Resize popover
    this.resizePop = null;

    // Tools in three groups: painting, shapes, then moving and picking.
    const sep = () => h('span', { class: 'sp-tools-sep' });
    const tools = h('nav', { class: 'sp-tools', 'aria-label': 'Tools' }, ...toolBtns.slice(0, 3), sep(), ...toolBtns.slice(3, 6), sep(), ...toolBtns.slice(6));
    this.el.replaceChildren(top, optBar, h('div', { class: 'sp-main' }, tools, this.viewport, side), bottom);

    this.wire();
    this.renderPalette();
    this.renderFrames();
    this.syncButtons();
    this.syncColors();
    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(this.viewport);
    this.themeObserver = new MutationObserver(() => this.render());
    this.themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'data-contrast'] });
    requestAnimationFrame(() => { this.resize(); this.fit(); this.animate(); });
  }

  wire() {
    const v = this.view;
    v.addEventListener('pointerdown', (e) => this.onDown(e));
    v.addEventListener('pointermove', (e) => this.onMove(e));
    v.addEventListener('pointerup', (e) => this.onUp(e));
    v.addEventListener('pointercancel', (e) => this.onUp(e));
    v.addEventListener('pointerleave', () => { this.hover = null; this.coords.textContent = ''; this.render(); });
    v.addEventListener('contextmenu', (e) => e.preventDefault());
    this.viewport.addEventListener('wheel', (e) => {
      e.preventDefault();
      const r = this.view.getBoundingClientRect();
      if (e.ctrlKey || e.metaKey || Math.abs(e.deltaY) >= Math.abs(e.deltaX)) {
        this.zoomBy(e.deltaY < 0 ? 1 : -1, e.clientX - r.left, e.clientY - r.top);
      } else {
        this.userView = true;
        this.panX -= e.deltaX;
        this.render();
      }
    }, { passive: false });
    this.onKeyDown = (e) => this.keydown(e);
    this.onKeyUp = (e) => { if (e.key === ' ') { this.spaceDown = false; this.viewport.classList.remove('panning'); } };
    this.el.addEventListener('keydown', this.onKeyDown);
    this.el.addEventListener('keyup', this.onKeyUp);
    // After a click on a button, the keys are for the canvas again (Space pans, and Enter paints).
    this.el.addEventListener('click', (e) => {
      const b = e.detail > 0 && e.target.closest?.('button');
      if (b && !b.closest('.at-pop') && document.activeElement === b) this.focus();
    });
    // On the document: with nothing selected on the page, browsers don't send these to the focused element.
    this.onCopy = (e) => this.copied(e);
    this.onPaste = (e) => this.pasted(e);
    document.addEventListener('copy', this.onCopy);
    document.addEventListener('cut', this.onCopy);
    document.addEventListener('paste', this.onPaste);
  }

  // -------------------------------------------------------------------------
  // State changes

  setTool(id) {
    if ((id === 'rect' || id === 'circle') && this.tool === id) this.setShapeFill(id, !this[`${id}Fill`]);
    if (id !== 'select' && (this.sel || this.float)) { this.sel = null; this.float = null; this.render(); }
    this.tool = id;
    this.syncButtons();
    pulse(this.toolBtns.find((x) => x.dataset.tool === id));
    this.viewport.dataset.tool = id;
  }

  /** Outline or filled rectangles and circles; the tool's button shows which. */
  setShapeFill(id, filled) {
    if (id !== 'rect' && id !== 'circle') return;
    this[`${id}Fill`] = filled;
    const b = this.toolBtns.find((x) => x.dataset.tool === id);
    b.replaceChildren(icon(filled ? `${id}Fill` : id));
    b.title = id === 'rect'
      ? `${filled ? 'Filled rectangle (click it again to draw outlines)' : 'Rectangle (click it again to draw filled rectangles)'} (R)`
      : `${filled ? 'Filled circle (click it again to draw outlines)' : 'Circle (click it again to draw filled circles)'}; Shift keeps it round (C)`;
    this.syncButtons();
  }

  toggle(key) {
    this[key] = !this[key];
    this.syncButtons();
    pulse({ mirror: this.mirrorBtn, mirrorY: this.mirrorYBtn, grid: this.gridBtn, onion: this.onionBtn }[key]);
    this.render();
  }

  syncButtons() {
    for (const b of this.toolBtns) b.setAttribute('aria-pressed', String(b.dataset.tool === this.tool));
    this.mirrorBtn.setAttribute('aria-pressed', String(this.mirror));
    this.mirrorYBtn.setAttribute('aria-pressed', String(this.mirrorY));
    this.gridBtn.setAttribute('aria-pressed', String(this.grid));
    this.onionBtn.setAttribute('aria-pressed', String(this.onion));
    this.onionBtn.disabled = this.frames.length < 2;
    this.syncOptBar();
    this.playBtn.setAttribute('aria-pressed', String(this.playing));
    this.playBtn.replaceChildren(icon(this.playing ? 'stop' : 'play'));
    this.undoBtn.disabled = !this.undoStack.length;
    this.redoBtn.disabled = !this.redoStack.length;
    this.sizeLabel.replaceChildren(`${this.fw} × ${this.fh}`, this.frames.length > 1 ? h('span', { class: 'sp-meta-frames' }, ` · ${this.frames.length} frames`) : '');
    this.zoomLabel.textContent = `${this.zoom < 1 ? this.zoom : Math.round(this.zoom)}×`;
    this.viewport.dataset.tool = this.tool;
  }

  setColor(c, which = 0, remember = true) {
    if (which === 0) this.primary = c.slice();
    else this.secondary = c.slice();
    if (remember) this.remember(c);
    this.syncColors();
    pulse(which === 0 ? this.primarySw : this.secondarySw);
  }

  swapColors() {
    [this.primary, this.secondary] = [this.secondary, this.primary];
    this.syncColors();
    pulse(this.primarySw);
    pulse(this.secondarySw);
  }

  syncColors() {
    for (const [sw, c] of [[this.primarySw, this.primary], [this.secondarySw, this.secondary]]) {
      sw.style.setProperty('--sw', colorCss(c));
      sw.classList.toggle('is-clear', c[3] === 0);
      sw.setAttribute('aria-label', `${sw === this.primarySw ? 'Primary' : 'Secondary'}: ${colorName(c)}`);
    }
    this.colorPop?.sync();
    for (const el of this.el.querySelectorAll('.sp-swatch')) {
      const c = el._color;
      el.classList.toggle('is-primary', !!c && sameColor(c, this.primary));
      el.setAttribute('aria-selected', String(!!c && sameColor(c, this.primary)));
      el.classList.toggle('is-secondary', !!c && sameColor(c, this.secondary));
    }
  }

  remember(c) {
    if (c[3] === 0) return;
    const hex = rgbaToHex(c);
    this.recent = [hex, ...this.recent.filter((x) => x !== hex)].slice(0, 10);
    this.renderRecent();
  }

  addCustom() {
    if (this.primary[3] === 0) { this.host.toast('Pick a color first. Transparent is already in the palette.', { type: 'info' }); return; }
    const hex = rgbaToHex(this.primary);
    if ([...SWEETIE_16, ...this.custom].includes(hex)) {
      const el = [...this.paletteEl.children].find((s) => s.dataset.hex === hex);
      pulse(el, 'c-nope');
      return;
    }
    this.custom.push(hex);
    saveCustom(this.custom);
    this.renderPalette();
    pulse(this.paletteEl.lastElementChild, 'sp-arrive');
  }

  swatch(color, { custom = false } = {}) {
    const hex = color[3] === 0 ? '' : rgbaToHex(color);
    const el = h('button', {
      type: 'button', class: `sp-swatch ${color[3] === 0 ? 'is-clear' : ''}`, role: 'option',
      title: `${colorName(color)}${custom ? ' (shift-click to remove)' : ''}`,
      'aria-label': colorName(color), style: { '--sw': colorCss(color) },
      dataset: { hex },
    });
    el._color = color;
    el.addEventListener('click', (e) => {
      if (custom && e.shiftKey) {
        this.custom = this.custom.filter((c) => c !== hex);
        saveCustom(this.custom);
        this.renderPalette();
        return;
      }
      this.setColor(color, 0);
    });
    el.addEventListener('contextmenu', (e) => { e.preventDefault(); this.setColor(color, 1); });
    return el;
  }

  renderPalette() {
    this.paletteEl.replaceChildren(
      this.swatch(TRANSPARENT),
      ...SWEETIE_16.map((hex) => this.swatch(hexToRgba(hex))),
      ...this.custom.map((hex) => this.swatch(hexToRgba(hex), { custom: true })));
    this.syncColors();
  }

  renderRecent() {
    this.recentEl.replaceChildren(...(this.recent.length
      ? this.recent.map((hex) => this.swatch(hexToRgba(hex)))
      : [h('span', { class: 'sp-none' }, 'Colors that you paint with show up here.')]));
    this.syncColors();
  }

  syncOptBar() {
    const t = this.tool, paints = this.paintsMirrored();
    const press = (segEl, value) => { for (const b of segEl.children) b.setAttribute('aria-pressed', String(b.dataset.value === String(value))); };
    this.obName.textContent = TOOLS.find((x) => x.id === t)?.name || '';
    this.obBrush.hidden = !paints;
    this.obMirror.hidden = !paints;
    this.obShape.hidden = t !== 'rect' && t !== 'circle';
    this.obFill.hidden = t !== 'fill';
    this.brushRange.value = String(this.brush);
    this.brushVal.textContent = String(this.brush);
    press(this.brushPresets, this.brush);
    press(this.brushShape, this.brushRound);
    press(this.shapeMode, t === 'circle' ? this.circleFill : this.rectFill);
    if (!this.obShape.hidden && this.shapeMode.dataset.tool !== t) {
      // The outline and filled icons follow the shape.
      this.shapeMode.dataset.tool = t;
      const [outline, filled] = this.shapeMode.children;
      outline.replaceChildren(icon(t));
      filled.replaceChildren(icon(`${t}Fill`));
    }
    press(this.fillMode, this.fillAll);
    this.obHint.textContent = t === 'move' ? 'Drag the pixels, or nudge them with the arrow keys.'
      : t === 'select' ? 'Drag a box around pixels, then drag them or nudge them with the arrow keys. Ctrl+C copies them, and Ctrl+V pastes them in the same place in another frame, or a picture that you copied in another app.'
      : t === 'picker' ? 'Left click picks the primary color, and right click picks the secondary color.' : '';
  }

  // -------------------------------------------------------------------------
  // Undo

  snapshot() {
    return { frames: this.frames.map((f) => f.slice()), fw: this.fw, fh: this.fh, current: this.current, fps: this.fps };
  }

  pushUndo() {
    this.undoStack.push(this.snapshot());
    this.redoStack = [];
    let bytes = 0;
    for (let i = this.undoStack.length - 1; i >= 0; i--) {
      bytes += this.undoStack[i].frames.reduce((n, f) => n + f.length, 0);
      if (bytes > MAX_UNDO_BYTES || this.undoStack.length - i > 100) { this.undoStack.splice(0, i + 1); break; }
    }
    this.syncButtons();
  }

  restore(s) {
    this.float = null;
    this.frames = s.frames;
    this.fw = s.fw;
    this.fh = s.fh;
    this.current = Math.min(s.current, this.frames.length - 1);
    this.fps = s.fps;
    this.fpsInput.value = String(this.fps);
    this.changed();
    this.renderFrames();
    this.syncButtons();
    this.render();
  }

  undo() {
    if (!this.undoStack.length) return;
    this.redoStack.push(this.snapshot());
    this.restore(this.undoStack.pop());
    pulse(this.undoBtn);
  }

  redo() {
    if (!this.redoStack.length) return;
    this.undoStack.push(this.snapshot());
    this.restore(this.redoStack.pop());
    pulse(this.redoBtn);
  }

  // -------------------------------------------------------------------------
  // Frames

  addFrame(duplicate) {
    this.float = null;
    this.pushUndo();
    const data = duplicate ? this.frames[this.current].slice() : new Uint8ClampedArray(this.fw * this.fh * 4);
    this.frames.splice(this.current + 1, 0, data);
    this.current++;
    this.changed();
    this.renderFrames({ arrive: this.current });
    this.syncButtons();
    this.render();
  }

  deleteFrame() {
    this.float = null;
    if (this.frames.length < 2) {
      this.host.toast('A sprite must have at least one frame.', { type: 'info' });
      pulse(this.framesEl.children[0], 'c-nope');
      return;
    }
    this.pushUndo();
    this.frames.splice(this.current, 1);
    this.current = Math.min(this.current, this.frames.length - 1);
    this.changed();
    this.renderFrames();
    this.syncButtons();
    this.render();
  }

  moveFrame(dir, to) {
    this.float = null;
    const from = this.current;
    const target = to ?? from + dir;
    if (target < 0 || target >= this.frames.length || target === from) return;
    this.pushUndo();
    const [f] = this.frames.splice(from, 1);
    this.frames.splice(target, 0, f);
    this.current = target;
    this.changed();
    this.renderFrames({ arrive: target });
    this.render();
  }

  selectFrame(i) {
    if (i === this.current || i < 0 || i >= this.frames.length) return;
    // The selection stays, so the same pixels can be copied from the next frame.
    this.float = null;
    this.current = i;
    this.renderFrames();
    this.render();
  }

  renderFrames({ arrive } = {}) {
    if (!this.playing) requestAnimationFrame(() => this.animate());
    const scale = Math.min(54 / Math.max(this.fw, this.fh), 8);
    this.framesEl.replaceChildren(...this.frames.map((data, i) => {
      const c = h('canvas', { width: this.fw, height: this.fh });
      c.getContext('2d').putImageData(new ImageData(data, this.fw, this.fh), 0, 0);
      c.style.width = `${Math.round(this.fw * scale)}px`;
      c.style.height = `${Math.round(this.fh * scale)}px`;
      const el = h('button', {
        type: 'button', class: `sp-frame ${i === this.current ? 'is-current' : ''} ${i === arrive ? 'sp-arrive' : ''}`,
        role: 'option', 'aria-selected': String(i === this.current), title: `Frame ${i + 1}`, draggable: 'true',
      }, c, h('span', { class: 'sp-frame-n' }, String(i + 1)));
      el.addEventListener('click', () => this.selectFrame(i));
      el.addEventListener('dragstart', (e) => { this.dragFrom = i; e.dataTransfer.effectAllowed = 'move'; el.classList.add('dragging'); });
      el.addEventListener('dragend', () => el.classList.remove('dragging'));
      el.addEventListener('dragover', (e) => { if (this.dragFrom != null) { e.preventDefault(); el.classList.add('drop'); } });
      el.addEventListener('dragleave', () => el.classList.remove('drop'));
      el.addEventListener('drop', (e) => {
        e.preventDefault();
        el.classList.remove('drop');
        if (this.dragFrom == null) return;
        this.current = this.dragFrom;
        this.dragFrom = null;
        this.moveFrame(0, i);
      });
      return el;
    }));
    this.framesEl.querySelector('.is-current')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }

  refreshThumb() {
    const el = this.framesEl.children[this.current];
    const c = el?.querySelector('canvas');
    if (c) c.getContext('2d').putImageData(new ImageData(this.frames[this.current], this.fw, this.fh), 0, 0);
    if (!this.playing) this.animate();
  }

  animate() {
    cancelAnimationFrame(this.animRaf);
    const c = this.animCanvas;
    if (!c) return;
    const g = c.getContext('2d');
    const draw = (t) => {
      if (this.disposed) return;
      const n = this.frames.length;
      const i = this.playing && n > 1 ? Math.floor((t / 1000) * this.fps) % n : this.current;
      const S = c.width;
      g.clearRect(0, 0, S, S);
      const scale = Math.min(S / this.fw, S / this.fh);
      const k = scale >= 1 ? Math.floor(scale) : scale;
      const w = this.fw * k, hh = this.fh * k;
      if (!this.animTmp || this.animTmp.width !== this.fw || this.animTmp.height !== this.fh) {
        this.animTmp = document.createElement('canvas');
        this.animTmp.width = this.fw; this.animTmp.height = this.fh;
      }
      this.animTmp.getContext('2d').putImageData(new ImageData(this.frames[i], this.fw, this.fh), 0, 0);
      g.imageSmoothingEnabled = false;
      g.drawImage(this.animTmp, Math.floor((S - w) / 2), Math.floor((S - hh) / 2), w, hh);
      if (this.playing && n > 1) this.animRaf = requestAnimationFrame(draw);
    };
    this.animRaf = requestAnimationFrame(draw);
  }

  // -------------------------------------------------------------------------
  // View

  resize() {
    if (!this.view) return;
    const r = this.viewport.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const W = Math.max(1, Math.round(r.width)), H = Math.max(1, Math.round(r.height));
    if (this.vw && (this.vw !== W || this.vh !== H)) {
      // Keep the image where it was relative to the center.
      this.panX += (W - this.vw) / 2;
      this.panY += (H - this.vh) / 2;
    }
    this.vw = W; this.vh = H;
    // Until you zoom or pan yourself, the image keeps fitting the view (it
    // can open while the editor pane is still tiny or hidden).
    if (!this.userView) {
      const avail = Math.min((W - 48) / this.fw, (H - 48) / this.fh);
      let z = ZOOMS[0];
      for (const level of ZOOMS) if (level <= avail) z = level;
      this.zoom = z;
      this.center();
      this.syncButtons?.();
    }
    this.view.width = Math.round(W * dpr);
    this.view.height = Math.round(H * dpr);
    this.view.style.width = `${W}px`;
    this.view.style.height = `${H}px`;
    this.dpr = dpr;
    this.render();
  }

  fit() {
    if (!this.vw) return;
    const avail = Math.min((this.vw - 48) / this.fw, (this.vh - 48) / this.fh);
    let z = ZOOMS[0];
    for (const level of ZOOMS) if (level <= avail) z = level;
    this.zoom = z;
    this.userView = false;
    this.center();
    this.syncButtons();
    this.render();
  }

  center() {
    this.panX = Math.round((this.vw - this.fw * this.zoom) / 2);
    this.panY = Math.round((this.vh - this.fh * this.zoom) / 2);
  }

  zoomBy(dir, cx = this.vw / 2, cy = this.vh / 2) {
    let i = ZOOMS.findIndex((z) => z >= this.zoom);
    if (i < 0) i = ZOOMS.length - 1;
    if (ZOOMS[i] !== this.zoom && dir < 0) i++;
    const next = ZOOMS[Math.max(0, Math.min(ZOOMS.length - 1, i + dir))];
    if (next === this.zoom) { pulse(this.zoomLabel, 'c-nope'); return; }
    this.userView = true;
    const ix = (cx - this.panX) / this.zoom, iy = (cy - this.panY) / this.zoom;
    this.zoom = next;
    this.panX = Math.round(cx - ix * next);
    this.panY = Math.round(cy - iy * next);
    this.syncButtons();
    pulse(this.zoomLabel);
    this.render();
  }

  colors() {
    const cs = getComputedStyle(this.el);
    const v = (n, d) => cs.getPropertyValue(n).trim() || d;
    return {
      bg: v('--bg-2', '#ebe5d6'), a: v('--surface', '#fff'), b: v('--surface-3', '#efe9db'),
      fg: v('--fg', '#111'), accent: v('--accent', '#ff3d8b'), blue: v('--accent-2', '#3b6cff'),
    };
  }

  render() {
    if (!this.view || this.disposed || !this.vw) return;
    const g = this.view.getContext('2d');
    const col = this.colors();
    g.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    g.fillStyle = col.bg;
    g.fillRect(0, 0, this.vw, this.vh);
    const z = this.zoom, x0 = this.panX, y0 = this.panY, W = this.fw * z, H = this.fh * z;

    // Checkerboard under the image (cells of 8 screen pixels).
    g.save();
    g.beginPath();
    g.rect(x0, y0, W, H);
    g.clip();
    g.fillStyle = col.a;
    g.fillRect(x0, y0, W, H);
    g.fillStyle = col.b;
    const cell = 8;
    const sx = Math.max(0, Math.floor(-x0 / cell)), sy = Math.max(0, Math.floor(-y0 / cell));
    const ex = Math.min(Math.ceil(W / cell), Math.ceil((this.vw - x0) / cell));
    const ey = Math.min(Math.ceil(H / cell), Math.ceil((this.vh - y0) / cell));
    for (let cy = sy; cy < ey; cy++) for (let cx = sx + ((cy + sx) % 2); cx < ex; cx += 2) g.fillRect(x0 + cx * cell, y0 + cy * cell, cell, cell);

    if (!this.tmp || this.tmp.width !== this.fw || this.tmp.height !== this.fh) {
      this.tmp = document.createElement('canvas');
      this.tmp.width = this.fw; this.tmp.height = this.fh;
    }
    const t = this.tmp.getContext('2d');
    g.imageSmoothingEnabled = false;
    if (this.onion && this.frames.length > 1) {
      // The farthest frames first, so the nearest ones are on top; each step away is fainter.
      const n = this.frames.length;
      const layers = [];
      for (let d = Math.max(this.onionBefore, this.onionAfter); d >= 1; d--) {
        if (d <= this.onionAfter) layers.push(d);
        if (d <= this.onionBefore) layers.push(-d);
      }
      const drawn = new Set([this.current]);
      for (const off of layers) {
        let i = this.current + off;
        if (this.onionLoop) i = ((i % n) + n) % n;
        if (i < 0 || i >= n || drawn.has(i)) continue;
        drawn.add(i);
        t.putImageData(new ImageData(this.frames[i], this.fw, this.fh), 0, 0);
        if (this.onionTint) {
          t.globalCompositeOperation = 'source-atop';
          t.globalAlpha = 0.6;
          t.fillStyle = off < 0 ? '#e8384f' : '#2f6df6';
          t.fillRect(0, 0, this.fw, this.fh);
          t.globalCompositeOperation = 'source-over';
          t.globalAlpha = 1;
        }
        g.globalAlpha = this.onionOpacity * 0.6 ** (Math.abs(off) - 1);
        g.drawImage(this.tmp, x0, y0, W, H);
      }
      g.globalAlpha = 1;
    }
    t.putImageData(new ImageData(this.preview || this.frames[this.current], this.fw, this.fh), 0, 0);
    g.drawImage(this.tmp, x0, y0, W, H);
    g.restore();

    // Grid
    if (this.grid && z >= 6) {
      g.strokeStyle = col.fg;
      g.globalAlpha = 0.1;
      g.lineWidth = 1;
      g.beginPath();
      for (let x = 1; x < this.fw; x++) { const px = Math.round(x0 + x * z) + 0.5; g.moveTo(px, y0); g.lineTo(px, y0 + H); }
      for (let y = 1; y < this.fh; y++) { const py = Math.round(y0 + y * z) + 0.5; g.moveTo(x0, py); g.lineTo(x0 + W, py); }
      g.stroke();
      g.globalAlpha = 1;
    }
    // Mirror axis
    if (this.mirror || this.mirrorY) {
      g.fillStyle = col.blue;
      g.globalAlpha = 0.7;
      if (this.mirror) g.fillRect(Math.round(x0 + W / 2) - 1, y0 - 6, 2, H + 12);
      if (this.mirrorY) g.fillRect(x0 - 6, Math.round(y0 + H / 2) - 1, W + 12, 2);
      g.globalAlpha = 1;
    }
    // The selection: a dashed box, dark on light so it shows on any color.
    if (this.sel) {
      const s = this.sel;
      const rx = Math.round(x0 + s.x * z) + 0.5, ry = Math.round(y0 + s.y * z) + 0.5;
      const rw = Math.max(Math.round(s.w * z) - 1, 1), rh = Math.max(Math.round(s.h * z) - 1, 1);
      g.lineWidth = 1;
      g.strokeStyle = col.a;
      g.strokeRect(rx, ry, rw, rh);
      g.setLineDash([4, 4]);
      g.strokeStyle = col.fg;
      g.strokeRect(rx, ry, rw, rh);
      g.setLineDash([]);
    }
    // The pixel under the pointer
    if (this.hover && !this.drag?.pan && !this.drag?.float) {
      const [hx, hy] = this.hover;
      const size = this.paintsMirrored() ? this.brush : 1;
      const [before] = brushSpan(size);
      // The brush's square, and its mirror images.
      const boxes = [[hx - before, hy - before]];
      if (this.paintsMirrored()) {
        if (this.mirror) boxes.push([this.fw - boxes[0][0] - size, boxes[0][1]]);
        if (this.mirrorY) for (const [bx, by] of [...boxes]) boxes.push([bx, this.fh - by - size]);
      }
      g.lineWidth = 2;
      g.strokeStyle = col.accent;
      const round = this.brushRound && size > 2;
      // A round brush's outline: the cell edges that face away from the brush, drawn just inside it.
      const edges = round ? brushEdges(size) : null;
      for (const [bx, by] of boxes) {
        if (bx + size <= 0 || by + size <= 0 || bx >= this.fw || by >= this.fh) continue;
        if (!round) { g.strokeRect(x0 + bx * z + 1, y0 + by * z + 1, Math.max(size * z - 2, 1), Math.max(size * z - 2, 1)); continue; }
        g.beginPath();
        for (const [ax, ay, cx, cy, nx, ny] of edges) {
          g.moveTo(x0 + (bx + ax) * z + nx, y0 + (by + ay) * z + ny);
          g.lineTo(x0 + (bx + cx) * z + nx, y0 + (by + cy) * z + ny);
        }
        g.stroke();
      }
    }
  }

  paintsMirrored() {
    return ['pencil', 'eraser', 'line', 'rect', 'circle'].includes(this.tool);
  }

  /** A pixel and its mirror images, for the mirrors that are on. */
  mirrored(x, y) {
    const pts = [[x, y]];
    if (this.mirror) pts.push([this.fw - 1 - x, y]);
    if (this.mirrorY) for (const [px] of [...pts]) pts.push([px, this.fh - 1 - y]);
    return pts;
  }

  // -------------------------------------------------------------------------
  // Painting

  pixelAt(e) {
    if (e.pixel) return e.pixel; // from the keyboard (useTool)
    const r = this.view.getBoundingClientRect();
    return [Math.floor((e.clientX - r.left - this.panX) / this.zoom), Math.floor((e.clientY - r.top - this.panY) / this.zoom)];
  }

  inside(x, y) { return x >= 0 && y >= 0 && x < this.fw && y < this.fh; }

  /** Paints the brush at (x, y), and its mirror images. size 1 paints one pixel (the inside of filled shapes). */
  plot(data, x, y, c, size = this.brush) {
    const [before] = brushSpan(size);
    for (const [dx, dy] of brushMask(size, this.brushRound)) {
      for (const [px, py] of this.mirrored(x - before + dx, y - before + dy)) if (this.inside(px, py)) data.set(c, (py * this.fw + px) * 4);
    }
  }

  shape(data, a, b, c, square) {
    let [x1, y1] = b;
    const [x0, y0] = a;
    if (this.tool === 'line') {
      if (square) {
        // Snap to 0°, 45° or 90°.
        const dx = x1 - x0, dy = y1 - y0;
        if (Math.abs(dx) > 2 * Math.abs(dy)) y1 = y0;
        else if (Math.abs(dy) > 2 * Math.abs(dx)) x1 = x0;
        else { const d = Math.max(Math.abs(dx), Math.abs(dy)); x1 = x0 + Math.sign(dx) * d; y1 = y0 + Math.sign(dy) * d; }
      }
      for (const [x, y] of linePoints(x0, y0, x1, y1)) this.plot(data, x, y, c);
      return;
    }
    if (square) {
      const d = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0));
      x1 = x0 + Math.sign(x1 - x0 || 1) * d;
      y1 = y0 + Math.sign(y1 - y0 || 1) * d;
    }
    const lx = Math.min(x0, x1), rx = Math.max(x0, x1), ty = Math.min(y0, y1), by = Math.max(y0, y1);
    if (this.tool === 'circle') {
      // The ellipse that fills the box; its outline is the inside pixels next to an outside one.
      const inside = (x, y) => inEllipse(x, y, lx, rx, ty, by);
      for (let y = ty; y <= by; y++) {
        for (let x = lx; x <= rx; x++) {
          if (!inside(x, y)) continue;
          const edge = !inside(x - 1, y) || !inside(x + 1, y) || !inside(x, y - 1) || !inside(x, y + 1);
          if (edge) this.plot(data, x, y, c);
          else if (this.circleFill) this.plot(data, x, y, c, 1);
        }
      }
      return;
    }
    for (let y = ty; y <= by; y++) {
      for (let x = lx; x <= rx; x++) {
        if (y === ty || y === by || x === lx || x === rx) this.plot(data, x, y, c);
        else if (this.rectFill) this.plot(data, x, y, c, 1);
      }
    }
  }

  pick(x, y, which) {
    if (!this.inside(x, y)) return;
    const d = this.frames[this.current];
    const i = (y * this.fw + x) * 4;
    const c = d[i + 3] === 0 ? TRANSPARENT.slice() : [d[i], d[i + 1], d[i + 2], d[i + 3]];
    this.setColor(c, which);
  }

  onDown(e) {
    if (this.drag?.keys) this.stopKeyDrag();
    this.el.focus({ preventScroll: true });
    if (this.resizePop) this.closeResize();
    if (this.colorPop) this.closeColorPop();
    this.closeOptPop();
    const pan = e.button === 1 || this.spaceDown;
    if (!e.pixel) this.view.setPointerCapture(e.pointerId);
    if (pan) {
      this.drag = { pan: true, x: e.clientX, y: e.clientY, px: this.panX, py: this.panY };
      this.viewport.classList.add('panning');
      return;
    }
    if (e.button !== 0 && e.button !== 2) return;
    const which = e.button === 2 ? 1 : 0;
    const color = which ? this.secondary : this.primary;
    const [x, y] = this.pixelAt(e);
    const tool = e.altKey ? 'picker' : this.tool;
    if (tool === 'picker') {
      this.pick(x, y, which);
      this.drag = { picker: true, which };
      return;
    }
    if (tool === 'select') {
      const s = this.sel;
      if (s && x >= s.x && y >= s.y && x < s.x + s.w && y < s.y + s.h) {
        const lifted = !this.float;
        this.lift();
        this.drag = { float: true, lifted, start: [x, y], at: [this.float.x, this.float.y] };
      } else {
        this.float = null;
        this.sel = null;
        this.drag = { select: true, start: [x, y] };
      }
      this.render();
      return;
    }
    const data = this.frames[this.current];
    if (tool === 'fill') {
      if (!this.inside(x, y)) return;
      const before = this.snapshot();
      // Every pixel of that color, not only the ones that touch: the fill option, or Shift.
      if (this.fillAll !== e.shiftKey ? replaceColor(data, this.fw, x, y, color) : floodFill(data, this.fw, this.fh, x, y, color)) {
        this.undoStack.push(before);
        this.redoStack = [];
        this.remember(color);
        this.changed();
        this.refreshThumb();
        this.syncButtons();
        this.render();
      }
      return;
    }
    if (tool === 'move') {
      this.pushUndo();
      this.drag = { move: true, start: [x, y], orig: data.slice() };
      return;
    }
    this.pushUndo();
    this.changed();
    const c = tool === 'eraser' ? TRANSPARENT : color;
    if (tool !== 'eraser') this.remember(c);
    if (tool === 'pencil' || tool === 'eraser') {
      // Shift-click: a straight line from where you last painted.
      if (e.shiftKey && this.lastPaint) for (const [px, py] of linePoints(...this.lastPaint, x, y)) this.plot(data, px, py, c);
      else this.plot(data, x, y, c);
      this.lastPaint = [x, y];
      this.drag = { stroke: true, last: [x, y], color: c };
    } else {
      this.drag = { shape: true, start: [x, y], color: c };
      this.preview = data.slice();
      this.shape(this.preview, [x, y], [x, y], c, e.shiftKey);
    }
    this.render();
  }

  onMove(e) {
    const [x, y] = this.pixelAt(e);
    this.hover = [x, y];
    this.coords.textContent = this.inside(x, y) ? `${x}, ${y}` : '';
    const d = this.drag;
    if (!d) { this.render(); return; }
    if (d.pan) {
      this.userView = true;
      this.panX = d.px + (e.clientX - d.x);
      this.panY = d.py + (e.clientY - d.y);
    } else if (d.picker) {
      this.pick(x, y, d.which);
    } else if (d.stroke) {
      const data = this.frames[this.current];
      const pts = linePoints(d.last[0], d.last[1], x, y);
      for (const [px, py] of pts) this.plot(data, px, py, d.color);
      d.last = [x, y];
      this.lastPaint = [x, y];
    } else if (d.shape) {
      this.preview = this.frames[this.current].slice();
      this.shape(this.preview, d.start, [x, y], d.color, e.shiftKey);
    } else if (d.select) {
      const [sx, sy] = d.start;
      this.sel = this.clipRect({ x: Math.min(sx, x), y: Math.min(sy, y), w: Math.abs(x - sx) + 1, h: Math.abs(y - sy) + 1 });
    } else if (d.float) {
      const nx = d.at[0] + x - d.start[0], ny = d.at[1] + y - d.start[1];
      if (nx !== this.float.x || ny !== this.float.y) { this.placeFloat(nx, ny); d.moved = true; }
    } else if (d.move) {
      d.dx = x - d.start[0];
      d.dy = y - d.start[1];
      this.preview = this.shifted(d.orig, d.dx, d.dy);
    }
    this.render();
  }

  onUp(e) {
    const d = this.drag;
    this.drag = null;
    this.viewport.classList.remove('panning');
    if (!d) return;
    try { this.view.releasePointerCapture(e.pointerId); } catch { /* fine */ }
    if (d.move) {
      this.preview = null;
      if (d.dx || d.dy) {
        this.frames[this.current] = this.shifted(d.orig, d.dx, d.dy);
        this.changed();
      } else {
        this.undoStack.pop(); // nothing moved
      }
      this.syncButtons();
    }
    if (d.float) {
      if (!d.moved && d.lifted) { this.undoStack.pop(); this.float = null; } // a click, not a move
      if (d.moved) this.refreshThumb();
      this.syncButtons();
    }
    if (d.shape && this.preview) {
      this.frames[this.current] = this.preview;
      this.preview = null;
    }
    if (d.stroke || d.shape || d.move) this.refreshThumb();
    this.render();
  }

  // -------------------------------------------------------------------------
  // Drawing with the keyboard: a cursor that the arrow keys move, a pixel at a
  // time (or 8 with Shift). Enter paints, fills or picks the color there; for
  // a line, a shape or a selection, it starts one, and Enter again ends it.

  moveCursor(dx, dy) {
    const clamp = (v, n) => Math.max(0, Math.min(n - 1, v));
    const from = this.hover && this.inside(...this.hover) ? this.hover : [Math.floor(this.fw / 2) - dx, Math.floor(this.fh / 2) - dy];
    const x = clamp(from[0] + dx, this.fw), y = clamp(from[1] + dy, this.fh);
    // Zoomed in, keep the cursor in view.
    const z = this.zoom, px = this.panX + x * z, py = this.panY + y * z;
    if (px < 0 || px + z > this.vw || py < 0 || py + z > this.vh) {
      this.userView = true;
      this.panX = Math.round(this.vw / 2 - (x + 0.5) * z);
      this.panY = Math.round(this.vh / 2 - (y + 0.5) * z);
    }
    this.onMove({ pixel: [x, y], shiftKey: false });
    this.announce();
  }

  announce(what = '') {
    const [x, y] = this.hover, i = (y * this.fw + x) * 4;
    this.live.textContent = `${what}${x}, ${y}: ${colorName([...this.frames[this.current].subarray(i, i + 4)])}`;
  }

  /** Enter: what a click at the cursor does. Shift paints a line from the last pixel, as Shift-click does. */
  useTool(shiftKey) {
    if (this.tool === 'move') return;
    if (!this.hover || !this.inside(...this.hover)) { this.moveCursor(0, 0); return; }
    const e = { pixel: this.hover, button: 0, shiftKey };
    if (this.drag?.keys) {
      this.drag.keys = false;
      this.onUp(e);
      this.announce('Done. ');
      return;
    }
    this.onDown(e);
    if (this.drag?.shape || this.drag?.select) {
      this.drag.keys = true;
      this.onMove(e);
      this.announce('Started. ');
    } else {
      this.onUp(e);
      this.announce();
    }
  }

  /** Escape, or another key, while the keyboard draws a shape or a selection: it goes away. */
  stopKeyDrag() {
    if (this.drag.shape) {
      this.preview = null;
      this.undoStack.pop();
      this.syncButtons();
    } else this.sel = null;
    this.drag = null;
    this.render();
  }

  /** A copy of a frame with its pixels moved by dx, dy; what moves past the edge is cut off. */
  shifted(src, dx, dy) {
    const W = this.fw, H = this.fh, dst = new Uint8ClampedArray(src.length);
    for (let y = 0; y < H; y++) {
      const sy = y - dy;
      if (sy < 0 || sy >= H) continue;
      for (let x = 0; x < W; x++) {
        const sx = x - dx;
        if (sx < 0 || sx >= W) continue;
        const i = (sy * W + sx) * 4;
        dst.set(src.subarray(i, i + 4), (y * W + x) * 4);
      }
    }
    return dst;
  }

  /** The move tool's arrow keys: the frame's pixels move by one. */
  nudge(dx, dy) {
    this.pushUndo();
    this.frames[this.current] = this.shifted(this.frames[this.current], dx, dy);
    this.changed();
    this.refreshThumb();
    this.syncButtons();
    this.render();
  }

  // -------------------------------------------------------------------------
  // The selection. Moved or pasted pixels float: the frame shows them where
  // they are, and they move again without cutting into what's under them,
  // until something else changes the frame.

  /** A rectangle cut to the frame's edges, or null if none of it is inside. */
  clipRect(r) {
    const x = Math.max(0, r.x), y = Math.max(0, r.y);
    const w = Math.min(this.fw, r.x + r.w) - x, hh = Math.min(this.fh, r.y + r.h) - y;
    return w > 0 && hh > 0 ? { x, y, w, h: hh } : null;
  }

  readRect(src, r) {
    const out = new Uint8ClampedArray(r.w * r.h * 4);
    for (let y = 0; y < r.h; y++) {
      const i = ((r.y + y) * this.fw + r.x) * 4;
      out.set(src.subarray(i, i + r.w * 4), y * r.w * 4);
    }
    return out;
  }

  /** Draws px (w × hh) onto dst at x, y; its transparent pixels leave dst as it was. */
  stamp(dst, px, w, hh, x, y) {
    for (let sy = 0; sy < hh; sy++) {
      const ty = y + sy;
      if (ty < 0 || ty >= this.fh) continue;
      for (let sx = 0; sx < w; sx++) {
        const tx = x + sx, i = (sy * w + sx) * 4;
        if (tx < 0 || tx >= this.fw || px[i + 3] === 0) continue;
        dst.set(px.subarray(i, i + 4), (ty * this.fw + tx) * 4);
      }
    }
    return dst;
  }

  /** Picks up the selected pixels so they can move, leaving a hole where they were. */
  lift() {
    if (this.float || !this.sel) return;
    const r = this.clipRect(this.sel);
    if (!r) return;
    this.pushUndo();
    const src = this.frames[this.current], base = src.slice();
    for (let y = 0; y < r.h; y++) base.fill(0, ((r.y + y) * this.fw + r.x) * 4, ((r.y + y) * this.fw + r.x + r.w) * 4);
    this.float = { data: this.readRect(src, r), w: r.w, h: r.h, x: r.x, y: r.y, base };
  }

  placeFloat(x, y) {
    const f = this.float;
    f.x = x;
    f.y = y;
    this.sel = { x, y, w: f.w, h: f.h };
    this.frames[this.current] = this.stamp(f.base.slice(), f.data, f.w, f.h, x, y);
    this.changed();
  }

  nudgeSelection(dx, dy) {
    this.lift();
    if (!this.float) return;
    this.placeFloat(this.float.x + dx, this.float.y + dy);
    this.refreshThumb();
    this.syncButtons();
    this.render();
  }

  /** Ctrl+C (or Ctrl+X with cut): the selection, or the whole frame when nothing is selected. */
  copySelection(cut = false) {
    const f = this.float;
    const r = this.sel ? this.clipRect(this.sel) : { x: 0, y: 0, w: this.fw, h: this.fh };
    if (!f && !r) return;
    // Floating pixels copy whole, with any part that's past the edge.
    clipboard = f ? { data: f.data.slice(), w: f.w, h: f.h, x: f.x, y: f.y } : { data: this.readRect(this.frames[this.current], r), ...r };
    if (cut) this.clearSelection();
  }

  /** Ctrl+V: what was copied, floating where it was copied from (or the top left if that's off this sprite). */
  paste() {
    if (!clipboard) return;
    const c = clipboard;
    const off = c.x >= this.fw || c.y >= this.fh || c.x + c.w <= 0 || c.y + c.h <= 0;
    this.floatPixels(c.data.slice(), c.w, c.h, off ? 0 : c.x, off ? 0 : c.y);
  }

  /** Puts new pixels on the frame, selected, so that they can be moved into place. */
  floatPixels(data, w, hh, x, y) {
    this.setTool('select');
    this.float = null;
    this.pushUndo();
    this.float = { data, w, h: hh, x: 0, y: 0, base: this.frames[this.current].slice() };
    this.placeFloat(x, y);
    this.refreshThumb();
    this.syncButtons();
    this.render();
  }

  /** Whether the page's copy and paste events are for this sprite: it's in use, and not a text field in it. */
  hasClipboard() {
    const at = document.activeElement;
    return this.frames.length > 0 && !this.tooBig && !!this.view && this.el.contains(at) && !at.matches('input, textarea, select');
  }

  /**
   * After Ctrl+C or Ctrl+X: a few words on the system clipboard, in place of
   * a picture copied earlier in another app, which Ctrl+V would paste.
   */
  copied(e) {
    if (!clipboard || !this.hasClipboard()) return;
    e.preventDefault();
    e.clipboardData?.setData('text/plain', `${clipboard.w} × ${clipboard.h} pixels from Cupid’s sprite editor`);
  }

  /** Ctrl+V: a picture from another app when that was copied last, or the pixels copied here. */
  pasted(e) {
    if (!this.hasClipboard()) return;
    clearTimeout(this.pasteTimer);
    const file = [...(e.clipboardData?.files || [])].find((f) => /^image\//.test(f.type));
    if (!file && !clipboard) return;
    e.preventDefault();
    if (file) this.pastePicture(file);
    else this.paste();
  }

  async pastePicture(file) {
    let img;
    try {
      img = await decodeImage(await file.arrayBuffer());
    } catch {
      this.host.toast('Your browser couldn’t open the picture you copied.', { type: 'error' });
      return;
    }
    if (this.disposed) return;
    const { width: w, height: hh, data } = img;
    if (w > MAX_PAINT_SIZE || hh > MAX_PAINT_SIZE) {
      this.host.toast(`The picture you copied is ${w} × ${hh}. The sprite editor takes pictures up to ${MAX_PAINT_SIZE} × ${MAX_PAINT_SIZE}.`, { type: 'info' });
      return;
    }
    this.floatPixels(new Uint8ClampedArray(data), w, hh, Math.max(0, Math.floor((this.fw - w) / 2)), Math.max(0, Math.floor((this.fh - hh) / 2)));
    if (w > this.fw || hh > this.fh) {
      this.host.toast(`The picture is ${w} × ${hh}, bigger than this ${this.fw} × ${this.fh} sprite. Drag it to choose the part to keep, or undo and make the canvas bigger first.`, { type: 'info', timeout: 8000 });
    }
  }

  /** Delete with a selection: its pixels go (or the whole frame, with no selection). */
  clearSelection() {
    if (!this.sel) { this.transformFrame('clear'); return; }
    if (this.float) {
      this.pushUndo();
      this.frames[this.current] = this.float.base.slice();
      this.float = null;
    } else {
      const r = this.clipRect(this.sel);
      if (!r) return;
      this.pushUndo();
      const d = this.frames[this.current];
      for (let y = 0; y < r.h; y++) d.fill(0, ((r.y + y) * this.fw + r.x) * 4, ((r.y + y) * this.fw + r.x + r.w) * 4);
    }
    this.changed();
    this.refreshThumb();
    this.syncButtons();
    this.render();
  }

  selectAll() {
    this.setTool('select');
    this.float = null;
    this.sel = { x: 0, y: 0, w: this.fw, h: this.fh };
    this.render();
  }

  deselect() {
    this.float = null;
    this.sel = null;
    this.render();
  }

  // -------------------------------------------------------------------------
  // The color picker: a saturation and brightness square, a hue strip and a
  // hex field, for the primary color. It changes the color as you drag.

  /** The picker for the primary color (which 0) or the secondary one (1); again for the same one closes it. */
  openColorPop(which = 0) {
    if (this.colorPop) {
      const same = this.colorPop.which === which;
      this.closeColorPop();
      if (same) return;
    }
    if (this.resizePop) this.closeResize();
    this.closeOptPop();
    const SW = 200, SH = 140, HH = 14;
    const cur = () => (which ? this.secondary : this.primary);
    const start = cur()[3] === 0 ? hexToRgba(SWEETIE_16[0]) : cur();
    let hsv = rgbToHsv(start);
    const sv = h('canvas', { class: 'sp-sv', width: SW, height: SH, 'aria-label': 'Saturation and brightness' });
    const hue = h('canvas', { class: 'sp-hue', width: SW, height: HH, 'aria-label': 'Hue' });
    const hex = h('input', { type: 'text', class: 'at-num sp-hex', maxlength: '7', spellcheck: 'false', 'aria-label': 'Hex color' });
    const chip = h('span', { class: 'sp-chip' });
    const draw = () => {
      const g = sv.getContext('2d');
      g.fillStyle = `hsl(${hsv[0]}, 100%, 50%)`;
      g.fillRect(0, 0, SW, SH);
      const wg = g.createLinearGradient(0, 0, SW, 0);
      wg.addColorStop(0, '#fff'); wg.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = wg; g.fillRect(0, 0, SW, SH);
      const bg = g.createLinearGradient(0, 0, 0, SH);
      bg.addColorStop(0, 'rgba(0,0,0,0)'); bg.addColorStop(1, '#000');
      g.fillStyle = bg; g.fillRect(0, 0, SW, SH);
      const mx = hsv[1] * (SW - 1), my = (1 - hsv[2]) * (SH - 1);
      g.lineWidth = 2;
      g.strokeStyle = hsv[2] > 0.55 ? '#000' : '#fff';
      g.strokeRect(Math.round(mx) - 4, Math.round(my) - 4, 8, 8);
      const hg = hue.getContext('2d');
      const grad = hg.createLinearGradient(0, 0, SW, 0);
      for (let i = 0; i <= 6; i++) grad.addColorStop(i / 6, `hsl(${i * 60}, 100%, 50%)`);
      hg.fillStyle = grad; hg.fillRect(0, 0, SW, HH);
      const hx = Math.round((hsv[0] / 360) * (SW - 1));
      hg.fillStyle = '#000'; hg.fillRect(hx - 2, 0, 5, HH);
      hg.fillStyle = '#fff'; hg.fillRect(hx - 1, 0, 3, HH);
      const c = hsvToRgb(hsv);
      chip.style.background = rgbaToHex(c);
      if (document.activeElement !== hex) hex.value = rgbaToHex(c);
    };
    const apply = () => { this.setColor(hsvToRgb(hsv), which, false); draw(); };
    const dragOn = (el, set) => {
      const at = (e) => {
        const r = el.getBoundingClientRect();
        set(Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), Math.min(1, Math.max(0, (e.clientY - r.top) / r.height)));
        apply();
      };
      el.addEventListener('pointerdown', (e) => { el.setPointerCapture(e.pointerId); at(e); el.onpointermove = at; });
      el.addEventListener('pointerup', () => { el.onpointermove = null; });
      el.addEventListener('pointercancel', () => { el.onpointermove = null; });
    };
    dragOn(sv, (x, y) => { hsv = [hsv[0], x, 1 - y]; });
    dragOn(hue, (x) => { hsv = [x * 360, hsv[1], hsv[2]]; });
    hex.addEventListener('input', () => {
      const v = hex.value.trim();
      if (/^#?[0-9a-f]{6}$/i.test(v)) { hsv = rgbToHsv(hexToRgba(v)); apply(); }
    });
    const done = h('button', { type: 'button', class: 'at-btn at-primary' }, 'Done');
    done.addEventListener('click', () => this.closeColorPop());
    const pop = h('div', { class: 'at-pop sp-color-pop c-in', role: 'dialog', 'aria-label': 'Color' },
      h('div', { class: 'c-label' }, which ? 'Secondary color' : 'Primary color'),
      sv, hue,
      h('div', { class: 'at-row' }, chip, hex, h('span', { class: 'at-spacer' }), done));
    pop.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' || (e.key === 'Enter' && e.target === hex)) { e.preventDefault(); this.closeColorPop(); }
      e.stopPropagation();
    });
    // Changed elsewhere (a swatch, the eyedropper): follow it.
    pop.sync = () => {
      if (cur()[3] === 0) return;
      const now = hsvToRgb(hsv);
      if (!sameColor(now, cur())) { hsv = rgbToHsv(cur()); draw(); }
    };
    pop.which = which;
    this.colorPop = pop;
    this.el.append(pop);
    const r = this.primarySw.getBoundingClientRect(), er = this.el.getBoundingClientRect();
    pop.style.top = `${r.bottom - er.top + 8}px`;
    pop.style.right = `${Math.max(8, er.right - r.right - 150)}px`;
    if (cur()[3] === 0) this.setColor(start, which, false);
    draw();
    hex.focus();
    hex.select();
  }

  closeColorPop() {
    if (!this.colorPop) return;
    const which = this.colorPop.which;
    this.colorPop.remove();
    this.colorPop = null;
    this.remember(which ? this.secondary : this.primary);
  }

  // -------------------------------------------------------------------------
  // Frame tools

  transformFrame(kind) {
    const src = this.frames[this.current];
    if (kind === 'rotate' && this.fw !== this.fh) {
      this.host.toast('Only square frames can be turned. Change the size to a square first.', { type: 'info' });
      return;
    }
    if (kind === 'clear' && !src.some((v, i) => i % 4 === 3 && v)) return;
    this.float = null;
    this.sel = null;
    this.pushUndo();
    this.frames[this.current] = kind === 'flipX' ? flipFrame(src, this.fw, this.fh, 'x')
      : kind === 'flipY' ? flipFrame(src, this.fw, this.fh, 'y')
        : kind === 'rotate' ? rotateFrame(src, this.fw)
          : new Uint8ClampedArray(src.length);
    this.changed();
    this.refreshThumb();
    this.syncButtons();
    this.render();
  }

  setBrush(size, quiet = false) {
    const next = Math.max(1, Math.min(BRUSH_MAX, Math.round(size)));
    if (next === this.brush) { if (!quiet) pulse(this.brushVal, 'c-nope'); return; }
    this.brush = next;
    this.savePrefs();
    this.syncButtons();
    this.optPop?.sync?.();
    if (!quiet) pulse(this.brushVal);
    this.render();
  }

  stepBrush(dir) { this.setBrush(this.brush + dir); }

  // The small popovers (onion skin options, the Frame menu): one at a time, next to their button.
  openOptPop(name, anchor, build) {
    const was = this.optPop?.name;
    this.closeOptPop();
    if (was === name) return;
    if (this.resizePop) this.closeResize();
    if (this.colorPop) this.closeColorPop();
    const pop = build();
    pop.name = name;
    pop.classList.add('at-pop', 'sp-opt-pop', 'c-in');
    pop.setAttribute('role', 'dialog');
    pop.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') { e.preventDefault(); this.closeOptPop(); this.focus(); }
      if (e.key === '[' || e.key === ']') { e.preventDefault(); this.stepBrush(e.key === ']' ? 1 : -1); }
      e.stopPropagation();
    });
    this.optPop = pop;
    this.el.append(pop);
    // Below the button, or above it in the bottom half; lined up with its left edge when it fits.
    const r = anchor.getBoundingClientRect(), er = this.el.getBoundingClientRect();
    if (r.top - er.top < er.height / 2) pop.style.top = `${r.bottom - er.top + 6}px`;
    else pop.style.bottom = `${er.bottom - r.top + 6}px`;
    if (r.left - er.left + pop.offsetWidth + 8 <= er.width) pop.style.left = `${Math.max(8, r.left - er.left)}px`;
    else pop.style.right = `${Math.max(8, er.right - r.right)}px`;
    pop.querySelector('button, input')?.focus();
  }

  closeOptPop() {
    this.optPop?.remove();
    this.optPop = null;
  }

  openFrameMenu() {
    this.openOptPop('frame', this.frameMenuBtn, () => {
      // Rows like the editor's other menus (.menu-item in editor.css).
      const item = (ic, label, key, fn, off) => {
        const ico = icon(ic);
        ico.classList.add('icon');
        const b = h('button', { type: 'button', class: 'menu-item', role: 'menuitem', title: off || null }, ico, h('span', { class: 'menu-label' }, label), key ? h('kbd', {}, key) : null);
        b.disabled = !!off;
        b.addEventListener('click', () => { this.closeOptPop(); this.focus(); fn(); });
        return b;
      };
      const one = this.frames.length < 2;
      return h('div', { 'aria-label': 'Frame', role: 'menu', class: 'sp-menu' },
        item('left', 'Move left', 'Shift+,', () => this.moveFrame(-1), one || this.current === 0 ? 'This is the first frame' : ''),
        item('right', 'Move right', 'Shift+.', () => this.moveFrame(1), one || this.current === this.frames.length - 1 ? 'This is the last frame' : ''),
        h('div', { class: 'menu-sep' }),
        item('flipX', 'Flip left to right', '', () => this.transformFrame('flipX')),
        item('flipY', 'Flip upside down', '', () => this.transformFrame('flipY')),
        item('rotate', 'Turn clockwise', '', () => this.transformFrame('rotate'), this.fw !== this.fh ? 'Only square frames can be turned' : ''),
        h('div', { class: 'menu-sep' }),
        item('x', 'Clear', 'Delete', () => this.transformFrame('clear')),
        h('div', { class: 'menu-sep' }),
        item('grid', 'Cut into frames…', '', () => this.cutIntoFrames(this.stripImage())),
        item('download', 'Export spritesheet…', '', () => exportSheetDialog({ ui: this.host.ui, frames: this.frames, fw: this.fw, fh: this.fh, fps: this.fps, name: this.host.path })));
    });
  }

  openOnionPop() {
    this.openOptPop('onion', this.onionOptsBtn, () => {
      const set = (k, v) => { this[k] = v; this.savePrefs(); if (!this.onion) this.toggle('onion'); else this.render(); };
      const counts = (k) => {
        const seg = h('div', { class: 'at-seg' }, ...[0, 1, 2, 3].map((n) => {
          const b = h('button', { type: 'button', class: 'at-btn', 'aria-pressed': String(this[k] === n) }, String(n));
          b.addEventListener('click', () => { for (const x of seg.children) x.setAttribute('aria-pressed', String(x === b)); set(k, n); });
          return b;
        }));
        return seg;
      };
      const opacity = h('input', { type: 'range', min: '10', max: '80', step: '5', value: String(Math.round(this.onionOpacity * 100)), 'aria-label': 'Opacity' });
      const pct = h('span', { class: 'at-meta' }, `${opacity.value}%`);
      opacity.addEventListener('input', () => { pct.textContent = `${opacity.value}%`; set('onionOpacity', Number(opacity.value) / 100); });
      const check = (k, text) => {
        const box = h('input', { type: 'checkbox' });
        box.checked = this[k];
        box.addEventListener('change', () => set(k, box.checked));
        return h('label', { class: 'at-check' }, box, h('span', {}, text));
      };
      return h('div', { 'aria-label': 'Onion skin' },
        h('div', { class: 'c-label' }, 'Onion skin'),
        h('div', { class: 'at-row sp-opt-row' }, h('span', {}, 'Frames before'), counts('onionBefore')),
        h('div', { class: 'at-row sp-opt-row' }, h('span', {}, 'Frames after'), counts('onionAfter')),
        h('div', { class: 'at-row sp-opt-row' }, h('span', {}, 'Opacity'), opacity, pct),
        check('onionTint', 'Tint them: red before, blue after'),
        check('onionLoop', 'Wrap around: the last frame comes before the first'));
    });
  }

  // -------------------------------------------------------------------------
  // Canvas size

  openResize() {
    if (this.resizePop) { this.closeResize(); return; }
    this.closeOptPop();
    const w = h('input', { type: 'number', min: '1', max: String(MAX_PAINT_SIZE), class: 'at-num', value: String(this.fw), 'aria-label': 'Width' });
    const hh = h('input', { type: 'number', min: '1', max: String(MAX_PAINT_SIZE), class: 'at-num', value: String(this.fh), 'aria-label': 'Height' });
    let anchor = 'center';
    const ANCHORS = { center: 'Keep centered', 'top-left': 'Keep top-left', scale: 'Scale the drawing' };
    const anchors = h('div', { class: 'at-seg at-wrap' }, ...Object.entries(ANCHORS).map(([a, text]) => {
      const b = h('button', { type: 'button', class: 'at-btn', 'aria-pressed': String(a === anchor) }, text);
      b.addEventListener('click', () => { anchor = a; for (const x of anchors.children) x.setAttribute('aria-pressed', String(x === b)); });
      return b;
    }));
    const presets = h('div', { class: 'at-seg' }, ...[16, 32, 64, 128].map((n) => {
      const b = h('button', { type: 'button', class: 'at-btn' }, `${n}`);
      b.addEventListener('click', () => { w.value = String(n); hh.value = String(n); });
      return b;
    }));
    const apply = h('button', { type: 'button', class: 'at-btn at-primary' }, 'Apply');
    const msg = h('span', { class: 'at-err' });
    apply.addEventListener('click', () => {
      const nw = Math.round(Number(w.value)), nh = Math.round(Number(hh.value));
      if (!(nw >= 1 && nh >= 1 && nw <= MAX_PAINT_SIZE && nh <= MAX_PAINT_SIZE)) {
        msg.textContent = `Use a size from 1 to ${MAX_PAINT_SIZE} pixels.`;
        pulse(this.resizePop, 'c-nope');
        return;
      }
      this.resizeCanvas(nw, nh, anchor);
      this.closeResize();
    });
    if (this.colorPop) this.closeColorPop();
    this.resizePop = h('div', { class: 'at-pop c-in', role: 'dialog', 'aria-label': 'Size' },
      h('div', { class: 'c-label' }, 'Size (for each frame)'),
      h('div', { class: 'at-row' }, w, h('span', {}, '×'), hh, h('span', { class: 'at-meta' }, 'px')),
      presets, anchors, h('div', { class: 'at-row' }, msg, h('span', { class: 'at-spacer' }), apply));
    this.resizePop.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); apply.click(); }
      if (e.key === 'Escape') { e.preventDefault(); this.closeResize(); }
      e.stopPropagation();
    });
    this.el.append(this.resizePop);
    const r = this.resizeBtn.getBoundingClientRect(), er = this.el.getBoundingClientRect();
    this.resizePop.style.top = `${r.bottom - er.top + 6}px`;
    this.resizePop.style.right = `${Math.max(8, er.right - r.right)}px`;
    w.focus();
    w.select();
  }

  closeResize() {
    this.resizePop?.remove();
    this.resizePop = null;
  }

  resizeCanvas(nw, nh, anchor) {
    if (nw === this.fw && nh === this.fh) return;
    this.float = null;
    this.sel = null;
    this.pushUndo();
    if (anchor === 'scale') {
      // Nearest neighbor, so pixel art stays sharp.
      this.frames = this.frames.map((src) => {
        const dst = new Uint8ClampedArray(nw * nh * 4);
        for (let y = 0; y < nh; y++) {
          const sy = Math.min(this.fh - 1, Math.floor((y * this.fh) / nh));
          for (let x = 0; x < nw; x++) {
            const sx = Math.min(this.fw - 1, Math.floor((x * this.fw) / nw));
            const i = (sy * this.fw + sx) * 4;
            dst.set(src.subarray(i, i + 4), (y * nw + x) * 4);
          }
        }
        return dst;
      });
      this.fw = nw;
      this.fh = nh;
      this.changed();
      this.renderFrames();
      this.syncButtons();
      this.fit();
      return;
    }
    const ox = anchor === 'center' ? Math.floor((nw - this.fw) / 2) : 0;
    const oy = anchor === 'center' ? Math.floor((nh - this.fh) / 2) : 0;
    this.frames = this.frames.map((src) => {
      const dst = new Uint8ClampedArray(nw * nh * 4);
      for (let y = 0; y < this.fh; y++) {
        const ty = y + oy;
        if (ty < 0 || ty >= nh) continue;
        for (let x = 0; x < this.fw; x++) {
          const tx = x + ox;
          if (tx < 0 || tx >= nw) continue;
          dst.set(src.subarray((y * this.fw + x) * 4, (y * this.fw + x) * 4 + 4), (ty * nw + tx) * 4);
        }
      }
      return dst;
    });
    this.fw = nw;
    this.fh = nh;
    this.changed();
    this.renderFrames();
    this.syncButtons();
    this.fit();
  }

  // -------------------------------------------------------------------------
  // Keys

  keydown(e) {
    if (this.tooBig || isEditorKey(e)) return;
    const mod = e.ctrlKey || e.metaKey;
    const k = e.key.toLowerCase();
    // A button that has the focus takes Space and Enter itself.
    const onButton = !!e.target?.closest?.('button');
    if (onButton && !mod && (e.key === ' ' || e.key === 'Enter')) return;
    const arrow = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
    if (this.drag?.keys && !/^(Shift|Control|Alt|Meta)$/.test(e.key) && !(e.key === 'Enter' || (arrow && !mod))) {
      this.stopKeyDrag();
      if (e.key === 'Escape') { e.preventDefault(); return; }
    }
    if (mod && k === 'z') { e.preventDefault(); if (e.shiftKey) this.redo(); else this.undo(); return; }
    if (mod && k === 'y') { e.preventDefault(); this.redo(); return; }
    // The browser's copy and paste events follow these keys (copied, pasted), so they aren't prevented.
    if (mod && (k === 'c' || k === 'x')) { this.copySelection(k === 'x'); return; }
    if (mod && k === 'v') {
      // In case a browser sends no paste event.
      clearTimeout(this.pasteTimer);
      this.pasteTimer = setTimeout(() => this.paste(), 100);
      return;
    }
    if (mod && k === 'a') { e.preventDefault(); this.selectAll(); return; }
    if (mod) return;
    if (e.key === ' ') { e.preventDefault(); this.spaceDown = true; this.viewport.classList.add('panning'); return; }
    if (k === 'm' && e.shiftKey) { e.preventDefault(); this.toggle('mirrorY'); return; }
    if (e.key === '[' || e.key === ']') { e.preventDefault(); this.stepBrush(e.key === ']' ? 1 : -1); return; }
    if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); this.clearSelection(); return; }
    if (e.key === 'Escape' && this.optPop) { e.preventDefault(); this.closeOptPop(); return; }
    if ((e.key === 'Escape' || e.key === 'Enter') && this.sel && !this.drag?.keys) { e.preventDefault(); this.deselect(); return; }
    if (this.tool === 'move' && arrow) { e.preventDefault(); this.nudge(...arrow); return; }
    if (this.tool === 'select' && this.sel && arrow && !this.drag?.keys) { e.preventDefault(); this.nudgeSelection(...arrow); return; }
    if (arrow && !onButton && (!this.drag || this.drag.keys)) {
      e.preventDefault();
      this.moveCursor(...arrow.map((v) => v * (e.shiftKey ? 8 : 1)));
      return;
    }
    if (e.key === 'Enter' && (!this.drag || this.drag.keys)) { e.preventDefault(); this.useTool(e.shiftKey); return; }
    const tool = TOOLS.find((t) => t.key === k);
    if (tool) { e.preventDefault(); this.setTool(tool.id); return; }
    const actions = {
      m: () => this.toggle('mirror'), x: () => this.swapColors(), '#': () => this.toggle('grid'), o: () => this.toggle('onion'),
      '+': () => this.zoomBy(1), '=': () => this.zoomBy(1), '-': () => this.zoomBy(-1), 0: () => this.fit(),
      ',': () => (e.shiftKey ? this.moveFrame(-1) : this.selectFrame((this.current - 1 + this.frames.length) % this.frames.length)),
      '.': () => (e.shiftKey ? this.moveFrame(1) : this.selectFrame((this.current + 1) % this.frames.length)),
      '<': () => this.moveFrame(-1), '>': () => this.moveFrame(1),
    };
    const fn = actions[e.key] || actions[k];
    if (fn) { e.preventDefault(); fn(); }
  }

  // -------------------------------------------------------------------------

  luaSnippet() {
    const path = this.host.path;
    const name = luaName(path, 'sprite');
    if (this.frames.length < 2) {
      return [
        `-- ${path}: ${this.fw}×${this.fh}`,
        `local ${name} = love.graphics.newImage("${path}")`,
        `${name}:setFilter("nearest", "nearest") -- keeps the pixels sharp when the image is scaled`,
        '',
        '-- in love.draw():',
        `love.graphics.draw(${name}, 100, 100, 0, 4, 4) -- x, y, rotation, scale x, scale y`,
        '',
      ].join('\n');
    }
    const n = this.frames.length;
    return [
      `-- ${path}: ${n} frames of ${this.fw}×${this.fh}, ${this.fps} fps`,
      `local ${name} = { image = love.graphics.newImage("${path}"), quads = {}, fps = ${this.fps}, time = 0 }`,
      `${name}.image:setFilter("nearest", "nearest")`,
      `for i = 0, ${n - 1} do`,
      `  ${name}.quads[i + 1] = love.graphics.newQuad(i * ${this.fw}, 0, ${this.fw}, ${this.fh}, ${name}.image)`,
      'end',
      '',
      '-- in love.update(dt):',
      `${name}.time = ${name}.time + dt`,
      '',
      '-- in love.draw():',
      `local frame = math.floor(${name}.time * ${name}.fps) % #${name}.quads + 1`,
      `love.graphics.draw(${name}.image, ${name}.quads[frame], 100, 100, 0, 4, 4)`,
      '',
    ].join('\n');
  }

  flashSaved() {
    if (!this.savedLabel) return;
    this.savedLabel.textContent = 'Saved';
    pulse(this.savedLabel);
    clearTimeout(this.savedTimer);
    this.savedTimer = setTimeout(() => { this.savedLabel.textContent = ''; }, 1500);
  }

  focus() { this.el.focus({ preventScroll: true }); }

  dispose() {
    this.disposed = true;
    cancelAnimationFrame(this.animRaf);
    this.ro?.disconnect();
    this.themeObserver?.disconnect();
    if (this.objectUrl) URL.revokeObjectURL(this.objectUrl);
    this.el.removeEventListener('keydown', this.onKeyDown);
    this.el.removeEventListener('keyup', this.onKeyUp);
    clearTimeout(this.pasteTimer);
    document.removeEventListener('copy', this.onCopy);
    document.removeEventListener('cut', this.onCopy);
    document.removeEventListener('paste', this.onPaste);
    this.el.remove();
  }
}
