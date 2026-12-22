// Tests for the asset tools' DOM-free parts: WAV, PNG, the synthesizer, the
// song model and the cupid.lua preloading.
//   node platform/app/editor/assets/assets.test.mjs

import assert from 'node:assert/strict';
import { encodeWav, decodeWav } from './wav.js';
import { encodePNG, encodePNGSync, readPngInfo, readSpriteMeta, spriteMetaText } from './png.js';
import { renderSfx, renderSong, renderDrum, renderPreview, checksum, songSeconds, SFX_RATE, SONG_RATE, DRUMS } from './synth.js';
import { PRESETS, seededRandom, mutate, parseSfx, sfxText, newSfxParams, SFX_DEFAULTS } from './sfx-params.js';
import { defaultSong, normalizeSong, parseSong, songText } from './song.js';

let passed = 0;
async function test(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`  ok  ${name}`);
  } catch (e) {
    console.log(`FAIL  ${name}`);
    console.log(e);
    process.exitCode = 1;
  }
}

const rms = (s) => Math.sqrt(s.reduce((a, v) => a + v * v, 0) / Math.max(1, s.length));
const peak = (s) => s.reduce((a, v) => Math.max(a, Math.abs(v)), 0);

console.log('wav');
await test('encode -> decode round trip (16-bit, mono)', () => {
  const src = new Float32Array(1000).map((_, i) => Math.sin(i / 10) * 0.8);
  const bytes = encodeWav(src, 22050);
  assert.equal(bytes.length, 44 + 2000);
  const out = decodeWav(bytes);
  assert.equal(out.sampleRate, 22050);
  assert.equal(out.channels, 1);
  assert.equal(out.samples.length, 1000);
  for (let i = 0; i < 1000; i++) assert.ok(Math.abs(out.samples[i] - src[i]) < 1 / 16000, `sample ${i}`);
});
await test('clips out-of-range samples and NaN', () => {
  const out = decodeWav(encodeWav(Float32Array.from([2, -2, NaN, 0.5]), 44100)).samples;
  assert.ok(out[0] > 0.999 && out[1] <= -0.999 && out[2] === 0 && Math.abs(out[3] - 0.5) < 1e-3);
});
await test('rejects non-WAV bytes', () => {
  assert.throws(() => decodeWav(new Uint8Array(64)));
});

console.log('png');
const rgba = new Uint8ClampedArray(8 * 4 * 4);
for (let i = 0; i < rgba.length; i += 4) { rgba[i] = i % 255; rgba[i + 1] = 40; rgba[i + 2] = 200; rgba[i + 3] = 255; }
await test('encode with frames tEXt -> read back size and meta', async () => {
  const png = await encodePNG(rgba, 8, 4, spriteMetaText(4, 12));
  const info = readPngInfo(png);
  assert.equal(info.width, 8);
  assert.equal(info.height, 4);
  assert.deepEqual(readSpriteMeta(png), { frames: 4, fps: 12 });
});
await test('sync encoder writes a valid PNG with no meta for one frame', () => {
  const png = encodePNGSync(rgba, 8, 4, spriteMetaText(1, 8));
  assert.equal(readPngInfo(png).width, 8);
  assert.deepEqual(readPngInfo(png).text, {});
  assert.deepEqual(readSpriteMeta(png), { frames: 1, fps: 8 });
});
await test('frames that do not divide the width are ignored', async () => {
  const png = await encodePNG(rgba, 8, 4, { cupid: JSON.stringify({ frames: 3, fps: 8 }) });
  assert.equal(readSpriteMeta(png).frames, 1);
});
await test('PNG decodes with zlib (deflate) to the same pixels', async () => {
  const { inflateSync } = await import('node:zlib');
  for (const png of [await encodePNG(rgba, 8, 4), encodePNGSync(rgba, 8, 4)]) {
    // Collect IDAT, inflate, unfilter (Sub) and compare.
    const dv = new DataView(png.buffer, png.byteOffset);
    const idat = [];
    for (let o = 8; o < png.length;) {
      const len = dv.getUint32(o);
      const type = String.fromCharCode(...png.subarray(o + 4, o + 8));
      if (type === 'IDAT') idat.push(png.subarray(o + 8, o + 8 + len));
      o += 12 + len;
    }
    const raw = inflateSync(Buffer.concat(idat));
    const stride = 8 * 4;
    for (let y = 0; y < 4; y++) {
      assert.equal(raw[y * (stride + 1)], 1);
      for (let x = 0; x < stride; x++) {
        const left = x >= 4 ? rgba[y * stride + x - 4] : 0;
        assert.equal((raw[y * (stride + 1) + 1 + x] + left) & 0xff, rgba[y * stride + x]);
      }
    }
  }
});

