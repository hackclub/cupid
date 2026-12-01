// The synthesizer behind the sound and music editors, in plain JavaScript.
//
// renderSfx is a port of Smitten's Synth.cpp (renderSfx), so a .sfx file
// sounds the same in both. renderSong renders Cupid's lite .song model
// (song.js): synth instruments (Synth.cpp's renderSynthNote), a small drum
// kit, and sound-effect instruments. Everything is deterministic: the same
// input renders the same samples, so baked WAVs only change when the source
// does.
//
// DOM-free, so the tests run it in Node.

export const SFX_RATE = 44100;
export const SONG_RATE = 22050;
export const WAVES = ['square', 'sawtooth', 'triangle', 'sine', 'noise'];

const PI = Math.PI;
const TWO_PI = 2 * PI;
const MAX_SFX_SECONDS = 60;
const MAX_SONG_SECONDS = 10 * 60;
const SOFT_CLIP_KNEE = 0.75;
const NOISE_STEPS_PER_PERIOD = 32;
const NOISE_SEED = 0x6d2b79f5;

const clamp = (x, lo, hi) => (x < lo ? lo : x > hi ? hi : x);
const finiteOr = (x, fallback) => (typeof x === 'number' && Number.isFinite(x) ? x : fallback);
const roundToInt = (x) => Math.floor(x + 0.5);

export function softClip(x) {
  const a = Math.abs(x);
  if (a <= SOFT_CLIP_KNEE) return x;
  const range = 1 - SOFT_CLIP_KNEE;
  const y = SOFT_CLIP_KNEE + range * Math.tanh((a - SOFT_CLIP_KNEE) / range);
  return x < 0 ? -y : y;
}

/** sin(2πp) for p in [0, 1). */
function sinCycle(p) {
  return Math.sin(TWO_PI * p);
}

function polyBlep(t, dt) {
  if (t < dt) { t /= dt; return t + t - t * t - 1; }
  if (t > 1 - dt) { t = (t - 1) / dt; return t * t + t + t + 1; }
  return 0;
}

/** xorshift32, uniform in [-1, 1). */
class Random {
  constructor(seed = NOISE_SEED) { this.state = seed >>> 0; }
  next() {
    let s = this.state;
    s ^= s << 13; s >>>= 0;
    s ^= s >>> 17;
    s ^= s << 5; s >>>= 0;
    this.state = s;
    return s / 2147483648 - 1;
  }
}

class Oscillator {
  constructor(wave) {
    this.wave = WAVES.indexOf(wave);
    if (this.wave < 0) this.wave = 0;
    this.phase = 0;
    this.noisePhase = 0;
    this.random = new Random();
    this.noiseValue = this.random.next();
  }

  next(dt, duty) {
    let v = 0;
    const phase = this.phase;
    switch (this.wave) {
      case 0: { // square
        v = phase < duty ? 1 : -1;
        v += polyBlep(phase, dt);
        let fall = phase - duty;
        if (fall < 0) fall += 1;
        v -= polyBlep(fall, dt);
        v -= 2 * duty - 1;
        break;
      }
      case 1: v = 2 * phase - 1 - polyBlep(phase, dt); break; // sawtooth
      case 2: v = 4 * Math.abs(phase - 0.5) - 1; break;       // triangle
      case 3: v = sinCycle(phase); break;                      // sine
      case 4: {                                                // noise
        const steps = dt * NOISE_STEPS_PER_PERIOD;
        if (steps >= 1) this.noiseValue = this.random.next();
        else {
          this.noisePhase += steps;
          if (this.noisePhase >= 1) { this.noisePhase -= 1; this.noiseValue = this.random.next(); }
        }
        v = this.noiseValue;
        break;
      }
      default: break;
    }
    this.phase += dt;
    if (this.phase >= 1) this.phase -= Math.floor(this.phase);
    return v;
  }
}

