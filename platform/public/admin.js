// Admin: the numbers, people (roles, bans, coins, avatars), the shop, orders
// (with shipping addresses), reported games and comments, the YSWS database
// sync and the log.

import {
  $, $$, h, icon, api, send, account, toast, dialog, busy, timeAgo, chip, statusChip, hoursText, signInUrl, avatar, coins,
} from './site.js';

const body = $('#admin-body');
let tab = location.hash.slice(1) || 'overview';
let orderStatus = 'pending';

function table(head, rows) {
  return h('div', { class: 'table-wrap' }, h('table', { class: 'data' }, h('thead', {}, h('tr', {}, head.map((t) => h('th', {}, t)))), h('tbody', {}, rows)));
}

const TILE_COLORS = ['pink', 'yellow', 'blue', 'green', 'violet', 'orange'];

async function overview() {
  const s = await api('/api/admin/stats');
  const tiles = [
    [s.users, 'people'], [s.verified, 'verified'], [s.games, 'games'], [s.devlogs, 'devlogs'],
    [s.shipsPending, 'ships waiting', '/review'], [s.shipsApproved, 'ships approved'], [hoursText(s.hoursApproved), 'approved'],
    [s.coinsOut, 'coins given'], [s.coinsSpent, 'coins spent'], [s.ordersPending, 'orders to send', '#orders'],
    [s.reportsOpen, 'reported games', '#reports'], [s.commentsReported || 0, 'reported comments', '#reports'], [`${s.syncWaiting}/${s.syncFailed}`, 'sync waiting / failed', '#sync'],
    [s.nps?.score == null ? '–' : `${s.nps.score > 0 ? '+' : ''}${s.nps.score}`, `NPS (9–10 minus 0–6), from ${s.nps?.answers || 0} answer${s.nps?.answers === 1 ? '' : 's'}`],
    [s.shipsFlagged || 0, 'ships taken out of the queue (Hackatime bans)'],
  ];
  return [
    s.airtable ? null : h('div', { class: 'notice warn mb-24' }, 'Sending ships to the YSWS database is turned off. To turn it on, set AIRTABLE_TOKEN and AIRTABLE_BASE_ID (see README.md). Until then, approved ships wait in the queue.'),
    h('div', { class: 'steps tiles stagger' }, tiles.map(([v, l, href], i) => h(href ? 'a' : 'div', { class: `step ${TILE_COLORS[i % TILE_COLORS.length]}`, href },
      h('span', { class: 'num' }, String(v)), h('p', {}, l)))),
  ];
}

