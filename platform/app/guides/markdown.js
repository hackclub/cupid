// The guides (web/guides/<slug>/guide.md) are written in a small, strict
// subset of Markdown, and this turns one into HTML. Everything in the guide
// is escaped: raw HTML shows as text, and only the markup below is written.
//
//   # Title                    the first line
//   ## Section, ### Sub        headings, each with an id made from its text
//   ## Step 3: Draw Cupid      starts step 3 (its code is in steps/03/)
//   text                       a paragraph: lines joined until a blank line
//   - item, 1. item            bullet and numbered lists
//   > text                     a callout: "try" if it starts with **Try it:**,
//                              "help" with **If it doesn't work:**, "why" with
//                              **Why?**, otherwise "note"
//   ![alt](images/03.png)      an image, on a line of its own
//   ```lua [file] [nocheck]    a code block (```text for plain text)
//   ::: checkpoint [file]      the whole file after this step, folded away
//   `code`, **bold**, *italic*, [text](url), [[F5]] (a key), inside text
//
// Links must start with /, # or https://; any other link is just its text.
// Besides the HTML, renderGuide() returns what tools/platform-tests/guides.mjs
// checks: the steps, code blocks, checkpoints, images, links and problems.

import { escapeHtml, highlightLua } from './lua.js';

export { escapeHtml, highlightLua };

