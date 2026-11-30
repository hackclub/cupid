// A game's page: the game in the player (behind a cover until Play), its
// like button, its devlogs and ships as one timeline, its comments, and, for
// its owner, shipping, posting devlogs and the game's settings (Hackatime
// projects, repository).
//
// The player runs in a sandboxed iframe. Without PLAYER_URL it has no
// origin of its own (no allow-same-origin): the game can't use the site's
// cookies, so it can't act for whoever plays it. With PLAYER_URL it runs on
// that host instead. Either way, this page keeps the game's saves
// (game-saves.js).

import {
  $, h, icon, api, send, account, accountDetails, siteConfig, editorUrl, playerOrigin, toast, dialog, burst, busy, counter,
  plays, likes, formatCount, hoursText, timeAgo, statusChip, chip, lightbox, showError, avatar, signInUrl,
} from './site.js';
import { keepSaves, SAVES_QUERY } from './game-saves.js';

const id = location.pathname.split('/')[2];
const page = $('#play-page');
let game;
let me;
let config;

function slug(title) {
  return (title || 'game').normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^\w-]+/g, '-').replace(/^-+|-+$/g, '').toLowerCase().slice(0, 60) || 'game';
}

function notFound(message) {
  page.replaceChildren(h('div', { class: 'notfound' }, h('h1', {}, '404'), h('p', { class: 'lead mt-16' }, message),
    h('div', { class: 'row mt-24' }, h('a', { class: 'c-btn primary', href: '/games' }, 'All games'))));
}

// ---------------------------------------------------------------------------
// The player

function playerSrc(file) {
  return `${playerOrigin()}/player/player.html?${new URLSearchParams({ game: file, ...SAVES_QUERY })}`;
}

function startGame() {
  const stage = $('#stage');
  const frame = h('iframe', {
    src: playerSrc(`/api/games/${game.id}/${slug(game.title)}.love`),
    title: game.title,
    allow: 'fullscreen; autoplay; gamepad; clipboard-write',
    allowfullscreen: true,
    sandbox: `allow-scripts allow-pointer-lock allow-downloads${playerOrigin() ? ' allow-same-origin' : ''}`,
  });
  stage.replaceChildren(frame);
  keepSaves(frame, `game:${game.id}`);
  frame.focus();
  send(`/api/games/${game.id}/play`).catch(() => {});
}

function renderStage() {
  const cover = h('button', { type: 'button', class: 'cover', 'aria-label': `Play ${game.title}` },
    game.thumbnail ? h('img', { src: game.thumbnail, alt: '' }) : null,
    h('span', { class: 'play-big' }));
  cover.querySelector('.play-big').innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><polygon points="6 3 21 12 6 21"/></svg>';
  cover.addEventListener('click', startGame);
  $('#stage').replaceChildren(cover);

  const fullscreen = h('button', { type: 'button', class: 'c-btn small' }, icon('expand', 14), 'Fullscreen');
  fullscreen.addEventListener('click', () => {
    if (!$('#stage iframe')) startGame();
    $('#stage').requestFullscreen?.().catch(() => {});
  });
  const remix = h('a', { class: 'c-btn small', href: `${editorUrl()}#remix=${game.id}&site=${encodeURIComponent(location.origin)}` }, icon('remix', 14), 'Remix');
  const source = h('a', { class: 'c-btn small', href: `/play/${game.id}/source` }, icon('code', 14), 'Source');
  const report = h('button', { type: 'button', class: 'c-btn small ghost' }, 'Report');
  report.addEventListener('click', reportGame);
  $('#stage-bar').replaceChildren(h('div', { class: 'row' }, likeButton(), fullscreen, remix, source), report);
}

// ---------------------------------------------------------------------------
// Likes: one per person, never on your own game. Likes don't earn coins.

