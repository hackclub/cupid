// Opens project files in the asset tools (assets/: the sprite, sound effect,
// music and scene editors) instead of the code editor. Each open file gets its own
// tool instance, kept alive while its tab is open, so undo history and the
// view survive switching tabs.
//
//   const tools = new AssetHost(container, app)
//   await tools.load()          // the tools load once (assets/index.js)
//   tools.toolFor(path)         // the tool that opens path, or null
//   tools.show(path)            // shows (and creates) its instance; false if no tool
//   tools.hide()                // hides the container (a code file is active)
//   tools.save(path)            // saves through the instance; false if none
//   tools.close(path) / closeAll()
//
// app: {
//   read(path)                  file data (string or Uint8Array) or undefined
//   exists(path)
//   list()                      every file path in the project
//   write(path, data, from)     Promise: writes a file and updates the tree
//   setDirty(path, dirty)
//   open(path)                  opens a file in its own tab (the scene editor
//                               opens scripts in the code editor with it)
// }

import * as ui from './ui.js';

export class AssetHost {
  constructor(container, app) {
    this.container = container;
    this.app = app;
    this.tools = [];
    this.open = new Map(); // path -> {tool, instance, dirty}
    this.active = null;
  }

  async load() {
    try {
      const mod = await import('./assets/index.js');
      this.tools = mod.assetTools || [];
    } catch (e) {
      console.warn("The asset tools couldn't load; images and sounds open as previews.", e);
      this.tools = [];
    }
    return this.tools;
  }

  toolFor(path) {
    return this.tools.find((t) => t.match(path)) || null;
  }

  has(path) { return this.open.has(path); }
  isDirty(path) { return !!this.open.get(path)?.dirty; }

  hostFor(path, tool) {
    const app = this.app;
    return {
      path,
      tool: tool.id,
      read: (p) => app.read(p),
      exists: (p) => app.exists(p),
      list: () => app.list(),
      write: (p, data) => app.write(p, data, path),
      open: app.open ? (p) => app.open(p) : undefined,
      setDirty: (dirty) => {
        const e = this.open.get(path);
        if (!e || e.dirty === !!dirty) return;
        e.dirty = !!dirty;
        app.setDirty(path, e.dirty);
      },
      toast: (message, opts) => ui.toast(message, opts),
      ui,
    };
  }

  show(path) {
    let e = this.open.get(path);
    if (!e) {
      const tool = this.toolFor(path);
      if (!tool) return false;
      let instance;
      try {
        instance = tool.open(this.hostFor(path, tool));
      } catch (err) {
        console.error(err);
        ui.toast(`The ${tool.label.toLowerCase()} couldn't open ${path}: ${err.message}`, { type: 'error' });
        return false;
      }
      e = { tool, instance, dirty: false };
      this.open.set(path, e);
      instance.el.classList.add('asset-tool-root');
      this.container.append(instance.el);
    }
    for (const [p, other] of this.open) other.instance.el.hidden = p !== path;
    this.container.hidden = false;
    this.container.dataset.tool = e.tool.id;
    this.active = path;
    requestAnimationFrame(() => {
      e.instance.resize?.();
      e.instance.focus?.();
    });
    return true;
  }

  hide() {
    this.container.hidden = true;
    this.active = null;
  }

  async save(path) {
    const e = this.open.get(path);
    if (!e) return false;
    await e.instance.save();
    return true;
  }

  close(path) {
    const e = this.open.get(path);
    if (!e) return;
    try { e.instance.dispose?.(); } catch (err) { console.warn(err); }
    e.instance.el.remove();
    this.open.delete(path);
    if (this.active === path) this.hide();
  }

  closeAll() {
    for (const p of [...this.open.keys()]) this.close(p);
  }

  /** Tools keep their path, so a renamed file opens a new instance. */
  rename(from) {
    this.close(from);
  }
}