async function people() {
  const search = h('input', { class: 'c-input', type: 'search', placeholder: 'Username, name or Slack id', 'aria-label': 'Search people' });
  const role = h('select', { class: 'c-input', 'aria-label': 'Role' }, h('option', { value: '' }, 'Everyone'), h('option', { value: 'reviewer' }, 'Reviewers'), h('option', { value: 'admin' }, 'Admins'));
  const out = h('div');
  const load = async () => {
    const p = new URLSearchParams({ q: search.value.trim(), role: role.value });
    const { users } = await api(`/api/admin/users?${p}`);
    out.replaceChildren(table(['Who', 'Role', 'Hack Club', 'Coins', 'Status', ''], users.map((u) => {
      const sel = h('select', { class: 'c-input', 'aria-label': `Role of ${u.username}` }, ['user', 'reviewer', 'admin'].map((r) => h('option', { value: r, selected: r === u.role }, r)));
      sel.addEventListener('change', async () => {
        try {
          await send(`/api/admin/users/${encodeURIComponent(u.username)}/role`, { role: sel.value });
          toast(`@${u.username} now has the ${sel.value} role.`, 'good');
        } catch (e) {
          toast(e.message, 'bad');
          sel.value = u.role;
        }
      });
      const ban = h('button', { type: 'button', class: `c-btn small ${u.status === 'banned' ? '' : 'danger'}` }, u.status === 'banned' ? 'Unban' : 'Ban');
      ban.addEventListener('click', async () => {
        if (u.status === 'banned') {
          await send(`/api/admin/users/${encodeURIComponent(u.username)}/unban`).catch((e) => toast(e.message, 'bad'));
          return load();
        }
        const ok = await dialog({
          title: `Ban @${u.username}?`,
          body: [h('p', {}, 'They will be signed out everywhere, their games will be hidden, and their waiting ships will be rejected.'),
            h('input', { class: 'c-input wide', name: 'reason', placeholder: 'Reason (this goes in the log)' }),
            h('label', { class: 'check' }, h('input', { type: 'checkbox', name: 'addresses' }), 'Also ban the networks that they used in the last 30 days'),
            h('p', { class: 'error', 'data-error-for': 'form' })],
          actions: [{ label: 'Cancel', value: null }, { label: 'Ban', value: true, danger: true, submit: true }],
          onSubmit: (form) => send(`/api/admin/users/${encodeURIComponent(u.username)}/ban`, { reason: form.reason.value, addresses: form.addresses.checked }),
        });
        if (ok) load();
      });
      const change = h('button', { type: 'button', class: 'c-btn small' }, 'Coins ±');
      change.addEventListener('click', async () => {
        const ok = await dialog({
          title: `Change @${u.username}'s coins`,
          body: [h('p', { class: 'muted' }, `They have ${u.coins} coins. They will see the reason in their history.`),
            h('input', { class: 'c-input wide', name: 'delta', type: 'number', step: '1', placeholder: 'e.g. 25 or -10' }), h('span', { class: 'error', 'data-error-for': 'delta' }),
            h('input', { class: 'c-input wide', name: 'note', placeholder: 'Reason' }), h('span', { class: 'error', 'data-error-for': 'note' }),
            h('p', { class: 'error', 'data-error-for': 'form' })],
          actions: [{ label: 'Cancel', value: null }, { label: 'Change', value: true, primary: true, submit: true }],
          onSubmit: (form) => send(`/api/admin/users/${encodeURIComponent(u.username)}/coins`, { delta: Number(form.delta.value), note: form.note.value }),
        });
        if (ok) load();
      });
      let removeAvatar = null;
      if (u.avatar) {
        removeAvatar = h('button', { type: 'button', class: 'c-btn small' }, 'Remove avatar');
        removeAvatar.addEventListener('click', async () => {
          const ok = await dialog({ title: `Remove @${u.username}'s avatar?`, body: [h('p', {}, 'They will get the letter avatar back. They can upload a new picture.')], actions: [{ label: 'Cancel', value: false }, { label: 'Remove it', value: true, danger: true }] });
          if (!ok) return;
          await send(`/api/admin/users/${encodeURIComponent(u.username)}/avatar`, undefined, 'DELETE').catch((e) => toast(e.message, 'bad'));
          load();
        });
      }
      return h('tr', {},
        h('td', {}, h('div', { class: 'row' }, avatar(u), h('div', {}, h('a', { href: `/u/${u.username}` }, h('b', {}, u.displayName)),
          h('div', { class: 'fine' }, `@${u.username}${u.slackId ? ` · ${u.slackId}` : ''} · ${timeAgo(u.createdAt)}`)))),
        h('td', {}, sel),
        h('td', {}, chip(u.verification, u.verification === 'verified' ? 'green' : u.verification === 'ineligible' ? 'bad' : 'yellow')),
        h('td', { class: 'mono' }, coins(u.coins)),
        h('td', {}, u.status === 'banned' ? chip('Banned', 'bad') : chip('Active', 'green'),
          u.hackatimeTrust === 'red' ? chip('Hackatime ban', 'bad') : u.hackatimeTrust === 'yellow' ? chip('Hackatime: yellow', 'yellow') : null),
        h('td', {}, h('div', { class: 'row' }, change, removeAvatar, ban)));
    })));
  };
  let t = 0;
  search.addEventListener('input', () => { clearTimeout(t); t = setTimeout(load, 250); });
  role.addEventListener('change', load);
  await load();
  return [h('div', { class: 'toolbar' }, h('div', { class: 'search' }, search), role), out];
}