function likeButton() {
  if (game.yours) return h('span', { class: 'like-count' }, icon('heart', 14), ` ${likes(game.likes)}`);
  const count = h('span', { class: 'count' }, formatCount(game.likes));
  const button = h('button', { type: 'button', class: 'c-btn small like-btn', 'aria-pressed': String(Boolean(game.liked)) },
    icon('heart', 14), h('span', {}, 'Like'), count);
  const show = (liked, n) => {
    game.liked = liked;
    game.likes = Math.max(0, n);
    button.setAttribute('aria-pressed', String(liked));
    count.textContent = formatCount(game.likes);
  };
  let sending = false;
  button.addEventListener('click', async () => {
    if (!me) {
      location.href = signInUrl();
      return;
    }
    if (sending) return;
    sending = true;
    const was = [Boolean(game.liked), game.likes];
    const want = !was[0];
    show(want, was[1] + (want ? 1 : -1));
    button.classList.remove('pop');
    if (want) {
      void button.offsetWidth;
      button.classList.add('pop');
    }
    try {
      const r = await send(`/api/games/${game.id}/like`, { liked: want });
      show(r.liked, r.likes);
    } catch (e) {
      show(...was);
      toast(e.message, 'bad');
    } finally {
      sending = false;
    }
  });
  return button;
}

// ---------------------------------------------------------------------------
// The head and the side

function renderHead() {
  $('#game-head').replaceChildren(...[
    game.status === 'hidden' ? h('div', { class: 'row mb-8' }, chip('Hidden', 'bad')) : null,
    h('h1', {}, game.title),
    h('p', { class: 'by' }, game.owner ? avatar(game.owner) : null, 'by ', game.owner ? h('a', { href: `/u/${game.owner.username}` }, game.owner.displayName) : 'someone',
      ` · ${plays(game.plays)} · updated ${timeAgo(game.updatedAt)}`),
  ].filter(Boolean));
  document.title = `${game.title} · Cupid`;

  const about = $('#about');
  const parts = [];
  if (game.description) parts.push(h('p', { class: 'prose' }, game.description));
  else parts.push(h('p', { class: 'muted' }, 'No description yet.'));
  const links = [];
  if (game.remixOf) links.push(h('span', {}, 'Remix of ', h('a', { href: `/play/${game.remixOf.id}` }, game.remixOf.title)));
  if (game.githubUrl) links.push(h('a', { href: game.githubUrl, rel: 'noopener' }, 'Repository'));
  if (game.remixes) links.push(h('span', {}, `${game.remixes} remix${game.remixes === 1 ? '' : 'es'}`));
  if (links.length) parts.push(h('p', { class: 'row fine mt-16' }, links));
  about.replaceChildren(...parts);
  about.hidden = false;
}

async function renderSide() {
  const side = $('#side');
  if (!game.yours) {
    side.hidden = true;
    page.querySelector('.play-layout').classList.add('solo');
    return;
  }
  side.replaceChildren(await shipBox(), settingsPanel());
}

// ---------------------------------------------------------------------------
// Shipping (the owner)

