// Files from elsewhere that LÖVE can't load as they are: pictures that the
// browser can turn into PNG files, and sounds and fonts that need another
// format first. Also the names of pasted pictures.

import { extOf, baseName } from './file-types.js';

// LÖVE loads PNG, JPEG, BMP, TGA, WebP and a few more, but none of these.
const CONVERTIBLE = new Set(['gif', 'avif', 'ico']);
const UNPLAYABLE = new Set(['m4a', 'aac', 'opus']);

/** A picture that LÖVE can't load and the browser can turn into a PNG. */
export const needsPng = (path) => CONVERTIBLE.has(extOf(path));

/** Where to put the PNG made from a picture: dance.gif → dance.png, or dance-2.png when that's taken. */
export function pngPathFor(path, taken = () => false) {
  const stem = path.slice(0, -(extOf(path).length + 1));
  let out = `${stem}.png`;
  for (let n = 2; taken(out); n++) out = `${stem}-${n}.png`;
  return out;
}

/** What to tell someone about imported files that LÖVE won't load, or ''. */
export function formatWarning(paths) {
  const list = (found) => `${found.slice(0, 3).map(baseName).join(', ')}${found.length > 3 ? ` and ${found.length - 3} more` : ''}`;
  const sounds = paths.filter((p) => UNPLAYABLE.has(extOf(p)));
  const fonts = paths.filter((p) => extOf(p) === 'woff2');
  return [
    sounds.length ? `LÖVE can’t play ${list(sounds)}. Use .ogg, .mp3 or .wav instead.` : '',
    fonts.length ? `LÖVE can’t load ${list(fonts)}. Use .ttf or .otf instead.` : '',
  ].filter(Boolean).join(' ');
}

/**
 * Pasted files as [{path, file}]. Browsers call every copied picture
 * "image.png", so those get a free name in sprites/; copied files keep theirs.
 */
export function pastedItems(files, taken = () => false) {
  const used = new Set();
  return files.map((file) => {
    let path = file.name || 'pasted';
    const m = /^image\.(png|jpe?g|gif|webp|bmp)$/i.exec(path);
    if (m) {
      const ext = m[1].toLowerCase();
      path = `sprites/pasted.${ext}`;
      for (let n = 2; taken(path) || used.has(path); n++) path = `sprites/pasted-${n}.${ext}`;
    }
    used.add(path);
    return { path, file };
  });
}
