// Checks the guides (web/guides/): that each guide's text and its code
// agree, so a learner who types what the guide shows ends up with the code
// in the step's folder. For every guide in index.json:
//
//   - guide.md's title is the one in index.json, and its steps are
//     numbered 1, 2, 3… in order;
//     steps/01/ to steps/NN/ each hold main.lua and conf.lua, and there are
//     no other step folders;
//   - each ```lua block in step N (unless it says nocheck) is in
//     steps/NN/main.lua, or the file it names, as a run of whole lines
//     (line endings and trailing spaces aside);
//   - checkpoints are inside steps, images exist, and links to /editor,
//     /guides/… and #anchors go somewhere that exists;
//   - with "example", the last step's main.lua and conf.lua are the same,
//     byte for byte, as web/examples/<example>/ ("startsFrom", the example
//     whose sprites and sounds a guide's project starts with, must exist);
//   - the HTML holds only the markup that the renderer writes.
//
//   node tools/platform-tests/guides.mjs             checks web/guides
//   node tools/platform-tests/guides.mjs --fixture   checks fixtures/guides and the
//                                                    renderer, and that broken copies
//                                                    of the fixture fail
//
// The renderer (platform/app/guides/markdown.js) is the one the site uses.

import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { allowedUrl, highlightLua, renderGuide, stepFolder } from '../../platform/app/guides/markdown.js';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const GUIDES = join(ROOT, 'web', 'guides');
const EXAMPLES = join(ROOT, 'web', 'examples');
const FIXTURES = fileURLToPath(new URL('./fixtures/', import.meta.url));
const say = (s) => process.stdout.write(`${s}\n`);
const shown = (path) => relative(ROOT, path) || '.';

const isFile = (path) => existsSync(path) && statSync(path).isFile();
const readText = (path) => (isFile(path) ? readFileSync(path, 'utf8') : undefined);

/** A text's lines without line endings or trailing spaces: {lines, first} (first: the index of the first line kept). */
function normalLines(text) {
  const lines = text.replace(/\r\n?/g, '\n').split('\n').map((l) => l.replace(/\s+$/, ''));
  let first = 0;
  while (first < lines.length && !lines[first]) first++;
  while (lines.length > first && !lines.at(-1)) lines.pop();
  return { lines: lines.slice(first), first };
}

/**
 * Whether block's lines are a run of file's lines: null if they are,
 * otherwise the closest place: {matched, at} (the first `matched` lines of
 * the block are the file's lines from `at`, and the next one isn't).
 */
function findRun(block, file) {
  let best = { matched: 0, at: -1 };
  for (let at = 0; at < file.length; at++) {
    let k = 0;
    while (k < block.length && at + k < file.length && file[at + k] === block[k]) k++;
    if (k === block.length) return null;
    if (k > best.matched) best = { matched: k, at };
  }
  return best;
}

// ---------------------------------------------------------------------------
// The HTML may only hold the tags and attributes the renderer writes, and
// links and pictures only to the places it allows.

const TAGS = {
  p: ['class'], h2: ['id'], h3: ['id'], ul: [], ol: ['start'], li: [], code: [], strong: [], em: [], kbd: [],
  a: ['href', 'rel'], div: ['class'], section: ['class'], span: ['class', 'aria-hidden'], pre: ['tabindex'],
  details: ['class'], summary: [], img: ['src', 'alt', 'loading', 'width', 'height'],
};
const VOID = new Set(['img']);

/** What in some HTML isn't markup the renderer writes (an empty list if nothing). */
export function markupProblems(html) {
  const bad = [];
  for (const [token] of html.matchAll(/<[^>]*>?|[^<]+/g)) {
    if (token[0] !== '<') {
      if (token.includes('>')) bad.push(`text with ">" in it: ${token.slice(0, 60)}`);
      continue;
    }
    const close = /^<\/([a-z0-9]+)>$/.exec(token);
    if (close) {
      if (!TAGS[close[1]] || VOID.has(close[1])) bad.push(token);
      continue;
    }
    const m = /^<([a-z0-9]+)((?:\s[a-z-]+="[^"<>]*")*)>$/.exec(token);
    if (!m || !TAGS[m[1]]) {
      bad.push(token);
      continue;
    }
    for (const [, name, value] of m[2].matchAll(/\s([a-z-]+)="([^"]*)"/g)) {
      const ok = TAGS[m[1]].includes(name)
        && (name !== 'href' || allowedUrl(value.replaceAll('&amp;', '&')) !== null)
        && (name !== 'src' || /^\/guide-files\/[a-z0-9-]+\/images\/[\w./-]+$/.test(value) && !value.includes('..'))
        && (name !== 'rel' || value === 'noopener');
      if (!ok) bad.push(`${name}="${value}" in ${token}`);
    }
  }
  return bad;
}