console.log('sfx synth');
await test('same params render the same samples', () => {
  const p = newSfxParams();
  assert.equal(checksum(renderSfx(p)), checksum(renderSfx(p)));
});
await test('every preset makes a non-silent, sane-length sound', () => {
  for (const preset of PRESETS) {
    for (let seed = 1; seed <= 5; seed++) {
      const p = preset.make(seededRandom(seed));
      const s = renderSfx(p);
      const seconds = s.length / SFX_RATE;
      assert.ok(seconds > 0.005 && seconds <= 5, `${preset.id}#${seed}: ${seconds}s`);
      assert.ok(peak(s) > 0.02, `${preset.id}#${seed} is silent`);
      assert.ok(peak(s) <= 1, `${preset.id}#${seed} clips`);
      assert.ok(s.every(Number.isFinite), `${preset.id}#${seed} has NaN`);
    }
  }
});
await test('length follows attack + sustain + decay', () => {
  const s = renderSfx({ ...SFX_DEFAULTS, attack: 0.1, sustain: 0.2, decay: 0.3, slide: 0 });
  assert.equal(s.length, Math.round(0.6 * SFX_RATE));
});
await test('a falling slide stops at the cutoff pitch', () => {
  const s = renderSfx({ ...SFX_DEFAULTS, frequency: 800, slide: -10, minFrequency: 400, sustain: 1, decay: 1 });
  assert.ok(s.length < 0.15 * SFX_RATE && s.length > 0.05 * SFX_RATE, String(s.length));
});
await test('pitch shift changes the sound, not the length', () => {
  const p = { ...SFX_DEFAULTS, slide: 0 };
  const a = renderSfx(p, 0), b = renderSfx(p, 7);
  assert.equal(a.length, b.length);
  assert.notEqual(checksum(a), checksum(b));
});
await test('mutate keeps fields in range and changes something', () => {
  const p = newSfxParams();
  const m = mutate(p, seededRandom(3));
  assert.notDeepEqual(m, p);
  assert.ok(peak(renderSfx(m)) > 0.01);
});
await test('.sfx text round trip', () => {
  const p = newSfxParams();
  const { params, extra } = parseSfx(sfxText(p, { note: 'hi' }));
  assert.deepEqual(params, p);
  assert.deepEqual(extra, { note: 'hi' });
  assert.match(sfxText(p), /"format": "cupid.sfx"/);
});

