// A stand-in for the editor: mounts each asset tool on an in-memory project
// so the tools can be tried and tested without the rest of the editor.

import { assetTools } from './index.js';

const files = new Map();
const dirty = new Set();
const $ = (s) => document.querySelector(s);
const status = (t) => { $('#status').textContent = t; };
const toast = (msg, opts = {}) => { status(`[${opts.type || 'info'}] ${msg}`); console.log('toast', opts.type || 'info', msg); };

function seed() {
  for (const t of assetTools) {
    const base = `${t.newAsset.folder}/${{ sprite: 'hero', sfx: 'coin', scene: 'main' }[t.id] || 'theme'}`;
    for (const [p, data] of Object.entries(t.newAsset.create(base))) files.set(p, data);
  }
}

function listFiles() {
  $('#files').textContent = [...files.entries()].map(([p, d]) => `${dirty.has(p) ? '● ' : ''}${p} (${typeof d === 'string' ? `${d.length} chars` : `${d.length} bytes`})`).join('   ');
}

let current = null;
function open(id) {
  current?.instance.dispose();
  const tool = assetTools.find((t) => t.id === id);
  const path = [...files.keys()].find((p) => tool.match(p));
  const host = {
    path,
    read: (p) => files.get(p),
    write: async (p, data) => { files.set(p, data); listFiles(); },
    exists: (p) => files.has(p),
    list: () => [...files.keys()],
    setDirty: (d) => { if (d) dirty.add(path); else dirty.delete(path); listFiles(); },
    toast,
    ui: { toast },
  };
  const instance = tool.open(host);
  $('#stage').replaceChildren(instance.el);
  current = { tool, instance };
  for (const b of document.querySelectorAll('[data-tool]')) b.setAttribute('aria-pressed', String(b.dataset.tool === id));
  instance.focus?.();
  window.current = current;
  history.replaceState(null, '', `#${id}`);
}

seed();
listFiles();
for (const b of document.querySelectorAll('[data-tool]')) b.addEventListener('click', () => open(b.dataset.tool));
$('#theme').addEventListener('click', () => {
  const r = document.documentElement;
  r.dataset.theme = r.dataset.theme === 'dark' ? 'light' : 'dark';
});
$('#contrast').addEventListener('click', (e) => {
  const r = document.documentElement;
  if (r.dataset.contrast) delete r.dataset.contrast; else r.dataset.contrast = 'high';
  e.target.setAttribute('aria-pressed', String(!!r.dataset.contrast));
});
$('#save').addEventListener('click', async () => { await current?.instance.save(); status('saved'); });
document.addEventListener('keydown', async (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key === 's') { e.preventDefault(); await current?.instance.save(); status('saved'); }
});
window.files = files;
window.assetTools = assetTools;
open(location.hash.slice(1) || 'sprite');
