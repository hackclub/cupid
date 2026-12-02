// Checks the reference pages (web/docs/): each one renders without
// problems, its links go somewhere, and cupid.md documents every public
// part of cupid.lua and nothing that isn't there.
//
//   node tools/platform-tests/docs.mjs

import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { renderGuide } from '../../platform/app/guides/markdown.js';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const DOCS = join(ROOT, 'web', 'docs');
const LIB = join(ROOT, 'platform', 'app', 'editor', 'lua', 'cupid.lua');
const say = (s) => process.stdout.write(`${s}\n`);

let passed = 0;
let failed = 0;
function test(name, fn) {
  try {
    fn();
    passed++;
    say(`  ok  ${name}`);
  } catch (e) {
    failed++;
    say(`  FAIL ${name}\n       ${String(e?.message || e).split('\n').join('\n       ')}`);
  }
}

/** The public parts of cupid.lua: functions, fields, easings, default actions and handle methods. */
function libraryApi(lua) {
  const names = new Set();
  const add = (re, prefix) => { for (const m of lua.matchAll(re)) names.add(prefix + m[1]); };
  add(/^function cupid\.(\w+)\(/gm, 'cupid.');
  add(/^cupid\.(\w+) =/gm, 'cupid.');
  add(/^local cupid = \{ (\w+) =/gm, 'cupid.');
  add(/^function json\.(\w+)\(/gm, 'cupid.json.');
  add(/^function input\.(\w+)\(/gm, 'cupid.input.');
  add(/^local input = \{ (\w+) =/gm, 'cupid.input.');
  add(/^function events\.(\w+)\(/gm, 'cupid.'); // copied onto cupid: for name, fn in pairs(events)
  add(/^function Handle:(\w+)\(/gm, 'handle:');
  const easings = [...lua.matchAll(/^function ease\.(\w+)\(/gm)].map((m) => m[1]);
  const actions = [...lua.matchAll(/^input\.bind\("(\w+)",/gm)].map((m) => m[1]);
  return { names, easings, actions };
}

const index = JSON.parse(readFileSync(join(DOCS, 'index.json'), 'utf8'));
const lua = readFileSync(LIB, 'utf8');
const api = libraryApi(lua);

say('The reference pages (web/docs)');

for (const doc of index) {
  const source = readFileSync(join(DOCS, `${doc.slug}.md`), 'utf8');
  const r = renderGuide(source, { slug: doc.slug });
  test(`${doc.slug}.md renders without problems`, () => {
    assert.deepEqual(r.problems.map((p) => `line ${p.line}: ${p.text}`), []);
    assert.equal(r.title, doc.title, 'its # title is the one in index.json');
    assert.equal(r.steps.length, 0, 'reference pages have no steps');
  });
  test(`${doc.slug}.md's links go somewhere`, () => {
    const ids = new Set(r.headings.map((h) => h.id));
    for (const { url } of r.links) {
      if (url.startsWith('#')) assert.ok(ids.has(url.slice(1)), `no heading has the id ${url}`);
      else if (url.startsWith('/docs/') && url.endsWith('.lua')) assert.ok(existsSync(join(ROOT, 'platform', 'app', 'editor', 'lua', url.slice(6))), `${url} isn't served`);
      else if (url.startsWith('/docs/')) assert.ok(index.some((d) => `/docs/${d.slug}` === url.split('#')[0]), `there's no page ${url}`);
      else if (url.startsWith('/guides/')) assert.ok(existsSync(join(ROOT, 'web', 'guides', url.slice(8).split('#')[0], 'guide.md')), `there's no guide ${url}`);
    }
  });
}

test('the guides\' links to these pages go to a page and a section that exist', () => {
  const ids = new Map(index.map((d) => [d.slug, new Set(renderGuide(readFileSync(join(DOCS, `${d.slug}.md`), 'utf8')).headings.map((h) => h.id))]));
  const guides = JSON.parse(readFileSync(join(ROOT, 'web', 'guides', 'index.json'), 'utf8'));
  let checked = 0;
  for (const g of guides) {
    const r = renderGuide(readFileSync(join(ROOT, 'web', 'guides', g.slug, 'guide.md'), 'utf8'), { slug: g.slug });
    for (const { url } of r.links) {
      const m = /^\/docs\/([\w-]+)(?:#(.+))?$/.exec(url);
      if (!m) continue;
      checked++;
      assert.ok(ids.has(m[1]), `${g.slug} links to ${url}, and there's no page /docs/${m[1]}`);
      if (m[2]) assert.ok(ids.get(m[1]).has(m[2]), `${g.slug} links to ${url}, and that page has no heading with the id ${m[2]}`);
    }
  }
  assert.ok(checked > 0, 'the guides link to the reference');
});

const cupidDoc = readFileSync(join(DOCS, 'cupid.md'), 'utf8');
test('cupid.md has a heading for every function and field in cupid.lua', () => {
  const headings = cupidDoc.split('\n').filter((l) => l.startsWith('### ')).join('\n');
  const missing = [...api.names].filter((n) => !n.startsWith('handle:') && !headings.includes(n));
  assert.deepEqual(missing, [], 'add a "### name" section for each');
  assert.ok(cupidDoc.includes('handle:cancel()'), 'handle:cancel() is documented');
});
test('cupid.md lists every easing and every action that cupid.lua binds', () => {
  assert.ok(api.easings.length >= 10 && api.actions.length >= 4, 'found the easings and actions in cupid.lua');
  for (const e of api.easings) assert.ok(cupidDoc.includes(`"${e}"`), `the easing "${e}" isn't listed`);
  for (const a of api.actions) assert.ok(cupidDoc.includes(`- \`"${a}"\``), `the action "${a}" isn't in the list of actions`);
});
test('everything that cupid.md calls cupid.something is in cupid.lua', () => {
  const known = new Set([...api.names, ...api.easings.map((e) => `cupid.ease.${e}`), 'cupid.ease', 'cupid.input', 'cupid.json', 'cupid.lua']);
  const used = new Set([...cupidDoc.matchAll(/\bcupid\.[\w.]*\w/g)].map((m) => m[0]));
  assert.deepEqual([...used].filter((n) => !known.has(n)), []);
});
test('the version in cupid.md is the library\'s', () => {
  const version = /local cupid = \{ version = "([^"]+)" \}/.exec(lua)?.[1];
  assert.ok(version, 'cupid.lua has a version');
  assert.ok(cupidDoc.includes(`\`"${version}"\``), `cupid.md says the version is "${version}"`);
});

say(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
