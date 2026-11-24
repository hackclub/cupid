// The sprite editor: a lite pixel editor for PNG files.
//
// One image, or a horizontal strip of equal frames for an animation (the
// frame count and speed ride along in the PNG's "cupid" tEXt chunk, see
// png.js). Tools: pencil, eraser, fill, line, rectangle, eyedropper, with
// mirror drawing; a palette (Sweetie 16 plus your own colors); zoom, pan,
// grid, onion skin, undo and redo; frames with a preview.

import { h, icon, button, pulse, copyLuaButton, luaName, isEditorKey } from './dom.js';
import { encodePNG, readSpriteMeta, spriteMetaText } from './png.js';

export const NEW_SPRITE_SIZE = 32;
export const MAX_PAINT_SIZE = 1024;
const MAX_UNDO_BYTES = 96 * 1024 * 1024;
const ZOOMS = [0.25, 0.5, 1, 2, 3, 4, 6, 8, 12, 16, 20, 24, 32, 40, 48, 64];

// Sweetie 16 by GrafxKid.
export const SWEETIE_16 = [
  '#1a1c2c', '#5d275d', '#b13e53', '#ef7d57', '#ffcd75', '#a7f070', '#38b764', '#257179',
  '#29366f', '#3b5dc9', '#41a6f6', '#73eff7', '#f4f4f4', '#94b0c2', '#566c86', '#333c57',
];
const CUSTOM_KEY = 'cupid.sprite.customColors';

const TOOLS = [
  { id: 'pencil', icon: 'pencil', label: 'Pencil', key: 'b' },
  { id: 'eraser', icon: 'eraser', label: 'Eraser', key: 'e' },
  { id: 'fill', icon: 'fill', label: 'Fill', key: 'g' },
  { id: 'line', icon: 'line', label: 'Line', key: 'l' },
  { id: 'rect', icon: 'rect', label: 'Rectangle (click it again to draw filled rectangles)', key: 'r' },
  { id: 'picker', icon: 'picker', label: 'Eyedropper', key: 'i' },
];

