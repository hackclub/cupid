// The landing page. The three stickers in the hero are real files from
// Heart Catcher (the starter game, in public/home/): the sprite walks, the
// sound plays and the song plays when someone presses them, and nothing
// moves by itself. Below them: the rules from /api/config, fresh games, and
// the sign-in link that turns into a link to the account.

import { $, h, account, api, card, editorUrl, siteConfig, skeletons } from './site.js';

const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
const css = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

// ---------------------------------------------------------------------------
// Sound: one Audio element for each file, created on the first press.

const sounds = new Map();
function sound(url) {
  if (!sounds.has(url)) sounds.set(url, new Audio(url));
  return sounds.get(url);
}
function stopAll(except) {
  for (const [url, a] of sounds) {
    if (url !== except) {
      a.pause();
      a.currentTime = 0;
    }
  }
}

/** The samples of a 16-bit PCM WAV file, as numbers from -1 to 1. */
function wavSamples(buf) {
  const v = new DataView(buf);
  let p = 12;
  while (p + 8 <= v.byteLength) {
    const id = String.fromCharCode(v.getUint8(p), v.getUint8(p + 1), v.getUint8(p + 2), v.getUint8(p + 3));
    const size = v.getUint32(p + 4, true);
    if (id === 'data') {
      const out = new Float32Array(Math.floor(size / 2));
      for (let i = 0; i < out.length; i++) out[i] = v.getInt16(p + 8 + i * 2, true) / 32768;
      return out;
    }
    p += 8 + size + (size % 2);
  }
  return new Float32Array(0);
}

/** Draws something on a sticker's canvas at the size of the screen. */
function prepare(canvas) {
  const dpr = Math.min(devicePixelRatio || 1, 2);
  const w = canvas.clientWidth || 240;
  const hgt = canvas.clientHeight || 80;
  canvas.width = Math.round(w * dpr);
  canvas.height = Math.round(hgt * dpr);
  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  return { ctx, w, h: hgt };
}

// ---------------------------------------------------------------------------
// The sprite: four frames of a strip, played a few times when pressed.

const spriteBtn = $('#sticker-sprite');
if (spriteBtn) {
  let timer = 0;
  spriteBtn.addEventListener('click', () => {
    spriteBtn.classList.remove('walking');
    void spriteBtn.offsetWidth;
    spriteBtn.classList.add('walking');
    clearTimeout(timer);
    timer = setTimeout(() => spriteBtn.classList.remove('walking'), reduced ? 0 : 1600);
    const jump = sound('/home/jump.wav');
    stopAll('/home/jump.wav');
    jump.currentTime = 0;
    jump.play().catch(() => {});
  });
}

// ---------------------------------------------------------------------------
// The sound effect: its waveform, with a playhead while it plays.

function waveSticker(btn, url, color) {
  const canvas = btn.querySelector('canvas');
  let samples = null;
  let raf = 0;
  const draw = (progress = -1) => {
    if (!samples) return;
    const { ctx, w, h: H } = prepare(canvas);
    ctx.clearRect(0, 0, w, H);
    const mid = H / 2;
    const step = samples.length / w;
    for (let x = 0; x < w; x++) {
      let peak = 0;
      const from = Math.floor(x * step);
      const to = Math.min(samples.length, Math.floor((x + 1) * step));
      for (let i = from; i < to; i++) peak = Math.max(peak, Math.abs(samples[i]));
      const bar = Math.max(1, peak * (H - 8));
      ctx.fillStyle = progress >= 0 && x / w <= progress ? css('--fg') : color;
      ctx.fillRect(x, mid - bar / 2, 1, bar);
    }
  };
  fetch(url).then((r) => r.arrayBuffer()).then((buf) => {
    samples = wavSamples(buf);
    draw();
  }).catch(() => {});
  btn.addEventListener('click', () => {
    const a = sound(url);
    stopAll(url);
    a.currentTime = 0;
    a.play().catch(() => {});
    btn.classList.add('playing');
    cancelAnimationFrame(raf);
    const tick = () => {
      const p = a.duration ? a.currentTime / a.duration : 0;
      draw(p);
      if (!a.paused && !a.ended) raf = requestAnimationFrame(tick);
      else {
        btn.classList.remove('playing');
        draw();
      }
    };
    raf = requestAnimationFrame(tick);
  });
  return draw;
}

