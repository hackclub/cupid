// The sound effect editor: generate a sound from a preset, shape it with
// sliders, hear it as you go. Saving writes the .sfx (its settings, JSON)
// and bakes a .wav next to it for LÖVE.

import { h, icon, waveIcon, button, pulse, slider, playSamples, copyLuaButton, luaName, isEditorKey } from './dom.js';
import {
  WAVES, PARAMS, GROUPS, PRESETS, PARAM, SFX_DEFAULTS, mutate, parseSfx, sfxText, toPosition, fromPosition, newSfxParams,
} from './sfx-params.js';
import { renderSfx, SFX_RATE } from './synth.js';
import { encodeWav, formatSeconds, formatBytes } from './wav.js';

const PRESET_COLORS = {
  pickup: 'yellow', laser: 'pink', explosion: 'orange', powerup: 'green', hit: 'red', jump: 'blue', blip: 'violet', random: 'teal',
};
const GROUP_TINTS = {
  oscillator: 'pink', envelope: 'yellow', pitch: 'blue', vibrato: 'violet', duty: 'orange', filters: 'green', effects: 'pink',
};

export const wavPathFor = (path) => path.replace(/\.sfx$/i, '.wav');

export class SfxEditor {
  constructor(host) {
    this.host = host;
    this.dirty = false;
    this.autoplay = true;
    this.history = [];
    this.future = [];
    this.disposed = false;
    this.extra = {};
    this.version = undefined;
    this.el = h('div', { class: 'asset-tool sfx-tool', tabindex: '0' });
    this.load();
  }

  load() {
    const text = this.host.read(this.host.path);
    try {
      if (typeof text === 'string' && text.trim()) {
        const parsed = parseSfx(text);
        this.params = parsed.params;
        this.extra = parsed.extra;
        this.version = parsed.version;
      } else {
        this.params = newSfxParams();
      }
    } catch (e) {
      this.el.replaceChildren(h('div', { class: 'at-empty' },
        h('strong', {}, "This .sfx file couldn't be read."),
        h('span', {}, String(e.message || e)),
        h('button', { type: 'button', class: 'at-btn at-primary', onclick: () => { this.params = newSfxParams(); this.build(); this.changed(); } }, 'Start a new sound in this file')));
      return;
    }
    this.build();
  }

