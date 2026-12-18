// Small DOM helpers shared by the asset tools: an element builder,
// icons, the shared AudioContext, sliders with a value bubble, and "Copy Lua".

/** h('div', {class: 'x', onclick}, child, 'text', ...) */
export function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'style' && typeof v === 'object') {
      for (const [prop, val] of Object.entries(v)) {
        if (val == null) continue;
        if (prop.startsWith('--')) el.style.setProperty(prop, val);
        else el.style[prop] = val;
      }
    }
    else if (k === 'dataset') Object.assign(el.dataset, v);
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
    else if (k === 'html') el.innerHTML = v;
    else if (v === true) el.setAttribute(k, '');
    else el.setAttribute(k, v);
  }
  for (const c of children.flat()) {
    if (c == null || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

// Lucide-style icons (24×24, stroke currentColor).
const PATHS = {
  pencil: '<path d="M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z"/>',
  eraser: '<path d="m7 21-4.3-4.3c-1-1-1-2.5 0-3.4l9.6-9.6c1-1 2.5-1 3.4 0l5.6 5.6c1 1 1 2.5 0 3.4L13 21"/><path d="M22 21H7"/><path d="m5 11 9 9"/>',
  fill: '<path d="m19 11-8-8-8.6 8.6a2 2 0 0 0 0 2.8l5.2 5.2c.8.8 2 .8 2.8 0L19 11Z"/><path d="m5 2 5 5"/><path d="M2 13h15"/><path d="M22 20a2 2 0 1 1-4 0c0-1.6 1.7-2.4 2-4 .3 1.6 2 2.4 2 4Z"/>',
  line: '<path d="M5 19 19 5"/>',
  rect: '<rect width="16" height="16" x="4" y="4"/>',
  rectFill: '<rect width="16" height="16" x="4" y="4" fill="currentColor"/>',
  select: '<rect width="16" height="16" x="4" y="4" stroke-dasharray="4 3"/>',
  picker: '<path d="m2 22 1-1h3l9-9"/><path d="M3 21v-3l9-9"/><path d="m15 6 3.4-3.4a2.1 2.1 0 1 1 3 3L18 9l.4.4a2.1 2.1 0 1 1-3 3l-3.8-3.8a2.1 2.1 0 1 1 3-3l.4.4Z"/>',
  mirror: '<path d="M12 3v18"/><path d="m8 8-4 4 4 4"/><path d="m16 8 4 4-4 4"/>',
  mirrorY: '<path d="M3 12h18"/><path d="m8 8 4-4 4 4"/><path d="m8 16 4 4 4-4"/>',
  flipX: '<path d="M12 3v18"/><path d="M8 7 3 12l5 5Z"/><path d="m16 7 5 5-5 5Z" fill="currentColor"/>',
  flipY: '<path d="M3 12h18"/><path d="M7 8l5-5 5 5Z"/><path d="m7 16 5 5 5-5Z" fill="currentColor"/>',
  rotate: '<path d="M21 12a9 9 0 1 1-3-6.7L21 8"/><path d="M21 3v5h-5"/>',
  circle: '<circle cx="12" cy="12" r="8"/>',
  circleFill: '<circle cx="12" cy="12" r="8" fill="currentColor"/>',
  move: '<path d="M12 2v20M2 12h20"/><path d="m9 5 3-3 3 3M9 19l3 3 3-3M5 9l-3 3 3 3M19 9l3 3-3 3"/>',
  grid: '<rect width="18" height="18" x="3" y="3"/><path d="M3 9h18M3 15h18M9 3v18M15 3v18"/>',
  onion: '<circle cx="9" cy="12" r="6"/><circle cx="15" cy="12" r="6"/>',
  undo: '<path d="M9 14 4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/>',
  redo: '<path d="m15 14 5-5-5-5"/><path d="M20 9H9.5a5.5 5.5 0 0 0 0 11H13"/>',
  zoomIn: '<circle cx="11" cy="11" r="7"/><path d="m21 21-4.3-4.3M11 8v6M8 11h6"/>',
  zoomOut: '<circle cx="11" cy="11" r="7"/><path d="m21 21-4.3-4.3M8 11h6"/>',
  fit: '<path d="M8 3H3v5M21 8V3h-5M3 16v5h5M16 21h5v-5"/>',
  resize: '<path d="M21 3 9 15"/><path d="M12 3H3v18h18v-9"/><path d="M16 3h5v5"/>',
  plus: '<path d="M5 12h14M12 5v14"/>',
  copy: '<rect width="14" height="14" x="8" y="8"/><path d="M4 16V4h12"/>',
  trash: '<path d="M3 6h18M19 6v14H5V6M8 6V3h8v3"/>',
  left: '<path d="m15 18-6-6 6-6"/>',
  up: '<path d="m18 15-6-6-6 6"/>',
  down: '<path d="m6 9 6 6 6-6"/>',
  right: '<path d="m9 18 6-6-6-6"/>',
  play: '<polygon points="6 3 20 12 6 21 6 3" fill="currentColor"/>',
  stop: '<rect width="14" height="14" x="5" y="5" fill="currentColor"/>',
  swap: '<path d="M16 3h5v5"/><path d="M4 20 21 3"/><path d="M21 16v5h-5"/><path d="m15 15 6 6"/><path d="M4 4l5 5"/>',
  code: '<path d="m16 18 6-6-6-6"/><path d="m8 6-6 6 6 6"/>',
  dice: '<rect width="18" height="18" x="3" y="3"/><path d="M8 8h.01M16 8h.01M12 12h.01M8 16h.01M16 16h.01"/>',
  shuffle: '<path d="M2 18h1.4c1.3 0 2.5-.6 3.3-1.7l6.1-8.6c.7-1.1 2-1.7 3.3-1.7H22"/><path d="m18 2 4 4-4 4"/><path d="M2 6h1.9c1.5 0 2.9.9 3.6 2.2"/><path d="M22 18h-5.9c-1.3 0-2.6-.7-3.3-1.8l-.5-.8"/><path d="m18 14 4 4-4 4"/>',
  repeat: '<path d="m17 2 4 4-4 4"/><path d="M3 11v-1a4 4 0 0 1 4-4h14"/><path d="m7 22-4-4 4-4"/><path d="M21 13v1a4 4 0 0 1-4 4H3"/>',
  volume: '<path d="M11 5 6 9H2v6h4l5 4V5Z"/><path d="M15.5 8.5a5 5 0 0 1 0 7"/>',
  mute: '<path d="M11 5 6 9H2v6h4l5 4V5Z"/><path d="m22 9-6 6M16 9l6 6"/>',
  sliders: '<path d="M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3M1 14h6M9 8h6M17 16h6"/>',
  image: '<rect width="18" height="18" x="3" y="3"/><circle cx="9" cy="9" r="2"/><path d="m21 15-5-5L5 21"/>',
  wave: '<path d="M2 12h3l3-8 4 16 4-12 3 4h3"/>',
  music: '<path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/>',
  check: '<path d="M20 6 9 17l-5-5"/>',
  download: '<path d="M12 15V3"/><path d="m7 10 5 5 5-5"/><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/>',
  x: '<path d="M18 6 6 18M6 6l12 12"/>',
};

// Tiny pictures of each wave, for the wave pickers.
export const WAVE_PATHS = {
  square: '<path d="M2 16V8h5v8h5V8h5v8h5"/>',
  sawtooth: '<path d="M2 16 9 8v8l7-8v8l6-7"/>',
  triangle: '<path d="m2 12 5-5 5 10 5-10 5 5"/>',
  sine: '<path d="M2 12c2.5-7 5-7 7.5 0s5 7 7.5 0 3.5-5 5-2"/>',
  noise: '<path d="M2 12h2l1-5 2 9 1-6 2 4 1-8 2 10 1-5 2 3 1-6 2 7 1-3h1"/>',
};

export function svg(inner, size = 16) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="square" stroke-linejoin="miter" aria-hidden="true">${inner}</svg>`;
}

export function icon(name, size = 16) {
  return h('span', { class: 'at-icon', html: svg(PATHS[name] || '', size) });
}

export function waveIcon(wave, size = 18) {
  return h('span', { class: 'at-icon', html: svg(WAVE_PATHS[wave] || '', size) });
}

/** A button: icon + optional label, with a title and a click handler. */
export function button({ icon: name, label, title, onClick, cls = '', pressed }) {
  const b = h('button', {
    type: 'button', class: `at-btn ${cls}`, title: title || label || '', 'aria-label': title || label || '',
    'aria-pressed': pressed === undefined ? null : String(!!pressed),
  }, name ? icon(name) : null, label ? h('span', { class: 'at-btn-label' }, label) : null);
  if (onClick) b.addEventListener('click', onClick);
  return b;
}

/** Restart a one-shot CSS animation class on an element. */
export function pulse(el, cls = 'c-pop') {
  if (!el) return;
  el.classList.remove(cls);
  void el.offsetWidth; // restart
  el.classList.add(cls);
  el.addEventListener('animationend', () => el.classList.remove(cls), { once: true });
}

// ---------------------------------------------------------------------------
// Audio: one AudioContext for all tools, made on the first gesture.

let ctx = null;
export function audio() {
  if (!ctx) {
    const AC = globalThis.AudioContext || globalThis.webkitAudioContext;
    if (!AC) return null;
    ctx = new AC();
  }
  if (ctx.state === 'suspended') ctx.resume().catch(() => {});
  return ctx;
}

/**
 * Plays mono float samples. Returns {stop(), startedAt, ctx, source} or null
 * when the browser has no Web Audio. opts: {loop, offset (seconds), onEnded}.
 */
export function playSamples(samples, sampleRate, opts = {}) {
  const ac = audio();
  if (!ac || !samples?.length) return null;
  const buf = ac.createBuffer(1, samples.length, sampleRate);
  buf.copyToChannel(samples instanceof Float32Array ? samples : Float32Array.from(samples), 0);
  const src = ac.createBufferSource();
  src.buffer = buf;
  src.loop = !!opts.loop;
  const gain = ac.createGain();
  gain.gain.value = opts.volume ?? 1;
  src.connect(gain).connect(ac.destination);
  const offset = Math.max(0, Math.min(opts.offset || 0, buf.duration - 0.001));
  const startedAt = ac.currentTime - offset;
  src.start(0, offset);
  let stopped = false;
  src.onended = () => { if (!stopped) opts.onEnded?.(); };
  return {
    ctx: ac,
    source: src,
    startedAt,
    duration: buf.duration,
    stop() {
      if (stopped) return;
      stopped = true;
      try {
        gain.gain.setTargetAtTime(0, ac.currentTime, 0.01);
        src.stop(ac.currentTime + 0.05);
      } catch { /* already stopped */ }
    },
  };
}

// ---------------------------------------------------------------------------
// Sliders: a native range (keyboard and screen readers work) styled flat,
// with a value bubble that shows while dragging. Double-click resets.

/**
 * opts: {label, min=0, max=1, step, value, toPos(v)->0..1, fromPos(t)->v, format(v), onInput(v), onChange(v), reset, accent, help}
 * Returns {el, set(v), get()}.
 */
export function slider(opts) {
  const toPos = opts.toPos || ((v) => (v - opts.min) / (opts.max - opts.min));
  const fromPos = opts.fromPos || ((t) => opts.min + t * (opts.max - opts.min));
  const format = opts.format || ((v) => String(v));
  let value = opts.value;
  const input = h('input', {
    type: 'range', min: '0', max: '1000', step: '1', class: 'at-range',
    'aria-label': opts.label, title: opts.help || '',
  });
  const out = h('output', { class: 'at-slider-value' });
  const bubble = h('span', { class: 'at-bubble', 'aria-hidden': 'true' });
  const row = h('label', { class: 'at-slider', style: opts.accent ? { '--slider-accent': opts.accent } : null },
    h('span', { class: 'at-slider-top' }, h('span', { class: 'at-slider-label' }, opts.label), out),
    h('span', { class: 'at-slider-track' }, input, bubble));
  const paint = () => {
    const t = Math.max(0, Math.min(1, toPos(value)));
    input.value = String(Math.round(t * 1000));
    const text = format(value);
    out.textContent = text;
    bubble.textContent = text;
    row.style.setProperty('--t', String(t));
  };
  input.addEventListener('input', () => {
    value = fromPos(Number(input.value) / 1000);
    paint();
    opts.onInput?.(value);
  });
  input.addEventListener('change', () => opts.onChange?.(value));
  input.addEventListener('pointerdown', () => row.classList.add('dragging'));
  const up = () => row.classList.remove('dragging');
  input.addEventListener('pointerup', up);
  input.addEventListener('pointercancel', up);
  input.addEventListener('blur', up);
  // Keyboard changes show the bubble for a moment too.
  let keyTimer = 0;
  input.addEventListener('keydown', (e) => {
    if (!/^(Arrow|Page|Home|End)/.test(e.key)) return;
    row.classList.add('dragging');
    clearTimeout(keyTimer);
    keyTimer = setTimeout(up, 700);
  });
  input.addEventListener('dblclick', () => {
    if (opts.reset === undefined) return;
    value = opts.reset;
    paint();
    pulse(out);
    opts.onInput?.(value);
    opts.onChange?.(value);
  });
  paint();
  return {
    el: row,
    input,
    set(v) { value = v; paint(); },
    get: () => value,
  };
}

// ---------------------------------------------------------------------------
// Copy Lua: copies a snippet and says so on the button.

export async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const ta = h('textarea', { style: { position: 'fixed', left: '-9999px' } });
    ta.value = text;
    document.body.append(ta);
    ta.select();
    let ok = false;
    try { ok = document.execCommand('copy'); } catch { /* no */ }
    ta.remove();
    return ok;
  }
}

/** A "Copy Lua" button that calls snippet() on click and flashes "Copied!". */
export function copyLuaButton(snippet, host) {
  const label = h('span', { class: 'at-btn-label' }, 'Copy Lua');
  const b = h('button', { type: 'button', class: 'at-btn at-copy', title: 'Copy LÖVE code that loads this asset' }, icon('code'), label);
  let timer = 0;
  b.addEventListener('click', async () => {
    const ok = await copyText(snippet());
    clearTimeout(timer);
    b.classList.toggle('copied', ok);
    label.textContent = ok ? 'Copied!' : 'Copy failed';
    pulse(b);
    if (!ok) host?.toast?.("Couldn't copy the code. Your browser blocked access to the clipboard.", { type: 'error' });
    timer = setTimeout(() => { label.textContent = 'Copy Lua'; b.classList.remove('copied'); }, 1600);
  });
  return b;
}

/** "sprites/Hero Run.png" -> "heroRun": a Lua identifier from a file name. */
export function luaName(path, fallback = 'asset') {
  const base = String(path).split('/').pop().replace(/\.[^.]+$/, '');
  const words = base.split(/[^A-Za-z0-9]+/).filter(Boolean);
  let name = words.map((w, i) => (i ? w[0].toUpperCase() + w.slice(1) : w[0].toLowerCase() + w.slice(1))).join('');
  if (!name || /^[0-9]/.test(name)) name = `${fallback}${name ? `_${name}` : ''}`;
  const reserved = new Set(['and', 'break', 'do', 'else', 'elseif', 'end', 'false', 'for', 'function', 'goto', 'if', 'in', 'local', 'nil', 'not', 'or', 'repeat', 'return', 'then', 'true', 'until', 'while']);
  return reserved.has(name) ? `${name}_` : name;
}

/** True when a key event should be left alone by a tool's shortcuts (typing in a field, editor-wide keys). */
export function isEditorKey(e) {
  if (e.target?.closest?.('input, textarea, select, [contenteditable]')) return true;
  const mod = e.ctrlKey || e.metaKey;
  // Let the editor have saving, running, quick open, palette, settings, tab switching and F-keys.
  if (mod && /^[spokbwn,\\]$/i.test(e.key)) return true;
  if (/^F\d+$/.test(e.key)) return true;
  if (e.altKey && !mod) return true;
  return false;
}
