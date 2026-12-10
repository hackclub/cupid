// The editor on a phone or a tablet (PHONE_QUERY): one view at a time (code,
// game, files or docs: EditorPhoneTabs.vue and phone.css). This keeps
// state.phone current, and fits the editor to the part of the screen above
// the touch keyboard.
//
// Chrome on Android shrinks the page when the keyboard opens (the editor
// page's viewport has interactive-widget=resizes-content). Safari on iOS
// doesn't: the keyboard covers the page, and the browser scrolls it to
// show the cursor. So phone.css sizes the editor to the visible part of the
// page, --vv-h tall and --vv-top from the top, which this sets from
// window.visualViewport.

import { state, PHONE_QUERY } from './store.js';

const root = document.documentElement;

function fitToKeyboard() {
  const vv = window.visualViewport;
  // When you pinch to zoom, the visible part is smaller too: then the
  // editor keeps the page's size.
  if (!state.phone || !vv || Math.abs(vv.scale - 1) > 0.01) {
    root.style.removeProperty('--vv-h');
    root.style.removeProperty('--vv-top');
    return;
  }
  root.style.setProperty('--vv-h', `${Math.round(vv.height)}px`);
  root.style.setProperty('--vv-top', `${Math.round(vv.offsetTop)}px`);
}

/** Safari on iOS zooms in on a text field with text under 16 px when you
 *  tap it, and the code is 13 px. maximum-scale stops that; iOS still lets
 *  you pinch to zoom. (Elsewhere it would stop pinch zoom, so iOS only.) */
function noZoomOnFocus() {
  const ios = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const meta = document.querySelector('meta[name="viewport"]');
  if (ios && meta && !/maximum-scale/.test(meta.content)) meta.content += ', maximum-scale=1';
}

export function initPhone() {
  const query = matchMedia(PHONE_QUERY);
  query.addEventListener('change', (e) => {
    state.phone = e.matches;
    fitToKeyboard();
  });
  window.visualViewport?.addEventListener('resize', fitToKeyboard);
  window.visualViewport?.addEventListener('scroll', fitToKeyboard);
  fitToKeyboard();
  noZoomOnFocus();
}