// ---------------------------------------------------------------------------
// The check

const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const KEYS = new Set(['slug', 'title', 'summary', 'level', 'minutes', 'example', 'startsFrom']);

/** The problems with the guides in dir (examples: the editor's examples' folder), as a list of strings. */
export function checkGuides(dir, examples) {
  const problems = [];
  let index;
  try {
    index = JSON.parse(readFileSync(join(dir, 'index.json'), 'utf8'));
  } catch (e) {
    return [`${shown(join(dir, 'index.json'))}: ${e.message}`];
  }
  if (!Array.isArray(index)) return [`${shown(join(dir, 'index.json'))} must be a list: [{"slug": …}, …]`];

  const guides = [];
  const slugs = new Set();
  index.forEach((g, i) => {
    const at = `index.json, guide ${i + 1}`;
    if (!g || typeof g !== 'object' || Array.isArray(g)) {
      problems.push(`${at} isn't an object`);
      return;
    }
    for (const key of Object.keys(g)) if (!KEYS.has(key)) problems.push(`${at}: there's no "${key}" (the keys are ${[...KEYS].join(', ')})`);
    for (const key of ['title', 'summary', 'level']) {
      if (typeof g[key] !== 'string' || !g[key].trim()) problems.push(`${at}: "${key}" must be some text`);
    }
    if (!Number.isFinite(g.minutes) || g.minutes <= 0) problems.push(`${at}: "minutes" must be a number above 0`);
    for (const key of ['example', 'startsFrom']) {
      if (g[key] !== undefined && (typeof g[key] !== 'string' || !/^[\w-]+$/.test(g[key]))) problems.push(`${at}: "${key}" must be an example's id`);
    }
    if (typeof g.startsFrom === 'string' && !isFile(join(examples, g.startsFrom, 'main.lua'))) problems.push(`${at}: "startsFrom" is ${g.startsFrom}, but there's no ${shown(join(examples, g.startsFrom, 'main.lua'))}`);
    if (typeof g.slug !== 'string' || !SLUG.test(g.slug)) {
      problems.push(`${at}: "slug" must be lowercase words and numbers joined by "-"`);
    } else if (slugs.has(g.slug)) {
      problems.push(`${at}: there's already a guide called ${g.slug}`);
    } else {
      slugs.add(g.slug);
      guides.push(g);
    }
  });

  // Render each guide first: links can point at another guide's headings.
  const rendered = [];
  const anchors = new Map();
  for (const g of guides) {
    const folder = join(dir, g.slug);
    const source = readText(join(folder, 'guide.md'));
    if (source === undefined) {
      problems.push(`${g.slug}: ${shown(join(folder, 'guide.md'))} doesn't exist`);
      continue;
    }
    const r = renderGuide(source, { slug: g.slug, file: (step, name) => readText(join(folder, 'steps', stepFolder(step), name)) });
    rendered.push({ g, r, folder });
    anchors.set(g.slug, new Set(r.headings.map((h) => h.id)));
  }

  for (const { g, r, folder } of rendered) {
    const at = (line) => `${g.slug}/guide.md:${line}`;
    for (const p of r.problems) problems.push(`${at(p.line)}: ${p.text}`);
    if (r.title && r.title !== g.title) problems.push(`${at(1)}: the title is "${r.title}", but index.json says "${g.title}" (the page shows index.json's)`);
    for (const bad of markupProblems(r.html)) problems.push(`${g.slug}: the HTML has markup the renderer shouldn't write: ${bad}`);

    // The step folders
    if (!r.steps.length) problems.push(`${g.slug}: guide.md has no steps (## Step 1: …)`);
    const wanted = r.steps.map((_, i) => stepFolder(i + 1));
    const stepsDir = join(folder, 'steps');
    for (const f of wanted) {
      for (const name of ['main.lua', 'conf.lua']) if (!isFile(join(stepsDir, f, name))) problems.push(`${g.slug}: steps/${f}/${name} is missing`);
    }
    const folders = existsSync(stepsDir) ? readdirSync(stepsDir).filter((f) => !f.startsWith('.')) : [];
    for (const f of folders) if (!wanted.includes(f)) problems.push(`${g.slug}: steps/${f} is there, but guide.md has ${wanted.length} steps`);

    // The code blocks
    for (const block of r.code) {
      if (block.nocheck || block.step === null) continue;
      const rel = `steps/${stepFolder(block.step)}/${block.file}`;
      const text = readText(join(folder, rel));
      if (text === undefined) {
        problems.push(`${at(block.line)}: this code block in step ${block.step} is from ${rel}, which doesn't exist`);
        continue;
      }
      const { lines, first } = normalLines(block.code);
      if (!lines.length) continue;
      const fileLines = normalLines(text).lines;
      const miss = findRun(lines, fileLines);
      if (!miss) continue;
      const wrong = lines[miss.matched];
      const where = miss.at < 0
        ? `The block's first line isn't anywhere in ${rel}.`
        : `In ${rel}, the lines before it match from line ${miss.at + 1}, but line ${miss.at + miss.matched + 1} there is ${fileLines[miss.at + miss.matched] === undefined ? 'past the end of the file' : `"${fileLines[miss.at + miss.matched]}"`}.`;
      problems.push(`${at(block.line + 1 + first + miss.matched)}: step ${block.step}: this line of a code block doesn't match ${rel}:\n      "${wrong}"\n    ${where}`);
    }

    // Images and links
    for (const img of r.images) if (!isFile(join(folder, img.path))) problems.push(`${at(img.line)}: ${img.path} doesn't exist`);
    for (const link of r.links) {
      if (!link.allowed) continue;
      const bad = linkProblem(link.url, g.slug, slugs, anchors, examples);
      if (bad) problems.push(`${at(link.line)}: ${bad}`);
    }

    // The example the guide ends with
    if (g.example !== undefined && r.steps.length) {
      const last = stepFolder(r.steps.length);
      for (const name of ['main.lua', 'conf.lua']) {
        const ours = join(stepsDir, last, name);
        const theirs = join(examples, g.example, name);
        if (!isFile(theirs)) problems.push(`${g.slug}: "example" is ${g.example}, but ${shown(theirs)} doesn't exist`);
        else if (isFile(ours) && !readFileSync(ours).equals(readFileSync(theirs))) problems.push(`${g.slug}: steps/${last}/${name} isn't the same as ${shown(theirs)}`);
      }
    }
  }
  return problems;
}