async function shipBox() {
  const box = h('div', { class: 'ship-box', id: 'ship-box' }, h('h2', {}, 'Ship it'), h('p', { class: 'fine' }, 'Loading…'));
  const [{ ships }, details] = await Promise.all([api(`/api/games/${game.id}/ships`), accountDetails(true)]);
  const user = details.user;
  const pending = ships.find((s) => s.status === 'pending');
  const last = ships.find((s) => s.status !== 'pending');
  const min = config.ysws.shipMinHours;
  const newH = (game.newSeconds ?? Math.max(0, (game.trackedSeconds || 0) - (game.shippedSeconds || 0))) / 3600;
  const parts = [h('h2', {}, pending ? 'Shipped!' : 'Ship it')];

  if (pending) {
    parts.push(h('p', {}, statusChip('pending')),
      h('p', { class: 'mt-8' }, `You shipped ${hoursText(pending.hours)} of new time ${timeAgo(pending.createdAt)}. A reviewer will play it soon.`));
    box.replaceChildren(...parts);
    return box;
  }
  if (user.hackatimeBanned) {
    parts.push(h('div', { class: 'notice bad mt-8' }, 'Hackatime has banned your account, so you can’t ship games or order from the shop here.'));
    box.replaceChildren(...parts);
    return box;
  }
  if (last?.status === 'rejected') {
    parts.push(h('div', { class: 'notice bad mt-8' }, h('b', {}, 'Your last ship needs changes: '), last.feedback || ''));
  } else if (last?.status === 'approved') {
    parts.push(h('p', { class: 'fine' }, `Your last ship was approved for ${hoursText(last.approvedHours)}, and you got ${last.coins} coins. Keep making the game better and ship it again.`));
  }

  const meter = h('div', { class: `meter${newH >= min ? ' full' : ''}`, role: 'progressbar', 'aria-valuemin': '0', 'aria-valuemax': String(min), 'aria-valuenow': String(Math.round(newH * 10) / 10) }, h('i'));
  parts.push(meter, h('p', { class: 'fine' }, `${hoursText(newH)} of new time. A ship needs ${min} h of coding time. Time in the art, sound and music tools doesn’t count.`));
  setTimeout(() => { meter.firstChild.style.width = `${Math.min(100, (newH / Math.max(min, 0.01)) * 100)}%`; }, 60);

  const verified = user.verification === 'verified';
  const checks = [
    [verified, verified ? 'You’re verified with Hack Club' : user.verification === 'pending' ? 'Hack Club is checking your identity' : h('span', {}, 'Verify with Hack Club at ', h('a', { href: 'https://auth.hackclub.com/', rel: 'noopener' }, 'auth.hackclub.com'))],
    [user.hackatime, user.hackatime ? 'Hackatime is connected' : h('span', {}, h('a', { href: `/auth/hackatime?next=${encodeURIComponent(location.pathname)}` }, 'Connect Hackatime'))],
    [(game.hackatimeProjects || []).length > 0, (game.hackatimeProjects || []).length ? `Time from ${game.hackatimeProjects.join(', ')} counts for this game` : 'Link a Hackatime project in the settings below'],
    [Boolean(game.thumbnail), game.thumbnail ? 'It has a thumbnail' : 'Publish it with a thumbnail'],
    [Boolean(game.description), game.description ? 'It has a description' : 'Publish it with a description'],
    [Boolean(game.githubUrl), game.githubUrl ? 'Its code is in a public repository' : 'Add the link to its public code repository in the settings below'],
    [newH >= min, `It has at least ${min} h of new time`],
  ];
  const missing = checks.filter(([ok]) => !ok);
  const ready = !missing.length;
  if (!ready) parts.push(h('p', { class: 'mt-8' }, 'Before you can ship:'), h('ul', { class: 'checklist' }, missing.map(([, text]) => h('li', { class: 'no' }, text))));
  const button = h('button', { type: 'button', class: 'c-btn primary big cta', disabled: !ready }, icon('ship', 18), 'Ship this version');
  button.addEventListener('click', () => shipDialog(button));
  parts.push(button);
  box.replaceChildren(...parts);
  return box;
}

async function shipDialog(button) {
  const note = h('textarea', { class: 'c-input area wide', name: 'note', maxlength: '2000', placeholder: 'What did you make? What should the reviewer try?' });
  const q = (name, label) => h('div', { class: 'field' }, h('label', {}, label, h('span', { class: 'subtle' }, ' (optional)')),
    h('input', { class: 'c-input wide', name, maxlength: '500' }));
  const result = await dialog({
    title: 'Ship this version?',
    body: [
      h('p', { class: 'muted' }, 'A reviewer plays this exact version, reads your devlogs and checks your hours. You can keep working while you wait.'),
      h('div', { class: 'field' }, h('label', {}, 'Note for the reviewer'), note, counter(note, 2000), h('span', { class: 'error', 'data-error-for': 'note' })),
      h('details', { class: 'survey' }, h('summary', {}, 'Tell us about Cupid (optional)'),
        q('heard', 'How did you hear about Cupid?'),
        q('doingWell', 'What are we doing well?'),
        q('improve', 'How can we improve?'),
        npsField()),
      h('p', { class: 'error', 'data-error-for': 'form' }),
    ],
    actions: [{ label: 'Cancel', value: null }, { label: 'Ship it', value: true, primary: true, submit: true }],
    onSubmit: async (form) => send(`/api/games/${game.id}/ships`, {
      note: form.note.value,
      survey: { heard: form.heard.value, doingWell: form.doingWell.value, improve: form.improve.value },
      nps: form.nps.value,
    }),
  });
  if (!result) return;
  burst(button, 18);
  toast('Shipped! A reviewer will play it soon.', 'good');
  $('#ship-box').replaceWith(await shipBox());
  loadTimeline();
}

