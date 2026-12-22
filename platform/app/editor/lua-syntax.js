// Reads Lua code without running it, the way LÖVE's Lua (LuaJIT: Lua 5.1
// with goto and labels) reads it, and stops at the first syntax error with
// the message Lua would give. Also used to find every use of one variable
// (rename) and the lines inside long strings (fixing indentation).
//
//   checkLua(text)        → null, or { message, line, from, to }
//   luaSymbols(text)      → { names: [{ from, to, id, set }], error }: each name and
//                           the variable it means ('local:N' or 'global:x');
//                           fields (a.x, a:x(), { x = 1 }) get 'field:x'.
//                           set: 'function' or 'value' where a statement
//                           gives a variable that exists already its value.
//                           With a syntax error, names go by text ('name:x')
//   luaIndents(text)      → each line's indent level (from 0), or null for a
//                           line to leave alone (blank, inside a [[long
//                           string]], or after a string that never ends)

const KEYWORDS = new Set(['and', 'break', 'do', 'else', 'elseif', 'end', 'false', 'for', 'function', 'if', 'in',
  'local', 'nil', 'not', 'or', 'repeat', 'return', 'then', 'true', 'until', 'while']);

// Binary operators: [left, right] priority, as in Lua 5.1's parser.
const BINARY = {
  or: [1, 1], and: [2, 2],
  '<': [3, 3], '>': [3, 3], '<=': [3, 3], '>=': [3, 3], '~=': [3, 3], '==': [3, 3],
  '..': [5, 4], '+': [6, 6], '-': [6, 6], '*': [7, 7], '/': [7, 7], '%': [7, 7], '^': [10, 9],
};
const UNARY_PRIORITY = 8;

