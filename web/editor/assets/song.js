// The .song model of Cupid's music editor: a lite step sequencer.
//
//   {
//     "format": "cupid.song", "version": 1,
//     "bpm": 120, "stepsPerBeat": 4, "steps": 16, "swing": 0, "loop": true,
//     "channels": [
//       { "name": "Lead", "volume": 0.8, "mute": false,
//         "instrument": { "type": "synth", "wave": "square", "volume": 0.4, "attack": 0.01, ... } },
//       { "name": "Drums", "instrument": { "type": "drums", "volume": 0.7 } },
//       { "name": "Coin", "instrument": { "type": "sfx", "sfx": "sfx/coin.sfx", "pitched": true } }
//     ],
//     "patterns": [ { "name": "A", "notes": [ { "channel": 0, "step": 0, "length": 2, "note": 72, "volume": 1 } ] } ],
//     "order": [0, 0, 1, 0]
//   }
//
// Up to 4 channels, each with its own instrument; a pattern holds the notes
// of every channel for `steps` steps; `order` plays patterns one after
// another. Drum notes use General MIDI numbers (36 kick, 38 snare, ...).
// The editor bakes the song to a WAV next to it (synth.js, renderSong).
// DOM-free.

import { WAVES, SYNTH_DEFAULTS } from './synth.js';

export const SONG_FORMAT = 'cupid.song';
export const SONG_VERSION = 1;
export const MAX_CHANNELS = 4;
export const MAX_PATTERNS = 26;
export const MAX_ORDER = 64;
export const LIMITS = { bpm: [30, 300], stepsPerBeat: [1, 8], steps: [4, 64], swing: [0, 0.75] };
export const INSTRUMENT_TYPES = ['synth', 'drums', 'sfx'];

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);
function num(v, fallback, lo = -Infinity, hi = Infinity) {
  const n = typeof v === 'string' && v.trim() === '' ? NaN : Number(v);
  return v !== null && v !== undefined && Number.isFinite(n) ? clamp(n, lo, hi) : fallback;
}
const int = (v, fallback, lo, hi) => Math.round(num(v, fallback, lo, hi));

export const SYNTH_PARAMS = [
  { key: 'volume', label: 'Volume', min: 0, max: 1, digits: 2, format: (v) => `${Math.round(v * 100)}%` },
  { key: 'attack', label: 'Attack', min: 0, max: 1, digits: 3, format: (v) => `${Math.round(v * 1000)} ms` },
  { key: 'decay', label: 'Decay', min: 0, max: 1, digits: 3, format: (v) => `${Math.round(v * 1000)} ms` },
  { key: 'sustain', label: 'Sustain', min: 0, max: 1, digits: 2, format: (v) => `${Math.round(v * 100)}%` },
  { key: 'release', label: 'Release', min: 0, max: 2, digits: 3, format: (v) => `${Math.round(v * 1000)} ms` },
  { key: 'duty', label: 'Duty', min: 0.05, max: 0.95, digits: 2, format: (v) => `${Math.round(v * 100)}%` },
  { key: 'vibratoDepth', label: 'Vibrato', min: 0, max: 2, digits: 2, format: (v) => (v ? `${v.toFixed(2)} st` : 'off') },
  { key: 'lowpass', label: 'Tone', min: 0, max: 1, digits: 2, format: (v) => (v >= 1 ? 'bright' : `${Math.round(v * 100)}%`) },
];

export function normalizeInstrument(src) {
  const ins = isObj(src) ? { ...src } : {};
  if (ins.type === 'drums') {
    return { ...ins, type: 'drums', volume: num(ins.volume, 0.7, 0, 1) };
  }
  if (ins.type === 'sfx') {
    return { ...ins, type: 'sfx', sfx: typeof ins.sfx === 'string' ? ins.sfx : '', pitched: !!ins.pitched, volume: num(ins.volume, 1, 0, 1) };
  }
  const out = { ...ins, type: 'synth', wave: WAVES.includes(ins.wave) ? ins.wave : SYNTH_DEFAULTS.wave };
  for (const p of SYNTH_PARAMS) out[p.key] = num(ins[p.key], SYNTH_DEFAULTS[p.key], p.min, p.max);
  out.vibratoSpeed = num(ins.vibratoSpeed, SYNTH_DEFAULTS.vibratoSpeed, 0, 20);
  return out;
}

