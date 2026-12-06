// cupid.lua, Cupid's helper library for LÖVE (lua/cupid.lua next to the
// editor): collisions, sprites from the sprite editor, input actions, tweens
// and saving.
//
// It isn't one of a project's files. Running, exporting and publishing add
// the latest version to the game, so that require("cupid") always works,
// in the browser and in desktop LÖVE. A project can have its own cupid.lua
// (or a cupid/ folder with an init.lua) instead, and then the game gets
// that. An unchanged copy of a version the editor shipped (from an older
// project, a remix or an imported .love) is removed when the project opens
// (isShippedCupid), so the game gets the latest version instead.
//
// The library's file name changes with every deploy, and the old one is
// gone afterwards, so the editor fetches it as soon as it opens
// (preloadCupid) and keeps the text. If that still fails, running,
// exporting and publishing stop with a message to reload, rather than
// making a game whose require("cupid") fails.

const LIB_URL = new URL('./lua/cupid.lua', import.meta.url);
export const CUPID_PATH = 'cupid.lua';

// Every version of lua/cupid.lua that the editor has shipped: SHA-256 of
// its text with \n line ends. When you change lua/cupid.lua, add the new
// hash here (the site's tests check that the current one is listed):
//   tr -d '\r' < platform/app/editor/lua/cupid.lua | shasum -a 256
export const SHIPPED_HASHES = new Set([
  '522f20f8cd365c3ead6b8e4cc3f5f5cad7410b99a1c5c3d860e1e519511b9baf', // 2026-11-29, the first
  '018c12cbc72fc75a55de5d8c10491e8dd7cd8a024e518cfd930b95f8d95f97a3', // 2026-11-30, cupid.save
  '6aa9055d84b5eb3092ccbb2154fbb6c381d4c693921f5d1d69ec8fd9502359ec', // 2026-12-01, no longer in projects
  '3090238b9b86dae93e5f4ca01302ca744686e4291e293485bec973f9382bb5bf', // 2026-12-01, no scenes
  '053c84a887cf4f8f30ed565ac5630b909ba52fc24496a9c4aabd3f52d0cdf955', // 2026-12-02, cupid.move
]);

let textPromise = null;

/** The library's source text (fetched once). */
export function cupidLibText() {
  textPromise ??= fetch(LIB_URL, { cache: 'no-cache' })
    .then((r) => {
      if (!r.ok) throw new Error(`Could not load cupid.lua (${r.status}).`);
      return r.text();
    })
    .catch((e) => { textPromise = null; throw e; });
  return textPromise;
}

/** Whether require("cupid") would fail for these files: {path: data}. */
export function needsCupid(files) {
  return !(CUPID_PATH in files) && !('cupid/init.lua' in files);
}

export const CUPID_MISSING = 'Couldn’t load cupid.lua, Cupid’s helper library. Reload the editor and try again (your projects are saved in this browser).';

/** Fetches the library now, while this page's copy of it is still on the server. */
export function preloadCupid() {
  cupidLibText().catch((e) => console.warn('cupid.lua not loaded yet:', e));
}

/**
 * The same files, plus cupid.lua when they don't have it. Throws
 * (CUPID_MISSING) if the library can't be fetched.
 */
export async function withCupid(files) {
  if (!needsCupid(files)) return files;
  try {
    return { ...files, [CUPID_PATH]: await cupidLibText() };
  } catch (e) {
    console.warn("cupid.lua couldn't be added to the game:", e);
    throw new Error(CUPID_MISSING);
  }
}

/** Whether a cupid.lua (string or bytes) is an unchanged copy of a shipped version. */
export async function isShippedCupid(data) {
  try {
    const text = typeof data === 'string' ? data : new TextDecoder().decode(data);
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text.replace(/\r/g, '')));
    const hex = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
    return SHIPPED_HASHES.has(hex);
  } catch {
    return false; // no crypto.subtle (a page that isn't https): keep it
  }
}