const FENCE = /^```(.*)$/;
const FENCE_END = /^```\s*$/;
const HEADING = /^(##|###) (\S.*)$/;
const OTHER_HEADING = /^(#|#{4,6}) /;
const STEP = /^Step (\d+): (\S.*)$/;
const BULLET = /^- \S/;
const NUMBERED = /^(\d+)\. \S/;
const IMAGE = /^!\[([^\]]*)\]\(([^()\s]*)\)$/;
const CALLOUT = /^>( |$)/;
const CHECKPOINT = /^:::\s*checkpoint(?:\s+(\S+))?\s*$/;
const FILE_NAME = /^[\w-]+\.\w+$/;
// In the guide's images/ folder: no "..", no absolute path, no scheme.
const IMAGE_PATH = /^images\/(?:[\w-][\w.-]*\/)*[\w-][\w.-]*\.(?:png|jpe?g|gif|webp)$/i;
const CALLOUTS = [
  [/^\*\*Try it:\*\*/, 'try'],
  [/^\*\*If it doesn['’]t work:\*\*/, 'help'],
  [/^\*\*Why\?\*\*/, 'why'],
];
// Ids the page itself uses (the layout's and pages/guides/[slug].vue's), which a heading mustn't take.
const PAGE_IDS = ['main', 'toasts', 'topbar-account', 'coins-chip', '__nuxt', 'teleports', 'guide-title', 'guide-toc', 'guide-toc-title', 'guide-next', 'guide-next-title'];

/** A step's folder name: 3 → "03". */
export const stepFolder = (n) => String(n).padStart(2, '0');

/** A heading's id: "Step 3: Draw LÖVE's heart" → "step-3-draw-loves-heart". */
export function slugify(text) {
  return text.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    .replace(/['’]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'section';
}

/** A URL a guide may link to (a path on this site, #anchor or https://…), or null. */
export function allowedUrl(url) {
  if (!url || /[\s\\<>"'`\u0000-\u001f\u007f]/.test(url)) return null;
  const ok = url.startsWith('https://') ? url.length > 8 : url[0] === '#' || (url[0] === '/' && url[1] !== '/');
  return ok ? url : null;
}

// ---------------------------------------------------------------------------
// Inline text: parsed into nodes, which become HTML (or plain text, for ids
// and the table of contents).

/** Where the label of a link that opens at i ends (its "]"), or -1. Keys ([[F5]]) may be inside. */
function labelEnd(s, i) {
  for (let j = i + 1; j < s.length; j++) {
    if (s.startsWith('[[', j) && s.indexOf(']]', j + 2) > 0) {
      j = s.indexOf(']]', j + 2) + 1;
    } else if (s[j] === '[') {
      return -1;
    } else if (s[j] === ']') {
      return s[j + 1] === '(' ? j : -1;
    }
  }
  return -1;
}

/** Where the ")" that ends a link's URL starting at i is (parentheses inside it must pair up), or -1. */
function urlEnd(s, i) {
  let depth = 0;
  for (let j = i; j < s.length; j++) {
    if (s[j] === '(') depth++;
    else if (s[j] === ')' && depth-- === 0) return j;
  }
  return -1;
}

/** Where the * or ** that closes emphasis opened just before `from` is, skipping `code`; -1 if none. */
function closer(s, from, marker) {
  for (let j = from + 1; j < s.length; j++) {
    if (s[j] === '`' && s.indexOf('`', j + 1) > 0) {
      j = s.indexOf('`', j + 1);
    } else if (s.startsWith(marker, j) && !/\s/.test(s[j - 1])) {
      if (marker === '*' && (s[j + 1] === '*' || s[j - 1] === '*')) continue;
      return j;
    }
  }
  return -1;
}

function inlineHtml(nodes) {
  return nodes.map((n) => {
    if (n.t === 'text') return escapeHtml(n.v);
    if (n.t === 'code') return `<code>${escapeHtml(n.v)}</code>`;
    if (n.t === 'kbd') return `<kbd>${escapeHtml(n.v)}</kbd>`;
    if (n.t === 'strong') return `<strong>${inlineHtml(n.c)}</strong>`;
    if (n.t === 'em') return `<em>${inlineHtml(n.c)}</em>`;
    if (n.t === 'link') return `<a href="${escapeHtml(n.href)}"${n.href.startsWith('https://') ? ' rel="noopener"' : ''}>${inlineHtml(n.c)}</a>`;
    return inlineHtml(n.c); // a link that isn't allowed: only its text
  }).join('');
}

const inlineText = (nodes) => nodes.map((n) => (n.c ? inlineText(n.c) : n.v)).join('');

// ---------------------------------------------------------------------------

/**
 * Renders a guide.md. options: slug (for image addresses), file(step, name)
 * (the text of steps/NN/<name>, or undefined) and imageSize(path)
 * ({width, height} of an image, or undefined).
 *
 * Returns {title, html, toc, steps, headings, code, checkpoints, images,
 * links, problems}. toc: the ## sections, [{id, text, step, title}] (step is
 * null for sections that aren't steps). problems: [{line, text}], the
 * guide's mistakes (it still renders).
 */
export function renderGuide(source, { slug = '', file = () => undefined, imageSize = () => undefined } = {}) {
  const lines = String(source).replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').split('\n').map((s, i) => ({ s, n: i + 1 }));
  const out = { title: '', html: '', toc: [], steps: [], headings: [], code: [], checkpoints: [], images: [], links: [], problems: [] };
  const ids = new Set(PAGE_IDS);
  let line = 1; // the line being read, for problems
  let step = null; // the step being read
  let sections = 0;
  const problem = (text) => out.problems.push({ line, text });

  function inline(s) {
    const nodes = [];
    let text = '';
    const add = (node) => {
      if (text) nodes.push({ t: 'text', v: text });
      text = '';
      nodes.push(node);
    };
    for (let i = 0; i < s.length;) {
      const c = s[i];
      if (c === '`' && s.indexOf('`', i + 1) > i + 1) {
        const end = s.indexOf('`', i + 1);
        add({ t: 'code', v: s.slice(i + 1, end) });
        i = end + 1;
        continue;
      }
      if (s.startsWith('[[', i)) {
        const end = s.indexOf(']]', i + 2);
        const key = end > 0 ? s.slice(i + 2, end) : '';
        if (key && key.length <= 24 && !/[[\]]/.test(key)) {
          add({ t: 'kbd', v: key });
          i = end + 2;
          continue;
        }
      }
      if (c === '[' && s[i - 1] !== '!') {
        const mid = labelEnd(s, i);
        const end = mid > 0 ? urlEnd(s, mid + 2) : -1;
        if (end > 0) {
          const url = s.slice(mid + 2, end);
          const href = allowedUrl(url);
          out.links.push({ line, url, allowed: Boolean(href) });
          if (!href) problem(`the link to "${url}" isn't allowed: links start with /, # or https://`);
          add({ t: href ? 'link' : 'span', href, c: inline(s.slice(i + 1, mid)) });
          i = end + 1;
          continue;
        }
      }
      if (c === '*') {
        const marker = s[i + 1] === '*' ? '**' : '*';
        const start = i + marker.length;
        const end = s[start] && !/[\s*]/.test(s[start]) ? closer(s, start, marker) : -1;
        if (end > 0) {
          add({ t: marker === '**' ? 'strong' : 'em', c: inline(s.slice(start, end)) });
          i = end + marker.length;
          continue;
        }
      }
      text += c;
      i++;
    }
    if (text) nodes.push({ t: 'text', v: text });
    return nodes;
  }

  function uniqueId(base) {
    let id = base;
    for (let k = 2; ids.has(id); k++) id = `${base}-${k}`;
    ids.add(id);
    return id;
  }

  const codeHtml = (body, label) => `<div class="g-code">${label ? `<div class="g-code-file">${escapeHtml(label)}</div>` : ''}<pre tabindex="0"><code>${body}</code></pre></div>`;
  const fileHtml = (name, text) => (name.endsWith('.lua') ? highlightLua(text) : escapeHtml(text));

  function heading(level, text) {
    const nodes = inline(text);
    const plain = inlineText(nodes);
    const id = uniqueId(slugify(plain));
    out.headings.push({ line, level, id, text: plain });
    if (level === 3) return `<h3 id="${id}">${inlineHtml(nodes)}</h3>`;
    const open = sections++ ? '</section>' : '</div>';
    const m = STEP.exec(text);
    if (!m) {
      if (/^step\s*\d/i.test(plain)) problem(`write step headings like "## Step 3: Draw Cupid", not "## ${text}"`);
      step = null;
      out.toc.push({ id, text: plain, step: null, title: plain });
      return `${open}<section class="box g-sec"><h2 id="${id}">${inlineHtml(nodes)}</h2>`;
    }
    step = Number(m[1]);
    const expected = out.steps.length + 1;
    if (step !== expected) problem(`this is step ${expected}, so its heading should start "## Step ${expected}:" (steps are numbered 1, 2, 3… in order)`);
    const titleNodes = inline(m[2]);
    out.steps.push({ line, number: step, id, title: inlineText(titleNodes) });
    out.toc.push({ id, text: plain, step, title: inlineText(titleNodes) });
    return `${open}<section class="box g-sec g-step"><h2 id="${id}"><span class="g-num" aria-hidden="true">${step}</span><span class="sr-only">Step ${step}: </span>${inlineHtml(titleNodes)}</h2>`;
  }

  function codeBlock(info, code) {
    const words = info.trim().split(/\s+/).filter(Boolean);
    const lang = words.shift() || 'text';
    let name = null;
    let nocheck = false;
    if (lang !== 'lua' && lang !== 'text') problem(`code blocks start with \`\`\`lua or \`\`\`text, not \`\`\`${lang}`);
    for (const w of words) {
      if (w === 'nocheck') nocheck = true;
      else if (FILE_NAME.test(w) && !name) name = w;
      else problem(`"${w}" after \`\`\`${lang} isn't a file name or "nocheck"`);
    }
    if (lang === 'lua') out.code.push({ line, step, file: name || 'main.lua', nocheck, code });
    return codeHtml(lang === 'lua' ? highlightLua(code) : escapeHtml(code), name);
  }

  function checkpoint(text) {
    const m = CHECKPOINT.exec(text);
    if (!m || (m[1] && !FILE_NAME.test(m[1]))) {
      problem(`"${text}" isn't a checkpoint: write "::: checkpoint" or "::: checkpoint conf.lua"`);
      return `<p>${escapeHtml(text)}</p>`;
    }
    const name = m[1] || 'main.lua';
    if (step === null) {
      problem('a checkpoint must be inside a step');
      return '';
    }
    out.checkpoints.push({ line, step, file: name });
    const content = file(step, name);
    if (content == null) {
      problem(`the checkpoint shows steps/${stepFolder(step)}/${name}, which doesn't exist`);
      return '';
    }
    const body = fileHtml(name, content.replace(/\r\n?/g, '\n').replace(/\n+$/, ''));
    return `<details class="g-checkpoint"><summary>Your whole ${escapeHtml(name)} after step ${step}</summary>${codeHtml(body, null)}</details>`;
  }

  function image(alt, path) {
    if (!IMAGE_PATH.test(path)) {
      problem(`images must be png, jpg, gif or webp files in this guide's images/ folder, not "${path}"`);
      return `<p>${escapeHtml(`![${alt}](${path})`)}</p>`;
    }
    if (!alt.trim()) problem(`${path} needs alt text: ![what the picture shows](${path})`);
    out.images.push({ line, path, alt });
    const size = imageSize(path);
    const dims = size && size.width > 0 && size.height > 0 ? ` width="${Math.round(size.width)}" height="${Math.round(size.height)}"` : '';
    return `<p class="g-img"><img src="/guide-files/${escapeHtml(slug)}/${path}" alt="${escapeHtml(alt.trim())}" loading="lazy"${dims}></p>`;
  }

  /** Whether a line starts a block (and so ends a paragraph or a list). */
  const startsBlock = (s, top) => FENCE.test(s) || IMAGE.test(s.trim()) || BULLET.test(s) || NUMBERED.test(s)
    || (top && (HEADING.test(s) || OTHER_HEADING.test(s) || s.startsWith(':::') || CALLOUT.test(s)));

  /** The HTML of some lines. top: false inside a callout, where headings, checkpoints and callouts are text. */
  function blocks(ls, top) {
    let html = '';
    for (let i = 0; i < ls.length;) {
      const { s } = ls[i];
      line = ls[i].n;
      let m;
      if (!s.trim()) {
        i++;
      } else if ((m = FENCE.exec(s))) {
        let j = i + 1;
        while (j < ls.length && !FENCE_END.test(ls[j].s)) j++;
        if (j === ls.length) problem('this code block has no closing ```');
        html += codeBlock(m[1], ls.slice(i + 1, j).map((l) => l.s).join('\n'));
        i = j + 1;
      } else if (top && (m = HEADING.exec(s))) {
        html += heading(m[1].length, m[2].trim());
        i++;
      } else if (top && s.startsWith(':::')) {
        html += checkpoint(s.trim());
        i++;
      } else if ((m = IMAGE.exec(s.trim()))) {
        html += image(m[1], m[2]);
        i++;
      } else if (top && CALLOUT.test(s)) {
        let j = i;
        while (j < ls.length && CALLOUT.test(ls[j].s)) j++;
        const inner = ls.slice(i, j).map((l) => ({ s: l.s.replace(/^> ?/, ''), n: l.n }));
        const first = inner.find((l) => l.s.trim())?.s.trim() || '';
        const kind = CALLOUTS.find(([re]) => re.test(first))?.[1] || 'note';
        html += `<div class="g-callout ${kind}">${blocks(inner, false)}</div>`;
        line = ls[i].n;
        i = j;
      } else if (BULLET.test(s) || NUMBERED.test(s)) {
        const item = BULLET.test(s) ? BULLET : NUMBERED;
        const items = [];
        let j = i;
        for (; j < ls.length && ls[j].s.trim(); j++) {
          const t = ls[j].s;
          if (item.test(t)) {
            items.push({ text: t.replace(/^(-|\d+\.) /, '').trim(), n: ls[j].n });
          } else if (startsBlock(t, top)) {
            break;
          } else {
            line = ls[j].n;
            if (/^\s+(- |\d+\. )/.test(t)) problem('lists inside lists aren\'t supported');
            items[items.length - 1].text += ` ${t.trim()}`;
          }
        }
        const tag = item === BULLET ? 'ul' : 'ol';
        const first = item === NUMBERED ? Number(NUMBERED.exec(s)[1]) : 1;
        const lis = items.map((it) => {
          line = it.n;
          return `<li>${inlineHtml(inline(it.text))}</li>`;
        });
        html += `<${tag}${first !== 1 ? ` start="${first}"` : ''}>${lis.join('')}</${tag}>`;
        i = j;
      } else {
        const parts = [];
        let j = i;
        for (; j < ls.length && ls[j].s.trim() && (j === i || !startsBlock(ls[j].s, top)); j++) parts.push(ls[j].s.trim());
        const text = parts.join(' ');
        if (top && OTHER_HEADING.test(s)) problem('only ## and ### headings are allowed after the title');
        if (/!\[[^\]]*\]\(/.test(text)) problem('an image must be on a line of its own');
        html += `<p>${inlineHtml(inline(text))}</p>`;
        i = j;
      }
    }
    return html;
  }

  const title = /^# (\S.*)$/.exec(lines[0]?.s ?? '');
  if (title) out.title = inlineText(inline(title[1].trim()));
  else problem('the first line must be the guide\'s title: "# Title"');
  const body = blocks(lines.slice(title ? 1 : 0), true);
  out.html = `<div class="g-intro">${body}${sections ? '</section>' : '</div>'}`.replace('<div class="g-intro"></div>', '');
  return out;
}
