// Tests for the asset tools' DOM-free parts: WAV, PNG, the synthesizer, the
// song model, the scene format and the cupid.lua preloading.
//   node web/editor/assets/assets.test.mjs

import assert from 'node:assert/strict';
import { encodeWav, decodeWav } from './wav.js';
import { encodePNG, encodePNGSync, readPngInfo, readSpriteMeta, spriteMetaText } from './png.js';
import { renderSfx, renderSong, renderDrum, renderPreview, checksum, songSeconds, SFX_RATE, SONG_RATE, DRUMS } from './synth.js';
import { PRESETS, seededRandom, mutate, parseSfx, sfxText, newSfxParams, SFX_DEFAULTS } from './sfx-params.js';
import { defaultSong, normalizeSong, parseSong, songText } from './song.js';
import {
  parseScene, sceneText, defaultScene, normalizeScene, normalizeColor, uniqueName, nameFromImage, stageSize,
  scriptPathFor, luaIdent, scriptTemplate, pointInObject, objectAt, objectCorners, moveInOrder,
} from './scene-format.js';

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
const { floodFill, linePoints } = await import('./sprite.js');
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
  assert.equal(assetToolFor('scenes/a.scene').id, 'scene');
  assert.equal(assetToolFor('main.lua'), null);
  for (const t of assetTools) {
    assert.match(t.icon, /^<svg/);
    const out = t.newAsset.create(`${t.newAsset.folder}/x`);
    const paths = Object.keys(out);
    assert.ok(paths.includes(`${t.newAsset.folder}/x${t.newAsset.ext}`), paths.join());
    if (t.id === 'sprite') assert.equal(readPngInfo(out['sprites/x.png']).width, 32);
    if (t.id === 'scene') assert.deepEqual(parseScene(out['scenes/x.scene']), defaultScene());
    if (t.id === 'sfx' || t.id === 'music') {
      const wav = decodeWav(out[`${t.newAsset.folder}/x.wav`]);
      assert.equal(wav.sampleRate, t.id === 'sfx' ? 44100 : 22050);
      assert.ok(peak(wav.samples) > 0.05);
    }
  }
});

