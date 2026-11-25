// Your account: hearts and their history, Hack Club verification,
// Hackatime, your games and ships, shop orders, where you're signed in, and
// deleting the account.

import {
  $, h, icon, api, send, accountDetails, siteConfig, toast, dialog, burst, busy, countTo, showHearts,
  hoursText, timeAgo, statusChip, chip, avatar, editorUrl, showError, signInUrl,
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

function panel(title, ...children) {
  return h('section', { class: 'panel c-in' }, h('div', { class: 'panel-head' }, h('h2', {}, title)), ...children);
}

function heartsPanel(ledger) {
  const num = h('span', { class: 'n', 'data-value': '0' }, '0');
  const rows = ledger.entries.slice(0, 12).map((e) => h('tr', {},
    h('td', {}, timeAgo(e.createdAt)),
    h('td', {}, chip(REASONS[e.reason] || e.reason, e.delta > 0 ? 'green' : 'pink')),
    h('td', {}, e.note || ''),
    h('td', { class: e.delta > 0 ? 'delta-plus' : 'delta-minus' }, `${e.delta > 0 ? '+' : ''}${e.delta}`)));
  const p = h('section', { class: 'panel span tint-yellow c-in', id: 'hearts' },
    h('div', { class: 'balance' },
      h('div', { class: 'balance-num' }, h('span', { class: 'heart' }, '♥'), ' ', num),
      h('div', { class: 'grow' },
        h('p', {}, h('b', {}, 'Your hearts. '), `You get ${config.ysws.heartsPerHour} for every approved hour.`),
        h('div', { class: 'row mt-16' }, h('a', { class: 'c-btn ink', href: '/shop' }, 'Spend them'), h('a', { class: 'c-btn', href: editorUrl() }, 'Earn more')))),
    rows.length
      ? h('div', { class: 'table-wrap mt-24' }, h('table', { class: 'data' }, h('thead', {}, h('tr', {}, h('th', {}, 'When'), h('th', {}, 'What'), h('th', {}, ''), h('th', {}, '♥'))), h('tbody', {}, rows)))
      : h('p', { class: 'mt-16' }, 'You don’t have any hearts yet. Ship a game to get your first ones.'));
  setTimeout(() => countTo(num, ledger.hearts, { from: 0, ms: 900 }), 120);
  return p;
}

function verificationPanel() {
  const [label, color, text] = VERIFICATION[user.verification] || VERIFICATION.unverified;
  const check = h('button', { type: 'button', class: 'c-btn small' }, 'Check again');
  const status = h('div', { class: 'status-line' }, chip(label, color), h('span', { class: 'fine' }, 'You sign in with Hack Club'));
  check.addEventListener('click', async () => {
    try {
      const { user: fresh } = await busy(check, () => send('/api/account/hackclub/refresh'));
      if (fresh.verification !== user.verification) {
        user = fresh;
        toast(fresh.verification === 'verified' ? 'You’re verified! You can ship now.' : 'Updated.', 'good');
        if (fresh.verification === 'verified') burst(check, 16);
        render();
      } else toast('Nothing has changed yet.');
    } catch (e) {
      toast(e.message, 'bad');
    }
  });
  const actions = [check];
  if (user.verification !== 'verified' && user.verification !== 'ineligible') {
    actions.unshift(h('a', { class: 'c-btn small primary', href: 'https://auth.hackclub.com/', rel: 'noopener' }, 'Verify on Hack Club'));
  }
  return panel('Hack Club', status, h('p', { class: 'mt-16' }, text), h('div', { class: 'row mt-16' }, actions));
}

function hackatimePanel() {
  if (!config.accounts.hackatime) return panel('Hackatime', h('p', { class: 'muted' }, 'Hackatime isn’t set up on this site yet.'));
  if (user.hackatimeBanned) {
    return panel('Hackatime', h('div', { class: 'status-line' }, chip('Banned by Hackatime', 'bad')),
      h('p', { class: 'mt-16' }, 'Hackatime has banned your account, so you can’t ship games or order from the shop here. If you think that’s a mistake, ask in #hackatime-help on the Hack Club Slack.'));
  }
  if (!user.hackatime) {
    return panel('Hackatime', h('div', { class: 'status-line' }, chip('Not connected', 'orange')),
      h('p', { class: 'mt-16' }, 'Hackatime counts the time that you spend on your games. You only need to connect it once. After that, the editor logs your hours automatically, and they count toward your ships.'),
      h('div', { class: 'row mt-16' }, h('a', { class: 'c-btn primary', href: '/auth/hackatime?next=/account' }, 'Connect Hackatime')));
  }
  const off = h('button', { type: 'button', class: 'c-btn small ghost' }, 'Disconnect');
  off.addEventListener('click', async () => {
    const ok = await dialog({ title: 'Disconnect Hackatime?', body: [h('p', {}, 'Your hours won’t be counted for your games until you connect it again. Nothing on Hackatime gets deleted.')], actions: [{ label: 'Keep it', value: false }, { label: 'Disconnect', value: true, danger: true }] });
    if (!ok) return;
    await send('/api/account/hackatime', undefined, 'DELETE').catch((e) => toast(e.message, 'bad'));
    user.hackatime = false;
    render();
  });
  return panel('Hackatime', h('div', { class: 'status-line' }, chip('Connected', 'green')),
    h('p', { class: 'mt-16' }, 'Your hours are being counted. In the editor, Settings › Hackatime fills in your key for you.'),
    h('div', { class: 'row mt-16' }, h('a', { class: 'c-btn small', href: 'https://hackatime.hackclub.com/', rel: 'noopener' }, 'Open Hackatime'), off));
}

function gamesPanel(games) {
  const list = games.length ? h('div', { class: 'list' }, games.map((g) => h('a', { class: 'list-row', href: `/play/${g.id}` },
    h('div', {}, h('div', { class: 'title' }, g.title),
      h('div', { class: 'meta' }, `v${g.version} · ${g.hackatime ? `${hoursText(g.hackatime.seconds / 3600)} tracked` : 'no hours tracked yet'}${g.approvedHours ? ` · ${hoursText(g.approvedHours)} shipped` : ''}`)),
    h('div', { class: 'row' }, g.status !== 'public' ? chip('Hidden', 'bad') : null, g.pendingShip ? statusChip('pending') : null, icon('arrow', 16)))))
    : h('div', { class: 'empty' }, h('h3', {}, 'No games yet'), h('p', { class: 'muted' }, 'Make one in the editor, then click Publish.'), h('a', { class: 'c-btn primary', href: editorUrl() }, 'Open the editor'));
  return panel('Your games', list);
}

function shipsPanel(ships) {
  if (!ships.length) return panel('Ships', h('p', { class: 'muted' }, 'You haven’t shipped anything yet. Ship a game from its page when it has an hour or more of new work.'));
  return panel('Ships', h('div', { class: 'list' }, ships.map((s) => h('a', { class: 'list-row', href: `/play/${s.gameId}` },
    h('div', {}, h('div', { class: 'title' }, `${s.gameTitle} v${s.gameVersion}`),
      h('div', { class: 'meta' }, `${timeAgo(s.createdAt)} · ${hoursText(s.approvedHours ?? s.hours)}${s.hearts != null ? ` · +${s.hearts} ♥` : ''}`),
      s.feedback ? h('div', { class: 'meta' }, `“${s.feedback}”`) : null),
    statusChip(s.status)))));
}

function ordersPanel(orders) {
  if (!orders.length) return panel('Orders', h('p', { class: 'muted' }, 'You haven’t ordered anything yet. '), h('a', { class: 'c-btn small mt-16', href: '/shop' }, 'Go to the shop'));
  return panel('Orders', h('div', { class: 'list' }, orders.map((o) => h('div', { class: 'list-row' },
    h('div', {}, h('div', { class: 'title' }, o.itemName), h('div', { class: 'meta' }, `${timeAgo(o.createdAt)} · ${o.price} ♥${o.note ? ` · ${o.note}` : ''}`)),
    statusChip(o.status)))));
}

function sessionsPanel(sessions) {
  const rows = sessions.map((s) => {
    const out = h('button', { type: 'button', class: 'c-btn small ghost' }, s.current ? 'Sign out' : 'Sign out');
    out.addEventListener('click', async () => {
      if (s.current) {
        await send('/api/auth/signout').catch(() => {});
        location.href = '/';
        return;
      }
      await send(`/api/account/sessions/${s.id}`, undefined, 'DELETE').catch((e) => toast(e.message, 'bad'));
      row.remove();
    });
    const row = h('div', { class: 'list-row' },
      h('div', {}, h('div', { class: 'title' }, s.kind === 'editor' ? `The editor at ${s.origin.replace(/^https?:\/\//, '')}` : s.current ? 'This browser' : 'A browser'),
        h('div', { class: 'meta' }, `Last used ${timeAgo(s.lastUsedAt)} · signed in ${timeAgo(s.createdAt)}`)),
      h('div', { class: 'row' }, s.current ? chip('Here', 'blue') : null, out));
    return row;
  });
  const others = h('button', { type: 'button', class: 'c-btn small' }, 'Sign out everywhere else');
  others.addEventListener('click', async () => {
    const r = await send('/api/account/sessions/revoke-others').catch((e) => toast(e.message, 'bad'));
    if (r) {
      toast(`You’re now signed out in ${r.revoked} other place${r.revoked === 1 ? '' : 's'}.`, 'good');
      load();
    }
  });
  return panel('Where you’re signed in', h('div', { class: 'list' }, rows), h('div', { class: 'row mt-16' }, others));
}

function profilePanel() {
  const form = h('form', { novalidate: true },
    h('div', { class: 'field' }, h('label', { for: 'dn' }, 'Display name'),
      h('input', { class: 'c-input wide', id: 'dn', name: 'displayName', value: user.displayName, maxlength: '40' }),
      h('span', { class: 'error', 'data-error-for': 'displayName' })),
    h('div', { class: 'row mt-16' }, h('button', { type: 'submit', class: 'c-btn blue' }, 'Save'), h('a', { class: 'c-btn ghost', href: `/u/${user.username}` }, 'See your profile')));
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      const r = await busy(form.querySelector('[type=submit]'), () => send('/api/account', { displayName: form.displayName.value }, 'PATCH'));
      user = { ...user, ...r.user };
      toast('Saved.', 'good');
    } catch (err) {
      showError(form, err);
    }
  });
  return panel('Profile', h('div', { class: 'row mb-24' }, avatar(user, true), h('div', {}, h('b', {}, user.displayName), h('div', { class: 'fine' }, `@${user.username}`))), form);
}

