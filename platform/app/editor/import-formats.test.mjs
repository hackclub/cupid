// Tests for import-formats.js.
//   node platform/app/editor/import-formats.test.mjs

import assert from 'node:assert/strict';
import { needsPng, pngPathFor, formatWarning, pastedItems } from './import-formats.js';

assert.deepEqual(['a.gif', 'art/B.AVIF', 'x.ico', 'a.png', 'a.webp', 'a.jpg', 'main.lua', 'gif'].map(needsPng), [true, true, true, false, false, false, false, false]);

assert.equal(pngPathFor('art/dance.gif'), 'art/dance.png');
assert.equal(pngPathFor('v1.2/dance.old.GIF'), 'v1.2/dance.old.png');
assert.equal(pngPathFor('a.gif', (p) => ['a.png', 'a-2.png'].includes(p)), 'a-3.png');

assert.equal(formatWarning(['a.ogg', 'b.png', 'c.ttf', 'main.lua']), '');
assert.equal(formatWarning(['music/a.m4a', 'b.opus']), 'LÖVE can’t play a.m4a, b.opus. Use .ogg, .mp3 or .wav instead.');
assert.equal(formatWarning(['a.aac', 'b.aac', 'c.aac', 'd.aac', 'e.aac']), 'LÖVE can’t play a.aac, b.aac, c.aac and 2 more. Use .ogg, .mp3 or .wav instead.');
assert.match(formatWarning(['f.woff2']), /ttf/);

const paste = (names, taken) => pastedItems(names.map((name) => ({ name })), (p) => (taken || []).includes(p)).map((i) => i.path);
assert.deepEqual(paste(['image.png']), ['sprites/pasted.png']);
assert.deepEqual(paste(['image.png', 'image.png'], ['sprites/pasted.png']), ['sprites/pasted-2.png', 'sprites/pasted-3.png']);
assert.deepEqual(paste(['hero.png', 'jump.wav']), ['hero.png', 'jump.wav']);

console.log('import-formats: tests passed');