const soundBtn = $('#sticker-sound');
const redrawSound = soundBtn ? waveSticker(soundBtn, '/home/jump.wav', css('--orange') || '#ff8a1f') : null;

// ---------------------------------------------------------------------------
// The song: a small piano roll of its notes, with a playhead while it plays.

const songBtn = $('#sticker-song');
let redrawSong = null;
if (songBtn) {
  const canvas = songBtn.querySelector('canvas');
  const CHANNEL_COLORS = ['--pink', '--blue', '--yellow', '--green'];
  let song = null;
  let raf = 0;
  const draw = (progress = -1) => {
    if (!song) return;
    const { ctx, w, h: H } = prepare(canvas);
    ctx.clearRect(0, 0, w, H);
    const steps = song.steps || 16;
    const order = song.order?.length ? song.order : [0];
    const total = steps * order.length;
    const notes = [];
    order.forEach((pi, k) => {
      for (const n of song.patterns?.[pi]?.notes || []) notes.push({ ...n, at: k * steps + n.step });
    });
    const melodic = notes.filter((n) => song.channels?.[n.channel]?.instrument?.type !== 'drums');
    const lo = Math.min(...melodic.map((n) => n.note)) - 1;
    const hi = Math.max(...melodic.map((n) => n.note)) + 1;
    const sx = w / total;
    const rowH = (H - 14) / Math.max(1, hi - lo);
    for (const n of notes) {
      const drum = song.channels?.[n.channel]?.instrument?.type === 'drums';
      const y = drum ? H - 6 : H - 10 - (n.note - lo) * rowH;
      const x = n.at * sx;
      const lit = progress >= 0 && n.at / total <= progress && progress < (n.at + n.length) / total;
      ctx.fillStyle = lit ? css('--fg') : css(CHANNEL_COLORS[n.channel % CHANNEL_COLORS.length]);
      ctx.fillRect(x + 0.5, y, Math.max(2, n.length * sx - 1), drum ? 4 : Math.max(3, rowH));
    }
    if (progress >= 0) {
      ctx.fillStyle = css('--fg');
      ctx.fillRect(progress * w, 0, 2, H);
    }
  };
  fetch('/home/theme.json').then((r) => r.json()).then((s) => {
    song = s;
    draw();
  }).catch(() => {});
  songBtn.addEventListener('click', () => {
    const a = sound('/home/theme.wav');
    if (!a.paused) {
      a.pause();
      a.currentTime = 0;
      return;
    }
    stopAll('/home/theme.wav');
    a.currentTime = 0;
    a.play().catch(() => {});
    songBtn.classList.add('playing');
    cancelAnimationFrame(raf);
    const tick = () => {
      draw(a.duration ? a.currentTime / a.duration : 0);
      if (!a.paused && !a.ended) raf = requestAnimationFrame(tick);
      else {
        songBtn.classList.remove('playing');
        draw();
      }
    };
    raf = requestAnimationFrame(tick);
  });
  redrawSong = draw;
}

// The canvases follow the theme.
new MutationObserver(() => { redrawSound?.(); redrawSong?.(); })
  .observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'data-contrast'] });
addEventListener('resize', () => { redrawSound?.(); redrawSong?.(); });

// ---------------------------------------------------------------------------
// The rules, the account link, and the games

siteConfig().then((c) => {
  for (const el of document.querySelectorAll('[data-rate]')) el.textContent = String(c.ysws.heartsPerHour);
  for (const el of document.querySelectorAll('[data-min]')) el.textContent = String(c.ysws.shipMinHours);
}).catch(() => {});

// The last button opens the editor with Heart Catcher.
const start = $('#start-link');
if (start) start.href = `${editorUrl()}#template=starter`;

account().then((user) => {
  const link = $('#hero-signin');
  if (user && link) {
    link.textContent = 'or go to your account';
    link.href = '/account';
  }
});

const grid = $('#fresh-games');
grid.replaceChildren(...skeletons(8));
(async () => {
  try {
    let { games } = await api('/api/games?sort=shipped&limit=8');
    if (games.length < 4) games = (await api('/api/games?sort=new&limit=8')).games;
    if (!games.length) {
      grid.replaceWith(h('div', { class: 'empty' }, h('h3', {}, 'There are no games here yet.'), h('p', { class: 'muted' }, 'Yours could be the first one.')));
      return;
    }
    grid.replaceChildren(...games.map((g) => card(g)));
  } catch {
    grid.replaceChildren();
  }
})();
