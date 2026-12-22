// Tests for the code editor's suggestions (completions.js, project-names.js)
// on real CodeMirror states, without a page.
//   node platform/app/editor/completions.test.mjs

import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as cm from './vendor/codemirror.js';
import { createLoveCompletions } from './completions.js';
import { createProjectNames, readNames } from './project-names.js';
import { luaSymbols } from './lua-syntax.js';

let passed = 0;
function test(name, fn) {
  try { fn(); passed++; } catch (e) { console.error(`✗ ${name}`); throw e; }
}

const api = JSON.parse(fs.readFileSync(new URL('./love-api.json', import.meta.url)));
const lua = cm.language.StreamLanguage.define(cm.lua.lua);

/** What the editor suggests at the | in main.lua, best first, with the project's other files. */
function suggest(src, files = {}, { explicit = false } = {}) {
  const pos = src.indexOf('|');
  const doc = src.replace('|', '');
  const all = { 'main.lua': doc, ...files };
  const source = createLoveCompletions(api, cm, () => Object.keys(all), () => null, (p) => all[p] ?? null);
  const state = cm.state.EditorState.create({ doc, extensions: [lua] });
  const result = source(new cm.autocomplete.CompletionContext(state, pos, explicit), 'main.lua');
  if (!result) return null;
  // As CodeMirror does: only what the typed text can match, by boost.
  const typed = doc.slice(result.from, pos).toLowerCase();
  return result.options.filter((o) => o.label.toLowerCase().startsWith(typed)).sort((a, b) => (b.boost || 0) - (a.boost || 0));
}
const labels = (...args) => (suggest(...args) || []).map((o) => o.label);
const option = (list, label) => list.find((o) => o.label === label);

const FILES = {
  'enemies.lua': 'score = 0\nMAX_ENEMIES = 12\nlocal hidden = 1\nfunction spawnEnemy(x, y)\n  local e = { x = x, y = y, health = 3 }\n  table.insert(enemies, e)\nend\nenemies = {}\n',
  'player.lua': 'local Player = {}\nPlayer.__index = Player\nPlayer.maxSpeed = 200\nfunction Player.new(x)\n  local self = setmetatable({ x = x }, Player)\n  self.jumpHeight = 40\n  return self\nend\nfunction Player:jump(height)\nend\nreturn Player\n',
  'notes.txt': 'notAName = 1',
};

test('globals that other files set', () => {
  const list = suggest('require("enemies")\nfunction love.load()\n  sp|\nend', FILES);
  assert.equal(option(list, 'spawnEnemy').detail, '(x, y) enemies.lua');
  assert.deepEqual(labels('MAX|', FILES), ['MAX_ENEMIES']);
  assert.ok(labels('sco|', FILES).includes('score'));
  assert.ok(labels('ene|', FILES).includes('enemies'));
  assert.ok(!labels('hid|', FILES).includes('hidden'), "another file's locals aren't visible");
  assert.ok(!labels('notA|', FILES).includes('notAName'), 'only Lua files');
});

test('a name in both files shows once', () => {
  assert.equal(labels('score = score + 1\nsco|', FILES).filter((l) => l === 'score').length, 1);
});

test('globals set inside functions, and several at once', () => {
  const files = { 'a.lua': 'function setup()\n  lives, level = 3, 1\n  local lost = 0\n  lost = lost + 1\n  world.gravity = 9\nend\nonHit = function(a, b) end\n' };
  assert.ok(labels('liv|', files).includes('lives'));
  assert.ok(labels('lev|', files).includes('level'));
  assert.ok(!labels('los|', files).includes('lost'));
  assert.ok(!labels('worl|', files).includes('world'), 'a field of world does not set world');
  assert.equal(option(suggest('onH|', files), 'onHit').detail, '(a, b) a.lua');
});

test('a file with a syntax error keeps the names it had', () => {
  const files = { 'a.lua': 'function setup()\n  lives = 3\nend\nfunction reset() end\n' };
  const names = createProjectNames(() => Object.keys(files), (p) => files[p]);
  assert.deepEqual([...names.globals().keys()], ['setup', 'lives', 'reset']);
  files['a.lua'] += 'function broken(\ncoins = 4\n';
  assert.deepEqual([...names.globals().keys()].sort(), ['broken', 'coins', 'lives', 'reset', 'setup']);
  delete files['a.lua'];
  assert.equal(names.globals().size, 0);
  assert.deepEqual([...readNames('function f(a)\nx = = 1\ny = 2').globals.keys()], ['f', 'x', 'y']);
});

