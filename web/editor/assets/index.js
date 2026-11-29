// Cupid's lite asset tools: a sprite editor (PNG), a sound effect editor
// (.sfx + baked .wav), a music editor (.song + baked .wav) and a scene
// editor (.scene). The first three write files that LÖVE loads as they are:
// images with newImage, sounds with newSource. cupid.lua loads scenes with
// cupid.scene.go("name").
//
// Each tool:
//   { id, label, icon (inline SVG string), match(path), newAsset: {label, folder, ext, create(base)}, open(host) }
// host:
//   { path, read(p), write(p, data), exists(p), setDirty(bool), toast(msg, opts), ui, list?(), open?(p) }
//   list() (optional) returns every file path in the project; the music
//   editor uses it to offer .sfx files for sound effect instruments, and
//   the scene editor to list the images.
//   open(p) (optional) opens a file in the editor; the scene editor opens
//   an object's script with it.
// instance (from open):
//   { el, save(), focus(), resize(), dispose() }

import { svg } from './dom.js';
import { SpriteEditor, NEW_SPRITE_SIZE } from './sprite.js';
import { SfxEditor, wavPathFor as sfxWav } from './sfx.js';
import { MusicEditor, wavPathFor as songWav } from './music.js';
import { encodePNGSync } from './png.js';
import { encodeWav } from './wav.js';
import { renderSfx, renderSong, SFX_RATE, SONG_RATE } from './synth.js';
import { PRESET, sfxText } from './sfx-params.js';
import { defaultSong, songText } from './song.js';
import { SceneEditor } from './scene.js';
import { defaultScene, sceneText } from './scene-format.js';

const sprite = {
  id: 'sprite',
  label: 'Sprite editor',
  icon: svg('<rect width="18" height="18" x="3" y="3"/><path d="M7 7h4v4H7zM13 13h4v4h-4z" fill="currentColor"/>'),
  match: (path) => /\.png$/i.test(path),
  newAsset: {
    label: 'Sprite',
    folder: 'sprites',
    ext: '.png',
    create: (base) => ({
      [`${base}.png`]: encodePNGSync(new Uint8ClampedArray(NEW_SPRITE_SIZE * NEW_SPRITE_SIZE * 4), NEW_SPRITE_SIZE, NEW_SPRITE_SIZE),
    }),
  },
  open: (host) => new SpriteEditor(host),
};

const sfx = {
  id: 'sfx',
  label: 'Sound effect editor',
  icon: svg('<path d="M2 12h3l3-8 4 16 4-12 3 4h3"/>'),
  match: (path) => /\.sfx$/i.test(path),
  newAsset: {
    label: 'Sound effect',
    folder: 'sfx',
    ext: '.sfx',
    create: (base) => {
      const params = PRESET.pickup.make(Math.random);
      return {
        [`${base}.sfx`]: sfxText(params),
        [sfxWav(`${base}.sfx`)]: encodeWav(renderSfx(params), SFX_RATE),
      };
    },
  },
  open: (host) => new SfxEditor(host),
};

const music = {
  id: 'music',
  label: 'Music editor',
  icon: svg('<path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/>'),
  match: (path) => /\.song$/i.test(path),
  newAsset: {
    label: 'Song',
    folder: 'music',
    ext: '.song',
    create: (base) => {
      const song = defaultSong();
      return {
        [`${base}.song`]: songText(song),
        [songWav(`${base}.song`)]: encodeWav(renderSong(song).samples, SONG_RATE),
      };
    },
  },
  open: (host) => new MusicEditor(host),
};

const scene = {
  id: 'scene',
  label: 'Scene editor',
  icon: svg('<rect width="18" height="14" x="3" y="5"/><circle cx="8.5" cy="10.5" r="1.5" fill="currentColor"/><path d="M13 9h4v6h-4z" fill="currentColor"/>'),
  match: (path) => /\.scene$/i.test(path),
  newAsset: {
    label: 'Scene',
    folder: 'scenes',
    ext: '.scene',
    create: (base) => ({ [`${base}.scene`]: sceneText(defaultScene()) }),
  },
  open: (host) => new SceneEditor(host),
};

export const assetTools = [sprite, sfx, music, scene];

/** The tool that opens a path, or null. */
export function assetToolFor(path) {
  return assetTools.find((t) => t.match(path)) || null;
}