console.log('drums and songs');
await test('every drum is non-silent and deterministic', () => {
  for (const d of DRUMS) {
    const s = renderDrum(d.id);
    assert.ok(peak(s) > 0.05, d.id);
    assert.equal(checksum(s), checksum(renderDrum(d.id)), d.id);
  }
});
await test('a looping song renders exactly one pass', () => {
  const song = defaultSong();
  const { samples } = renderSong(song);
  const expected = Math.round(song.order.length * song.steps * 60 * SONG_RATE / (song.bpm * song.stepsPerBeat));
  assert.equal(samples.length, expected);
  assert.ok(Math.abs(samples.length / SONG_RATE - songSeconds(song)) < 0.01);
  assert.ok(rms(samples) > 0.02, 'silent');
  assert.ok(peak(samples) <= 1);
});
await test('a song that does not loop keeps its tails', () => {
  const song = { ...defaultSong(), loop: false };
  const { samples, passLength } = renderSong(song);
  assert.ok(samples.length > passLength);
});
await test('length scales with bpm, steps and order', () => {
  const song = normalizeSong({ ...defaultSong(), bpm: 150, steps: 32, order: [0, 1, 0] });
  const { samples } = renderSong(song);
  assert.equal(samples.length, Math.round(3 * 32 * 60 * SONG_RATE / (150 * 4)));
});
await test('songs render the same twice; muting a channel changes it', () => {
  const song = defaultSong();
  const a = checksum(renderSong(song).samples);
  assert.equal(a, checksum(renderSong(song).samples));
  const muted = structuredClone(song);
  muted.channels[2].mute = true;
  assert.notEqual(a, checksum(renderSong(muted).samples));
});
await test('sfx instruments read .sfx params through readSfx', () => {
  const song = normalizeSong({
    channels: [{ name: 'Coin', instrument: { type: 'sfx', sfx: 'sfx/coin.sfx', pitched: true } }],
    patterns: [{ notes: [{ channel: 0, step: 0, note: 60 }, { channel: 0, step: 4, note: 67 }] }],
  });
  const silent = renderSong(song).samples;
  assert.equal(peak(silent), 0);
  const loud = renderSong(song, { readSfx: (p) => (p === 'sfx/coin.sfx' ? newSfxParams() : undefined) }).samples;
  assert.ok(peak(loud) > 0.05);
});
await test('pattern-only render is one pattern long', () => {
  const song = defaultSong();
  const { samples } = renderSong(song, { patternOnly: 1 });
  assert.equal(samples.length, Math.round(song.steps * 60 * SONG_RATE / (song.bpm * song.stepsPerBeat)));
});
await test('note preview is short and audible', () => {
  const s = renderPreview(defaultSong().channels[0].instrument, 72);
  assert.ok(peak(s) > 0.05 && s.length < SONG_RATE);
});
await test('.song text round trip and normalizing junk', () => {
  const song = defaultSong();
  assert.deepEqual(parseSong(songText(song)), song);
  const junk = normalizeSong({ bpm: 9999, steps: 'x', channels: [1, 2, 3, 4, 5, 6], patterns: [{ notes: [{ channel: 9 }] }], order: [7] });
  assert.equal(junk.bpm, 300);
  assert.equal(junk.steps, 16);
  assert.equal(junk.channels.length, 4);
  assert.equal(junk.patterns[0].notes.length, 0);
  assert.deepEqual(junk.order, [0]);
});