function itemForm(item, colors, pricing) {
  const f = (name, label, attrs = {}) => h('div', { class: 'field' }, h('label', {}, label), h(attrs.textarea ? 'textarea' : 'input', { class: `c-input wide${attrs.textarea ? ' area' : ''}`, name, 'aria-label': label, ...attrs, textarea: null }), h('span', { class: 'error', 'data-error-for': name }));
  const nodes = [
    f('name', 'Name', { value: item?.name || '', maxlength: '80' }),
    f('description', 'Description', { textarea: true, maxlength: '1000' }),
    pricing ? h('p', { class: 'fine' }, `Programs spend about $${pricing.dollarsPerHour} on prizes for each approved hour, and an hour here is worth ${pricing.coinsPerHour} coins. So price an item at about ${pricing.coinsPerDollar} coins for each dollar that it costs, with shipping.`) : null,
    h('div', { class: 'row' }, f('price', 'Price in coins', { type: 'number', min: '1', value: item?.price ?? '' }), f('stock', 'Stock (leave empty for unlimited)', { type: 'number', min: '0', value: item?.stock ?? '' }), f('maxPerUser', 'Limit per person (leave empty for no limit)', { type: 'number', min: '0', value: item?.maxPerUser ?? '' })),
    f('sku', 'SKU (for the warehouse)', { value: item?.sku || '', maxlength: '64' }),
    f('regions', 'Where it can be shipped (a note)', { value: item?.regions || '', maxlength: '200' }),
    f('imageUrl', 'Picture link (https), or upload one below', { value: item?.image && !item.image.startsWith(location.origin) ? item.image : '', type: 'url' }),
    h('div', { class: 'field' }, h('label', {}, 'Upload a picture'), h('input', { type: 'file', name: 'picture', 'aria-label': 'Upload a picture', accept: 'image/png,image/jpeg,image/gif,image/webp' })),
    h('div', { class: 'row' },
      h('div', { class: 'field' }, h('label', {}, 'Color'), h('select', { class: 'c-input', name: 'color', 'aria-label': 'Color' }, colors.map((c) => h('option', { value: c, selected: c === (item?.color || 'pink') }, c)))),
      f('sort', 'Sort order', { type: 'number', value: item?.sort ?? 0 }),
      h('label', { class: 'check' }, h('input', { type: 'checkbox', name: 'active', checked: item ? item.active : true }), 'On sale')),
    h('p', { class: 'error', 'data-error-for': 'form' }),
  ];
  const desc = nodes[1].querySelector('textarea');
  desc.value = item?.description || '';
  return nodes.filter(Boolean);
}

