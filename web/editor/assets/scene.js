// The scene editor: a Flash-style stage for a game's sprites.
//
// Drag images from the list onto the stage (or click one to add it in the
// middle). Then move, scale, rotate and flip them, change which one is in
// front, and give each one a Lua script. The stage is the size of the game
// window in conf.lua. The scene is saved as a .scene file (JSON, see
// scene-format.js), and cupid.lua loads it in the game with
// cupid.scene.go("name").
//
// It isn't a tilemap tool: objects go anywhere, at any size and angle.

import { h, icon, button, pulse, isEditorKey } from './dom.js';
import { readSpriteMeta } from './png.js';
import {
  parseScene, sceneText, defaultScene, normalizeObject, normalizeColor, uniqueName, nameFromImage, stageSize,
  scriptPathFor, scriptTemplate, objectCorners, objectAt, moveInOrder,
} from './scene-format.js';

const IMAGE_RE = /\.(png|jpe?g)$/i;
const DRAG_TYPE = 'application/x-cupid-image';
const TREE_TYPE = 'application/x-lws-path'; // a file dragged from the file tree (file-tree.js)
const MIN_ZOOM = 0.1;
const MAX_ZOOM = 16;
const HANDLE = 9;       // the size of the scale handles, in screen pixels
const ROTATE_GAP = 28;  // how far above the object the rotate handle is
const MAX_UNDO = 200;
const PLACEHOLDER = 32; // the size of the box that stands in for a missing image
const NOT_SCRIPTS = new Set(['main.lua', 'conf.lua', 'cupid.lua']);

const baseOf = (p) => String(p).split('/').pop();
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const round = (v, places = 0) => { const f = 10 ** places; const r = Math.round(v * f) / f; return Object.is(r, -0) ? 0 : r; };
/** An angle between -180 and 180 degrees, rounded to 2 decimals. */
const normAngle = (a) => { let r = round(((a + 180) % 360 + 360) % 360 - 180, 2); if (r === -180) r = 180; return r; };

/** The name that cupid.scene.go() takes for a scene file. */
export function sceneCallName(path) {
  const m = /^(?:scenes\/)?([^/]+)\.scene$/i.exec(path);
  return m ? m[1] : path;
}

export class SceneEditor {
  constructor(host) {
    this.host = host;
    this.scene = defaultScene();
    this.stage = stageSize('');
    this.images = new Map(); // path -> {bytes, bitmap, width, height, frames, fps, loading, broken}
    this.selectedName = null;
    this.hoverName = null;
    this.zoom = 1;
    this.panX = 0;
    this.panY = 0;
    this.userView = false;
    this.undoStack = [];
    this.redoStack = [];
    this.dirty = false;
    this.drag = null;
    this.spaceDown = false;
    this.disposed = false;
    this.broken = false;
    this.lastNudge = 0;

    this.el = h('div', { class: 'asset-tool scene-tool', tabindex: '0' });
    try {
      this.load();
    } catch (e) {
      this.broken = true;
      this.el.replaceChildren(h('div', { class: 'at-empty' },
        h('strong', {}, "This scene couldn't be opened."),
        h('span', {}, String(e.message || e))));
    }
  }

  // -------------------------------------------------------------------------
  // Loading and saving

  readText(path) {
    const data = this.host.read(path);
    if (data == null) return '';
    return typeof data === 'string' ? data : new TextDecoder().decode(data);
  }

  load() {
    this.scene = parseScene(this.readText(this.host.path));
    this.readStage();
    this.build();
    this.refreshImages();
  }

  readStage() {
    const next = stageSize(this.host.exists('conf.lua') ? this.readText('conf.lua') : '');
    const changed = next.width !== this.stage.width || next.height !== this.stage.height;
    this.stage = next;
    return changed;
  }

  async save() {
    if (this.broken) return;
    await this.host.write(this.host.path, sceneText(this.scene));
    this.dirty = false;
    this.host.setDirty(false);
    this.flashSaved();
  }

  changed() {
    if (!this.dirty) {
      this.dirty = true;
      this.host.setDirty(true);
    }
    this.syncMeta();
  }

  /** The project's images, sorted, for the list on the left. */
  imagePaths() {
    const all = this.host.list ? this.host.list() : [];
    return all.filter((p) => IMAGE_RE.test(p)).sort((a, b) => a.localeCompare(b));
  }

  /** Loads the images that are new or changed since last time (the sprite editor may have changed them). */
  refreshImages() {
    const paths = new Set([...this.imagePaths(), ...this.scene.objects.map((o) => o.image).filter(Boolean)]);
    for (const [p, e] of this.images) {
      if (!paths.has(p)) { e.bitmap?.close?.(); this.images.delete(p); }
    }
    for (const p of paths) this.loadImage(p);
    this.renderSprites();
  }

  loadImage(path) {
    const bytes = this.host.exists(path) ? this.host.read(path) : undefined;
    const prev = this.images.get(path);
    if (prev && prev.bytes === bytes) return prev;
    const entry = { bytes, bitmap: null, width: prev?.width || PLACEHOLDER, height: prev?.height || PLACEHOLDER, frames: 1, fps: 8, loading: true, broken: false };
    this.images.set(path, entry);
    if (!(bytes instanceof Uint8Array) || !bytes.length) {
      Object.assign(entry, { loading: false, broken: true });
      return entry;
    }
    const png = /\.png$/i.test(path);
    const meta = png ? readSpriteMeta(bytes) : { frames: 1, fps: 8 };
    createImageBitmap(new Blob([bytes], { type: png ? 'image/png' : 'image/jpeg' })).then((bitmap) => {
      if (this.disposed || this.images.get(path) !== entry) { bitmap.close?.(); return; }
      prev?.bitmap?.close?.();
      Object.assign(entry, { bitmap, frames: meta.frames, fps: meta.fps, width: Math.floor(bitmap.width / meta.frames), height: bitmap.height, loading: false });
      this.onImageLoaded(path);
    }, () => {
      Object.assign(entry, { loading: false, broken: true });
      this.onImageLoaded(path);
    });
    return entry;
  }