console.log('sprite drawing');
const { floodFill, linePoints, brushSpan, brushMask, flipFrame, rotateFrame, replaceColor } = await import('./sprite.js');
await test('brush sizes span the right pixels', () => {
  assert.deepEqual(brushSpan(1), [0, 0]);
  assert.deepEqual(brushSpan(2), [0, 1]);
  assert.deepEqual(brushSpan(3), [1, 1]);
  assert.deepEqual(brushSpan(4), [1, 2]);
});
await test('round brushes', () => {
  const grid = (size) => { const on = new Set(brushMask(size, true).map(([x, y]) => `${x},${y}`)); return Array.from({ length: size }, (_, y) => Array.from({ length: size }, (_, x) => (on.has(`${x},${y}`) ? '#' : '.')).join('')); };
  assert.equal(brushMask(4, false).length, 16);
  assert.deepEqual(grid(1), ['#']);
  assert.deepEqual(grid(2), ['##', '##']);
  assert.deepEqual(grid(3), ['.#.', '###', '.#.']);
  assert.deepEqual(grid(5), ['.###.', '#####', '#####', '#####', '.###.']);
});
await test('flipping and turning a frame', () => {
  // 2 × 2: pixel values 1, 2 / 3, 4 in the red channel.
  const f = new Uint8ClampedArray([1, 0, 0, 255, 2, 0, 0, 255, 3, 0, 0, 255, 4, 0, 0, 255]);
  const reds = (d) => [d[0], d[4], d[8], d[12]];
  assert.deepEqual(reds(flipFrame(f, 2, 2, 'x')), [2, 1, 4, 3]);
  assert.deepEqual(reds(flipFrame(f, 2, 2, 'y')), [3, 4, 1, 2]);
  assert.deepEqual(reds(rotateFrame(f, 2)), [3, 1, 4, 2]);
  assert.deepEqual(reds(rotateFrame(rotateFrame(rotateFrame(rotateFrame(f, 2), 2), 2), 2)), [1, 2, 3, 4]);
});
await test('shift-fill replaces a color everywhere', () => {
  const d = new Uint8ClampedArray([9, 0, 0, 255, 0, 0, 0, 0, 9, 0, 0, 255]);
  assert.equal(replaceColor(d, 3, 0, 0, [0, 9, 0, 255]), true);
  assert.deepEqual([...d], [0, 9, 0, 255, 0, 0, 0, 0, 0, 9, 0, 255]);
  assert.equal(replaceColor(d, 3, 0, 0, [0, 9, 0, 255]), false);
});
await test('line points are connected and end where asked', () => {
  const pts = linePoints(0, 0, 5, 2);
  assert.deepEqual(pts[0], [0, 0]);
  assert.deepEqual(pts.at(-1), [5, 2]);
  for (let i = 1; i < pts.length; i++) assert.ok(Math.abs(pts[i][0] - pts[i - 1][0]) <= 1 && Math.abs(pts[i][1] - pts[i - 1][1]) <= 1);
});
await test('flood fill stays inside a closed shape', () => {
  const w = 8, hh = 8, d = new Uint8ClampedArray(w * hh * 4);
  const wall = [255, 0, 0, 255];
  for (let i = 1; i < 7; i++) for (const [x, y] of [[i, 1], [i, 6], [1, i], [6, i]]) d.set(wall, (y * w + x) * 4);
  assert.equal(floodFill(d, w, hh, 3, 3, [0, 0, 255, 255]), true);
  const at = (x, y) => [...d.subarray((y * w + x) * 4, (y * w + x) * 4 + 4)];
  assert.deepEqual(at(3, 3), [0, 0, 255, 255]);
  assert.deepEqual(at(5, 5), [0, 0, 255, 255]);
  assert.deepEqual(at(0, 0), [0, 0, 0, 0]);
  assert.deepEqual(at(1, 1), wall);
  assert.equal(floodFill(d, w, hh, 3, 3, [0, 0, 255, 255]), false);
  floodFill(d, w, hh, 0, 0, [0, 255, 0, 255]);
  assert.deepEqual(at(7, 7), [0, 255, 0, 255]);
  assert.deepEqual(at(3, 3), [0, 0, 255, 255]);
});

console.log('tools');
const { assetTools, assetToolFor } = await import('./index.js');
await test('each tool matches its files and makes new assets LÖVE can load', () => {
  assert.equal(assetToolFor('sprites/a.PNG').id, 'sprite');
  assert.equal(assetToolFor('sfx/a.sfx').id, 'sfx');
  assert.equal(assetToolFor('music/a.song').id, 'music');
  assert.equal(assetToolFor('scenes/a.scene'), null, 'there is no scene editor');
  assert.equal(assetToolFor('main.lua'), null);
  for (const t of assetTools) {
    assert.match(t.icon, /^<svg/);
    const out = t.newAsset.create(`${t.newAsset.folder}/x`);
    const paths = Object.keys(out);
    assert.ok(paths.includes(`${t.newAsset.folder}/x${t.newAsset.ext}`), paths.join());
    if (t.id === 'sprite') assert.equal(readPngInfo(out['sprites/x.png']).width, 32);
    if (t.id === 'sfx' || t.id === 'music') {
      const wav = decodeWav(out[`${t.newAsset.folder}/x.wav`]);
      assert.equal(wav.sampleRate, t.id === 'sfx' ? 44100 : 22050);
      assert.ok(peak(wav.samples) > 0.05);
    }
  }
});

