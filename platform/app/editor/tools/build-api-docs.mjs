// Run by build-api-docs.sh, which downloads its inputs:
//   node build-api-docs.mjs <love-api dir> <lua 5.1 manual.html> <lua 5.3 manual.html> <love-api sha> <out.json>
//
// The output, api-docs.json:
//   love.mods  'graphics' -> description
//   love.fns   'love.graphics.rectangle' or 'love.update' -> { d, v }
//   love.types 'Image' -> { d, s: [supertypes], m: { method -> { d, v } } }
//   love.enums 'DrawMode' -> { d, c: [[constant, description]] }
//   lua        'string.format' or 'print' -> { s: signature, d }
// where v is a list of variants { d?, a: [[name, type, description, default?]], r: [[name, type, description]] }.
// Descriptions are plain text; `code` marks code and a line starting with
// four spaces is part of a code block.

import fs from 'node:fs';
import path from 'node:path';
import fengari from 'fengari';

const [dir, lua51, lua53, sha, out] = process.argv.slice(2);
const { lua, lauxlib, lualib, to_luastring, to_jsstring } = fengari;

// --- love-api: load the Lua tables in fengari and dump them as JSON ---------

const DUMP = `
package.path = ${JSON.stringify(path.resolve(dir) + '/?.lua')}
local api = require('love_api')
local function esc(s)
  return '"' .. s:gsub('[%c"\\\\]', function(c)
    if c == '"' then return '\\\\"' elseif c == '\\\\' then return '\\\\\\\\' elseif c == '\\n' then return '\\\\n'
    elseif c == '\\t' then return '\\\\t' else return string.format('\\\\u%04x', c:byte()) end
  end) .. '"'
end
local function enc(v)
  local t = type(v)
  if t == 'string' then return esc(v) end
  if t == 'number' or t == 'boolean' then return tostring(v) end
  if t ~= 'table' then return 'null' end
  local out = {}
  if #v > 0 then
    for i = 1, #v do out[i] = enc(v[i]) end
    return '[' .. table.concat(out, ',') .. ']'
  end
  for k, x in pairs(v) do out[#out + 1] = esc(tostring(k)) .. ':' .. enc(x) end
  return '{' .. table.concat(out, ',') .. '}'
end
return enc(api)
`;

const L = lauxlib.luaL_newstate();
lualib.luaL_openlibs(L);
if (lauxlib.luaL_dostring(L, to_luastring(DUMP)) !== lua.LUA_OK) throw new Error(to_jsstring(lua.lua_tostring(L, -1)));
const api = JSON.parse(to_jsstring(lua.lua_tostring(L, -1)));

// An empty Lua table comes out as {} rather than [].
const arr = (x) => (Array.isArray(x) ? x : []);
const clean = (s) => (s || '').replace(/\r/g, '').replace(/[ \t]+\n/g, '\n').trim();
const variants = (vs) => arr(vs).map((v) => {
  const o = {
    a: arr(v.arguments).map((x) => [x.name, x.type, clean(x.description), ...(x.default != null ? [String(x.default)] : [])]),
    r: arr(v.returns).map((x) => [x.name, x.type, clean(x.description)]),
  };
  if (v.description) o.d = clean(v.description);
  return o;
});
const fn = (f) => ({ d: clean(f.description), v: variants(f.variants) });

const love = { mods: {}, fns: {}, types: {}, enums: {} };
for (const f of arr(api.functions)) love.fns[`love.${f.name}`] = fn(f);
for (const f of arr(api.callbacks)) love.fns[`love.${f.name}`] = fn(f);
const addType = (t) => {
  const m = {};
  for (const f of arr(t.functions)) m[f.name] = fn(f);
  love.types[t.name] = { d: clean(t.description), s: arr(t.supertypes), m };
};
const addEnum = (e) => {
  love.enums[e.name] = { d: clean(e.description), c: arr(e.constants).map((c) => [c.name, clean(c.description)]) };
};
for (const t of arr(api.types)) addType(t);
for (const mod of arr(api.modules)) {
  love.mods[mod.name] = clean(mod.description);
  for (const f of arr(mod.functions)) love.fns[`love.${mod.name}.${f.name}`] = fn(f);
  for (const t of arr(mod.types)) addType(t);
  for (const e of arr(mod.enums)) addEnum(e);
}

// --- The Lua manuals: each library function's entry in section 5 ------------

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', nbsp: ' ', middot: '·', mdash: '—', ndash: '–', pi: 'π', copy: '©', sect: '§', '#39': "'" };
const decode = (s) => s.replace(/&(#?\w+);/g, (m, e) => ENTITIES[e] ?? (e[0] === '#' ? String.fromCharCode(Number(e.slice(1))) : m));

function htmlToText(html) {
  let s = html;
  // Code blocks: indent each line by four spaces.
  s = s.replace(/<pre>([\s\S]*?)<\/pre>/g, (_, code) => `\n\n${decode(code.replace(/<[^>]+>/g, '')).replace(/^\n+|\n+$/g, '').split('\n').map((l) => `    ${l}`).join('\n')}\n\n`);
  s = s.replace(/<code>([\s\S]*?)<\/code>/g, (_, code) => `\`${code.replace(/<[^>]+>/g, '')}\``);
  s = s.replace(/<li>/g, '\n\n• ');
  s = s.replace(/<\/?(p|ul|ol|dl|dd|dt|blockquote|br)\b[^>]*>/g, '\n\n');
  s = s.replace(/<[^>]+>/g, '');
  s = decode(s);
  // Join the manual's wrapped lines, but not inside code blocks.
  return s.split(/\n{2,}/).map((para) => (para.startsWith('    ') ? para : para.replace(/\s+/g, ' ').trim()))
    .filter(Boolean).join('\n\n');
}

function manualEntries(file, keep) {
  const html = fs.readFileSync(file, 'utf8');
  const entries = {};
  const re = /<h3><a name="pdf-([^"]+)"><code>([\s\S]*?)<\/code><\/a><\/h3>([\s\S]*?)(?=<hr>|<h[123]>)/g;
  let m;
  while ((m = re.exec(html))) {
    const name = m[1];
    if (!keep(name)) continue;
    entries[name] = { s: decode(m[2].replace(/<[^>]+>/g, '')).replace(/\s+/g, ' ').trim(), d: htmlToText(m[3]) };
  }
  return entries;
}

// Functions and values from the standard libraries, not the C API (lua_*, luaL_*).
const isLib = (n) => !/^(lua_|luaL_|LUA_|luaopen_)/.test(n);
const luaDocs = manualEntries(lua51, isLib);
Object.assign(luaDocs, manualEntries(lua53, (n) => n.startsWith('utf8.')));

const result = {
  about: {
    love: `LÖVE ${api.version} documentation from love-api ${sha.slice(0, 7)} (https://github.com/love2d-community/love-api), from the LÖVE wiki (https://love2d.org/wiki), GNU Free Documentation License 1.3.`,
    lua: 'Lua 5.1 Reference Manual (and the utf8 library from the Lua 5.3 manual), Copyright © 2006–2012 Lua.org, PUC-Rio. Freely available under the terms of the Lua license (https://www.lua.org/license.html).',
  },
  love,
  lua: luaDocs,
};
fs.writeFileSync(out, JSON.stringify(result));
const kb = (fs.statSync(out).size / 1024).toFixed(0);
console.log(`wrote ${out}: ${Object.keys(love.fns).length} functions, ${Object.keys(love.types).length} types, ${Object.keys(love.enums).length} enums, ${Object.keys(luaDocs).length} Lua entries, ${kb} KB`);
