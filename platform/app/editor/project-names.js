// The names a project's Lua files make for each other: global variables, the
// fields and methods of tables, and what each module returns. Suggestions
// (completions.js) offer them in every file, not only the one that has them.
//
// It reads the text of the files and never runs them. A file is read again
// only when its text has changed.
//
//   const names = createProjectNames(paths, text)   // paths(): every file; text(path): a file's text, or null
//   names.globals(except)        → Map: name → { path, kind: 'function' | 'value', args }
//   names.fields(except)         → Map: field → { path, kind, args, on: Set of the names it's used on }
//   names.moduleFields(modname)  → Map: field → { path, kind, args }, of the table that require(modname) returns

import { luaSymbols } from './lua-syntax.js';

const MAX_NAMES = 2000;
const NAME = '[A-Za-z_]\\w*';

/** The parameters of the function whose name ends at `to`: 'dt' for `function update(dt)` and `update = function(dt)`. */
function argsAt(text, to) {
  return /^\s*(?:=\s*function\s*)?\(([^()]*)\)/.exec(text.slice(to, to + 300))?.[1].replace(/\s+/g, ' ').trim() ?? null;
}

/** What one file's text has: { globals, fields, module (the name of the table it returns), broken }. */
export function readNames(text) {
  const { names, error } = luaSymbols(text);
  const globals = new Map();
  const fields = new Map();
  const addGlobal = (name, kind, to) => {
    if (globals.has(name) || globals.size >= MAX_NAMES) return;
    globals.set(name, { kind, args: kind === 'function' ? argsAt(text, to) : null });
  };
  for (const n of names) {
    const name = n.id.slice(n.id.indexOf(':') + 1);
    if (n.set && n.id.startsWith('global:')) addGlobal(name, n.set, n.to);
    if (!n.id.startsWith('field:')) continue;
    // The name it's on, for a.x and a:x(); a field in { x = 1 } or after ] or ) has none.
    const on = new RegExp(`(${NAME})\\s*[.:]\\s*$`).exec(text.slice(Math.max(0, n.from - 80), n.from))?.[1];
    if (on === 'love' || name.startsWith('__')) continue; // not __index and the like
    let f = fields.get(name);
    if (!f) {
      if (fields.size >= MAX_NAMES) continue;
      fields.set(name, f = { kind: 'value', args: null, on: new Set() });
    }
    if (on) f.on.add(on);
    if (f.kind === 'function') continue;
    const line = text.slice(text.lastIndexOf('\n', n.from) + 1, n.from);
    if (/^\s*function\s[\w.:\s]*$/.test(line) || /^\s*=\s*function\b/.test(text.slice(n.to, n.to + 40))) {
      f.kind = 'function';
      f.args = argsAt(text, n.to);
    }
  }
  if (error) {
    // Scopes aren't known past a syntax error: take what the start of a line sets.
    for (const m of text.matchAll(new RegExp(`^(?:function[ \\t]+(${NAME})(?=[ \\t]*\\()|(${NAME})(?=[ \\t]*=[^=]))`, 'gm'))) {
      const kind = m[1] || /^\s*=\s*function\b/.test(text.slice(m.index + m[0].length, m.index + m[0].length + 40)) ? 'function' : 'value';
      addGlobal(m[1] || m[2], kind, m.index + m[0].length);
    }
  }
  const module = new RegExp(`(?:^|[\\s;])return\\s+(${NAME})\\s*;?\\s*$`).exec(text.replace(/(?:\s*--[^\n]*)+\s*$/, ''))?.[1] ?? null;
  return { globals, fields, module, broken: !!error };
}

export function createProjectNames(paths, text) {
  const cache = new Map(); // path → { text, names, good: its names when it last had no syntax error }
  const read = (path) => {
    const now = text(path);
    if (typeof now !== 'string') return null;
    const hit = cache.get(path);
    if (hit?.text === now) return hit.names;
    let names = readNames(now);
    const good = names.broken ? hit?.good : names;
    // While a file is being typed in, its names from a moment ago are better than a guess.
    if (names.broken && good) names = { ...names, globals: new Map([...good.globals, ...names.globals]) };
    cache.set(path, { text: now, names, good });
    return names;
  };

  const collect = (except, key, merge) => {
    const all = paths().filter((p) => p.endsWith('.lua'));
    for (const p of cache.keys()) if (!all.includes(p)) cache.delete(p);
    const out = new Map();
    for (const path of all) {
      if (path === except) continue;
      for (const [name, entry] of read(path)?.[key] || []) {
        const had = out.get(name);
        if (!had) out.set(name, { path, ...entry });
        else if (merge) merge(had, entry, path, out, name);
      }
    }
    return out;
  };

  return {
    globals: (except) => collect(except, 'globals'),
    fields: (except) => collect(except, 'fields', (had, entry, path, out, name) => {
      const on = new Set([...had.on, ...entry.on]);
      // The file that defines a function says more than one that calls it.
      out.set(name, had.kind !== 'function' && entry.kind === 'function' ? { path, ...entry, on } : { ...had, on });
    }),
    moduleFields(modname) {
      const base = modname.replace(/\./g, '/');
      const path = [`${base}.lua`, `${base}/init.lua`].find((p) => paths().includes(p));
      const names = path && read(path);
      const out = new Map();
      if (!names?.module) return out;
      for (const [name, f] of names.fields) if (f.on.has(names.module)) out.set(name, { path, kind: f.kind, args: f.args });
      return out;
    },
  };
}