console.log('examples');
{
  const fs = await import('node:fs');
  const examples = new URL('../../../../web/examples/', import.meta.url);
  const index = JSON.parse(fs.readFileSync(new URL('index.json', examples), 'utf8'));
  await test('every file that an example lists exists', () => {
    for (const ex of index) {
      for (const p of [...ex.files, ...(ex.open || [])]) assert.ok(fs.existsSync(new URL(`${ex.id}/${p}`, examples)), `${ex.id}/${p}`);
      for (const p of (ex.open || [])) assert.ok(ex.files.includes(p), `${ex.id}: ${p} opens but isn't in files`);
    }
  });
}

console.log('cupid.lua');
{
  const fs = await import('node:fs');
  const lib = new URL('../lua/cupid.lua', import.meta.url);
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    assert.equal(String(url), String(lib));
    return new Response(fs.readFileSync(lib, 'utf8'));
  };
  const { withCupid, needsCupid } = await import('../cupid-lib.js');
  await test('running and exporting add cupid.lua, but never replace the project\'s own', async () => {
    const added = await withCupid({ 'main.lua': 'x' });
    assert.match(added['cupid.lua'], /^-- cupid\.lua: Cupid's helper library/);
    assert.match(added['cupid.lua'], /\nreturn cupid\n$/);
    const own = { 'main.lua': 'x', 'cupid.lua': '-- mine' };
    assert.equal(await withCupid(own), own);
    assert.equal(needsCupid({ 'cupid/init.lua': '' }), false);
  });
  globalThis.fetch = realFetch;
  await test('without cupid.lua (gone after a deploy), running stops with a message to reload', async () => {
    const lib2 = await import(`../cupid-lib.js?missing`);
    globalThis.fetch = async () => new Response('', { status: 404 });
    const warn = console.warn;
    console.warn = () => {};
    try {
      await assert.rejects(lib2.withCupid({ 'main.lua': 'x' }), { message: lib2.CUPID_MISSING });
    } finally {
      console.warn = warn;
      globalThis.fetch = realFetch;
    }
  });
  await test('cupid.lua has the functions that the editor completes (love-docs.js)', async () => {
    const { CUPID_DOCS } = await import('../love-docs.js');
    const src = fs.readFileSync(lib, 'utf8');
    for (const [name, doc] of Object.entries(CUPID_DOCS)) {
      if (!doc) continue;
      const short = name.replace(/^cupid\./, '');
      const [group, fn] = short.includes('.') ? short.split('.') : [null, short];
      const local = { input: 'input', ease: 'ease', json: 'json' }[group];
      const defined = local
        ? new RegExp(`function (?:cupid\\.)?${group}\\.${fn}\\(|function ${local}\\.${fn}\\(`).test(src)
        : new RegExp(`function cupid\\.${fn}\\(`).test(src);
      assert.ok(defined, `${name} isn't defined in cupid.lua`);
    }
  });
}

console.log('spritesheets');
{
  const { guessGrid, gridCells, cutFrames, layoutSheet } = await import('./sheet.js');
  await test('guessGrid: the editor\'s frames, strips of square frames, and square cells', () => {
    assert.deepEqual(guessGrid(192, 32), { cols: 6, rows: 1 });
    assert.deepEqual(guessGrid(32, 128), { cols: 1, rows: 4 });
    assert.deepEqual(guessGrid(128, 128, 4), { cols: 4, rows: 1 });
    assert.deepEqual(guessGrid(128, 96), { cols: 4, rows: 3 });
    assert.deepEqual(guessGrid(50, 31), { cols: 1, rows: 1 });
  });
  await test('gridCells: the gap and the margin', () => {
    const c = gridCells({ width: 2 + 3 * 16 + 2 * 1 + 2, height: 20 }, { cols: 3, rows: 1, gap: 1, margin: 2 });
    assert.equal(c.fw, 16);
    assert.equal(c.fh, 16);
    assert.deepEqual(c.at(2, 0), [2 + 2 * 17, 2]);
  });
  // A 3 x 2 sheet of 2 x 2 cells; each cell is filled with its index.
  const sheet = { width: 6, height: 4, data: new Uint8ClampedArray(6 * 4 * 4) };
  for (let y = 0; y < 4; y++) for (let x = 0; x < 6; x++) sheet.data.set([Math.floor(y / 2) * 3 + Math.floor(x / 2), 0, 0, 255], (y * 6 + x) * 4);
  await test('cutFrames: picked cells, in the picked order, as a strip', () => {
    const strip = cutFrames(sheet, { cols: 3, rows: 2, gap: 0, margin: 0 }, [4, 0, 5]);
    assert.equal(strip.width, 6);
    assert.equal(strip.height, 2);
    assert.deepEqual([0, 2, 4].map((x) => strip.data[x * 4]), [4, 0, 5]);
    assert.deepEqual([0, 2, 4].map((x) => strip.data[(6 + x) * 4]), [4, 0, 5]);
  });
  await test('layoutSheet: rows, a gap and a scale', () => {
    const frames = [0, 1, 2].map((v) => new Uint8ClampedArray(4).fill(v));
    const out = layoutSheet(frames, 1, 1, { cols: 2, gap: 1, scale: 2 });
    assert.equal(out.width, 2 * 2 + 1);
    assert.equal(out.height, 2 * 2 + 1);
    const at = (x, y) => out.data[(y * out.width + x) * 4];
    assert.equal(at(1, 1), 0);
    assert.equal(at(3, 0), 1);
    assert.equal(at(0, 4), 2);
    assert.equal(out.data[(2 * out.width + 0) * 4 + 3], 0); // the gap stays clear
  });
}

