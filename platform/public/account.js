// Your account, kept short: hearts in one line, a note about what's left
// to set up (only when something is), your games with the state of their
// latest ship, orders when there are some, and the rest under Settings.

import {
  $, h, api, send, accountDetails, siteConfig, toast, dialog, busy, countTo, showHearts,
  hoursText, timeAgo, statusChip, chip, editorUrl, showError, signInUrl,
} from './site.js';

const root = $('#account');
const flash = $('#account-flash');
let user;
let config;

const VERIFICATION = {
  verified: ['Verified', 'green', 'You can ship games and order from the shop.'],
  pending: ['Being checked', 'yellow', 'Hack Club is checking your identity. This usually takes a day or two. Come back later and check again.'],
  unverified: ['Not verified yet', 'orange', 'Verify your identity with Hack Club to ship games and order from the shop. It takes a few minutes, and you only need to do it once for all Hack Club programs.'],
  ineligible: ['Not eligible', 'bad', 'Your Hack Club account isn’t eligible for YSWS programs (they’re for teenagers, 13 to 18). You can still make and publish games.'],
};

const REASONS = { ship: 'Ship', bonus: 'Bonus', order: 'Order', refund: 'Refund', adjust: 'Correction' };

function section(title, ...children) {
  return h('section', { class: 'acct-section c-in' }, h('h2', {}, title), ...children);
}

/** One line: the balance, the shop, and the history behind a toggle. */
function heartsLine(ledger) {
  const num = h('span', { class: 'n', 'data-value': '0' }, '0');
  setTimeout(() => countTo(num, ledger.hearts, { from: 0, ms: 700 }), 120);
  const rows = ledger.entries.slice(0, 20).map((e) => h('tr', {},
    h('td', {}, timeAgo(e.createdAt)),
    h('td', {}, REASONS[e.reason] || e.reason),
    h('td', {}, e.note || ''),
    h('td', { class: e.delta > 0 ? 'delta-plus' : 'delta-minus' }, `${e.delta > 0 ? '+' : ''}${e.delta}`)));
  const history = rows.length
    ? h('details', { class: 'acct-more' }, h('summary', {}, 'History'),
      h('div', { class: 'table-wrap' }, h('table', { class: 'data' }, h('tbody', {}, rows))))
    : null;
  return h('section', { class: 'acct-hearts c-in', id: 'hearts' },
    h('p', {}, h('span', { class: 'heart' }, '♥ '), num, ` heart${ledger.hearts === 1 ? '' : 's'}. You get ${config.ysws.heartsPerHour} for every approved hour. `,
      h('a', { href: '/shop' }, 'Go to the shop')),
    history);
}

/** Only what still needs doing: verification and Hackatime. Nothing when all is done. */
function setupNote() {
  const items = [];
  if (user.hackatimeBanned) {
    return h('div', { class: 'notice bad c-in' }, 'Hackatime has banned your account, so you can’t ship games or order from the shop here. If you think that’s a mistake, ask in #hackatime-help on the Hack Club Slack.');
  }
  if (user.verification !== 'verified') {
    const [, , text] = VERIFICATION[user.verification] || VERIFICATION.unverified;
    const check = h('button', { type: 'button', class: 'c-btn small' }, 'Check again');
    check.addEventListener('click', async () => {
      try {
        const { user: fresh } = await busy(check, () => send('/api/account/hackclub/refresh'));
        if (fresh.verification !== user.verification) {
          user = fresh;
          toast(fresh.verification === 'verified' ? 'You’re verified. You can ship now.' : 'Updated.', 'good');
          render();
        } else toast('Nothing has changed yet.');
      } catch (e) {
        toast(e.message, 'bad');
      }
    });
    const verify = user.verification === 'ineligible' ? null : h('a', { class: 'c-btn small primary', href: 'https://auth.hackclub.com/', rel: 'noopener' }, 'Verify on Hack Club');
    items.push(h('li', {}, h('p', {}, text), h('div', { class: 'row mt-8' }, verify, check)));
  }
  if (config.accounts.hackatime && !user.hackatime) {
    items.push(h('li', {}, h('p', {}, 'Connect Hackatime, so that the time that you spend on your games counts toward your ships. You only do this once.'),
      h('div', { class: 'row mt-8' }, h('a', { class: 'c-btn small primary', href: '/auth/hackatime?next=/account' }, 'Connect Hackatime'))));
  }
  if (!items.length) return null;
  return h('section', { class: 'acct-setup c-in' }, h('h2', {}, 'Finish setting up'), h('ul', {}, items));
}