export function normalizeNote(src, steps = 64) {
  const n = isObj(src) ? src : {};
  return {
    channel: int(n.channel, 0, 0, 63),
    step: int(n.step, 0, 0, Math.max(0, steps - 1)),
    length: num(n.length, 1, 0.25, 64),
    note: int(n.note, 60, 0, 127),
    volume: num(n.volume, 1, 0, 1),
  };
}

/** A decoded .song with defaults and limits applied (unknown top-level fields kept). */
export function normalizeSong(data) {
  const s = isObj(data) ? { ...data } : {};
  const out = { ...s };
  out.format = SONG_FORMAT;
  out.version = Number.isInteger(s.version) ? s.version : SONG_VERSION;
  out.bpm = num(s.bpm, 120, ...LIMITS.bpm);
  out.stepsPerBeat = int(s.stepsPerBeat, 4, ...LIMITS.stepsPerBeat);
  out.steps = int(s.steps ?? s.patternLength, 16, ...LIMITS.steps);
  out.swing = num(s.swing, 0, ...LIMITS.swing);
  out.loop = s.loop === undefined ? true : !!s.loop;
  out.channels = (Array.isArray(s.channels) ? s.channels : []).slice(0, MAX_CHANNELS).map((c, i) => {
    const ch = isObj(c) ? c : {};
    return {
      name: typeof ch.name === 'string' && ch.name.trim() ? ch.name.slice(0, 24) : `Channel ${i + 1}`,
      volume: num(ch.volume, 0.8, 0, 1),
      mute: !!ch.mute,
      instrument: normalizeInstrument(ch.instrument),
    };
  });
  if (!out.channels.length) out.channels.push({ name: 'Lead', volume: 0.8, mute: false, instrument: normalizeInstrument({}) });
  out.patterns = (Array.isArray(s.patterns) ? s.patterns : []).slice(0, MAX_PATTERNS).map((p, i) => {
    const pat = isObj(p) ? p : {};
    return {
      name: typeof pat.name === 'string' && pat.name ? pat.name.slice(0, 12) : patternLetter(i),
      notes: (Array.isArray(pat.notes) ? pat.notes : [])
        .map((n) => normalizeNote(n, out.steps))
        .filter((n) => n.channel < out.channels.length),
    };
  });
  if (!out.patterns.length) out.patterns.push({ name: 'A', notes: [] });
  out.order = (Array.isArray(s.order) ? s.order : [0]).slice(0, MAX_ORDER).map((v) => int(v, 0, 0, out.patterns.length - 1));
  if (!out.order.length) out.order.push(0);
  delete out.patternLength;
  const keys = ['format', 'version', 'bpm', 'stepsPerBeat', 'steps', 'swing', 'loop', 'channels', 'patterns', 'order'];
  const ordered = {};
  for (const k of keys) ordered[k] = out[k];
  for (const [k, v] of Object.entries(out)) if (!(k in ordered)) ordered[k] = v;
  return ordered;
}

export function patternLetter(i) {
  return String.fromCharCode(65 + (i % 26));
}

export function parseSong(text) {
  const data = typeof text === 'string' && text.trim() ? JSON.parse(text) : {};
  if (!isObj(data)) throw new Error('A .song file must contain a JSON object.');
  return normalizeSong(data);
}

/** Indented JSON with each note on one line, so files stay short and diff well. */
export function songText(song) {
  const lines = ['{'];
  const entries = Object.entries(song);
  entries.forEach(([k, v], i) => {
    const comma = i < entries.length - 1 ? ',' : '';
    if (k === 'channels') {
      lines.push(`  "channels": [`);
      v.forEach((c, ci) => lines.push(`    ${JSON.stringify(c)}${ci < v.length - 1 ? ',' : ''}`));
      lines.push(`  ]${comma}`);
    } else if (k === 'patterns') {
      lines.push(`  "patterns": [`);
      v.forEach((p, pi) => {
        const { notes, ...rest } = p;
        const head = JSON.stringify(rest).slice(0, -1);
        if (!notes.length) lines.push(`    ${head}, "notes": [] }${pi < v.length - 1 ? ',' : ''}`);
        else {
          lines.push(`    ${head}, "notes": [`);
          notes.forEach((n, ni) => lines.push(`      ${JSON.stringify(n)}${ni < notes.length - 1 ? ',' : ''}`));
          lines.push(`    ] }${pi < v.length - 1 ? ',' : ''}`);
        }
      });
      lines.push(`  ]${comma}`);
    } else {
      lines.push(`  ${JSON.stringify(k)}: ${JSON.stringify(v)}${comma}`);
    }
  });
  lines.push('}');
  return `${lines.join('\n')}\n`;
}

