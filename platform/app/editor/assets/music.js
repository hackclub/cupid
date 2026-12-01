// The music editor: a lite step sequencer. Up to four channels, each with an
// instrument (a synth wave, the drum kit, or a sound effect from the
// project); patterns of steps; an arrangement that plays patterns in order.
// Saving writes the .song (JSON) and bakes a .wav next to it for LÖVE.

import { h, icon, waveIcon, button, pulse, slider, playSamples, copyLuaButton, luaName, isEditorKey } from './dom.js';
import {
  parseSong, songText, defaultSong, normalizeInstrument, patternLetter, SYNTH_PARAMS, CHANNEL_PRESETS,
  MAX_CHANNELS, MAX_PATTERNS, MAX_ORDER, LIMITS,
} from './song.js';
import { renderSong, renderPreview, renderSfx, songSeconds, DRUMS, WAVES, SONG_RATE } from './synth.js';
import { parseSfx } from './sfx-params.js';
import { encodeWav, formatSeconds, formatBytes } from './wav.js';

export const wavPathFor = (path) => path.replace(/\.song$/i, '.wav');

const CHANNEL_COLORS = ['pink', 'blue', 'yellow', 'green'];
const PATTERN_COLORS = ['pink', 'blue', 'yellow', 'green', 'violet', 'orange'];
const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const LOW = 36;   // C2
const HIGH = 83;  // B5
const noteName = (n) => `${NOTE_NAMES[n % 12]}${Math.floor(n / 12) - 1}`;
const isBlack = (n) => [1, 3, 6, 8, 10].includes(n % 12);
const MIN_CELL_W = 28;
const MAX_CELL_W = 64;
const NOTE_H = 18;
const DRUM_H = 34;

export class MusicEditor {
  constructor(host) {
    this.host = host;
    this.dirty = false;
    this.channel = 0;
    this.pattern = 0;
    this.mode = 'song';     // what Play plays: the whole song or the selected pattern
    this.player = null;
    this.history = [];
    this.future = [];
    this.sfxCache = new Map();
    this.disposed = false;
    this.el = h('div', { class: 'asset-tool music-tool', tabindex: '0' });
    const text = this.host.read(this.host.path);
    try {
      this.song = typeof text === 'string' && text.trim() ? parseSong(text) : defaultSong();
    } catch (e) {
      this.el.append(h('div', { class: 'at-empty' },
        h('strong', {}, "This .song file couldn't be read."), h('span', {}, String(e.message || e)),
        h('button', { type: 'button', class: 'at-btn at-primary', onclick: () => { this.song = defaultSong(); this.build(); this.changed(); } }, 'Start a new song in this file')));
      return;
    }
    this.build();
  }

  // -------------------------------------------------------------------------
  // UI

