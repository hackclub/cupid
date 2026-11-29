// cupid.lua, Cupid's helper library for LÖVE (lua/cupid.lua next to the
// editor): scenes from the scene editor, collisions, input actions and
// tweens.
//
// It's "preloaded": every new project and every template gets a copy, and
// running, exporting and publishing add it to a game that doesn't have one,
// so that require("cupid") always works. A project's own cupid.lua (or a
// cupid/ folder with an init.lua) is never replaced.

const LIB_URL = new URL('./lua/cupid.lua', import.meta.url);
export const CUPID_PATH = 'cupid.lua';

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

/**
 * The same files, plus cupid.lua when they don't have it. If the library
 * can't be fetched (offline and not cached), the files come back as they
 * are.
 */
export async function withCupid(files) {
  if (!needsCupid(files)) return files;
  try {
    return { ...files, [CUPID_PATH]: await cupidLibText() };
  } catch (e) {
    console.warn("cupid.lua couldn't be added to the game:", e);
    return files;
  }
}
