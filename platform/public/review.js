// Review: the ship queue (oldest first) and one ship at a time: the game as
// shipped, running; its code and hours (by category, with the caps); its
// devlogs; and approving (hours, bonus, the evidence for the YSWS database,
// feedback) or sending it back with feedback. Opening a ship claims it for
// a while, so two reviewers don't do the same one.

import {
  $, h, icon, api, send, account, toast, burst, busy, counter, hoursText, timeAgo, statusChip, chip, playerOrigin,
  showError, signInUrl, lightbox, copyButton, coins,
} from './site.js';
import { keepSaves, SAVES_QUERY } from './game-saves.js';

const queueEl = $('#queue');
const decidedEl = $('#decided');
const detail = $('#detail');
let queue = null;
let currentId = null;

const TRUST = { blue: ['Blue', 'blue'], green: ['Green', 'green'], yellow: ['Yellow: look closely', 'yellow'], red: ['Banned by Hackatime', 'bad'] };
const TELESCREEN = 'https://telescreen.hackclub.com/';
const day = (t) => (t ? new Date(t).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' }) : '');

function slug(title) {
  return (title || 'game').normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^\w-]+/g, '-').replace(/^-+|-+$/g, '').toLowerCase().slice(0, 60) || 'game';
}

function queueItem(s, decided = false) {
  const b = h('button', { type: 'button', class: 'queue-item', 'aria-current': String(s.id === currentId) },
    s.thumbnail ? h('img', { src: s.thumbnail, alt: '' }) : h('span', { class: 'ph' }),
    h('span', {}, h('div', { class: 't' }, s.gameTitle),
      h('div', { class: 'm' }, decided ? `${s.flag === 'hackatime-banned' ? 'out of the queue (Hackatime ban)' : s.status} · ${s.reviewer || ''} · ${timeAgo(s.reviewedAt)}` : `${hoursText(s.hours)} · ${s.owner.displayName} · ${timeAgo(s.createdAt)}${s.claimedBy && !s.claimedByYou ? ` · opened by ${s.claimedBy}` : ''}`)));
  b.addEventListener('click', () => open(s.id));
  return b;
}

async function loadQueue() {
  try {
    queue = await api('/api/review/queue');
  } catch (e) {
    if (e.status === 401) location.replace(signInUrl());
    else $('#review-notice').replaceChildren(h('div', { class: 'notice bad' }, e.message));
    return;
  }
  $('#review-counts').replaceChildren(chip(`${queue.counts.pending} waiting`, 'yellow'), chip(`${queue.counts.today} today`, 'blue'), chip(`${queue.counts.approved} approved`, 'green'));
  if (!queue.airtable) {
    $('#review-notice').replaceChildren(h('div', { class: 'notice warn' }, 'Sending ships to the YSWS database (Airtable) is turned off on this site. Approved ships wait in a queue until an admin sets it up.'));
  }
  queueEl.replaceChildren(...queue.waiting.map((s) => queueItem(s)));
  if (!queue.waiting.length) queueEl.replaceChildren(h('div', { class: 'empty' }, h('h3', {}, 'All clear'), h('p', { class: 'muted' }, 'No ships are waiting.')));
  decidedEl.replaceChildren(...queue.decided.map((s) => queueItem(s, true)));
}

function stage(data) {
  const { ship } = data;
  const box = h('div', { class: 'stage' });
  const cover = h('button', { type: 'button', class: 'cover', 'aria-label': 'Play the shipped version' },
    data.game?.thumbnail ? h('img', { src: data.game.thumbnail, alt: '' }) : null, h('span', { class: 'play-big' }));
  cover.querySelector('.play-big').innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><polygon points="6 3 21 12 6 21"/></svg>';
  cover.addEventListener('click', () => {
    const file = `/api/games/${ship.gameId}/ships/${ship.id}/${slug(ship.gameTitle)}.love`;
    const frame = h('iframe', {
      src: `${playerOrigin()}/player/player.html?${new URLSearchParams({ game: file, ...SAVES_QUERY })}`,
      title: ship.gameTitle, allow: 'fullscreen; autoplay; gamepad', allowfullscreen: true,
      sandbox: `allow-scripts allow-pointer-lock${playerOrigin() ? ' allow-same-origin' : ''}`,
    });
    box.replaceChildren(frame);
    // Saves for each shipped version, apart from the game page's.
    keepSaves(frame, `ship:${ship.id}`);
  });
  box.append(cover);
  return box;
}