/** What's wrong with a link in a guide (one that the renderer allows), or null. */
function linkProblem(url, slug, slugs, anchors, examples) {
  const hashAt = url.indexOf('#');
  const path = (hashAt < 0 ? url : url.slice(0, hashAt)).split('?')[0];
  const hash = hashAt < 0 ? null : url.slice(hashAt + 1);
  if (url.startsWith('#')) return anchors.get(slug).has(hash) ? null : `${url} isn't a heading in this guide`;
  if (path === '/editor' || path.startsWith('/editor/')) {
    if (path !== '/editor' && path !== '/editor/') return `${url} isn't the editor's address (/editor/)`;
    if (hash === null || hash === '') return null;
    const template = /^template=([\w-]+)$/.exec(hash);
    if (!template) return `${url}: the editor only opens #template=<an example's id>`;
    return isFile(join(examples, template[1], 'main.lua')) ? null : `${url}: there's no example called ${template[1]}`;
  }
  if (path.startsWith('/guides/')) {
    const other = path.slice('/guides/'.length).replace(/\/$/, '');
    if (!slugs.has(other)) return `${url}: there's no guide called ${other}`;
    if (hash && anchors.has(other) && !anchors.get(other).has(hash)) return `${url}: #${hash} isn't a heading in ${other}`;
  }
  return null;
}