/** "How likely are you to recommend Cupid to a friend?", 0 to 10, optional: one select. */
function npsField() {
  const options = [h('option', { value: '' }, 'Pick a number'),
    ...Array.from({ length: 11 }, (_, n) => h('option', { value: String(10 - n) }, n === 0 ? '10: very likely' : n === 10 ? '0: not likely' : String(10 - n)))];
  return h('div', { class: 'field' }, h('label', {}, 'How likely are you to recommend Cupid to a friend?', h('span', { class: 'subtle' }, ' (optional)')),
    h('select', { class: 'c-input', name: 'nps' }, options), h('span', { class: 'error', 'data-error-for': 'nps' }));
}

// ---------------------------------------------------------------------------
// The game's settings (the owner): Hackatime projects and the repository

function settingsPanel() {
  const done = (game.hackatimeProjects || []).length > 0 && Boolean(game.githubUrl);
  const panel = h('details', { class: 'panel game-settings', open: !done || undefined });
  let projects = [...(game.hackatimeProjects || [])];
  const list = h('div', { class: 'row' });
  const renderList = () => {
    list.replaceChildren(...(projects.length ? projects.map((p) => {
      const x = h('button', { type: 'button', class: 'c-btn small ghost', 'aria-label': `Unlink ${p}` }, icon('x', 12));
      x.addEventListener('click', () => { projects = projects.filter((n) => n !== p); renderList(); });
      return h('span', { class: 'c-chip blue' }, p, x);
    }) : [h('span', { class: 'fine' }, 'No projects are linked yet.')]));
  };
  renderList();
  const picker = h('input', { class: 'c-input wide', list: 'ht-projects', placeholder: 'Project name', 'aria-label': 'Hackatime project to link' });
  const datalist = h('datalist', { id: 'ht-projects' });
  if (me?.hackatime) {
    api('/api/account/hackatime-projects').then(({ projects: all }) => {
      datalist.replaceChildren(...all.filter((p) => !p.game || p.game.id === game.id).map((p) => h('option', { value: p.name }, `${hoursText(p.seconds / 3600)}`)));
    }).catch(() => {});
  }
  const add = h('button', { type: 'button', class: 'c-btn small' }, 'Add');
  add.addEventListener('click', () => {
    const name = picker.value.trim();
    if (name && !projects.includes(name)) projects.push(name);
    picker.value = '';
    renderList();
  });
  const repo = h('input', { class: 'c-input wide', name: 'githubUrl', type: 'url', placeholder: 'https://github.com/you/your-game', value: game.githubUrl || '' });
  const form = h('form', { novalidate: true });
  const save = h('button', { type: 'submit', class: 'c-btn blue' }, 'Save');
  form.append(
    h('div', { class: 'field mt-16' }, h('span', { class: 'label' }, 'Hackatime projects'),
      h('span', { class: 'hint' }, 'Time tracked in these projects counts for this game. When you publish from the editor, it adds its own project here.'),
      list, h('div', { class: 'row' }, h('div', { class: 'grow' }, picker), add), datalist,
      h('span', { class: 'error', 'data-error-for': 'hackatimeProjects' })),
    h('div', { class: 'field' }, h('label', {}, 'Code repository ', h('span', { class: 'subtle' }, '(you need one to ship)')), repo,
      h('span', { class: 'hint' }, 'A public repository on GitHub, GitLab, Codeberg or Bitbucket. It needs a README that says what the game is and how to run it. Commit as you go, so that the history shows how the game grew.'),
      h('span', { class: 'error', 'data-error-for': 'githubUrl' })),
    h('p', { class: 'error', 'data-error-for': 'form' }),
    h('div', { class: 'row mt-16' }, save));
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      const { game: g } = await busy(save, () => send(`/api/games/${game.id}`, { hackatimeProjects: projects, githubUrl: repo.value.trim() }, 'PATCH'));
      game.hackatimeProjects = g.hackatimeProjects;
      game.githubUrl = g.githubUrl;
      toast('Saved.', 'good');
      setTimeout(refreshOwner, 1200);
    } catch (err) {
      showError(form, err);
    }
  });
  panel.append(h('summary', {}, 'Game settings'), form);
  return panel;
}