/** Two cascaded one-pole low-passes (TPT), as in Synth.cpp. */
class LowPass {
  constructor() { this.enabled = false; this.g = 0; this.s1 = 0; this.s2 = 0; }
  setCutoff(hz, sr) {
    hz = clamp(hz, 10, sr * 0.45);
    const t = Math.tan(PI * hz / sr);
    this.g = t / (1 + t);
    this.enabled = true;
  }
  process(x) {
    let v = (x - this.s1) * this.g;
    const y = v + this.s1;
    this.s1 = y + v;
    v = (y - this.s2) * this.g;
    const y2 = v + this.s2;
    this.s2 = y2 + v;
    return y2;
  }
}

class HighPass {
  constructor() { this.enabled = false; this.a = new LowPass(); this.b = new LowPass(); }
  setCutoff(hz, sr) { this.a.setCutoff(hz, sr); this.b.setCutoff(hz, sr); this.enabled = true; }
  process(x) {
    let v = (x - this.a.s1) * this.a.g;
    let y = v + this.a.s1;
    this.a.s1 = y + v;
    x -= y;
    v = (x - this.b.s1) * this.b.g;
    y = v + this.b.s1;
    this.b.s1 = y + v;
    return x - y;
  }
}

export const lowpassCutoff = (amount) => 100 * 200 ** amount;
export const highpassCutoff = (amount) => 10 * 500 ** amount;

export const SFX_DEFAULTS = Object.freeze({
  wave: 'square', volume: 0.5, attack: 0, sustain: 0.08, punch: 0.3, decay: 0.25,
  frequency: 440, minFrequency: 30, slide: 1.5, deltaSlide: 0, vibratoDepth: 0, vibratoSpeed: 0,
  arpeggio: 0, arpeggioTime: 0, duty: 0.5, dutySweep: 0, repeat: 0, lowpass: 1, highpass: 0, bitcrush: 0,
});

function sanitizeSfx(input) {
  const src = input && typeof input === 'object' ? input : {};
  const p = {};
  for (const [k, d] of Object.entries(SFX_DEFAULTS)) p[k] = k === 'wave' ? d : finiteOr(src[k], d);
  p.wave = WAVES.includes(src.wave) ? src.wave : SFX_DEFAULTS.wave;
  p.volume = clamp(p.volume, 0, 1);
  p.attack = Math.max(p.attack, 0);
  p.sustain = Math.max(p.sustain, 0);
  p.decay = Math.max(p.decay, 0);
  p.punch = clamp(p.punch, 0, 1);
  p.frequency = clamp(p.frequency, 1, 20000);
  p.minFrequency = Math.max(p.minFrequency, 0);
  p.duty = clamp(p.duty, 0, 1);
  p.repeat = Math.max(p.repeat, 0);
  p.arpeggioTime = Math.max(p.arpeggioTime, 0);
  p.lowpass = clamp(p.lowpass, 0, 1);
  p.highpass = clamp(p.highpass, 0, 1);
  p.bitcrush = clamp(p.bitcrush, 0, 1);
  return p;
}

const dutyLimit = (d) => clamp(d, 0.02, 0.98);

function applyFades(out, sr) {
  const fadeIn = Math.max(1, Math.round(sr / 1000));
  const fadeOut = Math.max(1, Math.round(sr / 500));
  const n = out.length;
  for (let i = 0; i < Math.min(fadeIn, n); i++) out[i] *= i / fadeIn;
  for (let i = 0; i < Math.min(fadeOut, n); i++) out[n - 1 - i] *= i / fadeOut;
}

/**
 * Renders a sound effect: Float32Array of mono samples at `sr`.
 * semitones shifts its pitch (pitched sound-effect instruments).
 */
