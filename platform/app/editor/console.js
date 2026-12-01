// The console panel: game output, errors with clickable file:line links,
// filtering and auto-scroll. The panel itself is a Vue component
// (components/ConsolePanel.vue) mounted into #console-panel; this module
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
   * root, controls: no longer used. The component draws the header and
   * #console-output itself, into #console-panel; the arguments stay so
   * callers don't change.
   * opts: {fileExists(path), onOpenLocation(path, line), onCopied(lineCount)}
   */
  constructor(root, controls, opts = {}) {
    const fileExists = opts.fileExists || (() => false);
    this.opts = opts;
    this.view = createApp(ConsolePanelView, {
      linkify: (text) => linkify(text, fileExists),
      onOpenLocation: (path, line) => this.opts.onOpenLocation?.(path, line),
      onCopied: (n) => this.opts.onCopied?.(n),
    }).mount(document.getElementById('console-panel'));
  }

  /** The #console-output element. */
  get root() { return document.getElementById('console-output'); }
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
  setAutoscroll(on) { this.view.setAutoscroll(on); }
  scrollToEnd() { this.view.scrollToEnd(); }
}