  build() {
    this.metaLabel = h('span', { class: 'at-meta' });
    this.savedLabel = h('span', { class: 'at-saved', 'aria-live': 'polite' });
    this.autoBtn = button({ icon: 'repeat', label: 'Auto-play', title: 'Play the sound after each change', cls: 'at-toggle', pressed: this.autoplay,
      onClick: () => { this.autoplay = !this.autoplay; this.autoBtn.setAttribute('aria-pressed', String(this.autoplay)); pulse(this.autoBtn); } });
    this.undoBtn = button({ icon: 'undo', title: 'Undo (Ctrl+Z)', onClick: () => this.undo() });
    this.redoBtn = button({ icon: 'redo', title: 'Redo (Ctrl+Shift+Z)', onClick: () => this.redo() });
    const top = h('div', { class: 'at-bar' },
      h('span', { class: 'at-title' }, h('span', { class: 'at-tag' }, 'Sound effect'), this.metaLabel),
      h('span', { class: 'at-spacer' }),
      h('div', { class: 'at-group' }, this.undoBtn, this.redoBtn),
      this.autoBtn,
      copyLuaButton(() => this.luaSnippet(), this.host),
      this.savedLabel);

    // Presets
    const presets = h('aside', { class: 'sfx-presets' },
      h('div', { class: 'c-label' }, 'Generate'),
      ...PRESETS.map((p) => {
        const b = h('button', { type: 'button', class: `sfx-preset tint-${PRESET_COLORS[p.id] || 'pink'}`, title: `Make a new ${p.label.toLowerCase()} sound` },
          h('span', {}, p.label), icon('dice'));
        b.addEventListener('click', () => {
          this.set(p.make(Math.random), { play: true, commit: true });
          pulse(b);
        });
        return b;
      }),
      h('div', { class: 'c-label sfx-gap' }, 'Change'),
      (() => {
        const b = h('button', { type: 'button', class: 'sfx-preset tint-ink', title: 'Move the sliders a little, at random' }, h('span', {}, 'Mutate'), icon('shuffle'));
        b.addEventListener('click', () => { this.set(mutate(this.params), { play: true, commit: true }); pulse(b); });
        return b;
      })(),
      (() => {
        const b = h('button', { type: 'button', class: 'sfx-preset tint-plain', title: 'Go back to a plain tone' }, h('span', {}, 'Reset'), icon('undo'));
        b.addEventListener('click', () => { this.set({ ...SFX_DEFAULTS, wave: this.params.wave }, { play: true, commit: true }); pulse(b); });
        return b;
      })());

    // Stage: play, waves, waveform
    this.playBtn = h('button', { type: 'button', class: 'sfx-play', title: 'Play (Space)', 'aria-label': 'Play' }, icon('play', 28));
    this.playBtn.addEventListener('click', () => this.play());
    this.waveBtns = WAVES.map((w) => {
      const b = h('button', { type: 'button', class: 'at-btn sfx-wave', title: w[0].toUpperCase() + w.slice(1), 'aria-label': w, 'aria-pressed': 'false' }, waveIcon(w), h('span', {}, w === 'sawtooth' ? 'saw' : w));
      b.dataset.wave = w;
      b.addEventListener('click', () => { this.set({ ...this.params, wave: w }, { play: true, commit: true }); pulse(b); });
      return b;
    });
    this.waveCanvas = h('canvas', { class: 'sfx-wave-canvas', 'aria-label': 'Waveform' });
    this.waveBox = h('div', { class: 'sfx-wavebox' }, this.waveCanvas);
    this.waveBox.addEventListener('click', () => this.play());
    const stage = h('div', { class: 'sfx-stage' },
      this.playBtn,
      h('div', { class: 'sfx-stage-right' },
        h('div', { class: 'at-seg sfx-waves', role: 'group', 'aria-label': 'Wave' }, ...this.waveBtns),
        this.waveBox));

    // Sliders by group
    this.sliders = {};
    const groups = h('div', { class: 'sfx-groups' }, ...GROUPS.map((g) => {
      const params = PARAMS.filter((p) => p.group === g.id);
      return h('section', { class: `sfx-group tint-${GROUP_TINTS[g.id]}` },
        h('h3', { class: 'sfx-group-title' }, g.label),
        ...params.map((p) => {
          const s = slider({
            label: p.label, help: `${p.help}. Double-click to reset.`, value: this.params[p.key],
            toPos: (v) => toPosition(p, v), fromPos: (t) => fromPosition(p, t), format: p.format,
            reset: SFX_DEFAULTS[p.key],
            onInput: (v) => this.set({ ...this.params, [p.key]: v }, { play: false, commit: false, from: p.key }),
            onChange: () => { this.commit(); if (this.autoplay) this.play(); },
          });
          this.sliders[p.key] = s;
          return s.el;
        }));
    }));

    this.el.replaceChildren(top, h('div', { class: 'sfx-main' }, presets, h('div', { class: 'sfx-center' }, stage, groups)));
    this.onKeyDown = (e) => this.keydown(e);
    this.el.addEventListener('keydown', this.onKeyDown);
    this.ro = new ResizeObserver(() => this.drawWave());
    this.ro.observe(this.waveBox);
    this.themeObserver = new MutationObserver(() => this.drawWave());
    this.themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'data-contrast'] });
    this.committed = JSON.stringify(this.params);
    this.refresh();
  }

  /** Changes the params. opts: play (auto-play after), commit (an undo step), from (the slider being dragged). */
  set(params, { play = false, commit = false, from } = {}) {
    if (commit) this.commit();
    this.params = params;
    this.changed();
    this.refresh(from);
    if (commit) this.commit();
    if (play && this.autoplay) this.play();
    else if (!play && this.autoplay && !from) this.schedulePlay();
  }

  commit() {
    const now = JSON.stringify(this.params);
    if (now === this.committed) return;
    this.history.push(this.committed);
    if (this.history.length > 200) this.history.shift();
    this.future = [];
    this.committed = now;
    this.syncUndo();
  }

  undo() {
    this.commit();
    if (!this.history.length) return;
    this.future.push(this.committed);
    this.committed = this.history.pop();
    this.params = JSON.parse(this.committed);
    this.changed();
    this.refresh();
    pulse(this.undoBtn);
    if (this.autoplay) this.play();
  }

  redo() {
    if (!this.future.length) return;
    this.history.push(this.committed);
    this.committed = this.future.pop();
    this.params = JSON.parse(this.committed);
    this.changed();
    this.refresh();
    pulse(this.redoBtn);
    if (this.autoplay) this.play();
  }

  syncUndo() {
    if (!this.undoBtn) return;
    this.undoBtn.disabled = !this.history.length && JSON.stringify(this.params) === this.committed;
    this.redoBtn.disabled = !this.future.length;
  }

  schedulePlay() {
    clearTimeout(this.playTimer);
    this.playTimer = setTimeout(() => this.play(), 260);
  }

  changed() {
    this.samples = null;
    if (!this.dirty) {
      this.dirty = true;
      this.host.setDirty(true);
    }
  }

  render() {
    this.samples ??= renderSfx(this.params);
    return this.samples;
  }

  refresh(from) {
    for (const b of this.waveBtns) b.setAttribute('aria-pressed', String(b.dataset.wave === this.params.wave));
    for (const [key, s] of Object.entries(this.sliders)) if (key !== from) s.set(this.params[key]);
    // Duty only shapes square waves.
    const square = this.params.wave === 'square';
    for (const k of ['duty', 'dutySweep']) this.sliders[k]?.el.classList.toggle('at-muted', !square);
    const samples = this.render();
    const seconds = samples.length / SFX_RATE;
    this.metaLabel.textContent = `${formatSeconds(seconds)} · ${formatBytes(44 + samples.length * 2)} WAV`;
    this.syncUndo();
    this.drawWave();
  }

  drawWave(progress = -1) {
    const c = this.waveCanvas;
    if (!c || this.disposed) return;
    const r = this.waveBox.getBoundingClientRect();
    if (!r.width) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const W = Math.round(r.width), H = Math.round(r.height);
    if (c.width !== W * dpr || c.height !== H * dpr) {
      c.width = W * dpr; c.height = H * dpr;
      c.style.width = `${W}px`; c.style.height = `${H}px`;
    }
    const g = c.getContext('2d');
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    const cs = getComputedStyle(this.el);
    const fg = cs.getPropertyValue('--wave-color').trim() || '#ff8a1f';
    const dim = cs.getPropertyValue('--fg-subtle').trim() || '#888';
    const head = cs.getPropertyValue('--fg').trim() || '#111';
    g.clearRect(0, 0, W, H);
    const s = this.render();
    const mid = Math.round(H / 2);
    g.fillStyle = dim;
    g.globalAlpha = 0.35;
    g.fillRect(0, mid, W, 1);
    g.globalAlpha = 1;
    const cols = Math.max(1, Math.floor(W / 3));
    const per = s.length / cols;
    for (let x = 0; x < cols; x++) {
      let lo = 0, hi = 0;
      const a = Math.floor(x * per), b = Math.min(s.length, Math.floor((x + 1) * per) + 1);
      for (let i = a; i < b; i++) { const v = s[i]; if (v < lo) lo = v; if (v > hi) hi = v; }
      const top = Math.round(mid - hi * (H / 2 - 6));
      const bot = Math.round(mid - lo * (H / 2 - 6));
      g.fillStyle = progress >= 0 && x / cols <= progress ? head : fg;
      g.fillRect(x * 3, top, 2, Math.max(1, bot - top));
    }
    if (progress >= 0 && progress <= 1) {
      g.fillStyle = head;
      g.fillRect(Math.round(progress * W) - 1, 0, 2, H);
    }
  }

  play() {
    clearTimeout(this.playTimer);
    this.player?.stop();
    const samples = this.render();
    this.player = playSamples(samples, SFX_RATE, { onEnded: () => this.stopAnim() });
    if (!this.player) { this.host.toast("This browser doesn't support Web Audio, so sounds can't play here.", { type: 'error' }); return; }
    this.playBtn.classList.remove('playing');
    void this.playBtn.offsetWidth;
    this.playBtn.classList.add('playing');
    const p = this.player;
    cancelAnimationFrame(this.raf);
    const tick = () => {
      if (this.disposed || this.player !== p) return;
      const t = (p.ctx.currentTime - p.startedAt) / p.duration;
      if (t >= 1) { this.stopAnim(); return; }
      this.drawWave(t);
      this.raf = requestAnimationFrame(tick);
    };
    this.raf = requestAnimationFrame(tick);
  }

  stopAnim() {
    cancelAnimationFrame(this.raf);
    this.playBtn?.classList.remove('playing');
    this.drawWave();
  }

  async save() {
    const text = sfxText(this.params, this.extra, this.version);
    const wav = encodeWav(this.render(), SFX_RATE);
    await this.host.write(this.host.path, text);
    await this.host.write(wavPathFor(this.host.path), wav);
    this.dirty = false;
    this.host.setDirty(false);
    if (this.savedLabel) {
      this.savedLabel.textContent = `Saved, and updated ${wavPathFor(this.host.path).split('/').pop()}`;
      pulse(this.savedLabel);
      clearTimeout(this.savedTimer);
      this.savedTimer = setTimeout(() => { this.savedLabel.textContent = ''; }, 1800);
    }
  }

  keydown(e) {
    const range = e.target?.matches?.('input[type=range]');
    if (e.key === ' ' && (range || !isEditorKey(e))) { e.preventDefault(); this.play(); return; }
    if (isEditorKey(e) && !range) return;
    const mod = e.ctrlKey || e.metaKey;
    const k = e.key.toLowerCase();
    if (mod && k === 'z') { e.preventDefault(); if (e.shiftKey) this.redo(); else this.undo(); return; }
    if (mod && k === 'y') { e.preventDefault(); this.redo(); }
  }

  luaSnippet() {
    const wav = wavPathFor(this.host.path);
    const name = luaName(wav, 'sound');
    return [
      `-- The editor makes ${wav} again from ${this.host.path} whenever you save.`,
      `local ${name} = love.audio.newSource("${wav}", "static")`,
      '',
      '-- Play a copy of the sound, so that it can overlap with itself:',
      `${name}:clone():play()`,
      '',
    ].join('\n');
  }

  focus() { this.el.focus({ preventScroll: true }); }

  dispose() {
    this.disposed = true;
    clearTimeout(this.playTimer);
    cancelAnimationFrame(this.raf);
    this.player?.stop();
    this.ro?.disconnect();
    this.themeObserver?.disconnect();
    this.el.removeEventListener('keydown', this.onKeyDown);
    this.el.remove();
  }
}