const SHIP_LABEL = { pending: 'Waiting for review', approved: 'Shipped', rejected: 'Needs changes' };

/** Your games, each with the state of its latest ship. */
function gamesSection(games, ships) {
  if (!games.length) {
    return section('Your games', h('p', { class: 'muted' }, 'You haven’t published a game yet. Make one in the editor, then press Publish. ',
      h('a', { href: editorUrl() }, 'Open the editor')));
  }
  const latest = new Map();
  for (const s of ships) if (!latest.has(s.gameId)) latest.set(s.gameId, s);
  return section('Your games', h('div', { class: 'list' }, games.map((g) => {
    const ship = latest.get(g.id);
    const meta = [g.hackatime ? `${hoursText(g.hackatime.seconds / 3600)} tracked` : 'No hours tracked yet'];
    if (g.approvedHours) meta.push(`${hoursText(g.approvedHours)} approved`);
    const chips = [];
    if (g.status !== 'public') chips.push(chip('Hidden', 'bad'));
    if (ship) chips.push(chip(SHIP_LABEL[ship.status] || ship.status, ship.status === 'approved' ? 'green' : ship.status === 'pending' ? 'yellow' : 'bad'));
    return h('a', { class: 'list-row', href: `/play/${g.id}` },
      h('div', {}, h('div', { class: 'title' }, g.title), h('div', { class: 'meta' }, meta.join(' · ')),
        ship?.status === 'rejected' && ship.feedback ? h('div', { class: 'meta' }, `“${ship.feedback}”`) : null),
      h('div', { class: 'row' }, chips));
  })));
}

function ordersSection(orders) {
  if (!orders.length) return null;
  return section('Orders', h('div', { class: 'list' }, orders.map((o) => h('div', { class: 'list-row' },
    h('div', {}, h('div', { class: 'title' }, o.itemName), h('div', { class: 'meta' }, `${timeAgo(o.createdAt)} · ${o.price} ♥${o.note ? ` · ${o.note}` : ''}`)),
    statusChip(o.status)))));
}