export function renderSfx(params, semitones = 0, sr = SFX_RATE) {
  const p = sanitizeSfx(params);
  semitones = finiteOr(semitones, 0);
  const ratio = 2 ** (semitones / 12);
  const baseFrequency = p.frequency * ratio;
  const minFrequency = p.minFrequency * ratio;
  const toN = (s) => roundToInt(Math.min(s, MAX_SFX_SECONDS) * sr);

  const attackN = toN(p.attack);
  const sustainN = toN(p.sustain);
  const decayN = toN(p.decay);
  const total = Math.min(attackN + sustainN + decayN, toN(MAX_SFX_SECONDS));
  if (total <= 0) return new Float32Array(1);

  const out = new Float32Array(total);
  const osc = new Oscillator(p.wave);
  const lp = new LowPass();
  if (p.lowpass < 1) lp.setCutoff(lowpassCutoff(p.lowpass), sr);
  const hp = new HighPass();
  if (p.highpass > 0) hp.setCutoff(highpassCutoff(p.highpass), sr);

  let octaves = 0;
  let slide = p.slide;
  let duty = p.duty;
  let sinceRepeat = 0;
  const repeatN = p.repeat > 0 ? Math.max(roundToInt(p.repeat * sr), 1) : 0;
  const arpN = p.arpeggioTime > 0 ? roundToInt(p.arpeggioTime * sr) : -1;

  let vibPhase = 0;
  const vibDt = p.vibratoSpeed / sr;
  const vibrato = p.vibratoDepth !== 0 && p.vibratoSpeed > 0;

  const crush = p.bitcrush > 0;
  const crushStep = (1 - 0.94 * p.bitcrush) * (SFX_RATE / sr);
  const crushLevels = 2 ** (15 - 12 * p.bitcrush);
  let crushPhase = 1;
  let crushHeld = 0;

  let length = total;
  for (let i = 0; i < total; i++) {
    if (repeatN > 0 && sinceRepeat >= repeatN) {
      octaves = 0; slide = p.slide; duty = p.duty; sinceRepeat = 0;
    }
    const pitch = baseFrequency * 2 ** octaves;
    if (minFrequency > 0 && octaves < 0 && pitch < minFrequency) { length = i; break; }

    let semis = 0;
    if (arpN >= 0 && sinceRepeat >= arpN) semis += p.arpeggio;
    if (vibrato) {
      semis += p.vibratoDepth * sinCycle(vibPhase);
      vibPhase += vibDt;
      vibPhase -= Math.floor(vibPhase);
    }
    const frequency = semis !== 0 ? pitch * 2 ** (semis / 12) : pitch;
    const dt = clamp(frequency, 1, 20000) / sr;
    let v = osc.next(Math.min(dt, 0.49), dutyLimit(duty));

    let env;
    if (i < attackN) env = i / attackN;
    else if (i < attackN + sustainN) env = 1 + p.punch * (1 - (i - attackN) / sustainN);
    else env = 1 - (i - attackN - sustainN) / decayN;

    v *= env;
    if (lp.enabled) v = lp.process(v);
    if (hp.enabled) v = hp.process(v);
    if (crush) {
      crushPhase += crushStep;
      if (crushPhase >= 1) {
        crushPhase -= Math.floor(crushPhase);
        crushHeld = Math.floor(v * crushLevels + 0.5) / crushLevels;
      }
      v = crushHeld;
    }
    out[i] = softClip(v * p.volume);

    octaves += slide / sr;
    slide += p.deltaSlide / sr;
    duty += p.dutySweep / sr;
    sinceRepeat++;
  }
  if (length <= 0) return new Float32Array(1);
  const result = length < total ? out.slice(0, length) : out;
  applyFades(result, sr);
  return result;
}

/** Length of a sound effect in seconds before any cutoff. */
export function sfxSeconds(params) {
  const p = sanitizeSfx(params);
  return p.attack + p.sustain + p.decay;
}

// ---------------------------------------------------------------------------
// Instruments

export const SYNTH_DEFAULTS = Object.freeze({
  wave: 'square', volume: 0.5, attack: 0.01, decay: 0.1, sustain: 0.6, release: 0.1,
  duty: 0.5, vibratoDepth: 0, vibratoSpeed: 5, lowpass: 1,
});