  onImageLoaded(path) {
    if (this.disposed || !this.view) return;
    this.renderSprites();
    if (this.scene.objects.some((o) => o.image === path)) {
      this.renderObjects();
      if (this.selected?.image === path) this.renderProps();
    }
    this.render();
  }

  /** The size of one frame of an object's sprite (a box when the image is missing). */
  sizeOf(o) {
    const e = this.images.get(o.image);
    return { width: e?.width || PLACEHOLDER, height: e?.height || PLACEHOLDER };
  }

  get selected() {
    return this.selectedName == null ? null : this.scene.objects.find((o) => o.name === this.selectedName) || null;
  }

  names() {
    return new Set(this.scene.objects.map((o) => o.name));
  }

  // -------------------------------------------------------------------------
  // Building the UI

  build() {
    this.metaLabel = h('span', { class: 'at-meta' });
    this.zoomLabel = h('span', { class: 'at-zoom-label' });
    this.savedLabel = h('span', { class: 'at-saved', 'aria-live': 'polite' });
    this.undoBtn = button({ icon: 'undo', title: 'Undo (Ctrl+Z)', onClick: () => this.undo() });
    this.redoBtn = button({ icon: 'redo', title: 'Redo (Ctrl+Shift+Z)', onClick: () => this.redo() });
    this.bgInput = h('input', { type: 'color', class: 'sc-bg-input', 'aria-label': 'Background color' });
    this.bgInput.value = this.scene.background;
    this.bgInput.addEventListener('input', () => {
      if (!this.bgBefore) this.bgBefore = JSON.stringify(this.scene);
      this.scene.background = normalizeColor(this.bgInput.value);
      this.bgSwatch.style.setProperty('--sw', this.scene.background);
      this.render();
    });
    this.bgInput.addEventListener('change', () => {
      if (this.bgBefore && this.bgBefore !== JSON.stringify(this.scene)) {
        this.pushUndo(this.bgBefore);
        this.changed();
      }
      this.bgBefore = null;
    });
    this.bgSwatch = h('span', { class: 'sc-bg-swatch', style: { '--sw': this.scene.background } });
    const bg = h('label', { class: 'at-btn sc-bg', title: 'The color behind everything in the scene' }, this.bgSwatch, h('span', { class: 'at-btn-label' }, 'Background'), this.bgInput);

    const top = h('div', { class: 'at-bar' },
      h('span', { class: 'at-title' }, h('span', { class: 'at-tag' }, 'Scene'), this.metaLabel),
      h('span', { class: 'at-spacer' }),
      h('div', { class: 'at-group' },
        button({ icon: 'zoomOut', title: 'Zoom out (-)', onClick: () => this.zoomBy(-1) }),
        this.zoomLabel,
        button({ icon: 'zoomIn', title: 'Zoom in (+)', onClick: () => this.zoomBy(1) }),
        button({ icon: 'fit', title: 'Fit the stage in the view (0)', onClick: () => this.fit() })),
      bg,
      h('div', { class: 'at-group' }, this.undoBtn, this.redoBtn),
      this.savedLabel);

    // Left: the images to drag in, and the objects on the stage.
    this.spritesEl = h('div', { class: 'sc-sprites', role: 'list', 'aria-label': 'Sprites in this project' });
    this.objectsEl = h('div', { class: 'sc-objects', role: 'listbox', 'aria-label': 'Objects, from front to back' });
    const side = h('aside', { class: 'sc-side' },
      h('div', { class: 'c-label' }, 'Sprites'),
      this.spritesEl,
      h('p', { class: 'sp-hint' }, 'Drag a sprite onto the stage, or click it to add it in the middle.'),
      h('div', { class: 'c-label sc-gap' }, 'Objects'),
      this.objectsEl);

    // Middle: the stage.
    this.view = h('canvas', { class: 'sc-canvas', 'aria-label': 'Stage' });
    this.coords = h('span', { class: 'sp-coords' });
    this.viewport = h('div', { class: 'sc-viewport' }, this.view, this.coords);

    // Right: the selected object's properties.
    this.props = h('aside', { class: 'sc-props', 'aria-label': 'Properties' });

    this.el.replaceChildren(top, h('div', { class: 'sc-main' }, side, this.viewport, this.props));
    this.wire();
    this.renderObjects();
    this.renderProps();
    this.syncButtons();
    this.syncMeta();
    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(this.viewport);
    this.themeObserver = new MutationObserver(() => this.render());
    this.themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'data-contrast'] });
    requestAnimationFrame(() => this.resize());
  }

  wire() {
    const v = this.view;
    v.addEventListener('pointerdown', (e) => this.onDown(e));
    v.addEventListener('pointermove', (e) => this.onMove(e));
    v.addEventListener('pointerup', (e) => this.onUp(e));
    v.addEventListener('pointercancel', (e) => this.onUp(e));
    v.addEventListener('pointerleave', () => {
      this.coords.textContent = '';
      if (this.hoverName && !this.drag) { this.hoverName = null; this.render(); }
    });
    v.addEventListener('contextmenu', (e) => e.preventDefault());
    this.viewport.addEventListener('wheel', (e) => {
      e.preventDefault();
      const r = this.view.getBoundingClientRect();
      const step = Math.max(-1, Math.min(1, -e.deltaY / 100));
      if (step) this.zoomAt(this.zoom * 1.25 ** step, e.clientX - r.left, e.clientY - r.top);
    }, { passive: false });

    // Images dragged in from the list, or from the file tree.
    const accepts = (e) => {
      const types = [...(e.dataTransfer?.types || [])];
      return types.includes(DRAG_TYPE) || types.includes(TREE_TYPE);
    };
    this.viewport.addEventListener('dragover', (e) => {
      if (!accepts(e)) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = e.dataTransfer.effectAllowed === 'move' ? 'move' : 'copy';
      this.viewport.classList.add('drop');
    });
    this.viewport.addEventListener('dragleave', () => this.viewport.classList.remove('drop'));
    this.viewport.addEventListener('drop', (e) => {
      this.viewport.classList.remove('drop');
      if (!accepts(e)) return;
      e.preventDefault();
      e.stopPropagation();
      const path = e.dataTransfer.getData(DRAG_TYPE) || e.dataTransfer.getData(TREE_TYPE);
      if (!IMAGE_RE.test(path)) {
        this.host.toast('Only PNG and JPEG images can go on the stage.', { type: 'error' });
        return;
      }
      const p = this.toStage(e);
      this.addObject(path, p.x, p.y);
    });

    this.onKeyDown = (e) => this.keydown(e);
    this.onKeyUp = (e) => { if (e.key === ' ') { this.spaceDown = false; this.viewport.classList.remove('panning'); } };
    this.el.addEventListener('keydown', this.onKeyDown);
    this.el.addEventListener('keyup', this.onKeyUp);
  }

  thumb(path, size = 32) {
    const c = h('canvas', { class: 'sc-thumb', width: size, height: size, 'aria-hidden': 'true' });
    const e = this.images.get(path);
    const g = c.getContext('2d');
    if (e?.bitmap) {
      const k = Math.min(size / e.width, size / e.height);
      const w = e.width * k, hh = e.height * k;
      g.imageSmoothingEnabled = k < 1;
      g.drawImage(e.bitmap, 0, 0, e.width, e.height, (size - w) / 2, (size - hh) / 2, w, hh);
    } else if (e && !e.loading) {
      c.classList.add('is-missing');
    }
    return c;
  }

  renderSprites() {
    if (!this.spritesEl) return;
    const paths = this.imagePaths();
    if (!paths.length) {
      this.spritesEl.replaceChildren(h('span', { class: 'sp-none' }, 'This project has no sprites yet. Make one with the + Sprite button at the top of the sidebar.'));
      return;
    }
    this.spritesEl.replaceChildren(...paths.map((path) => {
      const e = this.images.get(path);
      const b = h('button', {
        type: 'button', class: 'sc-sprite', draggable: 'true', role: 'listitem',
        title: `${path}\nDrag it onto the stage, or click it to add it in the middle.`,
      },
      this.thumb(path),
      h('span', { class: 'sc-sprite-name' }, baseOf(path)),
      e?.frames > 1 ? h('span', { class: 'sc-badge' }, `${e.frames} frames`) : null);
      b.addEventListener('dragstart', (ev) => {
        ev.dataTransfer.setData(DRAG_TYPE, path);
        ev.dataTransfer.setData('text/plain', path);
        ev.dataTransfer.effectAllowed = 'copy';
      });
      b.addEventListener('click', () => this.addObject(path, this.stage.width / 2, this.stage.height / 2));
      return b;
    }));
  }

  renderObjects() {
    if (!this.objectsEl) return;
    const list = [...this.scene.objects].reverse();
    if (!list.length) {
      this.objectsEl.replaceChildren(h('span', { class: 'sp-none' }, 'Nothing is on the stage yet.'));
      return;
    }
    this.objectsEl.replaceChildren(...list.map((o) => {
      const sel = o.name === this.selectedName;
      const b = h('button', {
        type: 'button', class: `sc-object ${sel ? 'is-selected' : ''}`, role: 'option', 'aria-selected': String(sel),
        title: o.script ? `${o.name} (script: ${o.script})` : o.name,
      },
      this.thumb(o.image, 20),
      h('span', { class: 'sc-object-name' }, o.name),
      o.script ? h('span', { class: 'sc-object-script', title: o.script }, icon('code', 14)) : null);
      b.addEventListener('click', () => this.select(o.name));
      return b;
    }));
  }

  /** A labelled number field that commits on change. */
  numberField(label, value, { step = 1, min, max, unit, onCommit }) {
    const input = h('input', { type: 'number', class: 'at-num', step: String(step), 'aria-label': label });
    if (min != null) input.min = String(min);
    if (max != null) input.max = String(max);
    input.value = String(value);
    input.addEventListener('change', () => {
      const v = Number(input.value);
      if (input.value.trim() === '' || !Number.isFinite(v)) { input.value = String(value); pulse(input, 'c-nope'); return; }
      onCommit(v);
    });
    return h('label', { class: 'sc-field' }, h('span', { class: 'sc-field-label' }, label), h('span', { class: 'sc-field-input' }, input, unit ? h('span', { class: 'sc-unit' }, unit) : null));
  }

  renderProps() {
    if (!this.props) return;
    const o = this.selected;
    if (!o) {
      const go = `cupid.scene.go("${sceneCallName(this.host.path)}")`;
      this.props.replaceChildren(
        h('div', { class: 'c-label' }, 'Scene'),
        h('p', { class: 'mu-hint' }, `The stage is ${this.stage.width} × ${this.stage.height}, the size of the game window in conf.lua.`),
        h('p', { class: 'mu-hint' }, 'Click an object to select it. Drag it to move it, drag a corner to scale it, and drag the round handle to rotate it. Hold Shift for whole steps.'),
        h('p', { class: 'mu-hint' }, 'The arrow keys move the selected object by 1 pixel, or by 10 pixels with Shift.'),
        h('div', { class: 'c-label sc-gap' }, 'In your game'),
        h('p', { class: 'mu-hint' }, 'To show this scene, main.lua needs these lines:'),
        h('pre', { class: 'sc-code' }, `local cupid = require("cupid")\n\nfunction love.load()\n  ${go}\nend\n\nfunction love.update(dt)\n  cupid.update(dt)\nend\n\nfunction love.draw()\n  cupid.draw()\nend`));
      return;
    }

    const e = this.images.get(o.image);
    const nameInput = h('input', { type: 'text', class: 'at-text', 'aria-label': 'Name', spellcheck: 'false', maxlength: '60' });
    nameInput.value = o.name;
    nameInput.addEventListener('change', () => this.rename(o, nameInput));
    nameInput.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') nameInput.blur(); });

    const set = (key) => (v) => this.setProp(key, v);
    this.fields = {
      x: this.numberField('X', o.x, { onCommit: set('x') }),
      y: this.numberField('Y', o.y, { onCommit: set('y') }),
      scale: this.numberField('Scale', o.scale, { step: 0.25, min: 0.05, onCommit: (v) => this.setProp('scale', clamp(round(v, 3), 0.05, 64)) }),
      rotation: this.numberField('Rotation', o.rotation, { step: 15, unit: '°', onCommit: (v) => this.setProp('rotation', normAngle(v)) }),
    };
    this.flipXBtn = button({ icon: 'mirror', label: 'Flip X', title: 'Flip left to right (H). In a script, this is self.flipX.', cls: 'at-toggle', pressed: o.flipX, onClick: () => this.flip('flipX') });
    this.flipYBtn = button({ icon: 'mirror', label: 'Flip Y', title: 'Flip upside down (V). In a script, this is self.flipY.', cls: 'at-toggle sc-flip-y', pressed: o.flipY, onClick: () => this.flip('flipY') });

    const frames = e?.frames || 1;
    const anim = h('input', { type: 'checkbox' });
    anim.checked = o.animate;
    anim.disabled = frames < 2;
    anim.addEventListener('change', () => this.setProp('animate', anim.checked));

    const index = this.scene.objects.indexOf(o);
    const last = this.scene.objects.length - 1;
    const forward = button({ icon: 'up', label: 'Forward', title: 'Bring forward (])', onClick: () => this.order(1) });
    const back = button({ icon: 'down', label: 'Back', title: 'Send back ([)', onClick: () => this.order(-1) });
    forward.disabled = index >= last;
    back.disabled = index <= 0;

    this.props.replaceChildren(
      h('label', { class: 'sc-field sc-wide' }, h('span', { class: 'sc-field-label' }, 'Name'), nameInput),
      h('p', { class: 'sc-image' }, e?.broken && !e.loading ? h('span', { class: 'at-err' }, `${o.image || 'This object'} isn't in the project anymore. A pink box stands in for it.`) : o.image),
      h('div', { class: 'sc-grid' }, this.fields.x, this.fields.y, this.fields.scale, this.fields.rotation),
      h('div', { class: 'sc-row' }, this.flipXBtn, this.flipYBtn),
      h('label', { class: `at-check ${frames < 2 ? 'at-muted' : ''}`, title: frames < 2 ? 'This sprite has one frame. Add frames in the sprite editor to animate it.' : '' },
        anim, h('span', {}, frames > 1 ? `Play the animation (${frames} frames, ${e.fps} fps)` : 'Play the animation')),
      h('div', { class: 'sc-row' }, forward, back),
      h('div', { class: 'sc-row' },
        button({ icon: 'copy', label: 'Duplicate', title: `Duplicate (${navigator.platform?.startsWith('Mac') ? '⌘' : 'Ctrl+'}D)`, onClick: () => this.duplicate() }),
        button({ icon: 'trash', label: 'Delete', title: 'Delete (Delete)', cls: 'at-danger', onClick: () => this.removeSelected() })),
      h('div', { class: 'c-label sc-gap' }, 'Script'),
      this.scriptSection(o));
  }

  scriptSection(o) {
    const box = h('div', { class: 'sc-script' });
    if (o.script) {
      const exists = this.host.exists(o.script);
      box.append(...[
        h('div', { class: 'sc-script-path' }, icon('code', 14), h('span', {}, o.script)),
        exists ? null : h('p', { class: 'at-err' }, "This file isn't in the project. Press Add script to make it again."),
        h('div', { class: 'sc-row' },
          exists
            ? button({ icon: 'code', label: 'Open script', cls: 'at-primary', title: `Open ${o.script} in the code editor`, onClick: () => this.openScript(o.script) })
            : button({ icon: 'plus', label: 'Add script', cls: 'at-primary', onClick: () => this.addScript(o.script) }),
          button({ icon: 'x', label: 'Remove', title: 'Take the script off this object. The file stays in the project.', onClick: () => this.setProp('script', '') })),
        h('p', { class: 'mu-hint' }, 'The script runs when the game runs this scene. Its update(self, dt) runs every frame, and self is this object.'),
      ].filter(Boolean));
      return box;
    }
    const path = scriptPathFor(o.name);
    const others = (this.host.list?.() || []).filter((p) => /\.lua$/i.test(p) && !NOT_SCRIPTS.has(p)).sort();
    box.append(
      button({ icon: 'plus', label: 'Add script', cls: 'at-primary sc-add-script', title: `Make ${path} and open it`, onClick: () => this.addScript(path) }),
      h('p', { class: 'mu-hint' }, this.host.exists(path)
        ? `This uses ${path}, which is already in the project, and opens it.`
        : `This makes ${path} and opens it in the code editor. A script gives the object its own code, like moving when you press a key.`));
    if (others.length) {
      const select = h('select', { class: 'at-text', 'aria-label': 'Use a script that is already in the project' },
        h('option', { value: '' }, 'Or use a script that exists…'),
        ...others.map((p) => h('option', { value: p }, p)));
      select.addEventListener('change', () => { if (select.value) this.setProp('script', select.value); });
      box.append(select);
    }
    return box;
  }

  /** Updates the number fields while an object is dragged (unless you're typing in one). */
  syncFields() {
    const o = this.selected;
    if (!o || !this.fields) return;
    for (const key of ['x', 'y', 'scale', 'rotation']) {
      const input = this.fields[key].querySelector('input');
      if (document.activeElement !== input) input.value = String(o[key]);
    }
  }

  syncButtons() {
    if (!this.undoBtn) return;
    this.undoBtn.disabled = !this.undoStack.length;
    this.redoBtn.disabled = !this.redoStack.length;
    this.zoomLabel.textContent = `${Math.round(this.zoom * 100)}%`;
  }

  syncMeta() {
    if (!this.metaLabel) return;
    const n = this.scene.objects.length;
    this.metaLabel.textContent = `${this.stage.width} × ${this.stage.height} · ${n} object${n === 1 ? '' : 's'}`;
  }

  renderAll() {
    this.bgInput.value = this.scene.background;
    this.bgSwatch.style.setProperty('--sw', this.scene.background);
    this.renderObjects();
    this.renderProps();
    this.syncButtons();
    this.syncMeta();
    this.render();
  }

  // -------------------------------------------------------------------------
  // Changes (each one can be undone)

  pushUndo(snapshot = JSON.stringify(this.scene)) {
    this.undoStack.push(snapshot);
    if (this.undoStack.length > MAX_UNDO) this.undoStack.shift();
    this.redoStack = [];
    this.syncButtons();
  }

  undo() {
    if (!this.undoStack.length) return;
    this.redoStack.push(JSON.stringify(this.scene));
    this.scene = JSON.parse(this.undoStack.pop());
    this.changed();
    this.renderAll();
    pulse(this.undoBtn);
  }

  redo() {
    if (!this.redoStack.length) return;
    this.undoStack.push(JSON.stringify(this.scene));
    this.scene = JSON.parse(this.redoStack.pop());
    this.changed();
    this.renderAll();
    pulse(this.redoBtn);
  }

  select(name) {
    if (name === this.selectedName) return;
    this.selectedName = name;
    this.renderObjects();
    this.renderProps();
    this.render();
  }

  addObject(path, x, y) {
    const e = this.loadImage(path);
    const size = Math.max(e.width, e.height) || PLACEHOLDER;
    this.pushUndo();
    const o = normalizeObject({
      name: nameFromImage(path), image: path, x: Math.round(x), y: Math.round(y),
      // Small pixel art starts bigger, so that it's easy to see and grab.
      scale: clamp(Math.round(64 / size), 1, 8),
    }, this.names());
    this.scene.objects.push(o);
    this.selectedName = o.name;
    this.changed();
    this.renderAll();
    this.el.focus({ preventScroll: true });
  }

  duplicate() {
    const o = this.selected;
    if (!o) return;
    this.pushUndo();
    const copy = normalizeObject({ ...JSON.parse(JSON.stringify(o)), name: uniqueName(o.name, this.names()), x: o.x + 16, y: o.y + 16 }, this.names());
    this.scene.objects.splice(this.scene.objects.indexOf(o) + 1, 0, copy);
    this.selectedName = copy.name;
    this.changed();
    this.renderAll();
  }

  removeSelected() {
    const o = this.selected;
    if (!o) return;
    this.pushUndo();
    this.scene.objects.splice(this.scene.objects.indexOf(o), 1);
    this.selectedName = null;
    this.changed();
    this.renderAll();
  }

  order(dir) {
    const o = this.selected;
    if (!o) return;
    const snapshot = JSON.stringify(this.scene);
    if (!moveInOrder(this.scene, o, dir)) return;
    this.pushUndo(snapshot);
    this.changed();
    this.renderAll();
  }

  flip(key) {
    const o = this.selected;
    if (!o) return;
    this.setProp(key, !o[key]);
  }

  setProp(key, value) {
    const o = this.selected;
    if (!o || o[key] === value) return;
    this.pushUndo();
    o[key] = value;
    this.changed();
    if (key === 'x' || key === 'y' || key === 'scale' || key === 'rotation') {
      this.syncFields();
      this.render();
      if (key === 'scale' || key === 'rotation') this.renderObjects();
    } else {
      this.renderAll();
    }
  }

  rename(o, input) {
    const name = input.value.trim();
    if (name === o.name) { input.value = o.name; return; }
    if (!name) {
      input.value = o.name;
      pulse(input, 'c-nope');
      this.host.toast('An object needs a name, so that scripts can find it.', { type: 'error' });
      return;
    }
    if (this.names().has(name)) {
      input.value = o.name;
      pulse(input, 'c-nope');
      this.host.toast(`Another object is already called “${name}”. Each name in a scene must be different.`, { type: 'error' });
      return;
    }
    this.pushUndo();
    o.name = name;
    this.selectedName = name;
    this.changed();
    this.renderObjects();
    this.renderProps();
  }

  nudge(dx, dy) {
    const o = this.selected;
    if (!o) return;
    // Holding an arrow key is one change to undo, not one per pixel.
    const now = performance.now();
    if (now - this.lastNudge > 600 || this.nudgeName !== o.name) this.pushUndo();
    this.lastNudge = now;
    this.nudgeName = o.name;
    o.x = round(o.x + dx, 2);
    o.y = round(o.y + dy, 2);
    this.changed();
    this.syncFields();
    this.render();
  }

  async addScript(path) {
    const o = this.selected;
    if (!o) return;
    try {
      if (!this.host.exists(path)) await this.host.write(path, scriptTemplate(o.name, this.host.path));
    } catch (e) {
      this.host.toast(`Couldn't make ${path}: ${e.message}`, { type: 'error' });
      return;
    }
    if (o.script !== path) {
      this.pushUndo();
      o.script = path;
      this.changed();
    }
    this.renderAll();
    this.openScript(path);
  }

  openScript(path) {
    if (this.host.open) this.host.open(path);
    else this.host.toast(`Open ${path} to write the object's code.`, { type: 'info' });
  }

  // -------------------------------------------------------------------------
  // The view

  toStage(e) {
    const r = this.view.getBoundingClientRect();
    return { x: (e.clientX - r.left - this.panX) / this.zoom, y: (e.clientY - r.top - this.panY) / this.zoom, sx: e.clientX - r.left, sy: e.clientY - r.top };
  }

  toScreen(x, y) {
    return [this.panX + x * this.zoom, this.panY + y * this.zoom];
  }

  resize() {
    if (!this.view || this.disposed) return;
    const r = this.viewport.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const W = Math.max(1, Math.round(r.width)), H = Math.max(1, Math.round(r.height));
    if (this.vw && (this.vw !== W || this.vh !== H)) {
      this.panX += (W - this.vw) / 2;
      this.panY += (H - this.vh) / 2;
    }
    this.vw = W;
    this.vh = H;
    this.view.width = Math.round(W * dpr);
    this.view.height = Math.round(H * dpr);
    this.view.style.width = `${W}px`;
    this.view.style.height = `${H}px`;
    this.dpr = dpr;
    // Until you zoom or pan yourself, the stage keeps fitting the view.
    if (!this.userView) this.fit(false);
    else this.render();
  }

  fit(byUser = true) {
    if (!this.vw) return;
    const z = Math.min((this.vw - 48) / this.stage.width, (this.vh - 48) / this.stage.height);
    this.zoom = clamp(z, MIN_ZOOM, MAX_ZOOM);
    this.panX = Math.round((this.vw - this.stage.width * this.zoom) / 2);
    this.panY = Math.round((this.vh - this.stage.height * this.zoom) / 2);
    if (byUser) { this.userView = false; pulse(this.zoomLabel); }
    this.syncButtons();
    this.render();
  }

  zoomBy(dir) {
    this.zoomAt(this.zoom * (dir > 0 ? 1.25 : 0.8), this.vw / 2, this.vh / 2);
    pulse(this.zoomLabel);
  }

  zoomAt(next, cx, cy) {
    next = clamp(next, MIN_ZOOM, MAX_ZOOM);
    if (next === this.zoom) return;
    const ix = (cx - this.panX) / this.zoom, iy = (cy - this.panY) / this.zoom;
    this.zoom = next;
    this.panX = cx - ix * next;
    this.panY = cy - iy * next;
    this.userView = true;
    this.syncButtons();
    this.render();
  }

  colors() {
    const cs = getComputedStyle(this.el);
    const v = (n, d) => cs.getPropertyValue(n).trim() || d;
    return {
      bg: v('--bg-2', '#ebe5d6'), fg: v('--fg', '#111'), muted: v('--fg-subtle', '#8a847a'), surface: v('--surface', '#fff'),
      accent: v('--tool-accent', '#3b6cff'), shadow: v('--shadow-color', '#111014'), pink: v('--pink', '#ff3d8b'),
    };
  }

  /** Screen positions of the selection's corners and its rotate handle. */
  handles(o) {
    const corners = objectCorners(o, this.sizeOf(o)).map(([x, y]) => this.toScreen(x, y));
    const [cx, cy] = this.toScreen(o.x, o.y);
    const tx = (corners[0][0] + corners[1][0]) / 2, ty = (corners[0][1] + corners[1][1]) / 2;
    // "Up" for the object, on screen (it turns with the object).
    const r = (o.rotation * Math.PI) / 180;
    const ux = Math.sin(r), uy = -Math.cos(r);
    const dist = Math.hypot(tx - cx, ty - cy);
    const rot = dist > 0.5 ? [tx + ux * ROTATE_GAP, ty + uy * ROTATE_GAP] : [cx, cy - ROTATE_GAP];
    return { corners, top: [tx, ty], rotate: rot, center: [cx, cy] };
  }

  handleAt(o, sx, sy) {
    const hd = this.handles(o);
    if (Math.hypot(sx - hd.rotate[0], sy - hd.rotate[1]) <= HANDLE) return { kind: 'rotate' };
    const i = hd.corners.findIndex(([x, y]) => Math.abs(sx - x) <= HANDLE && Math.abs(sy - y) <= HANDLE);
    return i >= 0 ? { kind: 'scale', corner: i } : null;
  }

  render() {
    if (!this.view || this.disposed || !this.vw) return;
    const g = this.view.getContext('2d');
    const col = this.colors();
    const z = this.zoom;
    g.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    g.fillStyle = col.bg;
    g.fillRect(0, 0, this.vw, this.vh);

    const W = this.stage.width * z, H = this.stage.height * z;
    const x0 = this.panX, y0 = this.panY;
    g.fillStyle = col.shadow;
    g.fillRect(x0 + 6, y0 + 6, W, H);
    g.fillStyle = this.scene.background;
    g.fillRect(x0, y0, W, H);

    g.imageSmoothingEnabled = false;
    for (const o of this.scene.objects) this.drawObject(g, o, z, col);

    // Objects can hang off the stage; the parts outside it are dimmed.
    g.save();
    g.globalAlpha = 0.72;
    g.fillStyle = col.bg;
    g.beginPath();
    g.rect(0, 0, this.vw, this.vh);
    g.rect(x0 + W, y0, -W, H); // a hole, wound the other way
    g.fill('evenodd');
    g.restore();

    if (!this.scene.objects.length) {
      const [r, gg, b] = [1, 3, 5].map((i) => parseInt(this.scene.background.slice(i, i + 2), 16));
      g.fillStyle = (0.299 * r + 0.587 * gg + 0.114 * b) > 150 ? '#111014' : '#f4f4f4';
      g.globalAlpha = 0.7;
      g.font = `600 ${clamp(Math.round(16 * Math.min(1, z * 1.5)), 11, 18)}px system-ui, sans-serif`;
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.fillText('Drag a sprite here from the list on the left.', x0 + W / 2, y0 + H / 2);
      g.globalAlpha = 1;
    }

    const hover = this.hoverName && this.hoverName !== this.selectedName ? this.scene.objects.find((o) => o.name === this.hoverName) : null;
    if (hover) {
      const c = objectCorners(hover, this.sizeOf(hover)).map(([x, y]) => this.toScreen(x, y));
      g.strokeStyle = col.accent;
      g.globalAlpha = 0.6;
      g.lineWidth = 1;
      g.beginPath();
      c.forEach(([x, y], i) => (i ? g.lineTo(x + 0.5, y + 0.5) : g.moveTo(x + 0.5, y + 0.5)));
      g.closePath();
      g.stroke();
      g.globalAlpha = 1;
    }

    const o = this.selected;
    if (o) {
      const hd = this.handles(o);
      g.strokeStyle = col.accent;
      g.lineWidth = 2;
      g.beginPath();
      hd.corners.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
      g.closePath();
      g.moveTo(hd.top[0], hd.top[1]);
      g.lineTo(hd.rotate[0], hd.rotate[1]);
      g.stroke();
      g.fillStyle = col.accent;
      for (const [x, y] of hd.corners) g.fillRect(Math.round(x - HANDLE / 2), Math.round(y - HANDLE / 2), HANDLE, HANDLE);
      g.beginPath();
      g.arc(hd.rotate[0], hd.rotate[1], HANDLE / 2 + 1, 0, Math.PI * 2);
      g.fill();
    }
  }

  drawObject(g, o, z, col) {
    const e = this.images.get(o.image);
    const { width: w, height: hh } = this.sizeOf(o);
    const [sx, sy] = this.toScreen(o.x, o.y);
    g.save();
    g.translate(sx, sy);
    g.rotate((o.rotation * Math.PI) / 180);
    g.scale(o.scale * z * (o.flipX ? -1 : 1), o.scale * z * (o.flipY ? -1 : 1));
    if (e?.bitmap) {
      g.drawImage(e.bitmap, 0, 0, w, hh, -w / 2, -hh / 2, w, hh);
    } else if (!e?.loading) {
      // A missing image: a pink box with a cross, as in the game.
      g.strokeStyle = col.pink;
      g.lineWidth = 2 / Math.max(0.01, Math.abs(o.scale * z));
      g.strokeRect(-w / 2, -hh / 2, w, hh);
      g.beginPath();
      g.moveTo(-w / 2, -hh / 2); g.lineTo(w / 2, hh / 2);
      g.moveTo(w / 2, -hh / 2); g.lineTo(-w / 2, hh / 2);
      g.stroke();
    }
    g.restore();
  }

  // -------------------------------------------------------------------------
  // Pointer

  onDown(e) {
    this.el.focus({ preventScroll: true });
    const p = this.toStage(e);
    const capture = () => { try { this.view.setPointerCapture(e.pointerId); } catch { /* ignore */ } };
    if (e.button === 1 || (e.button === 0 && this.spaceDown)) {
      e.preventDefault();
      this.drag = { kind: 'pan', sx: p.sx, sy: p.sy, px: this.panX, py: this.panY };
      this.viewport.classList.add('panning');
      capture();
      return;
    }
    if (e.button !== 0) return;
    const before = JSON.stringify(this.scene);
    const sel = this.selected;
    const handle = sel && this.handleAt(sel, p.sx, p.sy);
    if (handle?.kind === 'scale') {
      this.drag = { kind: 'scale', before, name: sel.name, s0: sel.scale, d0: Math.max(1e-3, Math.hypot(p.x - sel.x, p.y - sel.y)) };
    } else if (handle?.kind === 'rotate') {
      this.drag = { kind: 'rotate', before, name: sel.name, r0: sel.rotation, a0: (Math.atan2(p.y - sel.y, p.x - sel.x) * 180) / Math.PI };
    } else {
      const hit = objectAt(this.scene, (o) => this.sizeOf(o), p.x, p.y);
      if (hit) {
        this.select(hit.name);
        this.drag = { kind: 'move', before, name: hit.name, x0: p.x, y0: p.y, ox: hit.x, oy: hit.y };
      } else {
        this.select(null);
        this.drag = { kind: 'pan', sx: p.sx, sy: p.sy, px: this.panX, py: this.panY };
        this.viewport.classList.add('panning');
      }
    }
    capture();
  }

  onMove(e) {
    const p = this.toStage(e);
    this.coords.textContent = `${Math.round(p.x)}, ${Math.round(p.y)}`;
    const d = this.drag;
    if (!d) {
      this.updateHover(p);
      return;
    }
    if (d.kind === 'pan') {
      this.panX = d.px + (p.sx - d.sx);
      this.panY = d.py + (p.sy - d.sy);
      this.userView = true;
      this.render();
      return;
    }
    const o = this.scene.objects.find((x) => x.name === d.name);
    if (!o) return;
    if (d.kind === 'move') {
      let dx = p.x - d.x0, dy = p.y - d.y0;
      if (e.shiftKey) { if (Math.abs(dx) > Math.abs(dy)) dy = 0; else dx = 0; }
      o.x = Math.round(d.ox + dx);
      o.y = Math.round(d.oy + dy);
    } else if (d.kind === 'scale') {
      const s = d.s0 * (Math.hypot(p.x - o.x, p.y - o.y) / d.d0);
      o.scale = clamp(e.shiftKey ? Math.max(0.5, Math.round(s * 2) / 2) : round(s, 2), 0.05, 64);
    } else if (d.kind === 'rotate') {
      const a = (Math.atan2(p.y - o.y, p.x - o.x) * 180) / Math.PI;
      let r = d.r0 + (a - d.a0);
      if (e.shiftKey) r = Math.round(r / 15) * 15;
      o.rotation = normAngle(round(r, 1));
    }
    d.moved = true;
    this.syncFields();
    this.render();
  }

  updateHover(p) {
    const sel = this.selected;
    const handle = sel && this.handleAt(sel, p.sx, p.sy);
    let cursor = '';
    if (handle?.kind === 'rotate') cursor = 'grab';
    else if (handle?.kind === 'scale') cursor = handle.corner % 2 ? 'nesw-resize' : 'nwse-resize';
    const hit = handle ? null : objectAt(this.scene, (o) => this.sizeOf(o), p.x, p.y);
    if (hit) cursor = 'move';
    this.view.style.cursor = this.spaceDown ? '' : cursor;
    const name = hit?.name || null;
    if (name !== this.hoverName) {
      this.hoverName = name;
      this.render();
    }
  }

  onUp(e) {
    const d = this.drag;
    if (!d) return;
    this.drag = null;
    this.viewport.classList.remove('panning');
    try { this.view.releasePointerCapture(e.pointerId); } catch { /* ignore */ }
    if (d.kind !== 'pan' && d.moved && d.before !== JSON.stringify(this.scene)) {
      this.pushUndo(d.before);
      this.changed();
      this.renderObjects();
      this.syncFields();
    }
  }

  // -------------------------------------------------------------------------
  // Keyboard

  keydown(e) {
    if (this.broken || isEditorKey(e)) return;
    const mod = e.ctrlKey || e.metaKey;
    const k = e.key.toLowerCase();
    if (mod && k === 'z') { e.preventDefault(); if (e.shiftKey) this.redo(); else this.undo(); return; }
    if (mod && k === 'y') { e.preventDefault(); this.redo(); return; }
    if (mod && k === 'd') { e.preventDefault(); this.duplicate(); return; }
    if (mod) return;
    if (e.key === ' ') {
      e.preventDefault();
      this.spaceDown = true;
      this.viewport.classList.add('panning');
      return;
    }
    const step = e.shiftKey ? 10 : 1;
    const moves = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
    if (moves[e.key] && this.selected) {
      e.preventDefault();
      this.nudge(...moves[e.key]);
      return;
    }
    const actions = {
      Delete: () => this.removeSelected(), Backspace: () => this.removeSelected(), Escape: () => this.select(null),
      ']': () => this.order(1), '[': () => this.order(-1), h: () => this.flip('flipX'), v: () => this.flip('flipY'),
      '+': () => this.zoomBy(1), '=': () => this.zoomBy(1), '-': () => this.zoomBy(-1), 0: () => this.fit(),
    };
    const fn = actions[e.key] || actions[k];
    if (fn) { e.preventDefault(); fn(); }
  }

  // -------------------------------------------------------------------------

  flashSaved() {
    if (!this.savedLabel) return;
    this.savedLabel.textContent = 'Saved';
    pulse(this.savedLabel);
    clearTimeout(this.savedTimer);
    this.savedTimer = setTimeout(() => { this.savedLabel.textContent = ''; }, 1500);
  }

  /** Called when the tab shows again: other tools may have changed the images or conf.lua. */
  focus() {
    this.el.focus({ preventScroll: true });
    if (this.broken || !this.view) return;
    const stageChanged = this.readStage();
    this.refreshImages();
    this.renderObjects();
    this.renderProps();
    this.syncMeta();
    if (stageChanged && !this.userView) this.fit(false);
    else this.render();
  }

  dispose() {
    this.disposed = true;
    this.ro?.disconnect();
    this.themeObserver?.disconnect();
    clearTimeout(this.savedTimer);
    for (const e of this.images.values()) e.bitmap?.close?.();
    this.images.clear();
    this.el.removeEventListener('keydown', this.onKeyDown);
    this.el.removeEventListener('keyup', this.onKeyUp);
    this.el.remove();
  }
}