console.log('scene format');
const sample = {
  cupid: 'scene', version: 1, background: '#41a6f6',
  objects: [
    { name: 'ground', image: 'sprites/ground.png', x: 400, y: 448, scale: 8, rotation: 0, flipX: false, flipY: false, animate: true, script: '' },
    { name: 'player', image: 'sprites/hero.png', x: 120.5, y: 386, scale: 3, rotation: -12.25, flipX: true, flipY: false, animate: true, script: 'scripts/player.lua', speed: 200 },
  ],
};
await test('an empty file is an empty scene; text that is not JSON throws a helpful error', () => {
  assert.deepEqual(parseScene(''), defaultScene());
  assert.deepEqual(parseScene('  \n'), defaultScene());
  assert.throws(() => parseScene('{"objects": ['), /isn't valid JSON/);
  assert.throws(() => parseScene('[1, 2]'), /one JSON object/);
});
await test('serialize -> parse round trip keeps everything, extra keys too', () => {
  const text = sceneText(sample);
  assert.deepEqual(parseScene(text), sample);
  assert.equal(sceneText(parseScene(text)), text, 'the text is stable');
  assert.equal(JSON.stringify(JSON.parse(text)), JSON.stringify(sample), 'it is plain JSON in a fixed key order');
});
await test('one object per line, keys in a fixed order, a newline at the end', () => {
  const lines = sceneText(sample).split('\n');
  const objLines = lines.filter((l) => l.trim().startsWith('{ "name"'));
  assert.equal(objLines.length, 2);
  assert.match(objLines[0], /^ {4}\{ "name": "ground", "image": "sprites\/ground.png", "x": 400, "y": 448, "scale": 8, "rotation": 0, "flipX": false, "flipY": false, "animate": true, "script": "" \},$/);
  assert.ok(sceneText(sample).endsWith('}\n'));
  assert.equal(sceneText(defaultScene()), '{\n  "cupid": "scene",\n  "version": 1,\n  "background": "#1a1c2c",\n  "objects": []\n}\n');
});
await test('normalizing fills in defaults, fixes bad values and makes names unique', () => {
  const s = normalizeScene({ background: 'nope', objects: [
    { image: 'sprites/Big Boss.png', x: 'left', scale: 0, flipX: 'yes' },
    { name: 'bigBoss', image: 'sprites/b.png', x: 1.23456, rotation: 10.555 },
    { name: '  bigBoss  ' },
    'not an object',
  ] });
  assert.equal(s.background, '#1a1c2c');
  assert.equal(s.objects.length, 3);
  assert.deepEqual(s.objects.map((o) => o.name), ['bigBoss', 'bigBoss2', 'bigBoss3']);
  assert.equal(s.objects[0].x, 0);
  assert.equal(s.objects[0].scale, 1);
  assert.equal(s.objects[0].flipX, false);
  assert.equal(s.objects[0].animate, true);
  assert.equal(s.objects[0].script, '');
  assert.equal(s.objects[1].x, 1.23);
  assert.equal(s.objects[1].rotation, 10.56);
  assert.equal(normalizeColor('#ABC'), '#aabbcc');
  assert.equal(normalizeColor('11223344'), '#112233');
});
await test('unique names count up from a trailing number', () => {
  assert.equal(uniqueName('heart', ['player']), 'heart');
  assert.equal(uniqueName('heart', ['heart']), 'heart2');
  assert.equal(uniqueName('heart2', ['heart', 'heart2']), 'heart3');
  assert.equal(uniqueName('', []), 'object');
  assert.equal(nameFromImage('sprites/Hero Run.png'), 'heroRun');
  assert.equal(nameFromImage('sprites/---.png'), 'object');
});
await test('the stage size comes from conf.lua, or is 800 x 600', () => {
  assert.deepEqual(stageSize(''), { width: 800, height: 600 });
  assert.deepEqual(stageSize('function love.conf(t)\n  t.window.width = 1024\n  t.window.height = 576\nend'), { width: 1024, height: 576 });
  assert.deepEqual(stageSize('-- t.window.width = 320\nfunction love.conf(c) c.window.height = 240 end'), { width: 800, height: 240 });
  assert.deepEqual(stageSize('t.window = { width = 640, height = 360 }'), { width: 640, height: 360 });
});
await test('Add script makes a Lua file that returns a table of callbacks', () => {
  assert.equal(scriptPathFor('player'), 'scripts/player.lua');
  assert.equal(scriptPathFor('Big Boss!'), 'scripts/Big-Boss.lua');
  assert.equal(luaIdent('big boss'), 'bigBoss');
  assert.equal(luaIdent('2fast'), 'object_2fast');
  assert.equal(luaIdent('end'), 'end_');
  const lua = scriptTemplate('big boss', 'scenes/main.scene');
  assert.match(lua, /^-- The script for "big boss" in scenes\/main.scene\./);
  assert.match(lua, /local bigBoss = \{\}/);
  for (const fn of ['load(self)', 'update(self, dt)', 'clicked(self, x, y, button)', 'keypressed(self, key)']) assert.ok(lua.includes(`function bigBoss.${fn}`), fn);
  assert.match(lua, /\nreturn bigBoss\n$/);
});
await test('hit tests follow rotation and pick the front object', () => {
  const size = { width: 20, height: 10 };
  const o = { x: 100, y: 100, scale: 2, rotation: 90 };
  // Turned 90 degrees, the 40 x 20 box stands up: 20 wide, 40 tall.
  assert.ok(pointInObject(o, size, 100, 118));
  assert.ok(!pointInObject(o, size, 118, 100));
  const c = objectCorners({ x: 0, y: 0, scale: 1, rotation: 0 }, size);
  assert.deepEqual(c, [[-10, -5], [10, -5], [10, 5], [-10, 5]]);
  const scene = { objects: [{ name: 'back', x: 0, y: 0, scale: 1, rotation: 0 }, { name: 'front', x: 5, y: 0, scale: 1, rotation: 0 }] };
  assert.equal(objectAt(scene, () => size, 4, 0).name, 'front');
  assert.equal(objectAt(scene, () => size, -9, 0).name, 'back');
  assert.equal(objectAt(scene, () => size, 50, 50), null);
  assert.equal(moveInOrder(scene, scene.objects[1], 1), false);
  assert.equal(moveInOrder(scene, scene.objects[1], -1), true);
  assert.deepEqual(scene.objects.map((x) => x.name), ['front', 'back']);
});

console.log('examples');
{
  const fs = await import('node:fs');
  const examples = new URL('../../examples/', import.meta.url);
  const index = JSON.parse(fs.readFileSync(new URL('index.json', examples), 'utf8'));
  await test('every file that an example lists exists, and its scenes are valid', () => {
    for (const ex of index) {
      for (const p of [...ex.files, ...(ex.open || [])]) assert.ok(fs.existsSync(new URL(`${ex.id}/${p}`, examples)), `${ex.id}/${p}`);
      for (const p of (ex.open || [])) assert.ok(ex.files.includes(p), `${ex.id}: ${p} opens but isn't in files`);
      for (const p of ex.files.filter((f) => f.endsWith('.scene'))) {
        const text = fs.readFileSync(new URL(`${ex.id}/${p}`, examples), 'utf8');
        const scene = parseScene(text);
        assert.equal(sceneText(scene), text, `${ex.id}/${p} is saved the way the scene editor saves it`);
        for (const o of scene.objects) {
          assert.ok(ex.files.includes(o.image), `${ex.id}/${p}: ${o.name}'s image ${o.image}`);
          if (o.script) assert.ok(ex.files.includes(o.script), `${ex.id}/${p}: ${o.name}'s script ${o.script}`);
        }
      }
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
  await test('cupid.lua has the functions that the editor completes (love-docs.js)', async () => {
    const { CUPID_DOCS } = await import('../love-docs.js');
    const src = fs.readFileSync(lib, 'utf8');
    for (const [name, doc] of Object.entries(CUPID_DOCS)) {
      if (!doc) continue;
      const short = name.replace(/^cupid\./, '');
      const [group, fn] = short.includes('.') ? short.split('.') : [null, short];
      const local = { scene: 'scene', input: 'input', ease: 'ease', json: 'json' }[group];
      const defined = local
        ? new RegExp(`function (?:cupid\\.)?${group}\\.${fn}\\(|function ${local}\\.${fn}\\(`).test(src)
        : new RegExp(`function cupid\\.${fn}\\(`).test(src);
      assert.ok(defined, `${name} isn't defined in cupid.lua`);
    }
  });
}

console.log(`\n${passed} passed${process.exitCode ? ', some FAILED' : ''}`);