// ---------------------------------------------------------------------------
// web/guides

function checkReal() {
  if (!isFile(join(GUIDES, 'index.json'))) {
    say(`${shown(GUIDES)}/index.json doesn't exist yet, so there are no guides to check.`);
    return 0;
  }
  let count = 0;
  try {
    const index = JSON.parse(readFileSync(join(GUIDES, 'index.json'), 'utf8'));
    count = Array.isArray(index) ? index.length : 0;
    if (Array.isArray(index)) {
      const listed = new Set(index.map((g) => g?.slug));
      for (const f of readdirSync(GUIDES)) {
        if (!f.startsWith('.') && statSync(join(GUIDES, f)).isDirectory() && !listed.has(f)) say(`  note: ${shown(join(GUIDES, f))} isn't in index.json, so the site doesn't show it`);
      }
    }
  } catch { /* checkGuides says what's wrong */ }
  const problems = checkGuides(GUIDES, EXAMPLES);
  for (const p of problems) say(`  FAIL ${p}`);
  if (!problems.length && !count) say(`${shown(GUIDES)}/index.json lists no guides yet.`);
  else say(`\n${count} ${count === 1 ? 'guide' : 'guides'} checked, ${problems.length} ${problems.length === 1 ? 'problem' : 'problems'}`);
  return problems.length ? 1 : 0;
}

// ---------------------------------------------------------------------------
// --fixture: the fixture passes, the renderer is safe, and broken copies fail

let passed = 0;
let failed = 0;
function test(name, fn) {
  try {
    fn();
    passed++;
    say(`  ok  ${name}`);
  } catch (e) {
    failed++;
    say(`  FAIL ${name}\n       ${String(e?.stack || e).split('\n').slice(0, 8).join('\n       ')}`);
  }
}

const FIXTURE_GUIDES = join(FIXTURES, 'guides');
const FIXTURE_EXAMPLES = join(FIXTURES, 'examples');

function render(source) {
  return renderGuide(source, { slug: 'fixture-game', file: () => 'x = 1\n', imageSize: () => ({ width: 40, height: 30 }) });
}