console.log('sprite selections');
const { SpriteEditor, colorName } = await import('./sprite.js');
/** A sprite editor without its page: only the pixels, the selection and undo. */
function spriteWithoutPage(w, hh) {
  const ed = Object.create(SpriteEditor.prototype);
  Object.assign(ed, { fw: w, fh: hh, frames: [new Uint8ClampedArray(w * hh * 4)], current: 0, sel: null, float: null, undoStack: [], redoStack: [], tool: 'select' });
  for (const k of ['render', 'refreshThumb', 'syncButtons', 'changed']) ed[k] = () => {};
  ed.setTool = (id) => { ed.tool = id; };
  ed.dot = (x, y) => ed.frames[ed.current].set([255, 0, 0, 255], (y * w + x) * 4);
  ed.dots = () => [...Array(w * hh).keys()].filter((i) => ed.frames[ed.current][i * 4 + 3]).map((i) => `${i % w},${Math.floor(i / w)}`).join(' ');
  return ed;
}
await test('move, copy, cut and paste part of a sprite', () => {
  const ed = spriteWithoutPage(6, 6);
  ed.dot(0, 0); ed.dot(1, 0); ed.dot(4, 0);
  ed.sel = { x: 0, y: 0, w: 2, h: 1 };
  ed.copySelection();
  ed.nudgeSelection(0, 2);
  assert.equal(ed.dots(), '4,0 0,2 1,2', 'only the selected pixels move');
  ed.paste();
  assert.equal(ed.dots(), '0,0 1,0 4,0 0,2 1,2', 'where they were copied');
  ed.copySelection(true);
  assert.equal(ed.dots(), '4,0 0,2 1,2');
  ed.frames.push(new Uint8ClampedArray(6 * 6 * 4));
  ed.current = 1;
  ed.paste();
  assert.equal(ed.dots(), '0,0 1,0', 'in another frame');
});
await test('a pasted picture bigger than the sprite keeps the rest while it moves', () => {
  const ed = spriteWithoutPage(2, 2);
  const data = new Uint8ClampedArray(4 * 1 * 4);
  data.set([255, 0, 0, 255], 12); // only its last pixel, past the edge
  ed.floatPixels(data, 4, 1, 0, 0);
  assert.equal(ed.dots(), '');
  ed.nudgeSelection(-2, 1);
  assert.equal(ed.dots(), '1,1');
});
await test('colors have names', () => {
  assert.equal(colorName([177, 62, 83, 255]), 'Red #b13e53');
  assert.equal(colorName([1, 2, 3, 255]), '#010203');
  assert.equal(colorName([0, 0, 0, 0]), 'Transparent');
});

console.log(`\n${passed} passed${process.exitCode ? ', some FAILED' : ''}`);