function sanitizeSynth(src) {
  const s = src && typeof src === 'object' ? src : {};
  return {
    wave: WAVES.includes(s.wave) ? s.wave : SYNTH_DEFAULTS.wave,
    volume: Math.max(finiteOr(s.volume, SYNTH_DEFAULTS.volume), 0),
    attack: Math.max(finiteOr(s.attack, SYNTH_DEFAULTS.attack), 0),
    decay: Math.max(finiteOr(s.decay, SYNTH_DEFAULTS.decay), 0),
    sustain: clamp(finiteOr(s.sustain, SYNTH_DEFAULTS.sustain), 0, 1),
    release: Math.max(finiteOr(s.release, SYNTH_DEFAULTS.release), 0),
    duty: clamp(finiteOr(s.duty, SYNTH_DEFAULTS.duty), 0, 1),
    vibratoDepth: finiteOr(s.vibratoDepth, 0),
    vibratoSpeed: finiteOr(s.vibratoSpeed, 5),
    lowpass: clamp(finiteOr(s.lowpass, 1), 0, 1),
  };
}

export const midiToHz = (n) => 440 * 2 ** ((n - 69) / 12);

/** One synth note, added into mix from offset (Synth.cpp's renderSynthNote). */
function renderSynthNote(inst, frequency, gain, length, mix, offset, sr) {
  const fadeIn = Math.max(1, Math.round(sr / 1000));
  const fadeOut = Math.max(1, Math.round(sr / 500));
  const attackN = Math.max(roundToInt(inst.attack * sr), fadeIn);
  const decayN = roundToInt(inst.decay * sr);
  const releaseN = Math.max(roundToInt(inst.release * sr), fadeOut);
  const held = (i) => {
    if (i < attackN) return i / attackN;
    if (i < attackN + decayN) return 1 + (inst.sustain - 1) * (i - attackN) / decayN;
    return inst.sustain;
  };
  const releaseLevel = held(length);
  const total = Math.min(length + releaseN, mix.length - offset);
  const osc = new Oscillator(inst.wave);
  const lp = new LowPass();
  if (inst.lowpass < 1) lp.setCutoff(lowpassCutoff(inst.lowpass), sr);
  const duty = dutyLimit(inst.duty);
  const baseDt = frequency / sr;
  let dt = Math.min(baseDt, 0.45);
  const vibrato = inst.vibratoDepth !== 0 && inst.vibratoSpeed > 0;
  let vibPhase = 0;
  const vibDt = inst.vibratoSpeed / sr;
  for (let i = 0; i < total; i++) {
    if (vibrato && (i & 15) === 0) {
      dt = Math.min(baseDt * 2 ** (inst.vibratoDepth * sinCycle(vibPhase) / 12), 0.45);
      vibPhase += vibDt * 16;
      vibPhase -= Math.floor(vibPhase);
    }
    const env = i < length ? held(i) : releaseLevel * (1 - (i - length) / releaseN);
    let v = osc.next(dt, duty);
    if (lp.enabled) v = lp.process(v);
    mix[offset + i] += v * env * gain;
  }
}

// The drum kit: note numbers follow General MIDI, so a song reads naturally.
export const DRUMS = [
  { note: 49, id: 'crash', label: 'Crash' },
  { note: 46, id: 'openhat', label: 'Open hat' },
  { note: 42, id: 'hat', label: 'Hi-hat' },
  { note: 39, id: 'clap', label: 'Clap' },
  { note: 38, id: 'snare', label: 'Snare' },
  { note: 45, id: 'tom', label: 'Tom' },
  { note: 36, id: 'kick', label: 'Kick' },
];
const DRUM_BY_NOTE = new Map(DRUMS.map((d) => [d.note, d.id]));