function decisionForm(data) {
  const { ship } = data;
  const suggested = ship.suggestedHours;
  const form = h('form', { class: 'panel decide', novalidate: true });
  const hours = h('input', { class: 'c-input', name: 'hours', type: 'number', min: '0', max: '1000', step: '0.1', value: String(suggested), inputmode: 'decimal' });
  const bonus = h('input', { class: 'c-input', name: 'bonus', type: 'number', min: '0', max: String(data.maxBonusCoins), step: '1', value: '0', inputmode: 'numeric' });
  const justification = h('textarea', { class: 'c-input area wide', name: 'justification', maxlength: '2000' });
  const justLabel = h('label', {});
  const justHint = h('span', { class: 'hint' });
  const justField = h('div', { class: 'field', hidden: true }, justLabel, justHint, justification, h('span', { class: 'error', 'data-error-for': 'justification' }));
  const features = h('textarea', { class: 'c-input area wide', name: 'features', maxlength: '1000', required: true, placeholder: 'Realtime multiplayer, procedurally generated levels, save files…' });
  const additional = h('textarea', { class: 'c-input area wide', name: 'additional', maxlength: '2000' });
  const feedback = h('textarea', { class: 'c-input area wide', name: 'feedback', maxlength: '2000', placeholder: 'What did you like? What should they try next? Feedback is required if the ship needs changes.' });
  const total = h('b', { class: 'big-hours' }, '');
  const update = () => {
    const hrs = Number(hours.value) || 0;
    const t = Math.round(hrs * data.coinsPerHour) + (Number(bonus.value) || 0);
    total.replaceChildren('+', ...coins(t));
    const less = hrs < suggested - 0.05;
    const more = hrs > suggested + 0.05;
    justField.hidden = !less && !more;
    justLabel.textContent = more ? 'Why more than the rules allow' : 'Deflation justification';
    justHint.textContent = more
      ? `The rules allow ${hoursText(suggested)} for this ship (only coding counts: art and sound time doesn’t, and AI coding counts a third). Say why it deserves more.`
      : `Why you approved fewer than ${hoursText(suggested)}: what you saw, and what you didn’t count. When in doubt, approve fewer hours.`;
  };
  hours.addEventListener('input', update);
  bonus.addEventListener('input', update);
  update();
  const approve = h('button', { type: 'submit', class: 'c-btn green big cta', value: 'approve' }, icon('check', 18), 'Approve');
  const reject = h('button', { type: 'button', class: 'c-btn danger big' }, icon('x', 18), 'Needs changes');
  form.append(
    h('h3', {}, 'Your decision'),
    h('div', { class: 'row' },
      h('div', { class: 'field' }, h('label', {}, 'Hours ', h('span', { class: 'subtle' }, `(the rules allow ${hoursText(suggested)})`)), hours, h('span', { class: 'error', 'data-error-for': 'hours' })),
      h('div', { class: 'field' }, h('label', {}, 'Bonus coins'), bonus, h('span', { class: 'error', 'data-error-for': 'bonus' })),
      h('div', { class: 'grow' }), total),
    justField,
    h('div', { class: 'field' }, h('label', {}, 'Specific technical features'),
      h('span', { class: 'hint' }, 'For the YSWS database; the maker doesn’t see it. What took real work, for example realtime multiplayer, procedurally generated levels or save files, not “a fun game”.'),
      features, h('span', { class: 'error', 'data-error-for': 'features' })),
    h('div', { class: 'field' }, h('label', {}, 'Additional justification ', h('span', { class: 'subtle' }, '(optional, for the YSWS database)')),
      additional, h('span', { class: 'error', 'data-error-for': 'additional' })),
    h('div', { class: 'field' }, h('label', {}, 'Feedback for the maker'), feedback, counter(feedback, 2000), h('span', { class: 'error', 'data-error-for': 'feedback' })),
    h('p', { class: 'fine' }, 'Before you approve, check that this project isn’t in the Unified YSWS database’s list of unique URLs already, and look at the maker’s time in ',
      h('a', { href: TELESCREEN, rel: 'noopener', target: '_blank' }, 'Telescreen'), '.'),
    h('p', { class: 'error', 'data-error-for': 'form' }),
    h('div', { class: 'decide-actions' }, approve, reject));
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      const r = await busy(approve, () => send(`/api/review/ships/${ship.id}/approve`, {
        hours: hours.value, bonus: bonus.value, justification: justification.value, features: features.value, additional: additional.value, feedback: feedback.value,
      }));
      burst(approve, 24);
      toast(`Approved. ${data.owner?.displayName || 'The maker'} gets ${r.coins} coins.`, 'good');
      next();
    } catch (err) {
      showError(form, err);
    }
  });
  reject.addEventListener('click', async () => {
    try {
      await busy(reject, () => send(`/api/review/ships/${ship.id}/reject`, { feedback: feedback.value }));
      toast('The ship was sent back with your feedback.');
      next();
    } catch (err) {
      showError(form, err);
    }
  });
  return form;
}

