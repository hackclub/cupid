// Tests for code-docs.js's DOM-free parts: finding the call being typed,
// reading signatures and a file's functions, and looking names up.
//   node platform/app/editor/code-docs.test.mjs

import assert from 'node:assert/strict';
import fs from 'node:fs';
import { callAt, parseSignature, luaDefinitions, createDocs } from './code-docs.js';

let passed = 0;
function test(name, fn) {
  try { fn(); passed++; } catch (e) { console.error(`✗ ${name}`); throw e; }
}

// Just enough of CodeMirror's Text for callAt.
function doc(text) {
  const starts = [0];
  for (let i = 0; i < text.length; i++) if (text[i] === '\n') starts.push(i + 1);
  return {
    lineAt(pos) { let n = 0; while (n + 1 < starts.length && starts[n + 1] <= pos) n++; return { number: n + 1, from: starts[n] }; },
    line(n) { return { from: starts[n - 1] }; },
    sliceString: (a, b) => text.slice(a, b),
  };
}
const at = (src) => { const pos = src.indexOf('|'); const text = src.replace('|', ''); return callAt(doc(text), pos); };

test('callAt finds the callee and the argument', () => {
  assert.deepEqual(at('love.graphics.rectangle("fill", 10, |'), { callee: 'love.graphics.rectangle', open: 23, arg: 2 });
  assert.equal(at('x = math.max(a, b)|'), null);
  assert.equal(at('print(|').arg, 0);
  assert.equal(at('player:move(dx, |').callee, 'player:move');
});

test('callAt skips strings, comments and tables', () => {
  assert.equal(at('print("a, b, (", |').arg, 1);
  assert.equal(at('f(a, -- x, y\n  |').arg, 1);
  assert.equal(at('f({1, 2, 3}, |').arg, 1);
  assert.equal(at('f({1, 2, |').arg, 0);
  assert.equal(at('f([[a, b]], |').arg, 1);
  assert.equal(at('love.graphics.print("hi|').arg, 0);
});

test('callAt stops at a function body and at definitions', () => {
  assert.equal(at('cupid.after(1, function()\n  x = |'), null);
  assert.equal(at('cupid.after(1, function()\n  print(|').callee, 'print');
  assert.equal(at('cupid.after(1, function() end, |').arg, 2);
  assert.equal(at('function love.update(|'), null);
  assert.equal(at('for i = 1, 10 do\n  print(i, |').arg, 1);
  assert.equal(at('if x then f(|').callee, 'f');
});

test('parseSignature', () => {
  assert.deepEqual(parseSignature('string.find (s, pattern [, init [, plain]])').map((a) => [a.name, a.opt]), [['s', false], ['pattern', false], ['init', true], ['plain', true]]);
  assert.deepEqual(parseSignature('print (···)').map((a) => a.name), ['...']);
  assert.deepEqual(parseSignature('target, seconds, goal, easing?, onDone?').map((a) => a.opt), [false, false, false, true, true]);
});

test('luaDefinitions reads functions and their comments', () => {
  const defs = luaDefinitions('-- Moves the player.\n--   player:move(1, 0)\nfunction Player:move(dx, dy)\nend\nlocal function helper(a)\nend\nM.go = function(x, y) end\n');
  assert.deepEqual(defs.get('Player:move').args.map((a) => a.name), ['dx', 'dy']);
  assert.equal(defs.get('Player:move').doc, 'Moves the player.\n    player:move(1, 0)');
  assert.equal(defs.get('helper').line, 5);
  assert.deepEqual(defs.get('M.go').args.map((a) => a.name), ['x', 'y']);
});

const api = JSON.parse(fs.readFileSync(new URL('./love-api.json', import.meta.url)));
const apiDocs = JSON.parse(fs.readFileSync(new URL('./api-docs.json', import.meta.url)));
const cupid = fs.readFileSync(new URL('./lua/cupid.lua', import.meta.url), 'utf8');
const files = { 'main.lua': 'function Player:jump(height)\nend\n', 'cupid.lua': cupid };
const docs = createDocs({
  api, docs: apiDocs,
  inferType: (text, receiver) => (/img$/.test(receiver) ? 'Texture' : null),
  sources: { paths: () => ['main.lua'], text: (p) => files[p] ?? null },
});
const r = (chain) => docs.resolve(chain, { path: 'main.lua' });

test('resolve: LÖVE, Lua, cupid.lua and the project', () => {
  assert.equal(r('love.graphics.rectangle').variants[0].args[0].type, 'DrawMode');
  assert.ok(docs.enums.DrawMode.c.some(([n]) => n === 'fill'));
  assert.equal(r('love.update').kind, 'callback');
  assert.equal(r('love.graphics').kind, 'module');
  assert.ok(r('love.graphics.newTextBatch'), 'LÖVE 12 names fall back to love-docs.js');
  assert.equal(r('MouseJoint:setFrequency').note, 'Not in LÖVE 12.');
  assert.equal(r('love.graphics.newText').note, undefined);
  assert.ok(r('Texture:renderTo'), 'Canvas methods are on Texture in LÖVE 12');
  assert.ok(r('Shape:setFriction'), 'Fixture methods are on Shape in LÖVE 12');
  assert.equal(r('string.format').link.label, 'Lua manual');
  assert.equal(r('print').variants[0].args[0].name, '...');
  assert.equal(r('math.pi').kind, 'value');
  assert.deepEqual(r('name:upper').variants[0].args, [], 's:upper() drops s');
  assert.equal(r('img:getWidth').title, 'Texture:getWidth');
  assert.equal(r('cupid.tween').variants[0].args.length, 5);
  assert.match(r('cupid.move').desc, /solid/, 'from the comment in cupid.lua');
  assert.equal(r('p:jump').variants[0].args[0].name, 'height');
  assert.equal(r('nothing.here'), null);
});

console.log(`code-docs: ${passed} tests passed`);