/** A copy of the fixture, changed by change(dir), checked: its problems. */
function brokenCopy(change) {
  const dir = mkdtempSync(join(tmpdir(), 'cupid-guides-'));
  try {
    cpSync(FIXTURE_GUIDES, join(dir, 'guides'), { recursive: true });
    cpSync(FIXTURE_EXAMPLES, join(dir, 'examples'), { recursive: true });
    change(join(dir, 'guides'), join(dir, 'examples'));
    return checkGuides(join(dir, 'guides'), join(dir, 'examples'));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** Replaces a text in a file (it must be there). */
function edit(path, from, to) {
  const text = readFileSync(path, 'utf8');
  assert.ok(text.includes(from), `${from} isn't in ${path}`);
  writeFileSync(path, text.replace(from, to));
}

const BROKEN = [
  ['a code block that isn\'t in its step\'s file', (g) => edit(join(g, 'fixture-game/guide.md'), '    x = x - speed * dt\n  end\n```', '    x = x - speed\n  end\n```'),
    /^fixture-game\/guide\.md:\d+: step 2: this line of a code block doesn't match steps\/02\/main\.lua:\n\s+" {4}x = x - speed"\n.*line 7 there is " {4}x = x - speed \* dt"/m],
  ['a conf.lua block that isn\'t in conf.lua', (g) => edit(join(g, 'fixture-game/guide.md'), '  t.window.height = 600\n```', '  t.window.height = 601\n```'), /step 1: .*doesn't match steps\/01\/conf\.lua/],
  ['steps out of order', (g) => edit(join(g, 'fixture-game/guide.md'), '## Step 2: Move it', '## Step 3: Move it'), /should start "## Step 2:"/],
  ['a step heading in the wrong form', (g) => edit(join(g, 'fixture-game/guide.md'), '## Step 2: Move it', '## Step 2 - Move it'), /write step headings like/],
  ['a missing step file', (g) => rmSync(join(g, 'fixture-game/steps/02/conf.lua')), /steps\/02\/conf\.lua is missing/],
  ['an extra step folder', (g) => cpSync(join(g, 'fixture-game/steps/02'), join(g, 'fixture-game/steps/03'), { recursive: true }), /steps\/03 is there, but guide\.md has 2 steps/],
  ['a checkpoint outside a step', (g) => edit(join(g, 'fixture-game/guide.md'), '## Before you start\n', '## Before you start\n\n::: checkpoint\n'), /a checkpoint must be inside a step/],
  ['a link to a heading that isn\'t there', (g) => edit(join(g, 'fixture-game/guide.md'), '(#step-1-draw-a-heart)', '(#step-1)'), /#step-1 isn't a heading in this guide/],
  ['a link to a guide that isn\'t there', (g) => edit(join(g, 'fixture-game/guide.md'), '(/guides/fixture-more)', '(/guides/fixture-less)'), /there's no guide called fixture-less/],
  ['a link to an example that isn\'t there', (g) => edit(join(g, 'fixture-game/guide.md'), '(/editor/)', '(/editor/#template=nope)'), /there's no example called nope/],
  ['an image that isn\'t there', (g) => edit(join(g, 'fixture-game/guide.md'), '(images/01.png)', '(images/02.png)'), /images\/02\.png doesn't exist/],
  ['an image outside the guide', (g) => edit(join(g, 'fixture-game/guide.md'), '(images/01.png)', '(../../../etc/passwd)'), /images must be .* not "\.\.\/\.\.\/\.\.\/etc\/passwd"/],
  ['a link that isn\'t allowed', (g) => edit(join(g, 'fixture-game/guide.md'), '(/guides/fixture-more)', '(javascript:alert(1))'), /the link to "javascript:alert\(1\)" isn't allowed/],
  ['a last step that isn\'t its example', (_, ex) => edit(join(ex, 'fixture-example/main.lua'), 'local speed = 200', 'local speed = 250'), /steps\/02\/main\.lua isn't the same as .*fixture-example\/main\.lua/],
  ['a missing guide.md', (g) => rmSync(join(g, 'fixture-more/guide.md')), /fixture-more\/guide\.md doesn't exist/],
  ['a title that isn\'t the one in index.json', (g) => edit(join(g, 'fixture-more/guide.md'), '# Add a score', '# Add a high score'), /fixture-more\/guide\.md:1: the title is "Add a high score", but index\.json says "Add a score"/],
  ['a mistake in index.json', (g) => edit(join(g, 'index.json'), '"minutes": 5', '"minute": 5'), /there's no "minute"/],
  ['a guide that starts from an example that isn\'t there', (g) => edit(join(g, 'index.json'), '"minutes": 5', '"minutes": 5, "startsFrom": "nope"'), /"startsFrom" is nope, but there's no/],
];

const NASTY = `# A guide with <b>HTML</b> in it

<script>alert(1)</script>

[x](javascript:alert(1)) [y](//evil.example/) [z](data:text/html,hi) [w](JAVASCRIPT:alert(1))

![a](../../etc/passwd)

![b](/etc/passwd)

![c](https://evil.example/x.png)

<img src=x onerror=alert(1)>

## Step 1: A <i>step</i> "quoted" & more

> **Try it:** <iframe src="https://evil.example"></iframe>

- <a href="javascript:alert(1)">click</a>
- \`<script>\` [[<b>]]

\`\`\`lua conf.lua
print("</code></pre><script>alert(1)</script>") -- <img src=x onerror=alert(1)>
\`\`\`

\`\`\`text" onmouseover="alert(1)
x
\`\`\`

::: checkpoint main.lua" onclick="alert(1)

::: checkpoint
`;

function checkFixture() {
  say('The fixture');
  test('the fixture guides pass the check', () => {
    assert.deepEqual(checkGuides(FIXTURE_GUIDES, FIXTURE_EXAMPLES), []);
  });

  say('\nThe renderer');
  const fixture = renderGuide(readFileSync(join(FIXTURE_GUIDES, 'fixture-game/guide.md'), 'utf8'), {
    slug: 'fixture-game',
    file: (step, name) => readText(join(FIXTURE_GUIDES, 'fixture-game/steps', stepFolder(step), name)),
  });
  const html = fixture.html;
  test('the title, the sections and the steps', () => {
    assert.equal(fixture.title, 'Make a heart move');
    assert.deepEqual(fixture.toc.map((s) => [s.id, s.step, s.title]), [
      ['before-you-start', null, 'Before you start'], ['step-1-draw-a-heart', 1, 'Draw a heart'], ['step-2-move-it', 2, 'Move it'], ['what-next', null, 'What next'],
    ]);
    assert.match(html, /^<div class="g-intro"><p>This guide is a test fixture for <code>tools\/platform-tests\/guides\.mjs<\/code>\./);
    assert.match(html, /<section class="box g-sec g-step"><h2 id="step-1-draw-a-heart"><span class="g-num" aria-hidden="true">1<\/span><span class="sr-only">Step 1: <\/span>Draw a heart<\/h2>/);
    assert.match(html, /<h3 id="why-a-circle">Why a circle\?<\/h3>/);
    assert.ok(html.endsWith('</section>'));
    // Ids: no accents or apostrophes, no repeats, and none of the page's own ids.
    assert.deepEqual(render('# T\n\n## Draw LÖVE’s `heart`\n\n## Main\n\n### Main\n').headings.map((h) => h.id), ['draw-loves-heart', 'main-2', 'main-3']);
  });
  test('lists, keys, links, bold and italic', () => {
    assert.match(html, /<ul><li>Open the <a href="\/editor\/">editor<\/a> in another tab\.<\/li><li>Make a new project with <kbd>Ctrl<\/kbd> \+ <kbd>N<\/kbd>\.<\/li><li>If you get stuck, read <a href="https:\/\/love2d\.org\/wiki\/Main_Page" rel="noopener">the LÖVE wiki<\/a> or ask in the Hack Club Slack\.<\/li><\/ul>/);
    assert.match(html, /<ol><li>Press <kbd>F5<\/kbd>\.<\/li><li>Hold the left arrow\.<\/li><\/ol>/);
    assert.match(html, /<strong><code>love\.draw<\/code><\/strong>/);
    assert.match(html, /the <em>easiest<\/em> shape/);
    assert.match(render('# T\n\n3. three\n4. four\n\n2 * 3 * 4 and a*b\n').html, /<ol start="3"><li>three<\/li><li>four<\/li><\/ol><p>2 \* 3 \* 4 and a\*b<\/p>/);
  });
  test('callouts of each kind', () => {
    assert.match(html, /<div class="g-callout note"><p>You don&#39;t need to install anything\./);
    assert.match(html, /<div class="g-callout try"><p><strong>Try it:<\/strong> Press <kbd>F5<\/kbd>\./);
    assert.match(html, /<div class="g-callout why"><p><strong>Why\?<\/strong> A circle is the <em>easiest<\/em> shape to draw\.<\/p><p>You can make it look like a heart later\.<\/p><\/div>/);
    assert.match(html, /<div class="g-callout help"><p><strong>If it doesn&#39;t work:<\/strong>/);
  });
  test('code blocks: highlighted Lua, a file label, plain text, and no copy button', () => {
    assert.match(html, /<div class="g-code"><pre tabindex="0"><code><span class="hl-c">-- A heart in the middle of the window\.<\/span>\n<span class="hl-k">local<\/span> x, y = <span class="hl-n">400<\/span>, <span class="hl-n">300<\/span><\/code><\/pre><\/div>/);
    assert.match(html, /<div class="g-code"><div class="g-code-file">conf\.lua<\/div><pre tabindex="0"><code> {2}t\.window\.width = <span class="hl-n">800<\/span>/);
    assert.match(html, /<div class="g-code"><pre tabindex="0"><code>Error: main\.lua:1: unexpected symbol near &#39;\*&#39;<\/code><\/pre><\/div>/);
    assert.ok(!/button|copy/i.test(html));
  });
  test('images and checkpoints', () => {
    assert.equal(render('# T\n\n![A heart](images/01.png)\n').html, '<div class="g-intro"><p class="g-img"><img src="/guide-files/fixture-game/images/01.png" alt="A heart" loading="lazy" width="40" height="30"></p></div>');
    assert.match(html, /<details class="g-checkpoint"><summary>Your whole main\.lua after step 1<\/summary><div class="g-code"><pre tabindex="0"><code><span class="hl-c">-- A heart in the middle/);
    assert.match(html, /<summary>Your whole conf\.lua after step 2<\/summary>[^]*?t\.window\.title = <span class="hl-s">&quot;Moving heart&quot;<\/span>/);
  });
  test('the Lua highlighter: keywords, strings, comments and numbers, escaped', () => {
    assert.equal(highlightLua('local s = "<b>" -- </script>'), '<span class="hl-k">local</span> s = <span class="hl-s">&quot;&lt;b&gt;&quot;</span> <span class="hl-c">-- &lt;/script&gt;</span>');
    assert.equal(highlightLua("--[[ a\nb ]] x = [==[ ]] ]==] .. 'it\\'s' .. 0x1F + 1e3 - .5 + x1 + t.end_"),
      '<span class="hl-c">--[[ a\nb ]]</span> x = <span class="hl-s">[==[ ]] ]==]</span> .. <span class="hl-s">&#39;it\\&#39;s&#39;</span> .. <span class="hl-n">0x1F</span> + <span class="hl-n">1e3</span> - <span class="hl-n">.5</span> + x1 + t.end_');
    assert.equal(highlightLua('if not done then return nil end'), '<span class="hl-k">if</span> <span class="hl-k">not</span> done <span class="hl-k">then</span> <span class="hl-k">return</span> <span class="hl-k">nil</span> <span class="hl-k">end</span>');
    assert.equal(highlightLua('s = "a\nb'), 's = <span class="hl-s">&quot;a\n</span>b');
  });
  test('the renderer is safe: HTML, scripts, javascript: links and odd image paths stay text', () => {
    const r = render(NASTY);
    assert.deepEqual(markupProblems(r.html), []);
    assert.ok(!/<(script|iframe|b|i)\b/i.test(r.html), r.html);
    assert.ok(!/<a href="(?!\/guide|#)/.test(r.html.replace(/<a href="https:\/\//g, '')), 'a link that isn\'t allowed');
    assert.ok(!/javascript:/i.test(r.html.match(/<[^>]*>/g).join('')), 'javascript: in a tag');
    assert.ok(!/\son[a-z]+=/i.test(r.html.match(/<[^>]*>/g).join('')), 'an event handler in a tag');
    assert.equal((r.html.match(/<img /g) || []).length, 0, 'an image from outside the guide');
    assert.match(r.html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
    assert.match(r.html, /&lt;img src=x onerror=alert\(1\)&gt;/);
    assert.match(r.html, /!\[a\]\(\.\.\/\.\.\/etc\/passwd\)/);
    assert.match(r.html, /<p>x y z w<\/p>/);
    assert.equal(r.title, 'A guide with <b>HTML</b> in it');
    for (const want of [/link to "javascript:alert\(1\)"/, /link to "\/\/evil\.example\/"/, /link to "data:text\/html,hi"/, /not "\.\.\/\.\.\/etc\/passwd"/, /not "\/etc\/passwd"/, /not "https:\/\/evil\.example\/x\.png"/, /not ```text"/, /isn't a checkpoint/]) {
      assert.ok(r.problems.some((p) => want.test(p.text)), `no problem like ${want}: ${JSON.stringify(r.problems)}`);
    }
  });
  test('only the markup the renderer writes passes the markup check', () => {
    for (const bad of ['<script>', '<img src="x" onerror="alert(1)">', '<a href="javascript:alert(1)">', '<a href="//evil.example/">', '<img src="/guide-files/x/images/../../a.png">', '<div style="x">', '<p>a > b</p>']) {
      assert.notDeepEqual(markupProblems(bad), [], bad);
    }
  });

  say('\nBroken copies of the fixture fail');
  for (const [name, change, want] of BROKEN) {
    test(name, () => {
      const problems = brokenCopy(change);
      assert.ok(problems.some((p) => want.test(p)), `no problem like ${want}:\n${problems.join('\n')}`);
    });
  }

  say(`\n${passed} passed, ${failed} failed`);
  return failed ? 1 : 0;
}

if (import.meta.main) process.exit(process.argv.includes('--fixture') ? checkFixture() : checkReal());
