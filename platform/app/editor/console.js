// The console panel: game output, errors with clickable file:line links,
// filtering and auto-scroll. The panel itself is a Vue component
// (components/ConsolePanel.vue) mounted in #console-panel; this module
// finds file locations in text and keeps the API the app calls.

import { createApp } from 'vue';
import ConsolePanelView from './components/ConsolePanel.vue';

const LOCATION_RE = /([\w\-./]+\.lua):(\d+)/g;

/** First "file.lua:line" in text that refers to a project file. */
export function findLocation(text, fileExists) {
  for (const m of text.matchAll(LOCATION_RE)) {
    const path = m[1].replace(/^\.\//, '');
    if (fileExists(path)) return { path, line: Number(m[2]) };
  }
  return null;
}

/**
 * Where the function that failed was called from, read from the traceback:
 * { path, line, name, from } for the second project frame when the first one
 * is the error's own location (from), or null. name is the failed function's
 * name, or null when it has none.
 */
export function findCaller(text, from, fileExists) {
  const at = text.indexOf('stack traceback:');
  if (!from || at < 0) return null;
  const frames = [];
  for (const raw of text.slice(at).split('\n').slice(1)) {
    const m = raw.match(/^\s*([\w\-./]+\.lua):(\d+): in (.*)$/);
    if (!m) continue;
    const path = m[1].replace(/^\.\//, '');
    if (fileExists(path)) frames.push({ path, line: Number(m[2]), name: m[3].match(/'([^']+)'/)?.[1] ?? null });
  }
  const [failed, caller] = frames;
  if (!caller || failed.path !== from.path || failed.line !== from.line) return null;
  if (caller.path === from.path && caller.line === from.line) return null;
  return { path: caller.path, line: caller.line, name: failed.name, from };
}

/** Text in parts, with project file locations as links: [{text}, {text, path, line}, ...]. */
function linkify(text, fileExists) {
  const parts = [];
  let last = 0;
  for (const m of text.matchAll(LOCATION_RE)) {
    const path = m[1].replace(/^\.\//, '');
    if (!fileExists(path)) continue;
    if (m.index > last) parts.push({ text: text.slice(last, m.index) });
    parts.push({ text: m[0], path, line: m[2] });
    last = m.index + m[0].length;
  }
  if (last < text.length || !parts.length) parts.push({ text: text.slice(last) });
  return parts;
}

export class ConsolePanel {
  /**
   * container: the element the panel is drawn in (#console-panel). The
   * component draws the header and #console-output itself.
   * opts: {fileExists(path), onOpenLocation(path, line), onCopied(lineCount)}
   */
  constructor(container, opts = {}) {
    const fileExists = opts.fileExists || (() => false);
    this.opts = opts;
    this.view = createApp(ConsolePanelView, {
      linkify: (text) => linkify(text, fileExists),
      onOpenLocation: (path, line) => this.opts.onOpenLocation?.(path, line),
      onCopied: (n) => this.opts.onCopied?.(n),
    }).mount(container);
  }

  /** The #console-output element. */
  get root() { return document.getElementById('console-output'); }
  get tab() { return this.view.activeTab; }
  get count() { return this.view.count; }
  get errors() { return this.view.errors; }
  get autoscroll() { return this.view.autoscroll; }
  get timestamps() { return this.view.timestamps; }
  get level() { return this.view.level; }
  get filterText() { return this.view.filterText.toLowerCase(); }

  /** One line of game output. level: 'out' | 'err' */
  log(level, text) { this.view.log(level, text); }
  /** An error, with its traceback (the lines after the first). */
  error(text) { this.view.error(text); }
  /** A message from the editor. kind: 'info' | 'success' | 'warning' | 'danger' */
  info(text, kind = 'info') { this.view.info(text, kind); }
  /** A rule with a label, like "Run · 1:47:24 PM". */
  separator(text) { this.view.separator(text); }
  clear() { this.view.clear(); }
  /** Copies the visible lines (respecting the filter) to the clipboard. */
  copyAll() { return this.view.copyAll(); }
  setTimestamps(on) { this.view.setTimestamps(on); }
  setWrap(on) { this.view.setWrap(on); }
  setTab(tab, opts) { this.view.setTab(tab, opts); }
  setAutoscroll(on) { this.view.setAutoscroll(on); }
  scrollToEnd() { this.view.scrollToEnd(); }
}