function hoursPanel(data) {
  const { ship } = data;
  const c = ship.categories || {};
  const per = ship.categoryBreakdown || {};
  const live = data.hours;
  const rows = Object.entries(ship.breakdown || {}).map(([name, hrs]) => h('tr', {},
    h('td', { class: 'mono' }, name),
    h('td', {}, per[name] ? hoursText(per[name].coding || 0) : '–'),
    h('td', {}, per[name] ? hoursText(per[name].designing || 0) : '–'),
    h('td', {}, per[name] ? hoursText(per[name].ai || 0) : '–'),
    h('td', {}, h('b', {}, hoursText(hrs))),
    h('td', {}, live?.breakdown?.[name] != null ? hoursText(live.breakdown[name]) : '–')));
  const since = ship.since ? `Counted from ${day(ship.since)}, when the last approved ship was shipped, to ${day(ship.createdAt)}.` : `All the time tracked until ${day(ship.createdAt)}.`;
  const split = 'coding' in c ? h('p', { class: 'mt-8' }, `${hoursText(c.coding || 0)} coding, ${hoursText(c.designing || 0)} art and sound (doesn’t count), ${hoursText(c.ai || 0)} AI coding (counts a third). `,
    h('b', {}, `The caps allow ${hoursText(ship.suggestedHours)}.`)) : null;
  return h('section', { class: 'panel tint-blue' },
    h('div', { class: 'row between' },
      h('div', {}, h('div', { class: 'c-label inherit' }, 'New time in this ship'), h('div', { class: 'big-hours' }, hoursText(ship.hours))),
      h('div', {}, h('div', { class: 'c-label inherit' }, 'Tracked for the game in all'), h('div', {}, hoursText(ship.trackedHours))),
      h('div', {}, h('div', { class: 'c-label inherit' }, 'Approved in earlier ships'), h('div', {}, hoursText(data.game?.approvedHoursTotal || 0)))),
    split,
    h('p', { class: 'fine mt-8' }, since),
    rows.length ? h('div', { class: 'table-wrap mt-16' }, h('table', { class: 'data' },
      h('thead', {}, h('tr', {}, h('th', {}, 'Hackatime project'), h('th', {}, 'Coding'), h('th', {}, 'Art and sound (doesn’t count)'), h('th', {}, 'AI coding'), h('th', {}, 'In all'), h('th', {}, 'In all, now'))),
      h('tbody', {}, rows))) : null,
    live ? h('p', { class: 'fine mt-8' }, `Now: ${hoursText(live.sinceLastApproved)} since the last approved ship (${hoursText(live.categories?.coding || 0)} coding, ${hoursText(live.categories?.designing || 0)} art and sound, ${hoursText(live.categories?.ai || 0)} AI coding).`) : null,
    data.hoursError ? h('p', { class: 'fine mt-8' }, `Couldn’t get the current hours from Hackatime: ${data.hoursError}`) : null);
}

