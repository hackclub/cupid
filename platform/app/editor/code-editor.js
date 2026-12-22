// The code editor: CodeMirror 6 (vendor/codemirror.js, one file with all of
// its packages), or a plain <textarea> if that can't be loaded.
//
// Both implementations share one interface:
//   open(path, text)  show a file (creates its buffer the first time)
//   has(path), getText(path), setText(path, text), close(path), rename(a, b)
//   setError(path, marks), clearErrors(), gotoLine(line, col)
//   (marks: [{ line, message, caller }], caller marking the line that called the function that failed)
//   applySettings(settings), normalize(path, {trim, finalNewline})
//   renameAtCursor(), reindent(), selectAt(line, col, length)
//   focus(), hide(), current, kind

import { h } from './ui.js';
import { languageOf } from './file-types.js';
import { docExtensions } from './code-docs.js';
import { checkLua, luaSymbols, luaIndents } from './lua-syntax.js';

export async function loadCodeMirror(timeoutMs = 15000) {
  const modules = import('./vendor/codemirror.js');
  const timeout = new Promise((_, reject) => setTimeout(() => reject(new Error('Timed out loading CodeMirror')), timeoutMs));
  const { state, view, language, commands, search, autocomplete, highlight, lua, clike, javascript } = await Promise.race([modules, timeout]);
  return { state, view, language, commands, search, autocomplete, highlight, modes: { lua, clike, javascript } };
}

export async function createEditor(parent, opts) {
  // ?editor=textarea forces the fallback (handy for testing it).
  if (new URLSearchParams(location.search).get('editor') === 'textarea') return new TextareaEditor(parent, opts);
  try {
    const cm = await loadCodeMirror();
    return new CMEditor(parent, opts, cm);
  } catch (e) {
    console.warn('CodeMirror could not be loaded; using the fallback editor.', e);
    return new TextareaEditor(parent, opts);
  }
}

// ---------------------------------------------------------------------------
// CodeMirror