  build() {
    this.metaLabel = h('span', { class: 'at-meta' });
    this.savedLabel = h('span', { class: 'at-saved', 'aria-live': 'polite' });
    this.playBtn = h('button', { type: 'button', class: 'mu-play', title: 'Play / stop (Space)', 'aria-label': 'Play' }, icon('play', 18));
    this.playBtn.addEventListener('click', () => (this.player ? this.stop() : this.play()));
    this.modeBtns = ['song', 'pattern'].map((m) => {
      const b = h('button', { type: 'button', class: 'at-btn', 'aria-pressed': String(this.mode === m), title: m === 'song' ? 'Play the whole arrangement' : 'Loop the selected pattern' }, m === 'song' ? 'Song' : 'Pattern');
      b.addEventListener('click', () => {
        this.mode = m;
        for (const x of this.modeBtns) x.setAttribute('aria-pressed', String(x === b));
        pulse(b);
        if (this.player) this.play();
      });
      return b;
    });
    this.bpmInput = h('input', { type: 'number', class: 'at-num', min: String(LIMITS.bpm[0]), max: String(LIMITS.bpm[1]), step: '1', 'aria-label': 'Tempo (BPM)', title: 'Beats per minute' });
    this.bpmInput.addEventListener('change', () => {
      const v = Math.max(LIMITS.bpm[0], Math.min(LIMITS.bpm[1], Math.round(Number(this.bpmInput.value) || 120)));
      this.edit(() => { this.song.bpm = v; });
    });
    this.stepsBtns = [16, 32].map((n) => {
      const b = h('button', { type: 'button', class: 'at-btn', title: `${n} steps per pattern` }, String(n));
      b.addEventListener('click', () => this.setSteps(n));
      return b;
    });
    this.swing = slider({
      label: 'Swing', min: 0, max: LIMITS.swing[1], value: this.song.swing, reset: 0,
      format: (v) => (v ? `${Math.round(v * 100)}%` : 'off'),
      fromPos: (t) => Math.round(t * LIMITS.swing[1] * 100) / 100,
      onInput: (v) => { this.song.swing = v; this.changed(); },
      onChange: () => this.edit(() => {}),
    });
    this.swing.el.classList.add('mu-swing');
    this.loopBtn = button({ icon: 'repeat', label: 'Loop', title: 'Make the saved WAV file loop without a gap', cls: 'at-toggle', onClick: () => this.edit(() => { this.song.loop = !this.song.loop; }) });
    this.undoBtn = button({ icon: 'undo', title: 'Undo (Ctrl+Z)', onClick: () => this.undo() });
    this.redoBtn = button({ icon: 'redo', title: 'Redo (Ctrl+Shift+Z)', onClick: () => this.redo() });
    const top = h('div', { class: 'at-bar' },
      h('span', { class: 'at-title' }, h('span', { class: 'at-tag' }, 'Song'), this.metaLabel),
      h('span', { class: 'at-spacer' }),
      this.playBtn,
      h('div', { class: 'at-seg' }, ...this.modeBtns),
      h('label', { class: 'mu-field' }, h('span', { class: 'c-label' }, 'BPM'), this.bpmInput),
      h('div', { class: 'at-seg', role: 'group', 'aria-label': 'Steps per pattern' }, ...this.stepsBtns),
      this.swing.el,
      this.loopBtn,
      h('div', { class: 'at-group' }, this.undoBtn, this.redoBtn),
      copyLuaButton(() => this.luaSnippet(), this.host),
      this.savedLabel);

    this.channelsEl = h('div', { class: 'mu-channels', role: 'tablist', 'aria-label': 'Channels' });
    this.patternsEl = h('div', { class: 'mu-patterns' });
    this.orderEl = h('div', { class: 'mu-order', 'aria-label': 'Arrangement' });
    this.labelsEl = h('div', { class: 'mu-labels' });
    this.gridEl = h('div', { class: 'mu-grid' });
    this.notesEl = h('div', { class: 'mu-notes' });
    this.headEl = h('div', { class: 'mu-head', hidden: true });
    this.gridLayer = h('div', { class: 'mu-grid-layer' }, this.gridEl, this.notesEl, this.headEl);
    this.stepsHeader = h('div', { class: 'mu-steps' });
    this.scroller = h('div', { class: 'mu-scroll' },
      h('div', { class: 'mu-corner' }), this.stepsHeader, this.labelsEl, this.gridLayer);
    this.instEl = h('aside', { class: 'mu-inst' });

    const seqHeader = h('div', { class: 'mu-seq' },
      h('div', { class: 'mu-seq-row' }, h('span', { class: 'c-label' }, 'Patterns'), this.patternsEl),
      h('div', { class: 'mu-seq-row' }, h('span', { class: 'c-label' }, 'Song'), this.orderEl));

    this.el.replaceChildren(top, this.channelsEl, seqHeader,
      h('div', { class: 'mu-main' }, this.scroller, this.instEl));

    this.wireGrid();
    this.ro = new ResizeObserver(() => {
      const labelW = this.rowList?.[0]?.drum ? 84 : 56;
      if (this.cw && this.cellWidth(labelW) !== this.cw) this.renderGrid();
    });
    this.ro.observe(this.scroller);
    this.onKeyDown = (e) => this.keydown(e);
    this.el.addEventListener('keydown', this.onKeyDown);
    this.committed = JSON.stringify(this.song);
    this.renderAll();
    requestAnimationFrame(() => this.scrollToNotes());
  }

  renderAll() {
    this.renderTop();
    this.renderChannels();
    this.renderPatterns();
    this.renderOrder();
    this.renderGrid();
    this.renderInstrument();
  }

  renderTop() {
    const s = this.song;
    this.bpmInput.value = String(s.bpm);
    for (const b of this.stepsBtns) b.setAttribute('aria-pressed', String(Number(b.textContent) === s.steps));
    this.swing.set(s.swing);
    this.loopBtn.setAttribute('aria-pressed', String(s.loop));
    const seconds = songSeconds(s);
    const bytes = 44 + Math.round(seconds * SONG_RATE) * 2;
    this.metaLabel.textContent = `${formatSeconds(seconds)} · ${s.order.length} pattern${s.order.length === 1 ? '' : 's'} · ~${formatBytes(bytes)} WAV`;
    this.undoBtn.disabled = !this.history.length && JSON.stringify(this.song) === this.committed;
    this.redoBtn.disabled = !this.future.length;
  }

  /** Steps stretch to fill the panel (28 to 64 pixels each). */
  cellWidth(labelW) {
    const avail = (this.scroller.clientWidth || 600) - labelW - 2;
    return Math.max(MIN_CELL_W, Math.min(MAX_CELL_W, Math.floor(avail / this.song.steps)));
  }

  instrumentSummary(inst) {
    if (inst.type === 'drums') return 'Drum kit';
    if (inst.type === 'sfx') return inst.sfx ? inst.sfx.split('/').pop() : 'Sound effect';
    return inst.wave === 'sawtooth' ? 'Saw' : inst.wave[0].toUpperCase() + inst.wave.slice(1);
  }