/** Display name, Hackatime, where you're signed in, and deleting the account: folded away. */
function settingsSection(sessions) {
  const name = h('form', { class: 'row', novalidate: true },
    h('div', { class: 'field grow' }, h('label', { for: 'dn' }, 'Display name'),
      h('input', { class: 'c-input wide', id: 'dn', name: 'displayName', value: user.displayName, maxlength: '40' }),
      h('span', { class: 'error', 'data-error-for': 'displayName' })),
    h('button', { type: 'submit', class: 'c-btn' }, 'Save'));
  name.addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      const r = await busy(name.querySelector('[type=submit]'), () => send('/api/account', { displayName: name.displayName.value }, 'PATCH'));
      user = { ...user, ...r.user };
      toast('Saved.', 'good');
    } catch (err) {
      showError(name, err);
    }
  });

  const parts = [name, h('p', { class: 'fine' }, `Your username is @${user.username}. `, h('a', { href: `/u/${user.username}` }, 'See your profile'))];

  if (user.hackatime) {
    const off = h('button', { type: 'button', class: 'c-btn small ghost' }, 'Disconnect');
    off.addEventListener('click', async () => {
      const ok = await dialog({ title: 'Disconnect Hackatime?', body: [h('p', {}, 'Your hours won’t count for your games until you connect it again. Nothing on Hackatime gets deleted.')], actions: [{ label: 'Keep it', value: false }, { label: 'Disconnect', value: true, danger: true }] });
      if (!ok) return;
      await send('/api/account/hackatime', undefined, 'DELETE').catch((e) => toast(e.message, 'bad'));
      user.hackatime = false;
      render();
    });
    parts.push(h('div', { class: 'row between' }, h('p', {}, 'Hackatime is connected.'), off));
  }

  const others = sessions.filter((x) => !x.current);
  if (others.length) {
    const out = h('button', { type: 'button', class: 'c-btn small ghost' }, 'Sign out everywhere else');
    out.addEventListener('click', async () => {
      const r = await send('/api/account/sessions/revoke-others').catch((e) => toast(e.message, 'bad'));
      if (r) {
        toast(`You’re now signed out in ${r.revoked} other place${r.revoked === 1 ? '' : 's'}.`, 'good');
        load();
      }
    });
    const editors = others.filter((x) => x.kind === 'editor').length;
    parts.push(h('div', { class: 'row between' },
      h('p', {}, `You’re also signed in ${others.length === 1 ? 'in one other place' : `in ${others.length} other places`}${editors ? `, including ${editors === 1 ? 'an editor' : `${editors} editors`}` : ''}.`), out));
  }

  const del = h('button', { type: 'button', class: 'c-btn small danger' }, 'Delete my account');
  del.addEventListener('click', async () => {
    const done = await dialog({
      title: 'Delete your account?',
      body: [h('p', {}, 'Your games, devlogs, hearts and ship history will be deleted for good. Games with approved ships stay in the YSWS records that Hack Club keeps. Type your username to confirm.'),
        h('input', { class: 'c-input wide', name: 'confirm', autocomplete: 'off', placeholder: user.username }),
        h('span', { class: 'error', 'data-error-for': 'confirm' }), h('p', { class: 'error', 'data-error-for': 'form' })],
      actions: [{ label: 'Keep it', value: null }, { label: 'Delete everything', value: true, danger: true, submit: true }],
      onSubmit: (form) => send('/api/account', { confirm: form.confirm.value }, 'DELETE'),
    });
    if (done) location.href = '/';
  });
  parts.push(h('div', { class: 'row' }, del));

  return h('details', { class: 'acct-settings c-in' }, h('summary', {}, 'Settings'), h('div', { class: 'acct-settings-body' }, parts));
}

async function load() {
  const details = await accountDetails(true);
  user = details.user;
  if (!user) {
    location.replace(signInUrl());
    return;
  }
  render();
}

async function render() {
  const [ledger, { games }, { ships }, { orders }, { sessions }] = await Promise.all([
    api('/api/account/ledger'), api('/api/account/games'), api('/api/account/ships'), api('/api/account/orders'), api('/api/account/sessions'),
  ]);
  showHearts(ledger.hearts);
  const head = $('#account-head');
  const signout = h('button', { type: 'button', class: 'c-btn small ghost' }, 'Sign out');
  signout.addEventListener('click', async () => { await send('/api/auth/signout').catch(() => {}); location.href = '/'; });
  head.replaceChildren(h('h1', {}, `Hi, ${user.displayName}`), signout);
  root.replaceChildren(...[
    heartsLine(ledger),
    setupNote(),
    gamesSection(games, ships),
    ordersSection(orders),
    settingsSection(sessions),
  ].filter(Boolean));
}

async function main() {
  config = await siteConfig();
  const params = new URLSearchParams(location.search);
  if (params.get('welcome')) {
    flash.replaceChildren(h('div', { class: 'notice ok c-in' }, h('b', {}, 'You’re in. '), 'Next, connect Hackatime below. Then open the editor and make something.'));
  }
  if (params.get('connected') === 'hackatime') {
    flash.replaceChildren(h('div', { class: 'notice ok c-in' }, h('b', {}, 'Hackatime is connected. '), 'Your hours will count from now on.'));
  }
  if (params.get('error')) flash.replaceChildren(h('div', { class: 'notice bad c-in' }, params.get('error')));
  if ([...params.keys()].length) history.replaceState(null, '', '/account' + location.hash);
  await load();
}

main();
