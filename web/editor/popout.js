// The editor's pop-out window, when games run in a sandbox (runner.js):
// this page belongs to the editor, and the game runs in the site's player,
// in a sandboxed frame that fills the window. The editor hands the game
// over with cupidPlay(love, title, saveKey). The message to the player has
// to come from this window (the frame's parent), which is why this page
// exists instead of an empty window that the editor fills in. It keeps the
// game's saves like the editor does (game-saves.js), under the same key.

import { readSave, writeSave } from './game-saves.js';

const config = globalThis.CUPID_CONFIG || {};
let frame = null;
let ready = false;
let pending = null;
let saveKey = null;

function send() {
  if (!ready || !pending) return;
  frame.contentWindow.postMessage({ type: 'run', love: pending, save: saveKey ? readSave(saveKey) : '' }, '*');
  pending = null;
}

window.addEventListener('message', (e) => {
  if (!frame || e.source !== frame.contentWindow || e.data?.source !== 'love-player') return;
  if (e.data.type === 'ready') {
    ready = true;
    send();
  } else if (e.data.type === 'started') {
    frame.focus();
  } else if (e.data.type === 'save' && saveKey) {
    const problem = writeSave(saveKey, e.data.data);
    if (problem) console.warn(`The game's save wasn't kept: ${problem}.`);
  }
});

window.cupidPlay = (love, title, key = null) => {
  document.title = title || 'Game';
  pending = love;
  saveKey = key;
  if (!frame) {
    frame = document.createElement('iframe');
    frame.title = document.title;
    frame.setAttribute('sandbox', config.playerSandbox ?? 'allow-scripts allow-pointer-lock allow-downloads');
    frame.setAttribute('allow', 'autoplay; fullscreen; gamepad; clipboard-read; clipboard-write');
    frame.src = `${config.playerUrl || 'player.html'}?embed=1`;
    document.getElementById('status')?.remove();
    document.body.append(frame);
  }
  send();
};