/** Lua highlighting tweaks: object fields/methods and `love`/`self` stand out. */
function luaMode(base) {
  return {
    ...base,
    name: 'lua',
    token(stream, state) {
      const style = base.token(stream, state);
      if (style === 'variable') {
        const word = stream.current();
        if (word === 'love') return 'builtin';
        if (word === 'self') return 'variable-2';
        const prev = stream.string.charAt(stream.start - 1);
        const prev2 = stream.string.charAt(stream.start - 2);
        if ((prev === '.' && prev2 !== '.') || prev === ':') return 'property';
        if (/^\s*\(/.test(stream.string.slice(stream.pos))) return 'def';
      }
      return style;
    },
  };
}

class CMEditor {
  constructor(parent, opts, cm) {
    this.kind = 'codemirror';
    this.cm = cm;
    this.opts = opts;
    this.parent = parent;
    this.states = new Map();
    this.current = null;
    this.completionSource = null;
    this.docs = null; // code-docs.js, once the docs have loaded
    this.prefs = {
      tabSize: 2, insertSpaces: true, wordWrap: false, lineNumbers: true, highlightActiveLine: true,
      closeBrackets: true, autocomplete: true, showWhitespace: false,
      hoverDocs: true, signatureHelp: 'full', syntaxCheck: true,
    };

    const { state: S, view: V, language: L, highlight: H } = cm;
    this.prefsCompartment = new S.Compartment();
    const t = H.tags;

    this.setErrorEffect = S.StateEffect.define();
    const setErrorEffect = this.setErrorEffect;

    class ErrorWidget extends V.WidgetType {
      constructor(message, caller) { super(); this.message = message; this.caller = caller; }
      eq(other) { return other.message === this.message && other.caller === this.caller; }
      toDOM() {
        return this.caller
          ? h('div', { class: 'cm-error-widget cm-error-caller' }, this.message)
          : h('div', { class: 'cm-error-widget', role: 'alert' }, this.message);
      }
      ignoreEvent() { return false; }
    }

    this.errorField = S.StateField.define({
      create: () => V.Decoration.none,
      update(deco, tr) {
        for (const e of tr.effects) {
          if (!e.is(setErrorEffect)) continue;
          if (!e.value) return V.Decoration.none;
          const ranges = [];
          for (const { line, message, caller } of e.value) {
            if (line < 1 || line > tr.state.doc.lines) continue;
            const l = tr.state.doc.line(line);
            ranges.push(V.Decoration.line({ class: caller ? 'cm-error-line cm-error-caller' : 'cm-error-line' }).range(l.from));
            if (message) ranges.push(V.Decoration.widget({ widget: new ErrorWidget(message, caller), block: true, side: 1 }).range(l.to));
          }
          return V.Decoration.set(ranges, true);
        }
        return tr.docChanged ? deco.map(tr.changes) : deco;
      },
      provide: (f) => V.EditorView.decorations.from(f),
    });

    // The syntax error in a Lua file, checked a moment after typing stops
    // (lua-syntax.js): a wavy underline, a dashed bar on its line and the
    // message at the end of the line. Quieter than an error from a run.
    this.setSyntaxEffect = S.StateEffect.define();
    const setSyntaxEffect = this.setSyntaxEffect;

    class SyntaxWidget extends V.WidgetType {
      constructor(message) { super(); this.message = message; }
      eq(other) { return other.message === this.message; }
      toDOM() { return h('span', { class: 'cm-syntax-message', title: this.message }, this.message); }
    }

    this.syntaxField = S.StateField.define({
      create: () => V.Decoration.none,
      update(deco, tr) {
        for (const e of tr.effects) {
          if (!e.is(setSyntaxEffect)) continue;
          const err = e.value;
          if (!err) return V.Decoration.none;
          const doc = tr.state.doc;
          const from = Math.min(err.from, doc.length);
          const to = Math.min(Math.max(err.to, from), doc.length);
          const line = doc.lineAt(from);
          const ranges = [V.Decoration.line({ class: 'cm-syntax-line' }).range(line.from)];
          if (to > from) ranges.push(V.Decoration.mark({ class: 'cm-syntax-error', attributes: { title: err.message } }).range(from, to));
          ranges.push(V.Decoration.widget({ widget: new SyntaxWidget(err.message), side: 1 }).range(line.to));
          return V.Decoration.set(ranges, true);
        }
        // An edit makes the old mark stale: drop it until the next check.
        return tr.docChanged ? V.Decoration.none : deco;
      },
      provide: (f) => V.EditorView.decorations.from(f),
    });

    this.highlightStyle = L.HighlightStyle.define([
      { tag: t.keyword, color: 'var(--syn-keyword)' },
      { tag: [t.string, t.special(t.string), t.regexp], color: 'var(--syn-string)' },
      { tag: [t.number, t.bool, t.atom, t.null], color: 'var(--syn-number)' },
      { tag: [t.comment, t.lineComment, t.blockComment, t.meta], color: 'var(--syn-comment)', fontStyle: 'italic' },
      { tag: t.standard(t.variableName), color: 'var(--syn-builtin)' },
      { tag: t.special(t.variableName), color: 'var(--syn-special)', fontStyle: 'italic' },
      { tag: t.propertyName, color: 'var(--syn-property)' },
      { tag: t.definition(t.variableName), color: 'var(--syn-function)' },
      { tag: [t.typeName, t.className], color: 'var(--syn-type)' },
      { tag: [t.operator, t.punctuation, t.bracket, t.separator], color: 'var(--syn-operator)' },
      { tag: t.variableName, color: 'var(--syn-variable)' },
      { tag: t.invalid, color: 'var(--danger)' },
    ]);

    this.theme = V.EditorView.theme({
      '&': { height: '100%', backgroundColor: 'var(--editor-bg)', color: 'var(--fg)', fontSize: 'var(--editor-font-size, 13.5px)' },
      '.cm-scroller': { fontFamily: 'var(--font-mono)', lineHeight: '1.6' },
      '.cm-content': { caretColor: 'var(--fg)', padding: '8px 0' },
      '.cm-cursor, .cm-dropCursor': { borderLeftColor: 'var(--fg)', borderLeftWidth: '2px' },
      '&.cm-focused .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection': { backgroundColor: 'var(--cm-selection) !important' },
      '.cm-gutters': { backgroundColor: 'var(--editor-bg)', color: 'var(--fg-subtle)', border: 'none', paddingRight: '4px' },
      '.cm-activeLineGutter': { backgroundColor: 'transparent', color: 'var(--fg)' },
      '.cm-activeLine': { backgroundColor: 'var(--cm-active-line)' },
      '.cm-foldPlaceholder': { backgroundColor: 'var(--tint-yellow)', border: 'none', color: 'var(--tint-yellow-fg)', padding: '0 6px', borderRadius: '0' },
      '.cm-matchingBracket, &.cm-focused .cm-matchingBracket': { backgroundColor: 'var(--cm-bracket)', outline: '1px solid var(--cm-bracket-outline)' },
      '.cm-nonmatchingBracket': { color: 'var(--danger)' },
      '.cm-searchMatch': { backgroundColor: 'var(--cm-search)', outline: '1px solid var(--cm-search-outline)' },
      '.cm-searchMatch.cm-searchMatch-selected': { backgroundColor: 'var(--cm-search-selected)' },
      '.cm-selectionMatch': { backgroundColor: 'var(--cm-selection-match)' },
      '.cm-tooltip': { backgroundColor: 'var(--surface)', color: 'var(--fg)', border: '2px solid var(--hc-border)', borderRadius: '0', boxShadow: '4px 4px 0 var(--shadow-color)', overflow: 'hidden' },
      '.cm-tooltip-autocomplete > ul': { fontFamily: 'var(--font-mono)', fontSize: '12.5px', maxHeight: '18em' },
      '.cm-tooltip-autocomplete > ul > li': { padding: '3px 8px 3px 4px !important', lineHeight: '1.5' },
      '.cm-tooltip-autocomplete > ul > li[aria-selected]': { backgroundColor: 'var(--fg)', color: 'var(--bg)' },
      '.cm-completionDetail': { color: 'var(--fg-muted)', fontStyle: 'normal', marginLeft: '0.8em' },
      '.cm-tooltip-autocomplete > ul > li[aria-selected] .cm-completionDetail': { color: 'inherit', opacity: '0.75' },
      '.cm-completionMatchedText': { textDecoration: 'none', color: 'var(--pink)', fontWeight: '800' },
      '.cm-completionInfo': { padding: '8px 10px', maxWidth: '360px', maxHeight: '22em', overflowY: 'auto', fontFamily: 'var(--font-ui)', fontSize: '12.5px', lineHeight: '1.45' },
      '.cm-completionInfo .cm-doc': { padding: '0', maxWidth: 'none', maxHeight: 'none' },
      // Docs on hover and the signature of the call being typed (code-docs.js).
      '.cm-tooltip-hover, .cm-tooltip:has(> .cm-doc-signature)': { overflowY: 'auto' },
      '.cm-doc': { padding: '8px 10px', maxWidth: '460px', maxHeight: '320px', overflowY: 'auto', fontFamily: 'var(--font-ui)', fontSize: '12.5px', lineHeight: '1.45' },
      '.cm-doc p': { margin: '0 0 6px' },
      '.cm-doc code, .cm-doc-sig, .cm-doc-code, .cm-doc dt': { fontFamily: 'var(--font-mono)', fontSize: '12px' },
      '.cm-doc code': { backgroundColor: 'var(--surface-3)', padding: '0 3px' },
      '.cm-doc-code': { margin: '0 0 6px', padding: '6px 8px', backgroundColor: 'var(--surface-3)', whiteSpace: 'pre-wrap' },
      '.cm-doc-sig': { padding: '0 0 6px', overflowWrap: 'anywhere' },
      '.cm-doc-sig + .cm-doc-sig': { paddingTop: '0' },
      '.cm-doc-name': { fontWeight: '800', color: 'var(--syn-function)' },
      '.cm-doc-type': { color: 'var(--fg-muted)' },
      '.cm-doc-current': { fontWeight: '800', textDecoration: 'underline', textDecorationThickness: '2px', textUnderlineOffset: '2px', color: 'var(--fg)' },
      '.cm-doc-current .cm-doc-type': { color: 'var(--fg)' },
      '.cm-doc-body': { borderTop: '1px dashed var(--hc-border)', paddingTop: '6px' },
      '.cm-doc-label': { font: '700 10.5px/1 var(--font-mono)', textTransform: 'uppercase', letterSpacing: '.06em', color: 'var(--fg-subtle)', margin: '8px 0 4px' },
      '.cm-doc-args': { margin: '0' },
      '.cm-doc-args dt': { fontWeight: '700' },
      '.cm-doc-args dd': { margin: '0 0 4px 14px' },
      '.cm-doc-args dd p': { margin: '0 0 2px' },
      '.cm-doc-enum': { margin: '2px 0 4px', paddingLeft: '16px' },
      '.cm-doc-note': { margin: '0 0 6px', padding: '3px 6px', backgroundColor: 'var(--tint-yellow)', color: 'var(--tint-yellow-fg)', fontWeight: '700' },
      '.cm-doc-foot': { display: 'flex', gap: '12px', justifyContent: 'flex-end', marginTop: '6px', paddingTop: '4px', borderTop: '1px dashed var(--hc-border)', color: 'var(--fg-subtle)', fontSize: '11.5px' },
      '.cm-doc-foot a': { color: 'var(--link, var(--accent-2))' },
      '.cm-doc-signature': { maxWidth: '560px', maxHeight: '200px' },
      '.cm-doc-signature.cm-doc-short': { maxHeight: '5.5em' },
      '.cm-doc-signature .cm-doc-sig': { padding: '0' },
      '.cm-doc-signature .cm-doc-body': { marginTop: '6px' },
      '.cm-doc-summary': { color: 'var(--fg-muted)' },
      '.cm-doc-row': { display: 'flex', gap: '8px', alignItems: 'baseline' },
      '.cm-doc-variants': { flex: 'none', display: 'inline-flex', alignItems: 'center', gap: '2px', font: '700 11px/1 var(--font-mono)', color: 'var(--fg-muted)' },
      '.cm-doc-step': { font: 'inherit', padding: '1px 4px', border: '1px solid var(--hc-border)', background: 'var(--surface-3)', color: 'var(--fg)', cursor: 'pointer' },
      '.cm-panels': { backgroundColor: 'var(--bg)', color: 'var(--fg)', borderColor: 'transparent' },
      '.cm-panels.cm-panels-top': { borderBottom: '2px solid var(--hc-border)' },
      '.cm-panel.cm-search': { padding: '6px 8px', fontFamily: 'var(--font-ui)', fontSize: '12.5px' },
      '.cm-panel.cm-search input, .cm-panel.cm-gotoLine input': { background: 'var(--bg-2)', color: 'var(--fg)', border: '2px solid var(--hc-border)', borderRadius: '2px', padding: '4px 6px', outline: 'none', fontFamily: 'inherit', fontSize: '12.5px' },
      '.cm-panel.cm-search button, .cm-panel.cm-gotoLine button': { background: 'var(--surface-3)', backgroundImage: 'none', color: 'var(--fg)', border: '2px solid var(--hc-border)', borderRadius: '0', padding: '4px 9px', fontWeight: '600', fontFamily: 'inherit', fontSize: '12px', cursor: 'pointer' },
      '.cm-panel.cm-search label': { fontSize: '12px', color: 'var(--fg-muted)' },
      '.cm-panel button[name=close]': { color: 'var(--fg-muted)', fontSize: '18px', right: '8px', top: '4px' },
      '.cm-error-line': { backgroundColor: 'var(--error-line-bg)', boxShadow: 'inset 4px 0 0 var(--red)' },
      '.cm-error-widget': { margin: '2px 0 6px', padding: '6px 10px 6px 12px', borderLeft: '4px solid var(--red)', backgroundColor: 'var(--error-widget-bg)', color: 'var(--error-fg)', fontFamily: 'var(--font-mono)', fontSize: '12px', whiteSpace: 'pre-wrap', borderRadius: '0' },
      // The line that called the function that failed: the same red, quieter.
      '.cm-error-line.cm-error-caller': { backgroundColor: 'color-mix(in srgb, var(--red) 5%, transparent)', boxShadow: 'inset 4px 0 0 color-mix(in srgb, var(--red) 55%, transparent)' },
      '.cm-syntax-line': { boxShadow: 'inset 4px 0 0 color-mix(in srgb, var(--red) 55%, transparent)' },
      '.cm-syntax-error': { textDecoration: 'underline wavy var(--red)', textDecorationSkipInk: 'none', textUnderlineOffset: '3px' },
      '.cm-syntax-message': { marginLeft: '2em', color: 'var(--error-fg)', fontFamily: 'var(--font-ui)', fontSize: '12px', opacity: '0.85', whiteSpace: 'pre' },
      '.cm-error-widget.cm-error-caller': { borderLeft: '4px dashed color-mix(in srgb, var(--red) 55%, transparent)', backgroundColor: 'transparent', color: 'var(--fg-muted)' },
    });

    const { lua } = cm.modes.lua;
    this.languages = {
      lua: L.StreamLanguage.define(luaMode(lua)),
      glsl: L.StreamLanguage.define(cm.modes.clike.shader),
      json: L.StreamLanguage.define(cm.modes.javascript.json),
    };

    this.view = new V.EditorView({ parent });
    this.view.dom.hidden = true;
  }

  extensions(path) {
    const { state: S, view: V, language: L, commands: C, search: Se, autocomplete: A } = this.cm;
    const lang = languageOf(path);
    return [
      this.prefsCompartment.of(this.prefExtensions(path)),
      V.highlightSpecialChars(),
      C.history(),
      L.foldGutter({ openText: '▾', closedText: '▸' }),
      V.drawSelection(),
      V.dropCursor(),
      S.EditorState.allowMultipleSelections.of(true),
      L.indentOnInput(),
      L.syntaxHighlighting(this.highlightStyle),
      L.bracketMatching(),
      V.rectangularSelection(),
      V.crosshairCursor(),
      Se.highlightSelectionMatches(),
      Se.search({ top: true }),
      V.keymap.of([
        ...A.closeBracketsKeymap,
        // Shift+Enter starts a new line below, wherever the cursor is on this one.
        { key: 'Shift-Enter', run: C.insertBlankLine },
        ...C.defaultKeymap,
        ...Se.searchKeymap,
        ...C.historyKeymap,
        ...L.foldKeymap,
        ...A.completionKeymap,
        // Tab takes the highlighted suggestion when the list is open, and indents otherwise.
        { key: 'Tab', run: A.acceptCompletion },
        C.indentWithTab,
        { key: 'Mod-g', run: Se.gotoLine },
        { key: 'Mod-h', run: Se.openSearchPanel },
        { key: 'F2', run: () => this.renameAtCursor() },
        { key: 'Shift-Alt-f', run: () => this.reindent() },
      ]),
      this.errorField,
      this.syntaxField,
      this.theme,
      lang ? this.languages[lang] : [],
      lang === 'lua' ? docExtensions(this.cm, () => this.docs, () => ({ path: this.current }), () => this.prefs) : [],
      V.EditorView.updateListener.of((u) => {
        this.findAsYouType(u);
        if (u.docChanged) {
          this.opts.onChange?.(this.current);
          this.scheduleSyntaxCheck();
        }
        if (u.docChanged || u.selectionSet) this.reportCursor(u.state);
      }),
    ];
  }

  /** The parts of the configuration that follow the user's settings. */
  prefExtensions(path) {
    const { state: S, view: V, language: L, autocomplete: A } = this.cm;
    const p = this.prefs;
    const lang = languageOf(path);
    const complete = (ctx) => (this.completionSource ? this.completionSource(ctx, path) : null);
    return [
      p.lineNumbers ? [V.lineNumbers(), V.highlightActiveLineGutter()] : [],
      p.highlightActiveLine ? V.highlightActiveLine() : [],
      p.wordWrap ? V.EditorView.lineWrapping : [],
      p.showWhitespace ? [V.highlightWhitespace(), V.highlightTrailingWhitespace()] : [],
      p.closeBrackets ? A.closeBrackets() : [],
      A.autocompletion({
        override: lang === 'lua' ? [complete] : [A.completeAnyWord],
        icons: true,
        activateOnTyping: p.autocomplete,
      }),
      L.indentUnit.of(p.insertSpaces ? ' '.repeat(p.tabSize) : '\t'),
      S.EditorState.tabSize.of(p.tabSize),
    ];
  }

  applySettings(s) {
    const keys = Object.keys(this.prefs);
    if (keys.every((k) => this.prefs[k] === s[k])) return;
    for (const k of keys) if (k in s) this.prefs[k] = s[k];
    this.scheduleSyntaxCheck(0);
    this.stash();
    for (const [path, st] of this.states) {
      const next = st.update({ effects: this.prefsCompartment.reconfigure(this.prefExtensions(path)) }).state;
      this.states.set(path, next);
      if (path === this.current) this.view.setState(next);
    }
  }

  /** Trims trailing whitespace and/or adds a final newline, in place. */
  normalize(path, { trim = false, finalNewline = false } = {}) {
    const st = this.stateOf(path);
    if (!st) return;
    const doc = st.doc;
    const changes = [];
    if (trim) {
      for (let i = 1; i <= doc.lines; i++) {
        const line = doc.line(i);
        const m = /[ \t]+$/.exec(line.text);
        if (m) changes.push({ from: line.from + m.index, to: line.to });
      }
    }
    if (finalNewline && doc.length > 0 && doc.sliceString(doc.length - 1) !== '\n') changes.push({ from: doc.length, insert: '\n' });
    if (!changes.length) return;
    const tr = { changes };
    if (path === this.current) this.view.dispatch(tr);
    else this.states.set(path, st.update(tr).state);
  }

  /** Refreshes layout after the font size (a CSS variable) changes. */
  remeasure() { this.view.requestMeasure(); }

  openGotoLine() { if (this.current) this.cm.search.gotoLine(this.view); }

  /** Typing in the find box selects the first match from the cursor on, as VS Code does. */
  findAsYouType(u) {
    const Se = this.cm.search;
    const q = Se.getSearchQuery(u.state);
    if (!Se.searchPanelOpen(u.state) || !q.search || !q.valid || q.eq(Se.getSearchQuery(u.startState))) return;
    const from = u.state.selection.main.from;
    const next = (a, b) => { const c = q.getCursor(u.state, a, b).next(); return c.done ? null : c.value; };
    const m = next(from, u.state.doc.length) || next(0, from);
    if (!m) return;
    const view = u.view;
    queueMicrotask(() => {
      if (view.state.doc !== u.state.doc) return;
      view.dispatch({ selection: { anchor: m.from, head: m.to }, effects: this.cm.view.EditorView.scrollIntoView(m.from, { y: 'center' }), userEvent: 'select.search' });
    });
  }

  reportCursor(state) {
    const pos = state.selection.main.head;
    const line = state.doc.lineAt(pos);
    this.opts.onCursor?.(line.number, pos - line.from + 1, state.selection.ranges.length);
  }

  stash() {
    if (this.current && this.states.has(this.current)) this.states.set(this.current, this.view.state);
  }

  has(path) { return this.states.has(path); }

  open(path, text) {
    if (path !== this.current) this.rememberScroll();
    this.stash();
    if (!this.states.has(path)) {
      this.states.set(path, this.cm.state.EditorState.create({ doc: text ?? '', extensions: this.extensions(path) }));
    }
    this.current = path;
    this.view.setState(this.states.get(path));
    this.view.dom.hidden = false;
    this.reportCursor(this.view.state);
    this.scheduleSyntaxCheck(0);
    if (this.scrollPositions?.has(path)) {
      const top = this.scrollPositions.get(path);
      requestAnimationFrame(() => { this.view.scrollDOM.scrollTop = top; });
    }
  }

  hide() {
    this.rememberScroll();
    this.stash();
    this.view.dom.hidden = true;
    this.current = null;
  }

  rememberScroll() {
    if (!this.current) return;
    (this.scrollPositions ??= new Map()).set(this.current, this.view.scrollDOM.scrollTop);
  }

  stateOf(path) {
    return path === this.current ? this.view.state : this.states.get(path);
  }

  /**
   * Where the cursor is in a file, as WakaTime's editor plugins send it:
   * {lineno, cursorpos, lines} (its line and column from 1, and the file's
   * line count), or null for a file that isn't open here.
   */
  positionOf(path) {
    const st = this.stateOf(path);
    if (!st) return null;
    const pos = st.selection.main.head;
    const line = st.doc.lineAt(pos);
    return { lineno: line.number, cursorpos: pos - line.from + 1, lines: st.doc.lines };
  }

  getText(path) {
    return this.stateOf(path)?.doc.toString();
  }

  setText(path, text) {
    const st = this.stateOf(path);
    if (!st) return;
    const tr = { changes: { from: 0, to: st.doc.length, insert: text } };
    if (path === this.current) this.view.dispatch(tr);
    else this.states.set(path, st.update(tr).state);
  }

  close(path) {
    if (path === this.current) this.hide();
    this.states.delete(path);
    this.scrollPositions?.delete(path);
  }

  rename(from, to) {
    this.stash();
    const st = this.states.get(from);
    if (!st) return;
    this.states.delete(from);
    // Rebuild with the new file's language but keep text and selection.
    const fresh = this.cm.state.EditorState.create({ doc: st.doc, selection: st.selection, extensions: this.extensions(to) });
    this.states.set(to, fresh);
    if (this.current === from) {
      this.current = to;
      this.view.setState(fresh);
    }
  }

  /** Checks the open Lua file for a syntax error once typing has stopped for `delay` ms. */
  scheduleSyntaxCheck(delay = 700) {
    clearTimeout(this.syntaxTimer);
    this.syntaxTimer = setTimeout(() => this.checkSyntax(), delay);
  }

  checkSyntax() {
    const path = this.current;
    if (!path) return;
    const st = this.view.state;
    const err = this.prefs.syntaxCheck && languageOf(path) === 'lua' ? checkLua(st.doc.toString()) : null;
    const old = st.field(this.syntaxField).size > 0;
    if (!err && !old) return;
    this.view.dispatch({ effects: this.setSyntaxEffect.of(err) });
  }

  /**
   * F2: puts a cursor on every use of the variable under the cursor, so that
   * typing renames all of them. Lua files go by scope (another local with
   * the same name stays as it is); other files by whole word.
   */
  renameAtCursor() {
    if (!this.current) return false;
    const view = this.view;
    const st = view.state;
    const head = st.selection.main.head;
    const word = st.wordAt(head);
    if (!word) return false;
    let ranges = [];
    let byName = false;
    if (languageOf(this.current) === 'lua') {
      const { names, error } = luaSymbols(st.doc.toString());
      byName = !!error;
      const at = names.find((n) => n.from <= head && head <= n.to && n.from === word.from);
      if (!at) return false;
      ranges = names.filter((n) => n.id === at.id);
    } else {
      const text = st.sliceDoc(word.from, word.to);
      const re = new RegExp(`(?<![\\w$])${text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w$])`, 'g');
      for (const m of st.doc.toString().matchAll(re)) ranges.push({ from: m.index, to: m.index + text.length });
    }
    if (!ranges.length) return false;
    const { EditorSelection } = this.cm.state;
    const main = Math.max(0, ranges.findIndex((r) => r.from === word.from));
    view.dispatch({ selection: EditorSelection.create(ranges.map((r) => EditorSelection.range(r.from, r.to)), main), userEvent: 'select' });
    const status = ranges.length === 1 ? 'Type the new name' : `Type the new name for all ${ranges.length} uses · Esc when done`;
    this.opts.onStatus?.(byName ? `${status} (by name: the file has a syntax error)` : status);
    return true;
  }

  /** Shift+Alt+F: indents every line of the file by the code's structure (not inside [[long strings]]). */
  reindent() {
    if (!this.current) return false;
    const L = this.cm.language;
    const view = this.view;
    const st = view.state;
    const lua = languageOf(this.current) === 'lua' ? luaIndents(st.doc.toString()) : null;
    if (!lua) L.ensureSyntaxTree(st, st.doc.length, 1000);
    const changes = [];
    for (let n = 1; n <= st.doc.lines; n++) {
      const line = st.doc.line(n);
      if (!/\S/.test(line.text)) continue;
      const want = lua ? (lua[n - 1] == null ? null : lua[n - 1] * L.getIndentUnit(st)) : L.getIndentation(st, line.from);
      if (want == null) continue;
      const current = /^[ \t]*/.exec(line.text)[0];
      const next = L.indentString(st, want);
      if (current !== next) changes.push({ from: line.from, to: line.from + current.length, insert: next });
    }
    if (!changes.length) {
      this.opts.onStatus?.('The indentation is already right');
      return true;
    }
    view.dispatch({ changes, userEvent: 'input.indent' });
    this.opts.onStatus?.(`Fixed the indentation of ${changes.length} line${changes.length === 1 ? '' : 's'}`);
    return true;
  }

  /** The selected text when it's on one line (to search for), else ''. */
  selectedText() {
    if (!this.current) return '';
    const { from, to } = this.view.state.selection.main;
    const text = this.view.state.sliceDoc(from, to);
    return text.includes('\n') ? '' : text.trim();
  }

  /** Selects `length` characters from line/col (from 1), and scrolls there. */
  selectAt(line, col, length) {
    const doc = this.view.state.doc;
    const l = doc.line(Math.max(1, Math.min(line, doc.lines)));
    const from = Math.min(l.to, l.from + Math.max(0, col - 1));
    const to = Math.min(l.to, from + length);
    this.view.dispatch({ selection: { anchor: from, head: to }, effects: this.cm.view.EditorView.scrollIntoView(from, { y: 'center' }) });
    this.view.focus();
  }

  setError(path, marks) {
    const effects = this.setErrorEffect.of(marks);
    if (path === this.current) this.view.dispatch({ effects });
    else if (this.states.has(path)) this.states.set(path, this.states.get(path).update({ effects }).state);
  }

  clearErrors() {
    const effects = this.setErrorEffect.of(null);
    for (const path of this.states.keys()) {
      if (path === this.current) this.view.dispatch({ effects });
      else this.states.set(path, this.states.get(path).update({ effects }).state);
    }
  }

  gotoLine(line, col = 1) {
    const doc = this.view.state.doc;
    const l = doc.line(Math.max(1, Math.min(line, doc.lines)));
    const pos = Math.min(l.to, l.from + Math.max(0, col - 1));
    this.view.dispatch({ selection: { anchor: pos }, effects: this.cm.view.EditorView.scrollIntoView(pos, { y: 'center' }) });
    this.view.focus();
  }

  focus() { this.view.focus(); }

  openSearch() { this.cm.search.openSearchPanel(this.view); }
}

// ---------------------------------------------------------------------------
// Plain textarea fallback

class TextareaEditor {
  constructor(parent, opts) {
    this.kind = 'textarea';
    this.opts = opts;
    this.texts = new Map();
    this.current = null;
    this.wrap = h('div', { class: 'fallback-wrap', hidden: true });
    this.notice = h('div', { class: 'fallback-notice' }, 'The code editor could not be loaded, so this is a plain text editor. Running, saving and exporting still work.');
    this.errorBar = h('button', { type: 'button', class: 'fallback-error', hidden: true });
    this.ta = h('textarea', {
      class: 'fallback-editor', spellcheck: 'false', autocapitalize: 'off', autocomplete: 'off', wrap: 'off', 'aria-label': 'Code editor',
    });
    this.wrap.append(this.notice, this.errorBar, this.ta);
    parent.append(this.wrap);
    this.errors = new Map();

    this.ta.addEventListener('input', () => {
      if (!this.current) return;
      this.texts.set(this.current, this.ta.value);
      this.opts.onChange?.(this.current);
    });
    const cursor = () => {
      const before = this.ta.value.slice(0, this.ta.selectionStart);
      const lines = before.split('\n');
      this.opts.onCursor?.(lines.length, lines[lines.length - 1].length + 1, 1);
    };
    this.ta.addEventListener('keyup', cursor);
    this.ta.addEventListener('click', cursor);
    this.ta.addEventListener('keydown', (e) => {
      if (e.key === 'Tab' && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        const { selectionStart: s, selectionEnd: en, value } = this.ta;
        this.ta.value = value.slice(0, s) + '  ' + value.slice(en);
        this.ta.selectionStart = this.ta.selectionEnd = s + 2;
        this.ta.dispatchEvent(new Event('input'));
      }
    });
    this.errorBar.addEventListener('click', () => {
      const err = this.error();
      if (err) this.gotoLine(err.line);
    });
  }

  has(path) { return this.texts.has(path); }

  open(path, text) {
    if (!this.texts.has(path)) this.texts.set(path, text ?? '');
    this.current = path;
    this.ta.value = this.texts.get(path);
    this.wrap.hidden = false;
    this.showError();
  }

  hide() {
    this.wrap.hidden = true;
    this.current = null;
  }

  getText(path) { return this.texts.get(path); }

  setText(path, text) {
    this.texts.set(path, text);
    if (path === this.current) this.ta.value = text;
  }

  close(path) {
    if (path === this.current) this.hide();
    this.texts.delete(path);
  }

  rename(from, to) {
    if (!this.texts.has(from)) return;
    this.texts.set(to, this.texts.get(from));
    this.texts.delete(from);
    if (this.current === from) this.current = to;
  }

  /** The current file's error (not the line that called it), or undefined. */
  error() {
    const marks = this.errors.get(this.current);
    return marks?.find((m) => !m.caller) ?? marks?.[0];
  }

  showError() {
    const err = this.error();
    this.errorBar.hidden = !err;
    if (err) this.errorBar.textContent = `Line ${err.line}: ${err.message || 'error'}`;
  }

  setError(path, marks) {
    this.errors.set(path, marks);
    if (path === this.current) this.showError();
  }

  clearErrors() {
    this.errors.clear();
    this.showError();
  }

  gotoLine(line) {
    const lines = this.ta.value.split('\n');
    const n = Math.max(1, Math.min(line, lines.length));
    let pos = 0;
    for (let i = 0; i < n - 1; i++) pos += lines[i].length + 1;
    this.ta.focus();
    this.ta.setSelectionRange(pos, pos + lines[n - 1].length);
    const lineHeight = parseFloat(getComputedStyle(this.ta).lineHeight) || 20;
    this.ta.scrollTop = Math.max(0, (n - 5) * lineHeight);
  }

  focus() { this.ta.focus(); }

  applySettings(s) {
    this.ta.style.tabSize = String(s.tabSize);
    this.ta.wrap = s.wordWrap ? 'soft' : 'off';
    this.ta.style.whiteSpace = s.wordWrap ? 'pre-wrap' : 'pre';
  }

  normalize(path, { trim = false, finalNewline = false } = {}) {
    let text = this.getText(path);
    if (text == null) return;
    if (trim) text = text.replace(/[ \t]+$/gm, '');
    if (finalNewline && text && !text.endsWith('\n')) text += '\n';
    if (text !== this.getText(path)) this.setText(path, text);
  }

  remeasure() {}

  openGotoLine() {
    const line = Number(prompt('Go to line'));
    if (line > 0) this.gotoLine(line);
  }

  openSearch() { /* the browser's own find works here */ }
}