async function shop() {
  const { items, colors, pricing } = await api('/api/admin/shop');
  const edit = async (item) => {
    const ok = await dialog({
      title: item ? `Edit ${item.name}` : 'New item',
      body: itemForm(item, colors, pricing),
      actions: [{ label: 'Cancel', value: null }, { label: item ? 'Save' : 'Add it', value: true, primary: true, submit: true }],
      onSubmit: async (form) => {
        const payload = {
          name: form.name.value, description: form.description.value, price: Number(form.price.value),
          stock: form.stock.value === '' ? null : Number(form.stock.value), maxPerUser: form.maxPerUser.value === '' ? null : Number(form.maxPerUser.value),
          regions: form.regions.value, imageUrl: form.imageUrl.value || null, color: form.color.value, sort: Number(form.sort.value) || 0, active: form.active.checked,
          sku: form.sku.value,
        };
        const r = item ? await send(`/api/admin/shop/items/${item.id}`, payload, 'PATCH') : await send('/api/admin/shop/items', payload);
        const file = form.picture.files[0];
        if (file) await api(`/api/admin/shop/items/${r.item.id}/image`, { method: 'PUT', headers: { 'Content-Type': file.type || 'application/octet-stream' }, body: file });
        return true;
      },
    });
    if (ok) render();
  };
  const add = h('button', { type: 'button', class: 'c-btn primary' }, 'New item');
  add.addEventListener('click', () => edit(null));
  return [h('div', { class: 'toolbar' }, add),
    items.length ? table(['Item', 'Price', 'Stock', 'Ordered', 'State', ''], items.map((it) => {
      const e = h('button', { type: 'button', class: 'c-btn small' }, icon('edit', 14), 'Edit');
      e.addEventListener('click', () => edit(it));
      const del = h('button', { type: 'button', class: 'c-btn small danger' }, 'Remove');
      del.addEventListener('click', async () => {
        const r = await send(`/api/admin/shop/items/${it.id}`, undefined, 'DELETE').catch((x) => toast(x.message, 'bad'));
        if (r) toast(r.deleted ? 'Removed.' : 'It has orders, so it was taken off sale instead.');
        render();
      });
      return h('tr', {}, h('td', {}, h('b', {}, it.name), h('div', { class: 'fine' }, [it.sku ? `SKU ${it.sku}` : '', it.regions || ''].filter(Boolean).join(' · '))), h('td', { class: 'mono' }, coins(it.price)),
        h('td', {}, it.stock ?? '∞'), h('td', {}, String(it.ordered)), h('td', {}, it.active ? chip('On sale', 'green') : chip('Off sale', '')), h('td', {}, h('div', { class: 'row' }, e, del)));
    })) : h('div', { class: 'empty' }, h('h3', {}, 'No items yet'), h('p', { class: 'muted' }, 'Add the first thing that people can get.'))];
}

async function orderDialog(id) {
  const { order } = await api(`/api/admin/orders/${id}`);
  const a = order.address;
  const addressBlock = a ? h('pre', { class: 'code' }, [a.name, a.line1, a.line2, [a.city, a.state, a.postalCode].filter(Boolean).join(', '), a.country, a.phone, a.email].filter(Boolean).join('\n'))
    : h('p', { class: 'muted' }, order.status === 'pending' ? 'This order has no address.' : 'The address was removed when the order was finished.');
  const note = h('input', { class: 'c-input wide', name: 'note', placeholder: 'A tracking number, or why it’s rejected (they will see this)' });
  const choice = await dialog({
    title: `Order #${order.id}: ${order.itemName}`,
    body: [h('p', {}, `${order.user.displayName} (@${order.user.username}${order.user.slackId ? `, ${order.user.slackId}` : ''}) · ${order.price} coins · ${timeAgo(order.createdAt)} `, statusChip(order.status)),
      addressBlock, order.status === 'pending' ? note : (order.note ? h('p', {}, order.note) : null)],
    actions: order.status === 'pending'
      ? [{ label: 'Close', value: null }, { label: 'Reject and refund', value: 'reject', danger: true }, { label: 'Mark as sent', value: 'fulfil', primary: true }]
      : [{ label: 'Close', value: null, primary: true }],
  });
  if (!choice) return;
  try {
    await send(`/api/admin/orders/${order.id}/${choice}`, { note: note.value });
    toast(choice === 'fulfil' ? 'Marked as sent.' : 'Rejected, and the coins were refunded.', 'good');
  } catch (e) {
    toast(e.message, 'bad');
  }
  render();
}