test('b.bulletSize: fields of a loop variable', () => {
  const list = labels('local bullets = {}\ntable.insert(bullets, { bulletSize = 4 })\nfor _, b in ipairs(bullets) do\n  b.bul|\nend');
  assert.equal(list[0], 'bulletSize');
  const other = { 'bullets.lua': 'bullets = {}\nfunction addBullet()\n  table.insert(bullets, { bulletSize = 4 })\nend' };
  assert.ok(labels('for _, b in ipairs(bullets) do\n  b.bul|\nend', other).includes('bulletSize'), 'made in another file');
  assert.ok(labels('for _, b in ipairs(bullets) do\n  b.|\nend', other).includes('bulletSize'), 'right after the period');
});

test('fields after ] and ), and after ..', () => {
  const src = (line) => `local b = { bulletSize = 4 }\n${line}`;
  assert.ok(labels(src('bullets[i].bul|')).includes('bulletSize'));
  assert.ok(labels(src('bullets[#bullets].|')).includes('bulletSize'));
  assert.ok(labels(src('getBullet().bul|')).includes('bulletSize'));
  assert.ok(labels(src('print("Size: "..b.bul|')).includes('bulletSize'));
  assert.ok(labels(src('print(a.."x"..b.bul|')).includes('bulletSize'));
  assert.ok(labels('local score = 1\nprint("Score: "..sco|').includes('score'));
  assert.ok(labels('print("w"..love.graphics.getW|').includes('getWidth'));
  assert.ok(labels('print("x"..math.flo|').includes('floor'));
});

test("a required module's own fields come first", () => {
  const list = suggest('local Player = require("player")\nlocal p = { zoom = 1 }\nPlayer.|', FILES);
  assert.deepEqual(list.slice(0, 3).map((o) => o.label).sort(), ['jump', 'maxSpeed', 'new'].sort());
  assert.equal(option(list, 'new').detail, '(x) player.lua');
  assert.ok(labels('p.jump|', FILES).includes('jumpHeight'), "fields set on self in another file");
  assert.ok(labels('local E = require "lib.enemy"\nE.|', { 'lib/enemy.lua': 'local M = {}\nM.speed = 1\nreturn M -- the module' }).includes('speed'));
});

test('methods of the project’s own tables', () => {
  const list = suggest('local Player = require("player")\nlocal player = Player.new(1)\nplayer:ju|', FILES);
  assert.equal(list[0].label, 'jump');
  assert.equal(list[0].detail, '(height) player.lua');
  assert.ok(labels('function Cat:purr() end\ncats[1]:pu|').includes('purr'));
  const img = labels('local img = love.graphics.newImage("a.png")\nimg:|', FILES);
  assert.ok(img.indexOf('getWidth') < img.indexOf('jump'), "a LÖVE object's own methods first");
});

test('what already worked still does', () => {
  assert.ok(labels('love.gra|').includes('graphics'));
  assert.ok(labels('love.graphics.rect|').includes('rectangle'));
  assert.ok(labels('cupid.tw|').includes('tween'));
  assert.ok(labels('string.for|').includes('format'));
  assert.ok(labels('require("pl|', FILES).includes('player'));
  assert.equal(suggest('-- score.|', FILES), null);
  assert.equal(suggest('x = "score.|"', FILES), null);
  assert.ok(labels('|', FILES, { explicit: true }).includes('spawnEnemy'));
  assert.equal(suggest('|', FILES), null);
});

test('luaSymbols marks what sets a variable', () => {
  const set = (src) => luaSymbols(src).names.filter((n) => n.set).map((n) => [n.id, n.set]);
  assert.deepEqual(set('a = 1\nb, c = 2, 3\nfunction d() end\ne = function() end'), [['global:a', 'value'], ['global:b', 'value'], ['global:c', 'value'], ['global:d', 'function'], ['global:e', 'function']]);
  assert.deepEqual(set('a.b = 1\na[1] = 2\nf(x)\nfunction a.g() end\nfunction a:h() end\nlocal z = 1'), []);
  assert.deepEqual(set('local a\na = 1'), [['local:1', 'value']]);
});

test('the example games have no errors, and read quickly', () => {
  const root = new URL('../../../web/examples/', import.meta.url);
  const text = (p) => fs.readFileSync(new URL(p, root), 'utf8');
  const files = ['platformer/main.lua', 'platformer/player.lua', 'starter/main.lua'];
  const names = createProjectNames(() => files, text);
  assert.ok(names.fields().size > 10);
  const big = `${text('starter/main.lua').replace(/^return.*$/gm, '')}\n`.repeat(40); // about 10,000 lines
  const t = performance.now();
  readNames(big);
  assert.ok(performance.now() - t < 1500, `${Math.round(performance.now() - t)} ms`);
});

console.log(`completions: ${passed} tests passed`);
