// Docs in the code editor, the way an IDE shows them: hover a name to read
// its documentation, and while you type a call's arguments its signature
// shows above the cursor with the current argument marked.
//
// VS Code gets this from a language server (for Lua, LuaLS, with LÖVE's
// definitions generated from love-api). This does the same lookups in the
// browser, from:
//   api-docs.json (tools/build-api-docs.sh): the LÖVE wiki's docs from
//     love-api, and the Lua 5.1 reference manual.
//   love-docs.js: hand-written signatures, for names LÖVE 12 added and for
//     cupid.lua.
//   The project's Lua files and cupid.lua: their functions, with the
//   comment lines above them as the docs.
//
// createDocs(...) returns { resolve, callAt, infoFor }; docExtensions(cm, get)
// returns the CodeMirror extensions, which ask get() for that object (it's
// null until the docs load, and then they show nothing).

import { CALLBACKS, DOCS, METHOD_DOCS, CUPID_DOCS } from './love-docs.js';

// A small element helper (not ui.js's, so that this file loads in Node for the tests).
function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === '') continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v);
  }
  for (const c of children.flat()) if (c != null && c !== false && c !== '') el.append(c instanceof Node ? c : String(c));
  return el;
}

const LUA_LIBS = new Set(['string', 'math', 'table', 'os', 'io', 'coroutine', 'debug', 'utf8', 'package', 'bit']);
const KEYWORDS = new Set(['and', 'break', 'do', 'else', 'elseif', 'end', 'false', 'for', 'function', 'if', 'in', 'local', 'nil', 'not', 'or', 'repeat', 'return', 'then', 'true', 'until', 'while', 'goto']);
// LÖVE 12 types whose methods love-api (LÖVE 11.5) documents under other types.
const TYPE_ALIASES = { Texture: ['Texture', 'Canvas', 'Image'], TextBatch: ['Text'], Shape: ['Shape', 'Fixture'] };
const CHAIN_END = /([A-Za-z_]\w*(?:\s*[.:]\s*[A-Za-z_]\w*)*)\s*$/;

/** Splits a written signature ('a, b?, [c, d]' or 'string.find (s, pattern [, init [, plain]])') into arguments. */
export function parseSignature(sig) {
  let s = sig.trim();
  const open = s.indexOf('(');
  if (open >= 0 && s.endsWith(')')) s = s.slice(open + 1, -1);
  const args = [];
  let depth = 0;
  for (const m of s.matchAll(/\[|\]|···|\.\.\.|[A-Za-z_][\w]*\??/g)) {
    const t = m[0];
    if (t === '[') depth++;
    else if (t === ']') depth = Math.max(0, depth - 1);
    else if (t === '···' || t === '...') args.push({ name: '...', opt: true });
    else args.push({ name: t.replace(/\?$/, ''), opt: depth > 0 || t.endsWith('?') });
  }
  return args;
}

/** The functions in a Lua file: 'Player:update' -> { args, doc, line }. */
export function luaDefinitions(text) {
  const defs = new Map();
  const lines = text.split('\n');
  const re = /^\s*(?:local\s+)?(?:function\s+([A-Za-z_][\w.:]*)\s*\(([^)]*)\)|([A-Za-z_][\w.]*)\s*=\s*function\s*\(([^)]*)\))/;
  for (let i = 0; i < lines.length; i++) {
    const m = re.exec(lines[i]);
    if (!m) continue;
    const name = m[1] || m[3];
    const params = (m[2] ?? m[4]).split(',').map((p) => p.trim()).filter(Boolean);
    // The comment lines right above it.
    const doc = [];
    for (let j = i - 1; j >= 0; j--) {
      const c = /^\s*--(?!\[)\s?(.*)$/.exec(lines[j]);
      if (!c) break;
      doc.unshift(c[1]);
    }
    if (!defs.has(name)) defs.set(name, { args: params.map((p) => ({ name: p, opt: false })), doc: commentText(doc), line: i + 1 });
  }
  return defs;
}

// Comment lines to text: a line that starts with two or more spaces is code.
function commentText(lines) {
  const out = [];
  for (const l of lines) {
    if (/^ {2,}\S/.test(l)) out.push(`    ${l.replace(/^ {2}/, '')}`);
    else if (!l.trim()) out.push('');
    else if (out.length && out[out.length - 1] && !out[out.length - 1].startsWith('    ')) out[out.length - 1] += ` ${l.trim()}`;
    else out.push(l.trim());
  }
  return out.join('\n').replace(/\n(?! {4})/g, '\n\n').replace(/\n{3,}/g, '\n\n').trim();
}