const TRANSPARENT = [0, 0, 0, 0];
const hexToRgba = (hex) => {
  const m = /^#?([0-9a-f]{6})([0-9a-f]{2})?$/i.exec(hex || '');
  if (!m) return [0, 0, 0, 255];
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255, m[2] ? parseInt(m[2], 16) : 255];
};
const rgbaToHex = (c) => `#${c.slice(0, 3).map((v) => v.toString(16).padStart(2, '0')).join('')}`;
const sameColor = (a, b) => a[3] === 0 && b[3] === 0 ? true : a[0] === b[0] && a[1] === b[1] && a[2] === b[2] && a[3] === b[3];
const colorCss = (c) => (c[3] === 0 ? 'transparent' : `rgba(${c[0]},${c[1]},${c[2]},${c[3] / 255})`);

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
    this.mirror = false;
    this.grid = true;
    this.onion = false;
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
    this.preview = null;   // frame data with a line or rectangle being dragged
    this.hover = null;     // [x, y] under the pointer
    this.drag = null;
    this.spaceDown = false;
    this.playing = true;
    this.disposed = false;
    this.tooBig = false;

    this.el = h('div', { class: 'asset-tool sprite-tool', tabindex: '0' });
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
      h('span', {}, `In the sprite editor, you can paint frames up to ${MAX_PAINT_SIZE} × ${MAX_PAINT_SIZE}. LÖVE can still load this image as it is.`)));
  }

  build() {
    const toolBtns = TOOLS.map((t) => {
      const b = button({ icon: t.icon, title: `${t.label} (${t.key.toUpperCase()})`, cls: 'at-tool', onClick: () => this.setTool(t.id) });
      b.dataset.tool = t.id;
      return b;
    });
    this.toolBtns = toolBtns;
    this.mirrorBtn = button({ icon: 'mirror', title: 'Mirror drawing (M)', cls: 'at-tool at-toggle', onClick: () => this.toggle('mirror') });

    // Top bar
    this.sizeLabel = h('span', { class: 'at-meta' });
    this.zoomLabel = h('span', { class: 'at-zoom-label' });
    this.savedLabel = h('span', { class: 'at-saved', 'aria-live': 'polite' });
    this.gridBtn = button({ icon: 'grid', title: 'Pixel grid (#)', cls: 'at-toggle', onClick: () => this.toggle('grid') });
    this.onionBtn = button({ icon: 'onion', title: 'Onion skin: show the previous frame (O)', cls: 'at-toggle', onClick: () => this.toggle('onion') });
    this.undoBtn = button({ icon: 'undo', title: 'Undo (Ctrl+Z)', onClick: () => this.undo() });
    this.redoBtn = button({ icon: 'redo', title: 'Redo (Ctrl+Shift+Z)', onClick: () => this.redo() });
    this.resizeBtn = button({ icon: 'resize', label: 'Size', title: 'Change the canvas size', onClick: () => this.openResize() });
    const top = h('div', { class: 'at-bar' },
      h('span', { class: 'at-title' }, h('span', { class: 'at-tag' }, 'Sprite'), this.sizeLabel),
      h('span', { class: 'at-spacer' }),
      h('div', { class: 'at-group' },
        button({ icon: 'zoomOut', title: 'Zoom out (-)', onClick: () => this.zoomBy(-1) }),
        this.zoomLabel,
        button({ icon: 'zoomIn', title: 'Zoom in (+)', onClick: () => this.zoomBy(1) }),
        button({ icon: 'fit', title: 'Zoom to fit (0)', onClick: () => this.fit() })),
      h('div', { class: 'at-group' }, this.gridBtn, this.onionBtn),
      h('div', { class: 'at-group' }, this.undoBtn, this.redoBtn),
      this.resizeBtn,
      copyLuaButton(() => this.luaSnippet(), this.host),
      this.savedLabel);

    // Canvas
    this.view = h('canvas', { class: 'sp-canvas', 'aria-label': 'Sprite canvas' });
    this.viewport = h('div', { class: 'sp-viewport' }, this.view);
    this.coords = h('span', { class: 'sp-coords' });
    this.viewport.append(this.coords);

    // Colors
    this.primarySw = h('button', { type: 'button', class: 'sp-big primary', title: 'Primary color (left click)' });
    this.secondarySw = h('button', { type: 'button', class: 'sp-big secondary', title: 'Secondary color (right click)' });
    this.primarySw.addEventListener('click', () => this.colorInput.click());
    this.secondarySw.addEventListener('click', () => this.swapColors());
    this.colorInput = h('input', { type: 'color', class: 'sp-color-input', 'aria-label': 'Pick a color' });
    this.colorInput.addEventListener('input', () => { this.setColor(hexToRgba(this.colorInput.value), 0, false); });
    this.paletteEl = h('div', { class: 'sp-palette', role: 'listbox', 'aria-label': 'Palette' });
    this.recentEl = h('div', { class: 'sp-palette sp-recent', 'aria-label': 'Recent colors' });
    const side = h('aside', { class: 'sp-side' },
      h('div', { class: 'sp-colors' },
        h('div', { class: 'sp-bigs' }, this.secondarySw, this.primarySw),
        button({ icon: 'swap', title: 'Swap colors (X)', cls: 'sp-swap', onClick: () => this.swapColors() }),
        this.colorInput),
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
        button({ icon: 'plus', title: 'New frame', onClick: () => this.addFrame(false) }),
        button({ icon: 'copy', title: 'Duplicate frame', onClick: () => this.addFrame(true) }),
        button({ icon: 'left', title: 'Move frame left (Shift+,)', onClick: () => this.moveFrame(-1) }),
        button({ icon: 'right', title: 'Move frame right (Shift+.)', onClick: () => this.moveFrame(1) }),
        button({ icon: 'trash', title: 'Delete frame', onClick: () => this.deleteFrame() })),
      this.framesEl,
      h('div', { class: 'sp-anim-box' }, this.animCanvas,
        h('div', { class: 'sp-anim-ctl' }, this.playBtn, h('label', { class: 'sp-fps' }, this.fpsInput, h('span', {}, 'fps')))));

    // Resize popover
    this.resizePop = null;

    const tools = h('nav', { class: 'sp-tools', 'aria-label': 'Tools' }, ...toolBtns, h('span', { class: 'sp-tools-sep' }), this.mirrorBtn);
    this.el.replaceChildren(top, h('div', { class: 'sp-main' }, tools, this.viewport, side), bottom);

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
  }

  // -------------------------------------------------------------------------
  // State changes

  setTool(id) {
    if (id === 'rect' && this.tool === 'rect') {
      this.rectFill = !this.rectFill;
      const b = this.toolBtns.find((x) => x.dataset.tool === 'rect');
      b.replaceChildren(icon(this.rectFill ? 'rectFill' : 'rect'));
      b.title = `${this.rectFill ? 'Filled rectangle (click it again to draw outlines)' : 'Rectangle (click it again to draw filled rectangles)'} (R)`;
    }
    this.tool = id;
    this.syncButtons();
    pulse(this.toolBtns.find((x) => x.dataset.tool === id));
    this.viewport.dataset.tool = id;
  }

  toggle(key) {
    this[key] = !this[key];
    this.syncButtons();
    pulse({ mirror: this.mirrorBtn, grid: this.gridBtn, onion: this.onionBtn }[key]);
    this.render();
  }

  syncButtons() {
    for (const b of this.toolBtns) b.setAttribute('aria-pressed', String(b.dataset.tool === this.tool));
    this.mirrorBtn.setAttribute('aria-pressed', String(this.mirror));
    this.gridBtn.setAttribute('aria-pressed', String(this.grid));
    this.onionBtn.setAttribute('aria-pressed', String(this.onion));
    this.onionBtn.disabled = this.frames.length < 2;
    this.playBtn.setAttribute('aria-pressed', String(this.playing));
    this.playBtn.replaceChildren(icon(this.playing ? 'stop' : 'play'));
    this.undoBtn.disabled = !this.undoStack.length;
    this.redoBtn.disabled = !this.redoStack.length;
    this.sizeLabel.textContent = `${this.fw} × ${this.fh}${this.frames.length > 1 ? ` · ${this.frames.length} frames` : ''}`;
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
      sw.setAttribute('aria-label', `${sw === this.primarySw ? 'Primary' : 'Secondary'}: ${c[3] === 0 ? 'transparent' : rgbaToHex(c)}`);
    }
    if (this.primary[3] !== 0) this.colorInput.value = rgbaToHex(this.primary);
    for (const el of this.el.querySelectorAll('.sp-swatch')) {
      const c = el._color;
      el.classList.toggle('is-primary', !!c && sameColor(c, this.primary));
      el.classList.toggle('is-secondary', !!c && sameColor(c, this.secondary) && !sameColor(c, this.primary));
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
      title: color[3] === 0 ? 'Transparent' : `${hex}${custom ? ' (shift-click to remove)' : ''}`,
      'aria-label': color[3] === 0 ? 'Transparent' : hex, style: { '--sw': colorCss(color) },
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
      const prev = this.frames[(this.current - 1 + this.frames.length) % this.frames.length];
      t.putImageData(new ImageData(prev, this.fw, this.fh), 0, 0);
      g.globalAlpha = 0.28;
      g.drawImage(this.tmp, x0, y0, W, H);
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
    if (this.mirror) {
      g.fillStyle = col.blue;
      g.globalAlpha = 0.7;
      g.fillRect(Math.round(x0 + W / 2) - 1, y0 - 6, 2, H + 12);
      g.globalAlpha = 1;
    }
    // The pixel under the pointer
    if (this.hover && !this.drag?.pan) {
      const [hx, hy] = this.hover;
      const pts = [[hx, hy]];
      if (this.mirror && this.paintsMirrored()) pts.push([this.fw - 1 - hx, hy]);
      g.lineWidth = 2;
      g.strokeStyle = col.accent;
      for (const [px, py] of pts) {
        if (px < 0 || py < 0 || px >= this.fw || py >= this.fh) continue;
        g.strokeRect(x0 + px * z + 1, y0 + py * z + 1, Math.max(z - 2, 1), Math.max(z - 2, 1));
      }
    }
  }

  paintsMirrored() {
    return ['pencil', 'eraser', 'line', 'rect'].includes(this.tool);
  }

  // -------------------------------------------------------------------------
  // Painting

  pixelAt(e) {
    const r = this.view.getBoundingClientRect();
    return [Math.floor((e.clientX - r.left - this.panX) / this.zoom), Math.floor((e.clientY - r.top - this.panY) / this.zoom)];
  }

  inside(x, y) { return x >= 0 && y >= 0 && x < this.fw && y < this.fh; }

  plot(data, x, y, c) {
    const pts = this.mirror ? [[x, y], [this.fw - 1 - x, y]] : [[x, y]];
    for (const [px, py] of pts) if (this.inside(px, py)) data.set(c, (py * this.fw + px) * 4);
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
    for (let y = ty; y <= by; y++) {
      for (let x = lx; x <= rx; x++) {
        if (this.rectFill || y === ty || y === by || x === lx || x === rx) this.plot(data, x, y, c);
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
    this.el.focus({ preventScroll: true });
    if (this.resizePop) this.closeResize();
    const pan = e.button === 1 || this.spaceDown;
    this.view.setPointerCapture(e.pointerId);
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
    const data = this.frames[this.current];
    if (tool === 'fill') {
      if (!this.inside(x, y)) return;
      const before = this.snapshot();
      if (floodFill(data, this.fw, this.fh, x, y, color)) {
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
    this.pushUndo();
    this.changed();
    const c = tool === 'eraser' ? TRANSPARENT : color;
    if (tool !== 'eraser') this.remember(c);
    if (tool === 'pencil' || tool === 'eraser') {
      this.plot(data, x, y, c);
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
    } else if (d.shape) {
      this.preview = this.frames[this.current].slice();
      this.shape(this.preview, d.start, [x, y], d.color, e.shiftKey);
    }
    this.render();
  }

  onUp(e) {
    const d = this.drag;
    this.drag = null;
    this.viewport.classList.remove('panning');
    if (!d) return;
    try { this.view.releasePointerCapture(e.pointerId); } catch { /* fine */ }
    if (d.shape && this.preview) {
      this.frames[this.current] = this.preview;
      this.preview = null;
    }
    if (d.stroke || d.shape) this.refreshThumb();
    this.render();
  }

  // -------------------------------------------------------------------------
  // Canvas size

  openResize() {
    if (this.resizePop) { this.closeResize(); return; }
    const w = h('input', { type: 'number', min: '1', max: String(MAX_PAINT_SIZE), class: 'at-num', value: String(this.fw), 'aria-label': 'Width' });
    const hh = h('input', { type: 'number', min: '1', max: String(MAX_PAINT_SIZE), class: 'at-num', value: String(this.fh), 'aria-label': 'Height' });
    let anchor = 'center';
    const anchors = h('div', { class: 'at-seg' }, ...['top-left', 'center'].map((a) => {
      const b = h('button', { type: 'button', class: 'at-btn', 'aria-pressed': String(a === anchor) }, a === 'center' ? 'Keep centered' : 'Keep top-left');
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
    this.resizePop = h('div', { class: 'at-pop c-in', role: 'dialog', 'aria-label': 'Canvas size' },
      h('div', { class: 'c-label' }, 'Canvas size (for each frame)'),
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
    this.pushUndo();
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
    if (mod && k === 'z') { e.preventDefault(); if (e.shiftKey) this.redo(); else this.undo(); return; }
    if (mod && k === 'y') { e.preventDefault(); this.redo(); return; }
    if (mod) return;
    if (e.key === ' ') { e.preventDefault(); this.spaceDown = true; this.viewport.classList.add('panning'); return; }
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
    this.el.remove();
  }
}
