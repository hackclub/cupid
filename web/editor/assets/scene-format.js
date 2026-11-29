// Scene files (.scene) for the scene editor, and the parts of the editor
// that don't need the DOM (so the tests run them in Node).
//
// A scene is JSON. cupid.lua reads it with cupid.scene.go("name"):
//
//   {
//     "cupid": "scene",
//     "version": 1,
//     "background": "#41a6f6",
//     "objects": [
//       { "name": "player", "image": "sprites/hero.png", "x": 120, "y": 386, "scale": 3, "rotation": 0, "flipX": false, "flipY": false, "animate": true, "script": "scripts/player.lua" }
//     ]
//   }
//
// - Objects draw in order: the first one is at the back, the last one at the
//   front.
// - x and y are the middle of the sprite, in pixels from the top left of the
//   game window. rotation is in degrees, clockwise.
// - script is "" when the object has no script.
// - Each name is unique in its scene, so a script can find an object with
//   cupid.scene.get("player").
// - Keys that the editor doesn't know (on the scene or on an object) are
//   kept as they are, and cupid.lua copies an object's extra keys onto it.
//
// The stage size isn't in the file: it's the game window's size from
// conf.lua (stageSize below).

export const SCENE_VERSION = 1;
export const DEFAULT_BACKGROUND = '#1a1c2c';
export const DEFAULT_STAGE = { width: 800, height: 600 };

// The keys of an object, in the order that the file lists them.
const OBJECT_KEYS = ['name', 'image', 'x', 'y', 'scale', 'rotation', 'flipX', 'flipY', 'animate', 'script'];
const SCENE_KEYS = ['cupid', 'version', 'background', 'objects'];

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const num = (v, fallback) => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);
const round = (v, places) => {
  const f = 10 ** places;
  const r = Math.round(v * f) / f;
  return Object.is(r, -0) ? 0 : r;
};

/** "#abc", "#aabbcc" or "#aabbccdd" -> "#aabbcc" (lowercase); anything else -> fallback. */
export function normalizeColor(value, fallback = DEFAULT_BACKGROUND) {
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.exec(String(value ?? '').trim());
  if (!m) return fallback;
  let hex = m[1].toLowerCase();
  if (hex.length === 3) hex = hex.split('').map((c) => c + c).join('');
  return `#${hex.slice(0, 6)}`;
}

/** A new, empty scene. */
export function defaultScene() {
  return { cupid: 'scene', version: SCENE_VERSION, background: DEFAULT_BACKGROUND, objects: [] };
}

/** "sprites/Big Boss.png" -> "bigBoss": a short object name from an image path. */
export function nameFromImage(path) {
  const base = String(path || '').split('/').pop().replace(/\.[^.]+$/, '');
  const words = base.split(/[^A-Za-z0-9]+/).filter(Boolean);
  const name = words.map((w, i) => (i ? w[0].toUpperCase() + w.slice(1) : w[0].toLowerCase() + w.slice(1))).join('');
  return name || 'object';
}

/**
 * A name that no other object has: base itself if it's free, otherwise
 * base with a number ("heart" -> "heart2", "heart2" -> "heart3").
 * taken: a Set (or array) of names.
 */
export function uniqueName(base, taken) {
  const set = taken instanceof Set ? taken : new Set(taken);
  const clean = String(base || '').trim() || 'object';
  if (!set.has(clean)) return clean;
  const stem = clean.replace(/\d+$/, '') || clean;
  for (let i = 2; ; i++) if (!set.has(`${stem}${i}`)) return `${stem}${i}`;
}

/** One object with every key present and valid; extra keys are kept after the known ones. */
export function normalizeObject(raw, taken = new Set()) {
  const o = isObj(raw) ? raw : {};
  const image = typeof o.image === 'string' ? o.image : '';
  const out = {
    name: uniqueName(typeof o.name === 'string' && o.name.trim() ? o.name.trim() : nameFromImage(image), taken),
    image,
    x: round(num(o.x, 0), 2),
    y: round(num(o.y, 0), 2),
    scale: round(num(o.scale, 1), 3) || 1,
    rotation: round(num(o.rotation, 0), 2),
    flipX: o.flipX === true,
    flipY: o.flipY === true,
    animate: o.animate !== false,
    script: typeof o.script === 'string' ? o.script : '',
  };
  for (const [k, v] of Object.entries(o)) if (!OBJECT_KEYS.includes(k) && v !== undefined) out[k] = v;
  if (taken instanceof Set) taken.add(out.name);
  return out;
}

/** A scene with every key present and valid. Names become unique. */
export function normalizeScene(raw) {
  const s = isObj(raw) ? raw : {};
  const taken = new Set();
  const out = {
    cupid: 'scene',
    version: SCENE_VERSION,
    background: normalizeColor(s.background),
    objects: (Array.isArray(s.objects) ? s.objects : []).filter(isObj).map((o) => normalizeObject(o, taken)),
  };
  for (const [k, v] of Object.entries(s)) if (!SCENE_KEYS.includes(k) && v !== undefined) out[k] = v;
  return out;
}

/** Reads a .scene file. An empty file is an empty scene; text that isn't JSON throws. */
export function parseScene(text) {
  const src = String(text ?? '').replace(/^﻿/, '');
  if (!src.trim()) return defaultScene();
  let raw;
  try {
    raw = JSON.parse(src);
  } catch (e) {
    throw new Error(`This scene file isn't valid JSON (${e.message}). Fix it in a text editor, or undo your last change to it.`);
  }
  if (!isObj(raw)) throw new Error('This scene file should hold one JSON object, like the files that the scene editor makes.');
  return normalizeScene(raw);
}