/**
 * Where a call's arguments are being typed at pos: { callee, open, arg } or
 * null. It reads Lua from a few hundred lines up, skipping strings and
 * comments, and stops at blocks (a function body passed as an argument isn't
 * the call's arguments).
 */
export function callAt(doc, pos) {
  const startLine = Math.max(1, doc.lineAt(pos).number - 300);
  const from = doc.line(startLine).from;
  const text = doc.sliceString(from, pos);
  const stack = [];
  let pendingDo = 0;
  let i = 0;
  const n = text.length;
  const longBracket = (at) => { const m = /^\[(=*)\[/.exec(text.slice(at, at + 64)); return m ? m[1].length : -1; };
  while (i < n) {
    const c = text[i];
    if (c === '-' && text[i + 1] === '-') {
      const lvl = text[i + 2] === '[' ? longBracket(i + 2) : -1;
      if (lvl >= 0) {
        const end = text.indexOf(`]${'='.repeat(lvl)}]`, i + 4 + lvl);
        if (end < 0) return null; // in a comment
        i = end + lvl + 2;
      } else {
        const end = text.indexOf('\n', i);
        if (end < 0) return null;
        i = end + 1;
      }
      continue;
    }
    if (c === '"' || c === "'") {
      let j = i + 1;
      while (j < n && text[j] !== c && text[j] !== '\n') j += text[j] === '\\' ? 2 : 1;
      i = j + 1; // an unclosed string runs to the cursor: still in the call
      continue;
    }
    if (c === '[') {
      const lvl = longBracket(i);
      if (lvl >= 0) {
        const end = text.indexOf(`]${'='.repeat(lvl)}]`, i + 2 + lvl);
        if (end < 0) { i = n; continue; }
        i = end + lvl + 2;
        continue;
      }
    }
    if (c === '(' || c === '{' || c === '[') { stack.push({ ch: c, at: i, commas: 0 }); i++; continue; }
    if (c === ')' || c === '}' || c === ']') {
      const want = c === ')' ? '(' : c === '}' ? '{' : '[';
      const k = stack.map((f) => f.ch).lastIndexOf(want);
      if (k >= 0) stack.length = k;
      i++;
      continue;
    }
    if (c === ',') { if (stack.length) stack[stack.length - 1].commas++; i++; continue; }
    if (/[A-Za-z_]/.test(c)) {
      let j = i + 1;
      while (j < n && /\w/.test(text[j])) j++;
      const word = text.slice(i, j);
      if (text[i - 1] !== '.' && text[i - 1] !== ':') {
        if (word === 'function' || word === 'if' || word === 'repeat') stack.push({ ch: 'B' });
        else if (word === 'while' || word === 'for') { stack.push({ ch: 'B' }); pendingDo++; }
        else if (word === 'do') { if (pendingDo) pendingDo--; else stack.push({ ch: 'B' }); }
        else if (word === 'end' || word === 'until') {
          const k = stack.map((f) => f.ch).lastIndexOf('B');
          if (k >= 0) stack.length = k;
        }
      }
      i = j;
      continue;
    }
    i++;
  }
  for (let k = stack.length - 1; k >= 0; k--) {
    const f = stack[k];
    if (f.ch === 'B') return null;
    if (f.ch !== '(') continue;
    const before = text.slice(Math.max(0, f.at - 200), f.at);
    const m = CHAIN_END.exec(before);
    if (!m) return null;
    const callee = m[1].replace(/\s+/g, '');
    if (KEYWORDS.has(callee.split(/[.:]/)[0])) return null;
    if (/\bfunction\s+$/.test(before.slice(0, before.length - m[0].length))) return null; // a definition
    return { callee, open: from + f.at, arg: f.commas };
  }
  return null;
}

/** The dotted name that ends at `to` in the line (for hover). */
function chainEndingAt(line, to) {
  const m = CHAIN_END.exec(line.slice(0, to));
  return m ? m[1].replace(/\s+/g, '') : null;
}

export function createDocs({ api, docs, inferType, sources }) {
  const love = docs?.love || { mods: {}, fns: {}, types: {}, enums: {} };
  const lua = docs?.lua || {};
  const callbackNames = new Map(CALLBACKS.map((c) => [c[0], c]));

  const fromLove = (title, f, extra = {}) => ({
    title, desc: f.d,
    variants: f.v.map((v) => ({
      desc: v.d,
      args: v.a.map(([name, type, desc, def]) => ({ name, type, desc, def, opt: def != null })),
      rets: v.r.map(([name, type, desc]) => ({ name, type, desc })),
    })),
    ...extra,
  });
  const fromSig = (title, sig, desc, extra = {}) => ({ title, desc, variants: [{ args: parseSignature(sig), rets: [] }], ...extra });

  function loveFn(path) {
    const [mod, fn] = path.includes('.') ? path.split('.') : [null, path];
    const title = `love.${path}`;
    const missing = mod && api?.modules?.[mod] && !api.modules[mod].includes(fn);
    const note = missing ? 'Not in LÖVE 12.' : undefined;
    const link = { href: `https://love2d.org/wiki/${title}`, label: 'LÖVE wiki' };
    if (love.fns[title]) return fromLove(title, love.fns[title], { link, note, kind: callbackNames.has(path) ? 'callback' : 'function' });
    if (DOCS[path]) return fromSig(title, DOCS[path][0], DOCS[path][1], { link, kind: 'function' });
    if (callbackNames.has(path)) { const [, args, d] = callbackNames.get(path); return fromSig(title, args, d, { link, kind: 'callback' }); }
    if (!mod && (love.mods[path] != null || api?.modules?.[path])) {
      return { title, desc: love.mods[path] || '', variants: [], kind: 'module', link };
    }
    return null;
  }

  function method(type, name) {
    const seen = new Set();
    const walk = (t) => {
      if (!t || seen.has(t)) return null;
      seen.add(t);
      const doc = love.types[t];
      if (doc?.m?.[name]) return { owner: t, f: doc.m[name] };
      for (const s of doc?.s || []) { const r = walk(s); if (r) return r; }
      return null;
    };
    let found = null;
    for (const t of TYPE_ALIASES[type] || [type]) if ((found = walk(t))) break;
    const title = `${type}:${name}`;
    const missing = api?.types?.[type] && !api.types[type].includes(name);
    const note = missing ? 'Not in LÖVE 12.' : undefined;
    if (found) {
      return fromLove(title, found.f, { kind: 'method', note, link: { href: `https://love2d.org/wiki/${found.owner}:${name}`, label: 'LÖVE wiki' } });
    }
    const d = METHOD_DOCS[title];
    if (d) return fromSig(title, d[0], d[1], { kind: 'method' });
    return null;
  }

  // The LÖVE types that have a method with this name (for a receiver whose type isn't known).
  function typesWithMethod(name) {
    const out = [];
    for (const [t, ms] of Object.entries(api?.types || {})) if (ms.includes(name)) out.push(t);
    return out;
  }

  function luaEntry(name, { self = false } = {}) {
    const e = lua[name];
    if (!e) return null;
    const manual = name.startsWith('utf8.') ? '5.3' : '5.1';
    const r = fromSig(name, e.s, e.d, { kind: 'function', link: { href: `https://www.lua.org/manual/${manual}/manual.html#pdf-${name}`, label: 'Lua manual' } });
    if (self) r.variants[0].args = r.variants[0].args.slice(1); // s:upper() is string.upper(s)
    if (!/\(/.test(e.s)) { r.variants = []; r.kind = 'value'; }
    return r;
  }

  function cupidEntry(name) {
    const d = CUPID_DOCS[name];
    const def = defs('cupid.lua').get(name);
    if (d) return fromSig(name, d[0], d[1], { kind: 'function' });
    if (def) return { title: name, desc: def.doc, variants: [{ args: def.args, rets: [] }], kind: 'function', where: 'cupid.lua' };
    if (d === null) return { title: name, desc: '', variants: [], kind: 'module' };
    return null;
  }

  // Definitions in the project's files and cupid.lua, cached by text.
  const defCache = new Map();
  function defs(path) {
    const text = sources.text(path);
    if (text == null) return new Map();
    const hit = defCache.get(path);
    if (hit && hit.text === text) return hit.defs;
    const d = luaDefinitions(text);
    defCache.set(path, { text, defs: d });
    return d;
  }
  function userDef(chain, currentPath) {
    const paths = [currentPath, ...sources.paths().filter((p) => p !== currentPath && p.endsWith('.lua'))];
    const dotted = chain.replace(':', '.');
    const last = chain.split(/[.:]/).pop();
    const mk = (name, d, path) => ({
      title: name, desc: d.doc, variants: [{ args: d.args, rets: [] }], kind: 'function',
      where: `${path}:${d.line}`, self: name.includes(':') && !chain.includes(':') ? 'add' : !name.includes(':') && chain.includes(':') ? 'drop' : null,
    });
    for (const p of paths) {
      for (const [name, d] of defs(p)) if (name.replace(':', '.') === dotted) return mk(name, d, p);
    }
    if (!chain.includes('.') && !chain.includes(':')) return null;
    // obj:method() or self.method(): any function with that name.
    for (const p of paths) {
      for (const [name, d] of defs(p)) if (/[.:]/.test(name) && name.split(/[.:]/).pop() === last) return mk(name, d, p);
    }
    return null;
  }

  /** The docs for a dotted name like 'love.graphics.draw', 'player:update' or 'string.format', or null. */
  function resolve(chain, { text = '', path = '' } = {}) {
    if (!chain) return null;
    const parts = chain.split(/[.:]/);
    const isMethod = chain.lastIndexOf(':') > chain.lastIndexOf('.');
    const root = parts[0];
    if (root === 'love') {
      if (parts.length === 2) return loveFn(parts[1]);
      if (parts.length === 3) return loveFn(`${parts[1]}.${parts[2]}`);
      return null;
    }
    if (root === 'cupid') return cupidEntry(parts.join('.'));
    if (parts.length === 1) {
      return luaEntry(root) || (LUA_LIBS.has(root) ? { title: root, desc: '', variants: [], kind: 'module' } : null) || userDef(chain, path);
    }
    if (LUA_LIBS.has(root) && parts.length === 2 && !isMethod) return luaEntry(chain) || userDef(chain, path);
    const name = parts[parts.length - 1];
    const receiver = chain.slice(0, chain.length - name.length - 1);
    if (isMethod) {
      // A LÖVE type name itself ('Image:getWidth'), or a variable whose type we can guess.
      const type = (api?.types?.[receiver] || love.types[receiver]) ? receiver : inferType?.(text, receiver);
      if (type) { const r = method(type, name); if (r) return r; }
      const own = userDef(chain, path);
      if (own) return own;
      if (lua[`string.${name}`]) return luaEntry(`string.${name}`, { self: true });
      const ts = typesWithMethod(name);
      const best = ts.find((t) => METHOD_DOCS[`${t}:${name}`]) || ts[0];
      if (best) return method(best, name);
      return null;
    }
    return userDef(chain, path);
  }

  return { resolve, callAt, chainEndingAt, enums: love.enums, about: docs?.about };
}

// ---------------------------------------------------------------------------
// Drawing the docs

function inlineText(s) {
  // `code` spans
  return s.split(/(`[^`]+`)/).map((p) => (p.startsWith('`') && p.endsWith('`') && p.length > 2 ? h('code', {}, p.slice(1, -1)) : p));
}

/** Plain doc text to paragraphs and code blocks; `limit` keeps the first paragraphs only. */
export function docText(text, limit = Infinity) {
  const out = [];
  const paras = (text || '').split(/\n{2,}/);
  for (const p of paras) {
    if (out.length >= limit) break;
    const lines = p.split('\n');
    if (lines.every((l) => l.startsWith('    ') || !l.trim())) {
      out.push(h('pre', { class: 'cm-doc-code' }, lines.map((l) => l.slice(4)).join('\n')));
    } else {
      out.push(h('p', {}, ...lines.flatMap((l, i) => (i ? [h('br'), ...inlineText(l)] : inlineText(l)))));
    }
  }
  return out;
}

function argText(a) {
  return [h('span', { class: 'cm-doc-arg' }, a.name), a.opt ? '?' : '', a.type ? h('span', { class: 'cm-doc-type' }, `: ${a.type}`) : ''];
}

function signatureLine(entry, v, current = -1) {
  const args = v?.args || [];
  const parts = [];
  args.forEach((a, i) => {
    if (i) parts.push(', ');
    const on = i === current || (i < current && a.name === '...' && i === args.length - 1) || (current >= args.length && i === args.length - 1 && a.name === '...');
    parts.push(h('span', { class: on ? 'cm-doc-current' : '' }, ...argText(a)));
  });
  const rets = v?.rets || [];
  return h('div', { class: 'cm-doc-sig' },
    h('span', { class: 'cm-doc-name' }, entry.title), '(', ...parts, ')',
    rets.length ? h('span', { class: 'cm-doc-type' }, `: ${rets.map((r) => r.type || r.name).join(', ')}`) : '');
}

function enumList(docs, type) {
  const e = docs.enums?.[type];
  if (!e) return null;
  return h('ul', { class: 'cm-doc-enum' }, ...e.c.map(([name, d]) => h('li', {}, h('code', {}, `"${name}"`), d ? ` ${d}` : '')));
}

function footer(entry) {
  const bits = [];
  if (entry.where) bits.push(h('span', {}, entry.where));
  if (entry.link) bits.push(h('a', { href: entry.link.href, target: '_blank', rel: 'noopener' }, `${entry.link.label} ↗`));
  return bits.length ? h('div', { class: 'cm-doc-foot' }, ...bits) : null;
}

/** The hover card: the first signature, the description, its arguments and returns, then the other ways to call it. */
export function hoverCard(docs, entry) {
  const [first, ...others] = entry.variants;
  const rows = (label, list) => (list.length
    ? [h('div', { class: 'cm-doc-label' }, label), h('dl', { class: 'cm-doc-args' }, ...list.flatMap((a) => [
      h('dt', {}, ...argText(a), a.def != null && a.def !== 'nil' ? h('span', { class: 'cm-doc-type' }, ` = ${a.def}`) : ''),
      h('dd', {}, ...(a.desc ? docText(a.desc, 2) : []), enumList(docs, a.type)),
    ]))]
    : []);
  return h('div', { class: 'cm-doc' },
    first ? signatureLine(entry, first) : h('div', { class: 'cm-doc-sig' }, h('span', { class: 'cm-doc-name' }, entry.title)),
    entry.note ? h('div', { class: 'cm-doc-note' }, entry.note) : null,
    h('div', { class: 'cm-doc-body' },
      ...docText(entry.desc),
      ...(first ? [...docText(first.desc), ...rows('Arguments', first.args.filter((a) => a.desc || a.type)), ...rows('Returns', first.rets)] : []),
      ...(others.length ? [h('div', { class: 'cm-doc-label' }, 'Other forms'), ...others.map((v) => signatureLine(entry, v))] : [])),
    footer(entry));
}

/** Picks the variant that fits the arguments typed so far. */
function pickVariant(entry, arg) {
  const vs = entry.variants;
  const i = vs.findIndex((v) => v.args.length > arg || v.args.some((a) => a.name === '...'));
  return i < 0 ? Math.max(0, vs.length - 1) : i;
}

// ---------------------------------------------------------------------------
// CodeMirror

// prefs(): the editor's settings. hoverDocs: docs on hover. signatureHelp:
// while typing a call, 'full' (its signature and docs), 'short' (only the
// signature, a few lines tall) or 'off' (Ctrl+Shift+Space still shows it).
export function docExtensions(cm, get, getContext, prefs = () => ({})) {
  const { state: S, view: V } = cm;

  const hover = V.hoverTooltip((view, pos, side) => {
    const docs = get();
    if (!docs || prefs().hoverDocs === false) return null;
    const line = view.state.doc.lineAt(pos);
    const off = pos - line.from;
    const t = line.text;
    let s = off, e = off;
    while (s > 0 && /\w/.test(t[s - 1])) s--;
    while (e < t.length && /\w/.test(t[e])) e++;
    if (s === e || (s === off && side < 0) || (e === off && side > 0)) return null;
    // Not in comments or strings.
    const before = t.slice(0, s);
    if (/--/.test(before.replace(/(["'])(?:\\.|(?!\1).)*\1/g, ''))) return null;
    if (((before.match(/"/g) || []).length % 2) || ((before.match(/'/g) || []).length % 2)) return null;
    if (KEYWORDS.has(t.slice(s, e)) || /^\d/.test(t.slice(s, e))) return null;
    const chain = chainEndingAt(t, e);
    const entry = docs.resolve(chain, { text: view.state.doc.toString(), ...getContext() });
    if (!entry) return null;
    return { pos: line.from + s, end: line.from + e, above: true, create: () => ({ dom: hoverCard(docs, entry) }) };
  }, { hoverTime: 350 });

  // Signature help: { open, entry, arg, variant, chosen } or null.
  const pickEffect = S.StateEffect.define();
  const hideEffect = S.StateEffect.define();
  const showEffect = S.StateEffect.define();

  const compute = (st, prev, { force = false } = {}) => {
    const docs = get();
    const sel = st.selection.main;
    if (!docs || !sel.empty) return null;
    const call = callAt(st.doc, sel.head);
    if (!call) return null;
    if (!force && prev?.hidden === call.open) return { hidden: call.open };
    // Off: only after Ctrl+Shift+Space, and then until the call ends.
    if (!force && !prev?.entry && prefs().signatureHelp === 'off') return null;
    const entry = docs.resolve(call.callee, { text: st.doc.toString(), ...getContext() });
    if (!entry || !entry.variants.length) return null;
    // A method defined with ':' called with '.', or the other way round.
    const arg = call.arg + (entry.self === 'drop' ? 1 : entry.self === 'add' ? -1 : 0);
    if (arg < 0) return null;
    const chosen = prev && prev.open === call.open && prev.chosen != null ? prev.chosen : null;
    return { open: call.open, entry, arg, chosen, variant: chosen ?? pickVariant(entry, arg) };
  };

  const field = S.StateField.define({
    create: () => null,
    update(value, tr) {
      for (const e of tr.effects) {
        if (e.is(hideEffect)) return value?.open != null ? { hidden: value.open } : null;
        if (e.is(showEffect)) return compute(tr.state, value, { force: true });
        if (e.is(pickEffect) && value?.entry) {
          const n = value.entry.variants.length;
          const v = (value.variant + e.value + n) % n;
          return { ...value, variant: v, chosen: v };
        }
      }
      if (!tr.docChanged && !tr.selection) return value;
      const next = compute(tr.state, value);
      // The same call and argument: keep the value, so the tooltip stays put.
      if (value?.entry && next?.entry && next.entry.title === value.entry.title && next.arg === value.arg && next.variant === value.variant) {
        return next.open === value.open ? value : { ...value, open: next.open };
      }
      return next;
    },
    provide: (f) => V.showTooltip.from(f, (value) => {
      if (!value?.entry) return null;
      return {
        pos: value.open + 1, above: true, strictSide: false, arrow: false,
        create: (view) => {
          const dom = h('div', { class: 'cm-doc cm-doc-signature' });
          const draw = (val) => {
            const docs = get();
            dom.classList.toggle('cm-doc-short', prefs().signatureHelp === 'short');
            const { entry, arg } = val;
            const n = entry.variants.length;
            const v = entry.variants[val.variant];
            const a = v.args[Math.min(arg, v.args.length - 1)];
            const onArg = a && (arg < v.args.length || a.name === '...') && prefs().signatureHelp !== 'short';
            const step = (d) => h('button', {
              type: 'button', class: 'cm-doc-step', title: d < 0 ? 'Previous variant' : 'Next variant',
              onmousedown: (ev) => { ev.preventDefault(); view.dispatch({ effects: pickEffect.of(d) }); },
            }, d < 0 ? '‹' : '›');
            // replaceChildren would write a null as the word "null".
            dom.replaceChildren(...[
              h('div', { class: 'cm-doc-row' },
                n > 1 ? h('span', { class: 'cm-doc-variants' }, step(-1), `${val.variant + 1}/${n}`, step(1)) : null,
                signatureLine(entry, v, arg)),
              onArg && (a.desc || docs?.enums?.[a.type])
                ? h('div', { class: 'cm-doc-body' },
                  a.desc ? h('p', {}, h('span', { class: 'cm-doc-arg' }, a.name), ' — ', ...inlineText(a.desc.split('\n\n')[0])) : null,
                  docs?.enums?.[a.type] ? enumList(docs, a.type) : null)
                : null,
              entry.desc && prefs().signatureHelp !== 'short' ? h('div', { class: 'cm-doc-body cm-doc-summary' }, ...docText(entry.desc, 1)) : null,
            ].filter(Boolean));
          };
          draw(value);
          return {
            dom,
            update(u) {
              const val = u.state.field(field);
              if (val?.entry) draw(val);
            },
          };
        },
      };
    }),
  });

  const keys = V.keymap.of([
    { key: 'Escape', run: (view) => { const v = view.state.field(field); if (!v?.entry) return false; view.dispatch({ effects: hideEffect.of(null) }); return true; } },
    { key: 'Mod-Shift-Space', run: (view) => { view.dispatch({ effects: showEffect.of(null) }); return true; } },
  ]);

  return [hover, field, keys];
}