const isDigit = (c) => c >= '0' && c <= '9';
const isHex = (c) => isDigit(c) || (c >= 'a' && c <= 'f') || (c >= 'A' && c <= 'F');
// LuaJIT allows any byte from 0x80 in names (so UTF-8 names work).
const isNameStart = (c) => (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || c === '_' || c >= '\u0080';
const isNameChar = (c) => isNameStart(c) || isDigit(c);

class LuaSyntaxError extends Error {
  constructor(message, from, to, line) {
    super(message);
    this.from = from;
    this.to = to;
    this.line = line;
  }
}

// ---------------------------------------------------------------------------
// Tokens: { type, from, to, line, endLine }. type is 'name', 'string',
// 'number', 'eof', a keyword or a symbol.

class Lexer {
  constructor(src) {
    this.src = src;
    this.pos = 0;
    this.line = 1;
    this.longLines = []; // [firstLine, lastLine] of each multi-line long string or comment
  }

  fail(message, from, to, nearText) {
    throw new LuaSyntaxError(`${message} near '${nearText}'`, from, Math.max(to, from + 1), this.lineAt(from));
  }

  lineAt(pos) {
    let line = 1;
    for (let i = 0; i < pos && i < this.src.length; i++) {
      const c = this.src[i];
      if (c === '\n' || c === '\r') {
        line++;
        const d = this.src[i + 1];
        if ((d === '\n' || d === '\r') && d !== c) i++;
      }
    }
    return line;
  }

  /** Skips one newline (\n, \r, \r\n or \n\r) at i; returns where it ends. */
  newline(i) {
    const s = this.src;
    const c = s[i];
    i++;
    if ((s[i] === '\n' || s[i] === '\r') && s[i] !== c) i++;
    this.line++;
    return i;
  }

  /** At '[': the number of '=' in a long bracket, -1 for a plain '[', -2 for '[=' without a second '['. */
  longLevel(i) {
    const s = this.src;
    let j = i + 1;
    while (s[j] === '=') j++;
    if (s[j] === '[') return j - i - 1;
    return j === i + 1 ? -1 : -2;
  }

  /** Reads a long string or comment that starts at i; returns where it ends. */
  longString(i, level, what) {
    const s = this.src;
    const start = i;
    const firstLine = this.line;
    i += level + 2;
    if (s[i] === '\n' || s[i] === '\r') i = this.newline(i);
    const close = `]${'='.repeat(level)}]`;
    for (;;) {
      if (i >= s.length) this.fail(`unfinished long ${what}`, start, start + level + 2, '<eof>');
      const c = s[i];
      if (c === ']' && s.startsWith(close, i)) {
        i += close.length;
        break;
      }
      if (c === '\n' || c === '\r') i = this.newline(i);
      else i++;
    }
    if (this.line > firstLine) this.longLines.push([firstLine, this.line]);
    return i;
  }

  next() {
    const s = this.src;
    const n = s.length;
    let i = this.pos;
    for (;;) {
      if (i >= n) {
        this.pos = i;
        return { type: 'eof', from: n, to: n, line: this.line, endLine: this.line };
      }
      const c = s[i];
      if (c === '\n' || c === '\r') { i = this.newline(i); continue; }
      if (c === ' ' || c === '\t' || c === '\v' || c === '\f') { i++; continue; }
      if (c === '-' && s[i + 1] === '-') {
        i += 2;
        if (s[i] === '[') {
          const level = this.longLevel(i);
          if (level >= 0) { i = this.longString(i, level, 'comment'); continue; }
        }
        while (i < n && s[i] !== '\n' && s[i] !== '\r') i++;
        continue;
      }
      break;
    }

    const from = i;
    const line = this.line;
    const c = s[i];
    const tok = (type, to) => {
      this.pos = to;
      return { type, from, to, line, endLine: this.line };
    };

    if (isNameStart(c)) {
      let j = i + 1;
      while (j < n && isNameChar(s[j])) j++;
      const word = s.slice(i, j);
      return tok(KEYWORDS.has(word) ? word : 'name', j);
    }
    if (isDigit(c) || (c === '.' && isDigit(s[i + 1] || ''))) return tok('number', this.number(i));
    if (c === '"' || c === "'") return tok('string', this.shortString(i));
    if (c === '[') {
      const level = this.longLevel(i);
      if (level >= 0) return tok('string', this.longString(i, level, 'string'));
      if (level === -2) this.fail('invalid long string delimiter', i, i + 2, s.slice(i, i + 2));
      return tok('[', i + 1);
    }
    const two = s.slice(i, i + 2);
    if (s.startsWith('...', i)) return tok('...', i + 3);
    if (['..', '==', '~=', '<=', '>=', '::'].includes(two)) return tok(two, i + 2);
    // Any other character is a token of its own; the parser rejects the ones Lua doesn't know.
    const len = c.codePointAt(0) > 0xffff ? 2 : 1;
    return tok(s.slice(i, i + len), i + len);
  }

  number(i) {
    const s = this.src;
    const start = i;
    const hex = s[i] === '0' && (s[i + 1] === 'x' || s[i + 1] === 'X');
    const exp = hex ? 'pP' : 'eE';
    let j = i;
    // As LuaJIT reads one: name characters, dots, and a sign right after the exponent letter.
    while (j < s.length) {
      const c = s[j];
      if (isNameChar(c) || c === '.') j++;
      else if ((c === '+' || c === '-') && exp.includes(s[j - 1])) j++;
      else break;
    }
    const text = s.slice(start, j);
    const ok = hex
      ? /^0[xX](?:[0-9a-fA-F]+\.?[0-9a-fA-F]*|\.[0-9a-fA-F]+)(?:[pP][+-]?\d+)?$/.test(text.replace(/(?:[uU]?[lL][lL]|[iI])$/, ''))
      : /^(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/.test(text.replace(/(?:[uU]?[lL][lL]|[iI])$/, ''));
    if (!ok) this.fail('malformed number', start, j, text);
    return j;
  }

  shortString(i) {
    const s = this.src;
    const start = i;
    const quote = s[i];
    i++;
    for (;;) {
      if (i >= s.length) this.fail('unfinished string', start, i, '<eof>');
      const c = s[i];
      if (c === quote) return i + 1;
      if (c === '\n' || c === '\r') this.fail('unfinished string', start, i, s.slice(start, i));
      if (c !== '\\') { i++; continue; }
      const e = s[i + 1];
      if (e === undefined) { i++; continue; }
      if ('abfnrtv\\"\''.includes(e)) { i += 2; continue; }
      if (e === '\n' || e === '\r') { i = this.newline(i + 1); continue; }
      if (e === 'z') {
        i += 2;
        while (i < s.length && /\s/.test(s[i])) {
          if (s[i] === '\n' || s[i] === '\r') i = this.newline(i);
          else i++;
        }
        continue;
      }
      if (e === 'x') {
        if (isHex(s[i + 2] || '') && isHex(s[i + 3] || '')) { i += 4; continue; }
        this.fail('invalid escape sequence', i, i + 2, s.slice(start, i + 2));
      }
      if (e === 'u' && s[i + 2] === '{') {
        let j = i + 3;
        while (isHex(s[j] || '')) j++;
        if (j > i + 3 && s[j] === '}') { i = j + 1; continue; }
        this.fail('invalid escape sequence', i, j, s.slice(start, j));
      }
      if (isDigit(e)) {
        let j = i + 1;
        while (j < i + 4 && isDigit(s[j] || '')) j++;
        if (Number(s.slice(i + 1, j)) > 255) this.fail('invalid escape sequence', i, j, s.slice(start, j));
        i = j;
        continue;
      }
      this.fail('invalid escape sequence', i, i + 2, s.slice(start, i + 2));
    }
  }
}

// ---------------------------------------------------------------------------
// The parser: Lua 5.1's grammar (lparser.c) with LuaJIT's goto, labels,
// empty statements, and break anywhere in a block.

class Parser {
  constructor(src, { symbols = false } = {}) {
    this.src = src;
    this.lex = new Lexer(src);
    this.ahead = null;
    this.prevEndLine = 1;
    this.prevTo = 0;
    this.t = this.lex.next();
    this.funcs = [{ vararg: true }];
    // Names and the variables they mean (luaSymbols).
    this.symbols = symbols ? [] : null;
    this.scopes = [new Map()];
    this.nextLocal = 1;
  }

  // -- tokens

  next() {
    this.prevEndLine = this.t.endLine;
    this.prevTo = this.t.to;
    this.t = this.ahead || this.lex.next();
    this.ahead = null;
  }

  peek() {
    if (!this.ahead) this.ahead = this.lex.next();
    return this.ahead;
  }

  text(tok) {
    if (tok.type === 'eof') return '<eof>';
    const s = this.src.slice(tok.from, tok.to);
    return s.length > 40 ? `${s.slice(0, 37)}...` : s;
  }

  errorAt(message, tok = this.t) {
    throw new LuaSyntaxError(`${message} near '${this.text(tok)}'`, tok.from, Math.max(tok.to, tok.from + 1), tok.line);
  }

  expected(what) { this.errorAt(`'${what}' expected`); }

  check(type) {
    if (this.t.type !== type) this.expected(type);
    this.next();
  }

  /** Closes what `opener` opened; a missing closer names the opener's line, as Lua does. */
  checkMatch(type, opener) {
    if (this.t.type === type) { this.next(); return; }
    if (opener.line === this.t.line) this.expected(type);
    const message = `'${type}' expected (to close '${opener.type}' at line ${opener.line}) near '${this.text(this.t)}'`;
    // At the end of the file, the opener is the useful place to point at.
    const at = this.t.type === 'eof' ? opener : this.t;
    throw new LuaSyntaxError(message, at.from, Math.max(at.to, at.from + 1), at.line);
  }

  name() {
    if (this.t.type !== 'name') this.expected('<name>');
    const tok = this.t;
    this.next();
    return tok;
  }

  blockFollow() {
    const type = this.t.type;
    return type === 'else' || type === 'elseif' || type === 'end' || type === 'until' || type === 'eof';
  }

  // -- variables (luaSymbols)

  openScope() { if (this.symbols) this.scopes.push(new Map()); }
  closeScope() { if (this.symbols) this.scopes.pop(); }

  declare(tok) {
    if (!this.symbols) return;
    const id = `local:${this.nextLocal++}`;
    this.scopes[this.scopes.length - 1].set(this.src.slice(tok.from, tok.to), id);
    this.symbols.push({ from: tok.from, to: tok.to, id });
  }

  use(tok) {
    if (!this.symbols) return;
    const name = this.src.slice(tok.from, tok.to);
    let id = `global:${name}`;
    for (let i = this.scopes.length - 1; i >= 0; i--) {
      if (this.scopes[i].has(name)) { id = this.scopes[i].get(name); break; }
    }
    this.symbols.push({ from: tok.from, to: tok.to, id });
  }

  field(tok) {
    if (this.symbols) this.symbols.push({ from: tok.from, to: tok.to, id: `field:${this.src.slice(tok.from, tok.to)}` });
  }

  markSet(symbol, kind) { if (symbol) symbol.set = kind; }

  // -- statements

  chunk() {
    this.block();
    if (this.t.type !== 'eof') this.expected('<eof>');
  }

  block() {
    while (!this.blockFollow()) {
      if (this.t.type === 'return') {
        this.returnStat();
        return;
      }
      this.statement();
    }
  }

  /** A block in a scope of its own. */
  scopedBlock() {
    this.openScope();
    this.block();
    this.closeScope();
  }

  statement() {
    const tok = this.t;
    switch (tok.type) {
      case ';': this.next(); return;
      case 'if': this.ifStat(); return;
      case 'while': {
        this.next();
        this.expr();
        this.check('do');
        this.scopedBlock();
        this.checkMatch('end', tok);
        return;
      }
      case 'do': {
        this.next();
        this.scopedBlock();
        this.checkMatch('end', tok);
        return;
      }
      case 'for': this.forStat(); return;
      case 'repeat': {
        this.next();
        this.openScope();
        this.block();
        this.checkMatch('until', tok);
        this.expr(); // sees the block's locals
        this.closeScope();
        return;
      }
      case 'function': {
        this.next();
        let method = false;
        this.use(this.name());
        if (this.t.type === '(') this.markSet(this.symbols?.at(-1), 'function');
        while (this.t.type === '.' || this.t.type === ':') {
          method = this.t.type === ':';
          this.next();
          this.field(this.name());
          if (method) break;
        }
        this.body(tok, method);
        return;
      }
      case 'local': {
        this.next();
        if (this.t.type === 'function') {
          const fn = this.t;
          this.next();
          this.declare(this.name());
          this.body(fn, false);
          return;
        }
        const names = [this.name()];
        while (this.t.type === ',') {
          this.next();
          names.push(this.name());
        }
        if (this.t.type === '=') {
          this.next();
          this.exprList();
        }
        for (const n of names) this.declare(n);
        return;
      }
      case '::': {
        this.next();
        this.name();
        this.check('::');
        return;
      }
      case 'break': this.next(); return;
      default:
        if (tok.type === 'name' && this.src.slice(tok.from, tok.to) === 'goto' && this.peek().type === 'name') {
          this.next();
          this.next();
          return;
        }
        this.exprStat();
    }
  }

  ifStat() {
    const opener = this.t;
    this.next();
    this.expr();
    this.check('then');
    this.scopedBlock();
    while (this.t.type === 'elseif') {
      this.next();
      this.expr();
      this.check('then');
      this.scopedBlock();
    }
    if (this.t.type === 'else') {
      this.next();
      this.scopedBlock();
    }
    this.checkMatch('end', opener);
  }

  forStat() {
    const opener = this.t;
    this.next();
    const first = this.name();
    const names = [first];
    if (this.t.type === '=') {
      this.next();
      this.expr();
      this.check(',');
      this.expr();
      if (this.t.type === ',') {
        this.next();
        this.expr();
      }
    } else if (this.t.type === ',' || this.t.type === 'in') {
      while (this.t.type === ',') {
        this.next();
        names.push(this.name());
      }
      this.check('in');
      this.exprList();
    } else {
      this.errorAt("'=' or 'in' expected");
    }
    this.check('do');
    this.openScope();
    for (const n of names) this.declare(n);
    this.block();
    this.closeScope();
    this.checkMatch('end', opener);
  }

  returnStat() {
    this.next();
    if (!this.blockFollow() && this.t.type !== ';') this.exprList();
    if (this.t.type === ';') this.next();
  }

  exprStat() {
    const targets = [];
    const target = () => {
      const from = this.t.from, first = this.symbols?.length;
      const kind = this.suffixedExpr();
      // Only a plain name: `a = 1` sets a, and `a.b = 1` and `a[1] = 1` don't.
      const name = this.symbols?.[first];
      if (name?.from === from && name.to === this.prevTo) targets.push(name);
      return kind;
    };
    const kind = target();
    if (kind === 'call') return;
    // An assignment: every target must be a variable or a field.
    if (kind !== 'var') this.errorAt('syntax error');
    while (this.t.type === ',') {
      this.next();
      if (target() !== 'var') this.errorAt('syntax error');
    }
    this.check('=');
    const value = this.t.type === 'function' && targets.length === 1 ? 'function' : 'value';
    for (const name of targets) this.markSet(name, value);
    this.exprList();
  }

  // -- expressions

  exprList() {
    this.expr();
    while (this.t.type === ',') {
      this.next();
      this.expr();
    }
  }

  expr(limit = 0) {
    const type = this.t.type;
    if (type === 'not' || type === '-' || type === '#') {
      this.next();
      this.expr(UNARY_PRIORITY);
    } else {
      this.simpleExpr();
    }
    for (;;) {
      const op = BINARY[this.t.type];
      if (!op || op[0] <= limit) return;
      this.next();
      this.expr(op[1]);
    }
  }

  simpleExpr() {
    const tok = this.t;
    switch (tok.type) {
      case 'number': case 'string': case 'nil': case 'true': case 'false':
        this.next();
        return;
      case '...':
        if (!this.funcs[this.funcs.length - 1].vararg) this.errorAt("cannot use '...' outside a vararg function");
        this.next();
        return;
      case '{': this.table(); return;
      case 'function':
        this.next();
        this.body(tok, false);
        return;
      default: this.suffixedExpr();
    }
  }

  /** A name or (expr), then fields, indexes and calls. Returns 'var', 'call' or 'value'. */
  suffixedExpr() {
    let kind;
    const tok = this.t;
    if (tok.type === 'name') {
      this.next();
      this.use(tok);
      kind = 'var';
    } else if (tok.type === '(') {
      this.next();
      this.expr();
      this.checkMatch(')', tok);
      kind = 'value';
    } else {
      this.errorAt('unexpected symbol');
    }
    for (;;) {
      switch (this.t.type) {
        case '.':
          this.next();
          this.field(this.name());
          kind = 'var';
          break;
        case '[': {
          this.next();
          this.expr();
          this.check(']');
          kind = 'var';
          break;
        }
        case ':':
          this.next();
          this.field(this.name());
          this.callArgs();
          kind = 'call';
          break;
        case '(': case 'string': case '{':
          this.callArgs();
          kind = 'call';
          break;
        default:
          return kind;
      }
    }
  }

  callArgs() {
    const tok = this.t;
    if (tok.type === 'string') { this.next(); return; }
    if (tok.type === '{') { this.table(); return; }
    if (tok.type !== '(') this.errorAt('function arguments expected');
    if (tok.line !== this.prevEndLine) this.errorAt('ambiguous syntax (function call x new statement)');
    this.next();
    if (this.t.type !== ')') this.exprList();
    this.checkMatch(')', tok);
  }

  table() {
    const opener = this.t;
    this.check('{');
    while (this.t.type !== '}') {
      if (this.t.type === 'name' && this.peek().type === '=') {
        this.field(this.t);
        this.next();
        this.next();
        this.expr();
      } else if (this.t.type === '[') {
        this.next();
        this.expr();
        this.check(']');
        this.check('=');
        this.expr();
      } else {
        this.expr();
      }
      if (this.t.type === ',' || this.t.type === ';') this.next();
      else break;
    }
    this.checkMatch('}', opener);
  }

  /** A function's parameters and body; opener is its 'function' keyword. */
  body(opener, method) {
    this.check('(');
    const fn = { vararg: false };
    this.openScope();
    if (method && this.symbols) this.scopes[this.scopes.length - 1].set('self', `local:${this.nextLocal++}`);
    if (this.t.type !== ')') {
      for (;;) {
        if (this.t.type === 'name') {
          this.declare(this.t);
          this.next();
        } else if (this.t.type === '...') {
          this.next();
          fn.vararg = true;
          break;
        } else {
          this.errorAt("<name> or '...' expected");
        }
        if (this.t.type !== ',') break;
        this.next();
      }
    }
    this.check(')');
    this.funcs.push(fn);
    this.block();
    this.funcs.pop();
    this.closeScope();
    this.checkMatch('end', opener);
  }
}

export function checkLua(text) {
  try {
    new Parser(String(text)).chunk();
    return null;
  } catch (e) {
    if (!(e instanceof LuaSyntaxError)) throw e;
    return { message: e.message, line: e.line, from: e.from, to: e.to };
  }
}

export function luaSymbols(text) {
  const src = String(text);
  const p = new Parser(src, { symbols: true });
  try {
    p.chunk();
    return { names: p.symbols, error: null };
  } catch (e) {
    if (!(e instanceof LuaSyntaxError)) throw e;
    // Scopes can't be known past a syntax error: go by name instead (a name
    // after '.' or ':' is a field).
    const names = [];
    const lex = new Lexer(src);
    let prev = null;
    try {
      for (let t = lex.next(); t.type !== 'eof'; prev = t, t = lex.next()) {
        if (t.type !== 'name') continue;
        const name = src.slice(t.from, t.to);
        const isField = prev && (prev.type === '.' || prev.type === ':');
        names.push({ from: t.from, to: t.to, id: `${isField ? 'field' : 'name'}:${name}` });
      }
    } catch (e2) {
      if (!(e2 instanceof LuaSyntaxError)) throw e2;
    }
    return { names, error: e.message };
  }
}

const OPENERS = new Set(['function', 'do', 'then', 'repeat', '(', '{', '[']);
const CLOSERS = new Set(['end', 'until', ')', '}', ']', 'else', 'elseif']);

export function luaIndents(text) {
  const src = String(text);
  const lex = new Lexer(src);
  const tokens = new Map(); // line → the types of the tokens that start on it
  let stop = Infinity;
  try {
    for (let t = lex.next(); t.type !== 'eof'; t = lex.next()) {
      if (!tokens.has(t.line)) tokens.set(t.line, []);
      tokens.get(t.line).push(t.type);
    }
  } catch (e) {
    if (!(e instanceof LuaSyntaxError)) throw e;
    stop = e.line;
  }
  const inside = new Set();
  for (const [first, last] of lex.longLines) for (let l = first + 1; l <= last; l++) inside.add(l);

  const lines = src.split(/\r\n|\n\r|\r|\n/);
  // The lines where each open block, bracket or function started: a line
  // adds one level at most, so `foo({` or `bar(function()` indents once.
  const stack = [];
  const level = () => new Set(stack).size;
  const out = [];
  for (let line = 1; line <= lines.length; line++) {
    if (line >= stop || inside.has(line) || !/\S/.test(lines[line - 1])) {
      out.push(null);
      for (const type of tokens.get(line) || []) step(type, line);
      continue;
    }
    const types = tokens.get(line) || [];
    let i = 0;
    let reopen = false;
    // Closers at the start of the line move the line itself back.
    while (i < types.length && CLOSERS.has(types[i])) {
      stack.pop();
      if (types[i] === 'else') { reopen = true; i++; break; }
      i++;
    }
    out.push(level());
    if (reopen) stack.push(line);
    for (; i < types.length; i++) step(types[i], line);
  }
  return out;

  function step(type, line) {
    if (type === 'else') { stack.pop(); stack.push(line); } else if (CLOSERS.has(type)) stack.pop();
    else if (OPENERS.has(type)) stack.push(line);
  }
}