/** The code link with its number of commits, for the details list. */
function codeRow(data) {
  const { code, ship } = data;
  if (!code) return h('span', { class: 'muted' }, 'No repository (shipped before they were required)');
  const notes = [];
  if (!code.checked) notes.push(chip(code.host === 'GitHub' ? 'not checked' : `on ${code.host}`, 'yellow'));
  else {
    if (code.exists === false) notes.push(chip('GitHub can’t find it', 'bad'));
    if (code.readme === false) notes.push(chip('no README', 'bad'));
    if (code.commits != null) notes.push(chip(`${code.commits} commit${code.commits === 1 ? '' : 's'}${code.fewCommits ? ` for ${hoursText(ship.hours)}` : ''}`, code.fewCommits ? 'orange' : 'green'));
  }
  return h('span', { class: 'row' }, h('a', { href: code.url, rel: 'noopener', target: '_blank' }, code.url.replace(/^https:\/\//, '')), ...notes);
}

async function open(id) {
  currentId = id;
  for (const b of queueEl.querySelectorAll('.queue-item')) b.setAttribute('aria-current', 'false');
  detail.replaceChildren(h('div', { class: 'panel' }, h('span', { class: 'spinner' }), ' Loading…'));
  let data;
  try {
    const peek = await api(`/api/review/ships/${id}`);
    if (peek.ship.status === 'pending' && !(peek.claim && !peek.claim.byYou)) {
      await send(`/api/review/ships/${id}/claim`).catch((e) => toast(e.message, 'bad'));
    }
    data = await api(`/api/review/ships/${id}`);
  } catch (e) {
    detail.replaceChildren(h('div', { class: 'notice bad' }, e.message));
    return;
  }
  if (currentId !== id) return;
  loadQueue();
  const { ship, owner, game } = data;
  const trust = TRUST[owner?.hackatimeTrust];
  const parts = [
    h('div', { class: 'row between' },
      h('div', {}, h('div', { class: 'row mb-8' }, statusChip(ship.status), chip(`v${ship.gameVersion}`, 'blue'), data.claim && !data.claim.byYou ? chip(`Opened by ${data.claim.by}`, 'orange') : null,
        ship.flag === 'hackatime-banned' ? chip('Out of the queue: Hackatime ban', 'bad') : null),
        h('h2', {}, game ? h('a', { href: `/play/${game.id}` }, ship.gameTitle) : ship.gameTitle)),
      h('div', { class: 'row' },
        game ? h('a', { class: 'c-btn small', href: `/play/${game.id}/source` }, icon('code', 14), 'Source') : null,
        h('a', { class: 'c-btn small', href: ship.fileUrl, download: '' }, icon('download', 14), 'Shipped .love'))),
    stage(data),
    h('div', { class: 'panel' }, h('dl', { class: 'kv' },
      h('dt', {}, 'Maker'), h('dd', {}, owner ? h('a', { href: `/u/${owner.username}` }, `${owner.displayName} (@${owner.username})`) : '–'),
      h('dt', {}, 'Hack Club'), h('dd', {}, owner ? chip(owner.verification, owner.eligible ? 'green' : 'bad') : '–'),
      h('dt', {}, 'Code'), h('dd', {}, codeRow(data)),
      h('dt', {}, 'Hackatime'), h('dd', {}, h('span', { class: 'row' }, trust ? chip(trust[0], trust[1]) : h('span', { class: 'muted' }, owner?.hackatimeTrust || 'unknown'),
        owner?.hackatimeId ? h('span', { class: 'mono' }, `ID ${owner.hackatimeId}`) : null, owner?.hackatimeId ? copyButton(owner.hackatimeId, 'Copy the ID') : null)),
      h('dt', {}, 'Slack'), h('dd', {}, owner?.slackId || '–'),
      h('dt', {}, 'Shipped'), h('dd', {}, timeAgo(ship.createdAt)),
      h('dt', {}, 'Description'), h('dd', { class: 'prose' }, game?.description || '–'))),
    hoursPanel(data),
  ];
  if (ship.note || Object.keys(ship.survey || {}).length) {
    parts.push(h('div', { class: 'panel' }, h('h3', {}, 'From the maker'), ship.note ? h('p', { class: 'prose mt-8' }, ship.note) : null,
      ship.survey?.heard ? h('p', { class: 'fine mt-8' }, `How they heard about Cupid: ${ship.survey.heard}`) : null));
  }
  if (ship.status === 'pending') parts.push(decisionForm(data));
  else {
    parts.push(h('div', { class: 'panel' }, h('h3', {}, ship.status === 'approved' ? `Approved by ${ship.reviewer} for ${hoursText(ship.approvedHours)} (${ship.coins} coins)` : `Sent back by ${ship.reviewer}`),
      ship.feedback ? h('p', { class: 'prose mt-8' }, ship.feedback) : null,
      ship.features ? h('p', { class: 'fine mt-8' }, `Specific technical features: ${ship.features}`) : null,
      ship.justification ? h('p', { class: 'fine mt-8' }, `Justification: ${ship.justification}`) : null,
      ship.additional ? h('p', { class: 'fine mt-8' }, `Additional justification: ${ship.additional}`) : null,
      data.sync ? h('p', { class: 'fine mt-8' }, `Sync to the YSWS database: ${data.sync.status}${data.sync.error ? ` (${data.sync.error})` : ''}`) : null));
  }
  parts.push(h('div', { class: 'panel' }, h('h3', {}, `Devlogs (${data.devlogs.length})`),
    data.devlogs.length ? h('div', { class: 'timeline mt-16' }, data.devlogs.map((d) => {
      const body = h('div', { class: 'entry-body' }, h('p', { class: 'prose' }, d.body));
      if (d.image) {
        const img = h('img', { src: d.image, alt: '', loading: 'lazy' });
        img.addEventListener('click', () => lightbox(d.image));
        body.append(img);
      }
      return h('article', { class: 'entry' }, h('div', { class: 'entry-head' }, timeAgo(d.createdAt), chip(`v${d.gameVersion}`), d.hours != null ? chip(`${hoursText(d.hours)}`, 'blue') : null), body);
    })) : h('p', { class: 'muted mt-8' }, 'This game has no devlogs.')));
  if (data.history.length || data.otherShips.length) {
    parts.push(h('div', { class: 'panel' }, h('h3', {}, 'Earlier ships'), h('div', { class: 'list mt-16' },
      [...data.history, ...data.otherShips].map((s) => h('div', { class: 'list-row' },
        h('div', {}, h('div', { class: 'title' }, `${s.gameTitle} v${s.gameVersion}`), h('div', { class: 'meta' }, `${timeAgo(s.createdAt)} · ${hoursText(s.approvedHours ?? s.hours)}${s.feedback ? ` · “${s.feedback}”` : ''}`)),
        statusChip(s.status))))));
  }
  detail.replaceChildren(h('div', { class: 'stack c-in' }, ...parts));
  detail.scrollIntoView({ block: 'start', behavior: 'smooth' });
}

async function next() {
  const done = currentId;
  currentId = null;
  await loadQueue();
  const following = queue?.waiting.find((s) => s.id !== done && !s.claimedBy);
  if (following) open(following.id);
  else detail.replaceChildren(h('div', { class: 'empty c-in' }, h('h3', {}, 'All clear'), h('p', { class: 'muted' }, 'No other ships are waiting.')));
}

async function main() {
  const user = await account();
  if (!user) {
    location.replace(signInUrl());
    return;
  }
  if (user.role === 'user') {
    detail.replaceChildren(h('div', { class: 'empty' }, h('h3', {}, 'Only reviewers can see this page'), h('p', { class: 'muted' }, 'Ask an admin if you’d like to help review.')));
    queueEl.closest('.review-layout').firstElementChild.hidden = true;
    return;
  }
  await loadQueue();
  const wanted = Number(new URLSearchParams(location.search).get('ship'));
  if (wanted) open(wanted);
}

main();