/** One drum hit at full level: Float32Array at sr. Deterministic (seeded by the drum). */
export function renderDrum(id, sr = SONG_RATE) {
  const seconds = { kick: 0.45, snare: 0.3, clap: 0.3, hat: 0.08, openhat: 0.4, tom: 0.4, crash: 1.2 }[id] || 0.3;
  const n = Math.round(seconds * sr);
  const out = new Float32Array(n);
  const rnd = new Random(NOISE_SEED ^ (id.length * 2654435761));
  const hp = new HighPass();
  const lp = new LowPass();
  let phase = 0;
  for (let i = 0; i < n; i++) {
    const t = i / sr;
    let v = 0;
    switch (id) {
      case 'kick': {
        const f = 45 + 110 * Math.exp(-t * 28);
        phase += f / sr;
        v = Math.sin(TWO_PI * phase) * Math.exp(-t * 7);
        if (i < sr * 0.004) v += rnd.next() * 0.4 * (1 - i / (sr * 0.004));
        v *= 1.1;
        break;
      }
      case 'tom': {
        const f = 110 + 60 * Math.exp(-t * 20);
        phase += f / sr;
        v = Math.sin(TWO_PI * phase) * Math.exp(-t * 9) * 0.9;
        break;
      }
      case 'snare': {
        if (!hp.enabled) hp.setCutoff(900, sr);
        phase += 185 / sr;
        const body = (4 * Math.abs((phase % 1) - 0.5) - 1) * Math.exp(-t * 30) * 0.5;
        v = hp.process(rnd.next()) * Math.exp(-t * 16) * 0.8 + body;
        break;
      }
      case 'clap': {
        if (!hp.enabled) { hp.setCutoff(700, sr); lp.setCutoff(3500, sr); }
        const burst = (start) => (t >= start ? Math.exp(-(t - start) * (start < 0.02 ? 120 : 18)) : 0);
        const env = Math.max(burst(0), burst(0.011), burst(0.022));
        v = lp.process(hp.process(rnd.next())) * env * 1.6;
        break;
      }
      case 'hat':
      case 'openhat': {
        if (!hp.enabled) hp.setCutoff(6500, sr);
        v = hp.process(rnd.next()) * Math.exp(-t * (id === 'hat' ? 60 : 9)) * 0.7;
        break;
      }
      case 'crash': {
        if (!hp.enabled) hp.setCutoff(4000, sr);
        v = hp.process(rnd.next()) * Math.exp(-t * 3.2) * 0.6;
        break;
      }
      default: break;
    }
    out[i] = v;
  }
  applyFades(out, sr);
  return out;
}

// ---------------------------------------------------------------------------
// Songs (see song.js for the model)

/** Samples per step at a sample rate. */
export function stepSamples(song, sr = SONG_RATE) {
  return 60 * sr / (song.bpm * song.stepsPerBeat);
}

/** Length of one pass (every pattern in `order`), in seconds. */
export function songSeconds(song) {
  return Math.min(song.order.length * song.steps * 60 / (song.bpm * song.stepsPerBeat), MAX_SONG_SECONDS);
}

/**
 * Renders a song to mono samples at sr.
 *   opts.readSfx(path): the params of a .sfx file (object), or undefined
 *   opts.patternOnly: index of one pattern to render on its own (the editor's pattern loop)
 * Returns {samples, passLength, stepSamples}. A looping song is exactly one
 * pass long, with the notes that ring past the end mixed into its start, so
 * it loops with no gap or click (LÖVE: source:setLooping(true)). A song that
 * doesn't loop is one pass plus those tails.
 */