async function orders() {
  const { orders: list, counts } = await api(`/api/admin/orders?status=${orderStatus}`);
  const tabs = h('div', { class: 'tabs' }, ['pending', 'fulfilled', 'rejected', 'all'].map((s) => {
    const b = h('button', { type: 'button', 'aria-pressed': String(s === orderStatus) }, s === 'all' ? 'All' : `${s[0].toUpperCase()}${s.slice(1)}${counts[s] != null ? ` (${counts[s]})` : ''}`);
    b.addEventListener('click', () => { orderStatus = s; render(); });
    return b;
  }));
  // Theseus (Hack Club's fulfillment) takes the pending orders as a CSV file, with the addresses (the export goes in the log).
  const csv = h('a', { class: 'c-btn small', href: '/api/admin/orders.csv', download: '' }, icon('download', 14), `Download the pending orders for Theseus (CSV)`);
  return [h('div', { class: 'toolbar' }, tabs, h('div', { class: 'grow' }), counts.pending ? csv : null),
    list.length ? table(['#', 'Item', 'Who', 'Coins', 'When', 'State', ''], list.map((o) => {
      const open = h('button', { type: 'button', class: 'c-btn small' }, 'Open');
      open.addEventListener('click', () => orderDialog(o.id));
      return h('tr', {}, h('td', { class: 'mono' }, String(o.id)), h('td', {}, h('b', {}, o.itemName), o.sku ? h('div', { class: 'fine mono' }, o.sku) : null), h('td', {}, h('a', { href: `/u/${o.user.username}` }, o.user.displayName)),
        h('td', { class: 'mono' }, String(o.price)), h('td', {}, timeAgo(o.createdAt)), h('td', {}, statusChip(o.status)), h('td', {}, open));
    })) : h('div', { class: 'empty' }, h('h3', {}, 'No orders here'))];
}

const reportLine = (r) => h('div', { class: 'meta' }, `${r.reason}${r.note ? `: “${r.note}”` : ''} (${r.reporter}, ${timeAgo(r.createdAt)})`);

function act(label, path, method = 'POST', cls = '') {
  const b = h('button', { type: 'button', class: `c-btn small ${cls}` }, label);
  b.addEventListener('click', async () => {
    await busy(b, () => send(path, undefined, method)).catch((e) => toast(e.message, 'bad'));
    render();
  });
  return b;
}

/** Reported or hidden comments: the text, who wrote it, on which game, and the reports. */
function reportedComments(comments) {
  if (!comments.length) return null;
  return [h('h2', { class: 'mt-24 mb-8' }, 'Comments'), h('div', { class: 'list' }, comments.map((c) => h('div', { class: 'list-row' },
    h('div', {},
      h('div', { class: 'meta' }, h('a', { href: `/u/${c.author.username}` }, `@${c.author.username}`), ' on ', h('a', { href: `/play/${c.gameId}` }, c.gameTitle),
        ` · ${timeAgo(c.createdAt)} · ${c.openReports} open report${c.openReports === 1 ? '' : 's'}${c.status === 'hidden' ? ' · hidden' : ''}`),
      h('p', { class: 'prose' }, c.body),
      c.reports.map(reportLine)),
    h('div', { class: 'row' }, act(c.status === 'hidden' ? 'Show it again' : 'Keep it', `/api/admin/comments/${c.id}/restore`),
      act('Delete', `/api/comments/${c.id}`, 'DELETE', 'danger')))))];
}

async function reports() {
  const { games, comments = [] } = await api('/api/admin/reports');
  if (!games.length && !comments.length) return [h('div', { class: 'empty' }, h('h3', {}, 'No reports'), h('p', { class: 'muted' }, 'No games or comments are hidden or reported.'))];
  return [games.length ? h('h2', { class: 'mb-8' }, 'Games') : null, games.length ? h('div', { class: 'list' }, games.map((g) => {
    return h('div', { class: 'list-row' },
      h('div', {}, h('div', { class: 'title' }, h('a', { href: `/play/${g.id}` }, g.title)),
        h('div', { class: 'meta' }, `${g.owner ? `@${g.owner.username}` : '–'} · ${g.openReports} open report${g.openReports === 1 ? '' : 's'}${g.hiddenBy ? ` · hidden by ${g.hiddenBy}` : ''}`),
        g.reports.map(reportLine)),
      h('div', { class: 'row' }, g.status === 'public' ? act('Hide', `/api/admin/games/${g.id}/hide`) : null, act('Restore', `/api/admin/games/${g.id}/restore`),
        act('Delete', `/api/admin/games/${g.id}`, 'DELETE', 'danger')));
  })) : null, reportedComments(comments)].flat().filter(Boolean);
}