  renderChannels() {
    const chips = this.song.channels.map((c, i) => {
      const mute = h('button', { type: 'button', class: 'mu-mute', title: c.mute ? 'Unmute' : 'Mute', 'aria-label': c.mute ? `Unmute ${c.name}` : `Mute ${c.name}`, 'aria-pressed': String(c.mute) }, icon(c.mute ? 'mute' : 'volume', 14));
      mute.addEventListener('click', (e) => {
        e.stopPropagation();
        this.edit(() => { c.mute = !c.mute; });
      });
      const chip = h('div', {
        class: `mu-chan ch-${CHANNEL_COLORS[i]} ${i === this.channel ? 'is-current' : ''} ${c.mute ? 'is-muted' : ''}`,
        role: 'tab', tabindex: '0', 'aria-selected': String(i === this.channel), title: `${c.name} (${i + 1})`,
      },
      h('span', { class: 'mu-chan-n' }, String(i + 1)),
      h('span', { class: 'mu-chan-text' }, h('strong', {}, c.name), h('span', {}, this.instrumentSummary(c.instrument))),
      mute);
      const select = () => this.selectChannel(i);
      chip.addEventListener('click', select);
      chip.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); select(); } });
      return chip;
    });
    if (this.song.channels.length < MAX_CHANNELS) {
      const add = h('button', { type: 'button', class: 'mu-chan-add', title: 'Add a channel' }, icon('plus'), h('span', {}, 'Channel'));
      add.addEventListener('click', () => this.addChannel());
      chips.push(add);
    }
    this.channelsEl.replaceChildren(...chips);
  }

  renderPatterns() {
    const chips = this.song.patterns.map((p, i) => {
      const b = h('button', {
        type: 'button', class: `mu-pat tint-${PATTERN_COLORS[i % PATTERN_COLORS.length]} ${i === this.pattern ? 'is-current' : ''}`,
        'aria-pressed': String(i === this.pattern), title: `Edit pattern ${p.name}`,
      }, p.name);
      b.addEventListener('click', () => this.selectPattern(i));
      return b;
    });
    const actions = h('div', { class: 'at-group' },
      button({ icon: 'plus', title: 'New empty pattern', onClick: () => this.addPattern(false) }),
      button({ icon: 'copy', title: 'Duplicate this pattern', onClick: () => this.addPattern(true) }),
      button({ icon: 'trash', title: 'Delete this pattern', onClick: () => this.deletePattern() }));
    this.patternsEl.replaceChildren(...chips, actions);
  }

  renderOrder(arrive) {
    const slots = this.song.order.map((pi, i) => {
      const p = this.song.patterns[pi];
      const b = h('button', {
        type: 'button', class: `mu-slot tint-${PATTERN_COLORS[pi % PATTERN_COLORS.length]} ${i === arrive ? 'sp-arrive' : ''}`,
        title: `This plays pattern ${p?.name}. Click to edit the pattern. Shift-click to put the selected pattern here. Right-click to remove it from the song.`,
      }, p?.name ?? '?');
      b.dataset.slot = String(i);
      b.addEventListener('click', (e) => {
        if (e.shiftKey) { this.edit(() => { this.song.order[i] = this.pattern; }); return; }
        this.selectPattern(pi);
      });
      b.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        if (this.song.order.length < 2) { pulse(b, 'c-nope'); return; }
        this.edit(() => { this.song.order.splice(i, 1); });
      });
      return b;
    });
    const add = button({ icon: 'plus', title: 'Add the selected pattern to the end of the song', cls: 'mu-slot-add', onClick: () => {
      if (this.song.order.length >= MAX_ORDER) { this.host.toast(`A song can play at most ${MAX_ORDER} patterns.`, { type: 'info' }); return; }
      this.edit(() => { this.song.order.push(this.pattern); }, { arriveSlot: this.song.order.length });
    } });
    this.orderEl.replaceChildren(...slots, add);
  }

  rows() {
    const inst = this.song.channels[this.channel]?.instrument;
    if (inst?.type === 'drums') return DRUMS.map((d) => ({ note: d.note, label: d.label, drum: true }));
    const rows = [];
    for (let n = HIGH; n >= LOW; n--) rows.push({ note: n, label: noteName(n), black: isBlack(n), c: n % 12 === 0 });
    return rows;
  }

  renderGrid() {
    const s = this.song;
    const rows = this.rows();
    this.rowList = rows;
    const steps = s.steps;
    const spb = s.stepsPerBeat;
    const drums = !!rows[0]?.drum;
    const labelW = drums ? 84 : 56;
    this.cw = this.cellWidth(labelW);
    this.ch = drums ? DRUM_H : NOTE_H;
    this.scroller.style.setProperty('--cw', `${this.cw}px`);
    this.scroller.style.setProperty('--chh', `${this.ch}px`);
    this.scroller.style.setProperty('--label-w', `${labelW}px`);
    const W = steps * this.cw, H = rows.length * this.ch;
    this.gridLayer.style.width = `${W}px`;
    this.gridLayer.style.height = `${H}px`;
    this.scroller.style.setProperty('--cols', String(steps));
    this.scroller.classList.toggle('is-drums', !!rows[0]?.drum);
    this.el.style.setProperty('--ch', `var(--${CHANNEL_COLORS[this.channel]})`);

    // Step numbers (beats bold)
    this.stepsHeader.style.width = `${W}px`;
    this.stepsHeader.replaceChildren(...Array.from({ length: steps }, (_, i) => h('span', { class: `mu-step-n ${i % spb === 0 ? 'beat' : ''}` }, i % spb === 0 ? String(i / spb + 1) : '·')));

    // Row labels: click to hear the note
    this.labelsEl.style.height = `${H}px`;
    this.labelsEl.replaceChildren(...rows.map((r) => {
      const b = h('button', { type: 'button', class: `mu-label ${r.black ? 'black' : ''} ${r.c ? 'c' : ''}`, tabindex: '-1', title: `Hear ${r.label}` }, r.label);
      b.addEventListener('pointerdown', (e) => { e.preventDefault(); this.preview(r.note); pulse(b); });
      return b;
    }));

    // Background cells: beat columns alternate, black-key rows are darker.
    const frag = document.createDocumentFragment();
    rows.forEach((r, ri) => {
      const row = h('div', { class: `mu-row ${r.black ? 'black' : ''} ${r.c ? 'c' : ''}` });
      for (let i = 0; i < steps; i++) row.append(h('span', { class: `mu-cell ${Math.floor(i / spb) % 2 ? 'odd' : ''}` }));
      row.style.top = `${ri * this.ch}px`;
      frag.append(row);
    });
    this.gridEl.replaceChildren(frag);
    this.renderNotes();
  }

  renderNotes(arrive) {
    const pat = this.song.patterns[this.pattern];
    const rowOf = new Map(this.rowList.map((r, i) => [r.note, i]));
    const drums = !!this.rowList[0]?.drum;
    const els = [];
    for (const n of pat.notes) {
      if (n.channel !== this.channel) continue;
      const ri = rowOf.get(n.note);
      if (ri === undefined) continue;
      const len = drums ? 1 : Math.min(n.length, this.song.steps - n.step);
      const el = h('div', {
        class: `mu-note ${n === arrive ? 'arrive' : ''}`,
        style: { left: `${n.step * this.cw}px`, top: `${ri * this.ch}px`, width: `${len * this.cw - 2}px`, opacity: String(0.45 + 0.55 * n.volume) },
      }, !drums ? h('span', { class: 'mu-note-grip' }) : null);
      el._note = n;
      els.push(el);
    }
    this.notesEl.replaceChildren(...els);
    this.noteEls = els;
  }

  renderInstrument() {
    const ch = this.song.channels[this.channel];
    if (!ch) return;
    const inst = ch.instrument;
    const color = CHANNEL_COLORS[this.channel];
    const name = h('input', { type: 'text', class: 'at-text', maxlength: '24', value: ch.name, 'aria-label': 'Channel name' });
    name.addEventListener('change', () => {
      const v = name.value.trim() || `Channel ${this.channel + 1}`;
      this.edit(() => { ch.name = v; });
    });
    const types = h('div', { class: 'at-seg mu-types' }, ...[['synth', 'Synth'], ['drums', 'Drums'], ['sfx', 'Sound']].map(([t, label]) => {
      const b = h('button', { type: 'button', class: 'at-btn', 'aria-pressed': String(inst.type === t) }, label);
      b.addEventListener('click', () => {
        if (inst.type === t) return;
        this.edit(() => {
          ch.instrument = normalizeInstrument(t === 'synth' ? CHANNEL_PRESETS.lead : t === 'drums' ? CHANNEL_PRESETS.drums : { type: 'sfx', sfx: this.sfxFiles()[0] || '', pitched: false });
        });
        this.renderGrid();
        this.scrollToNotes();
      });
      return b;
    }));

    const body = [];
    const sliderFor = (p, target, after) => slider({
      label: p.label, min: p.min, max: p.max, value: target[p.key], format: p.format,
      fromPos: (t) => Math.round((p.min + t * (p.max - p.min)) * 10 ** (p.digits ?? 2)) / 10 ** (p.digits ?? 2),
      onInput: (v) => { target[p.key] = v; this.changed(); this.renderTop(); },
      onChange: () => { this.edit(() => {}); after?.(); },
    }).el;

    if (inst.type === 'synth') {
      const waves = h('div', { class: 'at-seg mu-waves' }, ...WAVES.map((w) => {
        const b = h('button', { type: 'button', class: 'at-btn', title: w, 'aria-label': w, 'aria-pressed': String(inst.wave === w) }, waveIcon(w, 16));
        b.addEventListener('click', () => { this.edit(() => { inst.wave = w; }); this.preview(this.lastNote ?? 72); });
        return b;
      }));
      body.push(h('div', { class: 'c-label' }, 'Wave'), waves);
      for (const p of SYNTH_PARAMS) {
        if (p.key === 'duty' && inst.wave !== 'square') continue;
        body.push(sliderFor(p, inst, () => this.preview(this.lastNote ?? 72)));
      }
    } else if (inst.type === 'drums') {
      body.push(sliderFor({ key: 'volume', label: 'Kit volume', min: 0, max: 1, digits: 2, format: (v) => `${Math.round(v * 100)}%` }, inst),
        h('p', { class: 'mu-hint' }, 'Each row is one drum. Click the name of a row to hear its drum.'));
    } else {
      const files = this.sfxFiles();
      const pick = files.length
        ? h('select', { class: 'at-text', 'aria-label': '.sfx file to play' }, h('option', { value: '' }, 'Choose a .sfx file…'), ...files.map((f) => h('option', { value: f, selected: f === inst.sfx }, f)))
        : h('input', { type: 'text', class: 'at-text', value: inst.sfx, placeholder: 'sfx/coin.sfx', 'aria-label': '.sfx file to play' });
      pick.addEventListener('change', () => { this.edit(() => { inst.sfx = pick.value.trim(); }); this.preview(60); });
      const pitched = h('input', { type: 'checkbox', checked: inst.pitched });
      pitched.addEventListener('change', () => this.edit(() => { inst.pitched = pitched.checked; }));
      body.push(h('div', { class: 'c-label' }, 'Sound effect'), pick,
        h('label', { class: 'at-check' }, pitched, h('span', {}, 'Follow the note (at C4, the sound plays as it was made)')),
        sliderFor({ key: 'volume', label: 'Volume', min: 0, max: 1, digits: 2, format: (v) => `${Math.round(v * 100)}%` }, inst));
      if (!files.length && !this.host.list) body.push(h('p', { class: 'mu-hint' }, 'Type the path of a .sfx file in this project.'));
      else if (!files.length) body.push(h('p', { class: 'mu-hint' }, 'Make a sound effect first. Press + Sound effect at the top of the file panel.'));
    }

    const chanVol = sliderFor({ key: 'volume', label: 'Channel volume', min: 0, max: 1, digits: 2, format: (v) => `${Math.round(v * 100)}%` }, ch);
    const remove = this.song.channels.length > 1
      ? h('button', { type: 'button', class: 'at-btn at-danger', onclick: () => this.removeChannel() }, icon('trash'), h('span', {}, 'Remove channel'))
      : null;
    this.instEl.className = `mu-inst ch-${color}`;
    this.instEl.replaceChildren(
      h('div', { class: 'mu-inst-head' }, h('span', { class: 'mu-chan-n' }, String(this.channel + 1)), name),
      types, ...body, chanVol, remove);
  }

  sfxFiles() {
    try {
      return (this.host.list?.() || []).filter((p) => /\.sfx$/i.test(p)).sort();
    } catch { return []; }
  }

  scrollToNotes() {
    if (!this.rowList || this.rowList[0]?.drum) { this.scroller.scrollTop = 0; return; }
    const notes = this.song.patterns.flatMap((p) => p.notes).filter((n) => n.channel === this.channel).map((n) => n.note);
    const center = notes.length ? notes.reduce((a, b) => a + b, 0) / notes.length : 66;
    const row = HIGH - center;
    this.scroller.scrollTop = Math.max(0, row * NOTE_H - this.scroller.clientHeight / 2 + 40);
  }

  // -------------------------------------------------------------------------
  // Editing

  /** Runs fn as one undo step, then redraws. */
  edit(fn, { arriveSlot, keepGrid } = {}) {
    const before = JSON.stringify(this.song);
    if (before !== this.committed) { this.history.push(this.committed); this.committed = before; }
    fn();
    const after = JSON.stringify(this.song);
    if (after !== this.committed) {
      this.history.push(this.committed);
      if (this.history.length > 200) this.history.shift();
      this.future = [];
      this.committed = after;
      this.changed();
    }
    this.renderTop();
    this.renderChannels();
    this.renderPatterns();
    this.renderOrder(arriveSlot);
    if (!keepGrid) this.renderNotes();
    this.renderInstrument();
  }

  changed() {
    if (!this.dirty) {
      this.dirty = true;
      this.host.setDirty(true);
    }
    if (this.player) this.scheduleReplay();
  }

  undo() {
    const now = JSON.stringify(this.song);
    if (now !== this.committed) { this.history.push(this.committed); this.committed = now; }
    if (!this.history.length) return;
    this.future.push(this.committed);
    this.committed = this.history.pop();
    this.restore();
    pulse(this.undoBtn);
  }

  redo() {
    if (!this.future.length) return;
    this.history.push(this.committed);
    this.committed = this.future.pop();
    this.restore();
    pulse(this.redoBtn);
  }

  restore() {
    this.song = JSON.parse(this.committed);
    this.channel = Math.min(this.channel, this.song.channels.length - 1);
    this.pattern = Math.min(this.pattern, this.song.patterns.length - 1);
    this.changed();
    this.renderAll();
  }

  selectChannel(i) {
    if (i === this.channel) return;
    this.channel = i;
    this.renderChannels();
    this.renderGrid();
    this.renderInstrument();
    pulse(this.channelsEl.children[i]);
    this.scrollToNotes();
  }

  selectPattern(i) {
    if (i === this.pattern) return;
    this.pattern = i;
    this.renderPatterns();
    this.renderNotes();
    pulse(this.patternsEl.children[i]);
    if (this.player && this.mode === 'pattern') this.play();
  }

  addChannel() {
    if (this.song.channels.length >= MAX_CHANNELS) return;
    const presets = [CHANNEL_PRESETS.lead, CHANNEL_PRESETS.bass, CHANNEL_PRESETS.drums, CHANNEL_PRESETS.pad];
    const names = ['Lead', 'Bass', 'Drums', 'Pad'];
    const i = this.song.channels.length;
    this.edit(() => {
      this.song.channels.push({ name: names[i], volume: 0.8, mute: false, instrument: normalizeInstrument(presets[i]) });
    });
    this.selectChannel(i);
  }

  removeChannel() {
    const i = this.channel;
    this.edit(() => {
      this.song.channels.splice(i, 1);
      for (const p of this.song.patterns) {
        p.notes = p.notes.filter((n) => n.channel !== i);
        for (const n of p.notes) if (n.channel > i) n.channel--;
      }
      this.channel = Math.max(0, i - 1);
    });
    this.renderGrid();
  }

  addPattern(duplicate) {
    if (this.song.patterns.length >= MAX_PATTERNS) { this.host.toast(`A song can have at most ${MAX_PATTERNS} patterns.`, { type: 'info' }); return; }
    const i = this.song.patterns.length;
    this.edit(() => {
      const notes = duplicate ? structuredClone(this.song.patterns[this.pattern].notes) : [];
      this.song.patterns.push({ name: patternLetter(i), notes });
      this.pattern = i;
    });
    pulse(this.patternsEl.children[i], 'sp-arrive');
  }

  deletePattern() {
    if (this.song.patterns.length < 2) { this.host.toast('A song must have at least one pattern.', { type: 'info' }); pulse(this.patternsEl.children[0], 'c-nope'); return; }
    const del = this.pattern;
    this.edit(() => {
      this.song.patterns.splice(del, 1);
      this.song.order = this.song.order.filter((p) => p !== del).map((p) => (p > del ? p - 1 : p));
      if (!this.song.order.length) this.song.order.push(0);
      this.pattern = Math.max(0, del - 1);
    });
  }

  setSteps(n) {
    if (n === this.song.steps) return;
    const lost = n < this.song.steps && this.song.patterns.some((p) => p.notes.some((x) => x.step >= n));
    this.edit(() => {
      this.song.steps = n;
      for (const p of this.song.patterns) {
        p.notes = p.notes.filter((x) => x.step < n);
        for (const x of p.notes) x.length = Math.min(x.length, n - x.step);
      }
    });
    if (lost) this.host.toast(`Notes after step ${n} were removed. Press Undo to bring them back.`, { type: 'info' });
    this.renderGrid();
  }

  // -------------------------------------------------------------------------
  // Painting notes

  wireGrid() {
    const layer = this.gridLayer;
    layer.addEventListener('contextmenu', (e) => e.preventDefault());
    layer.addEventListener('pointerdown', (e) => this.gridDown(e));
    layer.addEventListener('pointermove', (e) => this.gridMove(e));
    layer.addEventListener('pointerup', (e) => this.gridUp(e));
    layer.addEventListener('pointercancel', (e) => this.gridUp(e));
    layer.addEventListener('pointerleave', () => { if (!this.drag) this.hoverCell(null); });
  }

  cellAt(e) {
    const r = this.gridLayer.getBoundingClientRect();
    const col = Math.floor((e.clientX - r.left) / this.cw);
    const row = Math.floor((e.clientY - r.top) / this.ch);
    if (col < 0 || col >= this.song.steps || row < 0 || row >= this.rowList.length) return null;
    return { step: col, row, note: this.rowList[row].note, x: e.clientX - r.left };
  }

  noteAt(cell) {
    const pat = this.song.patterns[this.pattern];
    const drums = this.rowList[0]?.drum;
    return pat.notes.find((n) => n.channel === this.channel && n.note === cell.note
      && cell.step >= n.step && cell.step < n.step + (drums ? 1 : Math.max(1, Math.ceil(n.length))));
  }

  hoverCell(cell) {
    if (!this.hoverEl) {
      this.hoverEl = h('div', { class: 'mu-hover' });
      this.gridLayer.append(this.hoverEl);
    }
    this.hoverEl.hidden = !cell;
    if (cell) {
      this.hoverEl.style.left = `${cell.step * this.cw}px`;
      this.hoverEl.style.top = `${cell.row * this.ch}px`;
    }
  }

  gridDown(e) {
    this.el.focus({ preventScroll: true });
    const cell = this.cellAt(e);
    if (!cell) return;
    this.gridLayer.setPointerCapture(e.pointerId);
    const pat = this.song.patterns[this.pattern];
    const drums = !!this.rowList[0]?.drum;
    if (e.button === 2) {
      this.drag = { erase: true };
      this.eraseAt(cell);
      return;
    }
    if (e.button !== 0) return;
    const hit = this.noteAt(cell);
    if (hit) {
      const right = (hit.step + Math.max(1, Math.ceil(hit.length))) * this.cw;
      if (!drums && right - cell.x < 8) this.drag = { resize: hit };
      else this.drag = { pending: hit, from: cell, moved: false };
      return;
    }
    const note = { channel: this.channel, step: cell.step, length: 1, note: cell.note, volume: 1 };
    pat.notes.push(note);
    this.lastNote = cell.note;
    this.preview(cell.note);
    this.drag = drums ? { paint: true, last: `${cell.step}:${cell.row}` } : { extend: note };
    this.changed();
    this.renderNotes(note);
  }

  gridMove(e) {
    const cell = this.cellAt(e);
    this.hoverCell(cell);
    const d = this.drag;
    if (!d || !cell) return;
    const pat = this.song.patterns[this.pattern];
    if (d.erase) { this.eraseAt(cell); return; }
    if (d.extend || d.resize) {
      const n = d.extend || d.resize;
      const len = Math.max(1, Math.min(this.song.steps - n.step, cell.step - n.step + 1));
      if (len !== n.length) { n.length = len; this.changed(); this.renderNotes(); }
      return;
    }
    if (d.paint) {
      const key = `${cell.step}:${cell.row}`;
      if (key === d.last) return;
      // Fill the steps skipped by a fast drag along the same row.
      const [lastStep, lastRow] = d.last.split(':').map(Number);
      const from = lastRow === cell.row ? Math.min(lastStep, cell.step) : cell.step;
      const to = lastRow === cell.row ? Math.max(lastStep, cell.step) : cell.step;
      d.last = key;
      let added = null;
      for (let step = from; step <= to; step++) {
        const c = { ...cell, step };
        if (this.noteAt(c)) continue;
        added = { channel: this.channel, step, length: 1, note: cell.note, volume: 1 };
        pat.notes.push(added);
      }
      if (added) {
        this.preview(cell.note);
        this.changed();
        this.renderNotes(added);
      }
      return;
    }
    if (d.pending) {
      const n = d.pending;
      const dStep = cell.step - d.from.step;
      const dRow = cell.row - d.from.row;
      if (!dStep && !dRow && !d.moved) return;
      d.moved = true;
      const step = Math.max(0, Math.min(this.song.steps - 1, n.step + dStep));
      const note = this.rowList[Math.max(0, Math.min(this.rowList.length - 1, (this.rowList.findIndex((r) => r.note === n.note)) + dRow))].note;
      if (step !== n.step || note !== n.note) {
        if (note !== n.note) this.preview(note);
        n.step = step;
        n.note = note;
        n.length = Math.min(n.length, this.song.steps - step);
        d.from = cell;
        this.changed();
        this.renderNotes(n);
      }
    }
  }

  gridUp(e) {
    const d = this.drag;
    this.drag = null;
    try { this.gridLayer.releasePointerCapture(e.pointerId); } catch { /* fine */ }
    if (!d) return;
    if (d.pending && !d.moved) {
      // A click on a note removes it.
      const pat = this.song.patterns[this.pattern];
      pat.notes = pat.notes.filter((n) => n !== d.pending);
      this.changed();
    }
    // Keep notes sorted so files diff well.
    this.song.patterns[this.pattern].notes.sort((a, b) => a.step - b.step || a.channel - b.channel || a.note - b.note);
    const after = JSON.stringify(this.song);
    if (after !== this.committed) {
      this.history.push(this.committed);
      if (this.history.length > 200) this.history.shift();
      this.future = [];
      this.committed = after;
    }
    this.renderNotes();
    this.renderTop();
  }

  eraseAt(cell) {
    const hit = this.noteAt(cell);
    if (!hit) return;
    const pat = this.song.patterns[this.pattern];
    pat.notes = pat.notes.filter((n) => n !== hit);
    this.changed();
    this.renderNotes();
  }

  // -------------------------------------------------------------------------
  // Sound

  readSfx = (path) => {
    if (!path) return undefined;
    const text = this.host.read(path);
    if (typeof text !== 'string') return undefined;
    const cached = this.sfxCache.get(path);
    if (cached && cached.text === text) return cached.params;
    try {
      const { params } = parseSfx(text);
      this.sfxCache.set(path, { text, params });
      return params;
    } catch { return undefined; }
  };

  preview(note) {
    const ch = this.song.channels[this.channel];
    if (!ch) return;
    let samples;
    if (ch.instrument.type === 'sfx') {
      const params = this.readSfx(ch.instrument.sfx);
      if (!params) return;
      samples = renderSfx(params, ch.instrument.pitched ? note - 60 : 0, SONG_RATE);
    } else {
      samples = renderPreview(ch.instrument, note, { readSfx: this.readSfx });
    }
    this.previewPlayer?.stop();
    this.previewPlayer = playSamples(samples, SONG_RATE, { volume: ch.volume });
  }

  render() {
    return renderSong(this.song, { readSfx: this.readSfx, patternOnly: this.mode === 'pattern' ? this.pattern : null });
  }

  play(offset = 0) {
    this.player?.stop();
    const { samples, stepSamples } = this.render();
    const loop = this.mode === 'pattern' || this.song.loop;
    this.player = playSamples(samples, SONG_RATE, { loop, offset, onEnded: () => this.stop() });
    if (!this.player) { this.host.toast("This browser doesn't support Web Audio, so songs can't play here.", { type: 'error' }); return; }
    this.stepSeconds = stepSamples / SONG_RATE;
    this.playBtn.replaceChildren(icon('stop', 18));
    this.playBtn.classList.add('playing');
    this.playBtn.setAttribute('aria-label', 'Stop');
    this.headEl.hidden = false;
    this.lastStep = -1;
    cancelAnimationFrame(this.raf);
    const tick = () => {
      if (this.disposed || !this.player) return;
      const p = this.player;
      let t = p.ctx.currentTime - p.startedAt;
      if (loop) t %= p.duration;
      this.position = t;
      const abs = Math.floor(t / this.stepSeconds);
      if (abs !== this.lastStep) {
        this.lastStep = abs;
        this.showStep(abs);
      }
      this.raf = requestAnimationFrame(tick);
    };
    this.raf = requestAnimationFrame(tick);
  }

  showStep(abs) {
    const steps = this.song.steps;
    let step = abs;
    if (this.mode === 'song') {
      const slot = Math.floor(abs / steps);
      step = abs % steps;
      const pi = this.song.order[slot];
      for (const el of this.orderEl.querySelectorAll('.mu-slot')) el.classList.toggle('is-playing', Number(el.dataset.slot) === slot);
      // Follow the song: show the pattern that's playing, unless you're dragging a note.
      if (pi !== undefined && pi !== this.pattern && !this.drag) {
        this.pattern = pi;
        this.renderPatterns();
        this.renderNotes();
      }
    }
    if (step >= steps) return;
    this.headEl.style.transform = `translateX(${step * this.cw}px)`;
    for (const el of this.noteEls || []) {
      if (el._note.step === step) {
        el.classList.remove('hit');
        void el.offsetWidth;
        el.classList.add('hit');
      }
    }
    for (const el of this.stepsHeader.children) el.classList.remove('now');
    this.stepsHeader.children[step]?.classList.add('now');
  }

  scheduleReplay() {
    clearTimeout(this.replayTimer);
    this.replayTimer = setTimeout(() => { if (this.player) this.play(this.position || 0); }, 180);
  }

  stop() {
    clearTimeout(this.replayTimer);
    cancelAnimationFrame(this.raf);
    this.player?.stop();
    this.player = null;
    if (this.disposed) return;
    this.playBtn.replaceChildren(icon('play', 18));
    this.playBtn.classList.remove('playing');
    this.playBtn.setAttribute('aria-label', 'Play');
    this.headEl.hidden = true;
    for (const el of this.orderEl.querySelectorAll('.is-playing')) el.classList.remove('is-playing');
    for (const el of this.stepsHeader.children) el.classList.remove('now');
  }

  // -------------------------------------------------------------------------

  async save() {
    // Sort notes and bake the whole song (not just the pattern being looped).
    for (const p of this.song.patterns) p.notes.sort((a, b) => a.step - b.step || a.channel - b.channel || a.note - b.note);
    const { samples } = renderSong(this.song, { readSfx: this.readSfx });
    await this.host.write(this.host.path, songText(this.song));
    await this.host.write(wavPathFor(this.host.path), encodeWav(samples, SONG_RATE));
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
    if (e.key === ' ' && (!isEditorKey(e) || e.target?.matches?.('input[type=range]'))) {
      e.preventDefault();
      if (this.player) this.stop(); else this.play();
      return;
    }
    if (isEditorKey(e)) return;
    const mod = e.ctrlKey || e.metaKey;
    const k = e.key.toLowerCase();
    if (mod && k === 'z') { e.preventDefault(); if (e.shiftKey) this.redo(); else this.undo(); return; }
    if (mod && k === 'y') { e.preventDefault(); this.redo(); return; }
    if (mod) return;
    if (/^[1-4]$/.test(e.key) && Number(e.key) <= this.song.channels.length) { e.preventDefault(); this.selectChannel(Number(e.key) - 1); }
    if (e.key === '[' || e.key === ']') {
      e.preventDefault();
      const n = this.song.patterns.length;
      this.selectPattern((this.pattern + (e.key === ']' ? 1 : n - 1)) % n);
    }
  }

  luaSnippet() {
    const wav = wavPathFor(this.host.path);
    const name = luaName(wav, 'music');
    return [
      `-- The editor makes ${wav} again from ${this.host.path} whenever you save.`,
      `local ${name} = love.audio.newSource("${wav}", "stream")`,
      `${name}:setLooping(${this.song.loop ? 'true' : 'false'})`,
      `${name}:play()`,
      '',
    ].join('\n');
  }

  focus() { this.el.focus({ preventScroll: true }); }

  resize() {}

  dispose() {
    this.disposed = true;
    this.stop();
    this.ro?.disconnect();
    this.previewPlayer?.stop();
    this.el.removeEventListener('keydown', this.onKeyDown);
    this.el.remove();
  }
}