function dangerPanel() {
  const b = h('button', { type: 'button', class: 'c-btn danger' }, 'Delete my account');
  b.addEventListener('click', async () => {
    const done = await dialog({
      title: 'Delete your account?',
      body: [h('p', {}, 'Your games, devlogs, hearts and ship history will be deleted for good. Type your username to confirm.'),
        h('input', { class: 'c-input wide', name: 'confirm', autocomplete: 'off', placeholder: user.username }),
        h('span', { class: 'error', 'data-error-for': 'confirm' }), h('p', { class: 'error', 'data-error-for': 'form' })],
      actions: [{ label: 'Keep it', value: null }, { label: 'Delete everything', value: true, danger: true, submit: true }],
      onSubmit: (form) => send('/api/account', { confirm: form.confirm.value }, 'DELETE'),
    });
    if (done) location.href = '/';
  });
  return h('section', { class: 'panel tint-pink c-in' }, h('h2', {}, 'Delete your account'), h('p', { class: 'mt-8' }, 'Games with approved ships stay in the YSWS records that Hack Club keeps.'), h('div', { class: 'row mt-16' }, b));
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
  head.replaceChildren(h('h1', {}, `Hi, ${user.displayName}`), h('div', { class: 'row' }, user.role !== 'user' ? chip(user.role, 'violet') : null, signout));
  root.replaceChildren(
    heartsPanel(ledger),
    verificationPanel(),
    hackatimePanel(),
    gamesPanel(games),
    shipsPanel(ships),
    ordersPanel(orders),
    profilePanel(),
    sessionsPanel(sessions),
    dangerPanel());
}

async function main() {
  config = await siteConfig();
  const params = new URLSearchParams(location.search);
  if (params.get('welcome')) {
    flash.replaceChildren(h('div', { class: 'notice ok c-in' }, h('b', {}, 'You’re in! '), 'Next, connect Hackatime below. Then open the editor and make something.'));
    setTimeout(() => burst(flash, 20), 300);
  }
  if (params.get('connected') === 'hackatime') {
    flash.replaceChildren(h('div', { class: 'notice ok c-in' }, h('b', {}, 'Hackatime is connected. '), 'Your hours will count from now on.'));
    setTimeout(() => burst(flash, 14), 300);
  }
  if (params.get('error')) flash.replaceChildren(h('div', { class: 'notice bad c-in' }, params.get('error')));
  if ([...params.keys()].length) history.replaceState(null, '', '/account' + location.hash);
  await load();
}

main();