async function sync() {
  const { airtable, jobs } = await api('/api/admin/sync');
  return [
    airtable ? h('div', { class: 'notice ok mb-24' }, `Sending approved ships to the Airtable table “${airtable.table}” (${airtable.fields} field names).`)
      : h('div', { class: 'notice warn mb-24' }, 'Sending ships to the YSWS database is turned off. Set AIRTABLE_TOKEN and AIRTABLE_BASE_ID to turn it on. Until then, the ships below wait here.'),
    jobs.length ? table(['#', 'Ship', 'State', 'Tries', 'Record', 'Last error', ''], jobs.map((j) => {
      const retry = h('button', { type: 'button', class: 'c-btn small' }, 'Retry now');
      retry.addEventListener('click', async () => {
        const r = await busy(retry, () => send(`/api/admin/sync/${j.id}/retry`)).catch((e) => toast(e.message, 'bad'));
        if (r) toast(`Sync job #${j.id}: ${r.status}${r.error ? ` (${r.error})` : ''}`, r.status === 'done' ? 'good' : 'bad');
        render();
      });
      return h('tr', {}, h('td', { class: 'mono' }, String(j.id)), h('td', {}, h('a', { href: `/review?ship=${j.shipId}` }, j.title)),
        h('td', {}, chip(j.status, j.status === 'done' ? 'green' : j.status === 'failed' ? 'bad' : 'yellow')), h('td', {}, String(j.attempts)),
        h('td', { class: 'mono' }, j.recordId || '–'), h('td', { class: 'fine' }, j.error || ''), h('td', {}, j.status !== 'done' ? retry : null));
    })) : h('div', { class: 'empty' }, h('h3', {}, 'No ships have been approved yet'))];
}

async function log() {
  const { log: rows } = await api('/api/admin/log');
  return [rows.length ? table(['When', 'Who', 'What', 'On', ''], rows.map((r) => h('tr', {}, h('td', {}, timeAgo(r.at)), h('td', {}, r.actor), h('td', {}, chip(r.action, 'violet')), h('td', { class: 'mono' }, r.target), h('td', { class: 'fine' }, r.detail))))
    : h('div', { class: 'empty' }, h('h3', {}, 'The log is empty'))];
}

const TABS = { overview, users: people, shop, orders, reports, sync, log };

async function render() {
  if (!TABS[tab]) tab = 'overview';
  for (const b of $$('#admin-tabs [data-tab]')) b.setAttribute('aria-selected', String(b.dataset.tab === tab));
  try {
    const nodes = await TABS[tab]();
    body.replaceChildren(h('div', { class: 'c-in' }, ...nodes));
  } catch (e) {
    body.replaceChildren(h('div', { class: 'notice bad' }, e.message));
  }
}

async function main() {
  const user = await account();
  if (!user) {
    location.replace(signInUrl());
    return;
  }
  if (user.role !== 'admin') {
    body.replaceChildren(h('div', { class: 'empty' }, h('h3', {}, 'Only admins can see this page')));
    $('#admin-tabs').hidden = true;
    return;
  }
  for (const b of $$('#admin-tabs [data-tab]')) {
    b.addEventListener('click', () => {
      tab = b.dataset.tab;
      history.replaceState(null, '', `#${tab}`);
      render();
    });
  }
  addEventListener('hashchange', () => { tab = location.hash.slice(1) || 'overview'; render(); });
  render();
}

main();