export const CHANNEL_PRESETS = {
  lead: { type: 'synth', wave: 'square', volume: 0.35, attack: 0.005, decay: 0.12, sustain: 0.55, release: 0.08, duty: 0.5, vibratoDepth: 0.15, vibratoSpeed: 6, lowpass: 1 },
  bass: { type: 'synth', wave: 'triangle', volume: 0.6, attack: 0.004, decay: 0.08, sustain: 0.8, release: 0.05, duty: 0.5, vibratoDepth: 0, vibratoSpeed: 5, lowpass: 1 },
  drums: { type: 'drums', volume: 0.7 },
  pad: { type: 'synth', wave: 'sawtooth', volume: 0.16, attack: 0.08, decay: 0.3, sustain: 0.7, release: 0.35, duty: 0.5, vibratoDepth: 0.08, vibratoSpeed: 5, lowpass: 0.45 },
};

/** The song a new file starts with: four channels and a two-bar loop that plays right away. */
export function defaultSong() {
  const A = [], B = [];
  const add = (list, channel, step, length, note, volume = 1) => list.push({ channel, step, length, note, volume });
  // Lead
  [[0, 2, 72], [2, 2, 76], [4, 2, 79], [6, 2, 76], [8, 3, 84], [11, 1, 79], [12, 4, 76]].forEach(([s, l, n]) => add(A, 0, s, l, n, 0.9));
  [[0, 2, 77], [2, 2, 81], [4, 2, 84], [6, 2, 81], [8, 2, 83], [10, 2, 79], [12, 4, 74]].forEach(([s, l, n]) => add(B, 0, s, l, n, 0.9));
  // Bass
  const bass = (list, r1, r2) => {
    add(list, 1, 0, 3, r1); add(list, 1, 4, 2, r1 + 12, 0.8); add(list, 1, 6, 2, r1, 0.8);
    add(list, 1, 8, 3, r2); add(list, 1, 12, 2, r2 + 12, 0.8); add(list, 1, 14, 2, r2, 0.8);
  };
  bass(A, 48, 45);
  bass(B, 41, 43);
  // Drums
  for (const list of [A, B]) {
    add(list, 2, 0, 1, 36); add(list, 2, 8, 1, 36);
    add(list, 2, 4, 1, 38); add(list, 2, 12, 1, 38);
    for (let s = 2; s < 16; s += 4) add(list, 2, s, 1, 42, 0.6);
  }
  add(B, 2, 10, 1, 36, 0.8);
  add(B, 2, 15, 1, 39, 0.7);
  // Pad
  const chord = (list, step, notes) => notes.forEach((n) => add(list, 3, step, 8, n, 0.8));
  chord(A, 0, [60, 64, 67]); chord(A, 8, [57, 60, 64]);
  chord(B, 0, [53, 57, 60]); chord(B, 8, [55, 59, 62]);
  const sort = (l) => l.sort((a, b) => a.step - b.step || a.channel - b.channel || a.note - b.note);

  return normalizeSong({
    bpm: 120, stepsPerBeat: 4, steps: 16, swing: 0, loop: true,
    channels: [
      { name: 'Lead', volume: 0.8, instrument: CHANNEL_PRESETS.lead },
      { name: 'Bass', volume: 0.8, instrument: CHANNEL_PRESETS.bass },
      { name: 'Drums', volume: 0.8, instrument: CHANNEL_PRESETS.drums },
      { name: 'Pad', volume: 0.7, instrument: CHANNEL_PRESETS.pad },
    ],
    patterns: [{ name: 'A', notes: sort(A) }, { name: 'B', notes: sort(B) }],
    order: [0, 1],
  });
}