async function refreshOwner() {
  ({ game } = await api(`/api/games/${id}`));
  renderSide();
}

// ---------------------------------------------------------------------------
// Devlogs and ships: the timeline

function composer() {
  const text = h('textarea', { class: 'c-input area wide', name: 'body', maxlength: '2000', placeholder: 'What did you work on? What changed?', required: true });
  const file = h('input', { type: 'file', name: 'image', accept: 'image/png,image/jpeg,image/gif,image/webp', hidden: true });
  const preview = h('span', { class: 'fine' }, 'Add a screenshot (optional, up to 2 MB)');
  const drop = h('label', { class: 'file-drop' }, icon('image', 20), preview, file);
  file.addEventListener('change', () => {
    const f = file.files[0];
    if (!f) return;
    preview.replaceChildren(h('img', { src: URL.createObjectURL(f), alt: '' }), ` ${f.name}`);
  });
  for (const ev of ['dragover', 'dragenter']) drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.add('over'); });
  drop.addEventListener('dragleave', () => drop.classList.remove('over'));
  drop.addEventListener('drop', (e) => {
    e.preventDefault();
    drop.classList.remove('over');
    if (e.dataTransfer.files[0]) {
      file.files = e.dataTransfer.files;
      file.dispatchEvent(new Event('change'));
    }
  });
  const post = h('button', { type: 'submit', class: 'c-btn primary' }, 'Post devlog');
  const form = h('form', { class: 'panel mb-24', novalidate: true },
    h('div', { class: 'field' }, h('label', { for: 'devlog-body' }, 'New devlog'), text, counter(text, 2000), h('span', { class: 'error', 'data-error-for': 'body' })),
    h('div', { class: 'field' }, drop, h('span', { class: 'error', 'data-error-for': 'image' })),
    h('p', { class: 'error', 'data-error-for': 'form' }),
    h('div', { class: 'row end mt-16' }, post));
  text.id = 'devlog-body';
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData();
    fd.append('body', text.value);
    if (file.files[0]) fd.append('image', file.files[0]);
    try {
      const { devlog } = await busy(post, () => api(`/api/games/${game.id}/devlogs`, { method: 'POST', body: fd }));
      text.value = '';
      text.dispatchEvent(new Event('input'));
      file.value = '';
      preview.textContent = 'Add a screenshot (optional, up to 2 MB)';
      $('#timeline').prepend(devlogEntry(devlog));
      burst(post, 10);
      toast('Posted.', 'good');
    } catch (err) {
      showError(form, err);
    }
  });
  return form;
}

function devlogEntry(d) {
  const meta = [h('span', {}, timeAgo(d.createdAt))];
  if (d.hours != null) meta.push(chip(`${hoursText(d.hours)} tracked`, 'blue'));
  const body = h('div', { class: 'entry-body' }, h('p', { class: 'prose' }, d.body));
  if (d.image) {
    const img = h('img', { src: d.image, alt: 'Screenshot', loading: 'lazy' });
    img.addEventListener('click', () => lightbox(d.image));
    body.append(img);
  }
  if (game.yours) {
    const del = h('button', { type: 'button', class: 'c-btn small ghost' }, 'Delete');
    del.addEventListener('click', async () => {
      const ok = await dialog({ title: 'Delete this devlog?', body: [h('p', {}, 'You can’t undo this.')], actions: [{ label: 'Keep it', value: false }, { label: 'Delete', value: true, danger: true }] });
      if (!ok) return;
      await send(`/api/devlogs/${d.id}`, undefined, 'DELETE').catch((e) => toast(e.message, 'bad'));
      entry.remove();
    });
    meta.push(del);
  }
  const entry = h('article', { class: 'entry c-in' }, h('div', { class: 'entry-head' }, meta), body);
  return entry;
}