export function renderSong(song, opts = {}) {
  const sr = opts.sr || SONG_RATE;
  const order = opts.patternOnly != null ? [opts.patternOnly] : song.order;
  const spStep = stepSamples(song, sr);
  const swing = clamp(finiteOr(song.swing, 0), 0, 0.75);
  const stepStart = (absStep) => {
    const base = absStep * spStep;
    const whole = Math.floor(absStep);
    return roundToInt(base + (whole % 2 === 1 ? swing * spStep * 0.5 : 0));
  };
  const passLength = Math.min(roundToInt(order.length * song.steps * spStep), roundToInt(MAX_SONG_SECONDS * sr));
  if (passLength <= 0) return { samples: new Float32Array(1), passLength: 1, stepSamples: spStep };

  const sfxCache = new Map();
  const drumCache = new Map();
  const voices = [];
  let end = passLength;

  order.forEach((pi, o) => {
    const pattern = song.patterns[pi];
    if (!pattern) return;
    for (const note of pattern.notes) {
      const channel = song.channels[note.channel];
      if (!channel || channel.mute) continue;
      if (note.step >= song.steps) continue;
      const inst = channel.instrument || {};
      const start = stepStart(o * song.steps + note.step);
      if (start < 0 || start >= passLength) continue;
      const gain = Math.max(finiteOr(note.volume, 1), 0) * Math.max(finiteOr(channel.volume, 1), 0)
        * Math.max(finiteOr(inst.volume, inst.type === 'sfx' ? 1 : 0.5), 0);
      if (gain <= 0) continue;
      if (inst.type === 'drums') {
        const id = DRUM_BY_NOTE.get(note.note);
        if (!id) continue;
        if (!drumCache.has(id)) drumCache.set(id, renderDrum(id, sr));
        const buf = drumCache.get(id);
        voices.push({ start, buf, gain });
        end = Math.max(end, start + buf.length);
      } else if (inst.type === 'sfx') {
        const semis = inst.pitched ? note.note - 60 : 0;
        const key = `${inst.sfx}|${semis}`;
        if (!sfxCache.has(key)) {
          const params = opts.readSfx?.(inst.sfx);
          sfxCache.set(key, params ? renderSfx(params, semis, sr) : null);
        }
        const buf = sfxCache.get(key);
        if (!buf) continue;
        voices.push({ start, buf, gain });
        end = Math.max(end, start + buf.length);
      } else {
        const synth = sanitizeSynth(inst);
        const frequency = midiToHz(note.note);
        if (!(frequency > 0) || frequency > sr * 0.45) continue;
        const length = Math.max(stepStart(o * song.steps + note.step + Math.max(note.length, 0.01)) - start, 1);
        const releaseN = Math.max(roundToInt(synth.release * sr), Math.round(sr / 500));
        voices.push({ start, synth, frequency, length, gain });
        end = Math.max(end, start + length + releaseN);
      }
    }
  });

  const mix = new Float32Array(Math.max(end, 1));
  for (const v of voices) {
    if (v.buf) {
      const n = Math.min(v.buf.length, mix.length - v.start);
      for (let i = 0; i < n; i++) mix[v.start + i] += v.buf[i] * v.gain;
    } else {
      renderSynthNote(v.synth, v.frequency, v.gain, v.length, mix, v.start, sr);
    }
  }

  let samples;
  if (song.loop) {
    samples = new Float32Array(passLength);
    samples.set(mix.subarray(0, passLength));
    for (let i = passLength; i < mix.length; i++) samples[(i - passLength) % passLength] += mix[i];
  } else {
    samples = mix;
  }
  for (let i = 0; i < samples.length; i++) samples[i] = softClip(samples[i] * 0.7);
  return { samples, passLength, stepSamples: spStep };
}

/** One note of an instrument on its own (the editor's preview when you click a key). */
export function renderPreview(instrument, note, opts = {}) {
  const sr = opts.sr || SONG_RATE;
  const song = {
    bpm: 120, stepsPerBeat: 4, steps: 2, swing: 0, loop: false,
    channels: [{ instrument, volume: 1 }],
    patterns: [{ notes: [{ channel: 0, step: 0, length: 2, note, volume: 1 }] }],
    order: [0],
  };
  return renderSong(song, { ...opts, sr }).samples;
}

/** FNV-1a over the samples' 32-bit floats: compares renders in tests. */
export function checksum(samples) {
  const f = new Float32Array(samples);
  const u8 = new Uint8Array(f.buffer);
  let h = 2166136261;
  for (let i = 0; i < u8.length; i++) { h ^= u8[i]; h = Math.imul(h, 16777619) >>> 0; }
  return h >>> 0;
}
