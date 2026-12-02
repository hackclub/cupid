// Lua syntax highlighting for the guides' code blocks. The code is split
// into tokens first; each token's text is escaped and only then wrapped in a
// span, so nothing in the code can become markup. Four kinds get a color:
// keywords (hl-k), strings (hl-s), comments (hl-c) and numbers (hl-n).

const KEYWORDS = new Set([
  'and', 'break', 'do', 'else', 'elseif', 'end', 'false', 'for', 'function', 'goto', 'if', 'in',
  'local', 'nil', 'not', 'or', 'repeat', 'return', 'then', 'true', 'until', 'while',
]);

/** Text that is safe inside HTML elements and quoted attributes. */
export function escapeHtml(text) {
  return String(text).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}

/** Where a long bracket ([[, [=[, [==[ …) that opens at i closes: the index after it, or the end of the code. */
function longBracketEnd(code, i) {
  const open = /^\[(=*)\[/.exec(code.slice(i, i + 64));
  if (!open) return -1;
  const close = code.indexOf(`]${open[1]}]`, i + open[0].length);
  return close < 0 ? code.length : close + open[1].length + 2;
}

/** Where a quoted string that opens at i closes (it can't run past the end of its line). */
function quotedEnd(code, i) {
  const quote = code[i];
  let j = i + 1;
  while (j < code.length && code[j] !== quote && code[j] !== '\n') j += code[j] === '\\' ? 2 : 1;
  return Math.min(j + 1, code.length);
}

const NUMBER = /^(?:0[xX][\da-fA-F]*(?:\.[\da-fA-F]*)?(?:[pP][+-]?\d+)?|(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)/;
const NAME = /^[A-Za-z_]\w*/;

/** The tokens of some Lua code: [kind, text], where kind is 'k', 's', 'c', 'n' or '' (plain). */
export function luaTokens(code) {
  const tokens = [];
  let plain = '';
  const push = (kind, text) => {
    if (plain) tokens.push(['', plain]);
    plain = '';
    tokens.push([kind, text]);
  };
  let i = 0;
  while (i < code.length) {
    const c = code[i];
    const prev = code[i - 1] || '';
    const rest = code.slice(i, i + 64);
    let end = -1;
    let kind = '';
    if (c === '-' && code[i + 1] === '-') {
      kind = 'c';
      end = longBracketEnd(code, i + 2);
      if (end < 0) {
        end = code.indexOf('\n', i);
        if (end < 0) end = code.length;
      }
    } else if (c === '"' || c === "'") {
      kind = 's';
      end = quotedEnd(code, i);
    } else if (c === '[' && /^\[=*\[/.test(rest)) {
      kind = 's';
      end = longBracketEnd(code, i);
    } else if (/[\d.]/.test(c) && NUMBER.test(rest) && !/\w/.test(prev) && !(c === '.' && prev === '.')) {
      // Not the end of a name (x1), and not the second dot of "..".
      kind = 'n';
      end = i + NUMBER.exec(rest)[0].length;
    } else if (/[A-Za-z_]/.test(c)) {
      const name = NAME.exec(code.slice(i, i + 256))[0];
      if (KEYWORDS.has(name) && prev !== '.' && prev !== ':') {
        push('k', name);
      } else {
        plain += name;
      }
      i += name.length;
      continue;
    }
    if (kind) {
      push(kind, code.slice(i, end));
      i = end;
    } else {
      plain += c;
      i++;
    }
  }
  if (plain) tokens.push(['', plain]);
  return tokens;
}

/** Lua code as HTML: escaped, with the tokens that get a color in spans. */
export function highlightLua(code) {
  return luaTokens(code).map(([kind, text]) => (kind ? `<span class="hl-${kind}">${escapeHtml(text)}</span>` : escapeHtml(text))).join('');
}