function shipEntry(s) {
  const text = s.status === 'approved'
    ? `Shipped and approved for ${hoursText(s.approvedHours)}.${s.coins != null && game.yours ? ` You got ${s.coins} coins.` : ''}`
    : s.status === 'pending' ? `Shipped with ${hoursText(s.hours)}, waiting for review.` : 'Shipped, and it needs changes.';
  const body = h('div', { class: 'entry-body' }, h('p', {}, h('b', {}, text)));
  if (s.feedback && game.yours) body.append(h('p', { class: 'prose mt-8 muted' }, `“${s.feedback}” — ${s.reviewer || 'a reviewer'}`));
  return h('article', { class: `entry ship ${s.status}` }, h('div', { class: 'entry-head' }, h('span', {}, timeAgo(s.reviewedAt || s.createdAt)), statusChip(s.status)), body);
}

async function loadTimeline() {
  const tl = $('#timeline');
  try {
    const [{ devlogs }, { ships }] = await Promise.all([api(`/api/games/${game.id}/devlogs`), api(`/api/games/${game.id}/ships`)]);
    const items = [...devlogs.map((d) => ({ t: d.createdAt, el: () => devlogEntry(d) })), ...ships.map((s) => ({ t: s.reviewedAt || s.createdAt, el: () => shipEntry(s) }))]
      .sort((a, b) => b.t - a.t);
    tl.replaceChildren(...items.map((i) => i.el()));
    if (!items.length) {
      if (game.yours) tl.replaceChildren(h('p', { class: 'muted' }, 'Post what you worked on, with a screenshot. Reviewers read your devlogs.'));
      else tl.closest('section').hidden = true;
    }
  } catch (e) {
    tl.replaceChildren(h('div', { class: 'notice bad' }, e.message));
  }
}

// ---------------------------------------------------------------------------
// Comments: newest first, a page at a time. Everything people write goes
// in as text (h() never parses it as HTML).

const COMMENT_MAX = 1000;

function commentEl(c) {
  const profile = `/u/${encodeURIComponent(c.author.username)}`;
  const actions = [];
  const el = h('article', { class: 'comment' });
  if (c.canDelete) {
    const del = h('button', { type: 'button', class: 'c-btn small ghost' }, 'Delete');
    del.addEventListener('click', async () => {
      const ok = await dialog({ title: 'Delete this comment?', body: [h('p', {}, 'You can’t undo this.')], actions: [{ label: 'Keep it', value: false }, { label: 'Delete', value: true, danger: true }] });
      if (!ok) return;
      try {
        await send(`/api/comments/${c.id}`, undefined, 'DELETE');
        el.remove();
      } catch (e) {
        toast(e.message, 'bad');
      }
    });
    actions.push(del);
  }
  if (me && !c.yours) {
    const report = h('button', { type: 'button', class: 'c-btn small ghost' }, 'Report');
    report.addEventListener('click', () => reportDialog('Report this comment', `/api/comments/${c.id}/report`));
    actions.push(report);
  }
  el.append(
    h('a', { href: profile, tabindex: '-1', 'aria-hidden': 'true' }, avatar(c.author)),
    h('div', {},
      h('div', { class: 'comment-head' }, h('a', { href: profile }, c.author.displayName),
        h('time', { datetime: new Date(c.createdAt).toISOString() }, timeAgo(c.createdAt))),
      h('p', { class: 'comment-body' }, c.body),
      actions.length ? h('div', { class: 'comment-actions' }, actions) : null));
  return el;
}