/**
 * The text of a .scene file: one object per line, keys in a fixed order, so
 * that a change to one object changes one line on GitHub.
 */
export function sceneText(scene) {
  const s = normalizeScene(scene);
  const head = Object.entries(s).filter(([k]) => k !== 'objects').map(([k, v]) => `  ${JSON.stringify(k)}: ${JSON.stringify(v)}`);
  const objects = s.objects.map((o) => `    { ${Object.entries(o).map(([k, v]) => `${JSON.stringify(k)}: ${JSON.stringify(v)}`).join(', ')} }`);
  const list = objects.length ? `[\n${objects.join(',\n')}\n  ]` : '[]';
  return `{\n${[...head, `  "objects": ${list}`].join(',\n')}\n}\n`;
}

/**
 * The game window's size from conf.lua's text: t.window.width and
 * t.window.height, or 800 × 600 (LÖVE's default) when it doesn't say.
 */
export function stageSize(confText) {
  const code = String(confText || '').split('\n').map((line) => line.replace(/--.*$/, '')).join('\n');
  const read = (key) => {
    const m = new RegExp(`\\.window\\.${key}\\s*=\\s*(\\d+(?:\\.\\d+)?)`).exec(code)
      || new RegExp(`\\bwindow\\s*=\\s*\\{[^}]*\\b${key}\\s*=\\s*(\\d+(?:\\.\\d+)?)`).exec(code);
    const v = m ? Math.round(Number(m[1])) : NaN;
    return v >= 16 && v <= 8192 ? v : DEFAULT_STAGE[key];
  };
  return { width: read('width'), height: read('height') };
}

// ---------------------------------------------------------------------------
// Scripts

/** "Big Boss" -> "scripts/Big-Boss.lua": where "Add script" puts an object's script. */
export function scriptPathFor(name) {
  const slug = String(name || '').trim().replace(/[^\w-]+/g, '-').replace(/^-+|-+$/g, '') || 'object';
  return `scripts/${slug}.lua`;
}

const LUA_RESERVED = new Set(['and', 'break', 'do', 'else', 'elseif', 'end', 'false', 'for', 'function', 'goto', 'if', 'in', 'local', 'nil', 'not', 'or', 'repeat', 'return', 'then', 'true', 'until', 'while', 'self', 'cupid']);

/** "big boss" -> "bigBoss": a Lua variable name for an object's script table. */
export function luaIdent(name) {
  const words = String(name || '').split(/[^A-Za-z0-9]+/).filter(Boolean);
  let id = words.map((w, i) => (i ? w[0].toUpperCase() + w.slice(1) : w)).join('');
  if (!id || /^[0-9]/.test(id)) id = `object${id ? `_${id}` : ''}`;
  return LUA_RESERVED.has(id) ? `${id}_` : id;
}

/** The Lua file that "Add script" makes for an object. */
export function scriptTemplate(name, scenePath = 'the scene') {
  const id = luaIdent(name);
  return `-- The script for "${String(name).replace(/[\r\n]/g, ' ')}" in ${scenePath}.
--
-- self is the object. Change self.x and self.y to move it. You can also
-- change self.scale, self.rotation (in degrees), self.flipX, self.flipY,
-- self.alpha (0 to 1), self.visible and self.animate.

local cupid = require("cupid")

local ${id} = {}

-- Runs once, when the scene starts.
function ${id}.load(self)
end

-- Runs every frame. dt is the time since the last frame, in seconds.
function ${id}.update(self, dt)
  -- For example, this line moves the object with the arrow keys:
  -- self.x = self.x + cupid.input.axis("left", "right") * 200 * dt
end

-- Runs when you click on this object.
function ${id}.clicked(self, x, y, button)
end

-- Runs when a key is pressed.
function ${id}.keypressed(self, key)
end

-- To draw more on top of the sprite, add a draw function:
-- function ${id}.draw(self) ... end

return ${id}
`;
}

// ---------------------------------------------------------------------------
// Geometry (stage pixels). size: {width, height} of one frame of the sprite.

/** The four corners of an object on the stage, clockwise from the top left. */
export function objectCorners(o, size) {
  const hw = (size.width * Math.abs(o.scale)) / 2, hh = (size.height * Math.abs(o.scale)) / 2;
  const r = (o.rotation * Math.PI) / 180;
  const c = Math.cos(r), s = Math.sin(r);
  return [[-hw, -hh], [hw, -hh], [hw, hh], [-hw, hh]].map(([x, y]) => [o.x + x * c - y * s, o.y + x * s + y * c]);
}

/** Whether a stage point is on the object (its rotated box). */
export function pointInObject(o, size, px, py) {
  const r = (-o.rotation * Math.PI) / 180;
  const dx = px - o.x, dy = py - o.y;
  const lx = dx * Math.cos(r) - dy * Math.sin(r);
  const ly = dx * Math.sin(r) + dy * Math.cos(r);
  return Math.abs(lx) <= (size.width * Math.abs(o.scale)) / 2 && Math.abs(ly) <= (size.height * Math.abs(o.scale)) / 2;
}

/** The front-most object at a stage point, or null. sizeOf(object) -> {width, height}. */
export function objectAt(scene, sizeOf, px, py) {
  for (let i = scene.objects.length - 1; i >= 0; i--) {
    const o = scene.objects[i];
    if (pointInObject(o, sizeOf(o), px, py)) return o;
  }
  return null;
}

/** Moves an object one step toward the front (+1) or the back (-1). Returns false at the end. */
export function moveInOrder(scene, object, dir) {
  const i = scene.objects.indexOf(object);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= scene.objects.length) return false;
  scene.objects.splice(i, 1);
  scene.objects.splice(j, 0, object);
  return true;
}