/** The form for a new comment, or a line that says why there's none. */
function commentForm(list) {
  if (!me) return h('p', { class: 'fine mb-8' }, h('a', { href: signInUrl() }, 'Sign in'), ' to write a comment.');
  if (me.hackatimeBanned) return h('p', { class: 'fine mb-8' }, 'Hackatime has banned your account, so you can’t comment here.');
  if (game.status === 'hidden') return h('p', { class: 'fine mb-8' }, 'This game is hidden right now, so nobody can comment on it.');
  const text = h('textarea', { class: 'c-input area', name: 'body', maxlength: String(COMMENT_MAX), placeholder: 'What do you think of this game?', 'aria-label': 'Your comment' });
  const post = h('button', { type: 'submit', class: 'c-btn small primary' }, 'Post comment');
  const form = h('form', { class: 'comment-form', novalidate: true },
    text, h('span', { class: 'error', 'data-error-for': 'body' }),
    h('div', { class: 'row' }, counter(text, COMMENT_MAX), post),
    h('p', { class: 'error', 'data-error-for': 'form' }));
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      const { comment } = await busy(post, () => send(`/api/games/${game.id}/comments`, { body: text.value }));
      text.value = '';
      text.dispatchEvent(new Event('input'));
      list.querySelector('[data-empty]')?.remove();
      list.prepend(commentEl(comment));
    } catch (err) {
      showError(form, err);
    }
  });
  return form;
}

function commentsSection() {
  const list = h('div', { class: 'comments', id: 'comments' });
  const more = h('button', { type: 'button', class: 'c-btn small', hidden: true }, 'Show older comments');
  let cursor = null;
  const load = async () => {
    const p = new URLSearchParams({ limit: '20' });
    if (cursor) p.set('cursor', cursor);
    try {
      const data = await api(`/api/games/${game.id}/comments?${p}`);
      list.append(...data.comments.map(commentEl));
      cursor = data.next;
      more.hidden = !cursor;
      if (!list.children.length) list.append(h('p', { class: 'muted', 'data-empty': '' }, 'No comments yet.'));
    } catch (e) {
      list.append(h('div', { class: 'notice bad' }, e.message));
    }
  };
  more.addEventListener('click', () => busy(more, load));
  load();
  return h('section', { class: 'box mt-16', 'aria-labelledby': 'comments-title' },
    h('h2', { id: 'comments-title' }, 'Comments'), commentForm(list), list, h('div', { class: 'row center mt-16' }, more));
}

// ---------------------------------------------------------------------------
// Reporting

async function reportDialog(title, path) {
  const select = h('select', { class: 'c-input wide', name: 'reason', required: true },
    h('option', { value: '' }, 'Pick a reason'), config.reportReasons.map((r) => h('option', { value: r.id }, r.label)));
  const note = h('textarea', { class: 'c-input area wide', name: 'note', maxlength: '500', placeholder: 'Anything else we should know? (optional)' });
  const res = await dialog({
    title,
    body: [h('p', { class: 'muted' }, 'Moderators look at every report. Thanks for keeping Cupid nice.'),
      h('div', { class: 'field' }, select, h('span', { class: 'error', 'data-error-for': 'reason' })), note, h('p', { class: 'error', 'data-error-for': 'form' })],
    actions: [{ label: 'Cancel', value: null }, { label: 'Send report', value: true, primary: true, submit: true }],
    onSubmit: (form) => send(path, { reason: form.reason.value, note: form.note.value }),
  });
  if (res) toast('Thanks. A moderator will look at it.', 'good');
}

const reportGame = () => reportDialog('Report this game', `/api/games/${game.id}/report`);

// ---------------------------------------------------------------------------

async function main() {
  try {
    [{ game }, me, config] = await Promise.all([api(`/api/games/${id}`), account(), siteConfig()]);
  } catch (e) {
    notFound(e.status === 404 ? e.message : `This page couldn't load: ${e.message}`);
    return;
  }
  renderHead();
  renderStage();
  renderSide();
  if (game.yours) $('#composer').replaceChildren(composer());
  loadTimeline();
  $('#timeline').closest('section').after(commentsSection());
}

main();
