// The shop: items, your hearts, and ordering (which takes the hearts right
// away; an admin then sends it, or refunds it).

import { $, h, api, send, siteConfig, toast, dialog, burst, countTo, showHearts, signInUrl, editorUrl } from './site.js';

const grid = $('#items');
let me = null;
let shown = null;

function meBox() {
  const box = $('#shop-me');
  if (!me) {
    box.replaceChildren(h('a', { class: 'c-btn ink', href: signInUrl() }, 'Sign in to shop'));
    return;
  }
  const num = h('span', { 'data-value': '0' }, '0');
  box.replaceChildren(h('div', { class: 'balance-num' }, h('span', { class: 'heart' }, '♥'), ' ', num));
  countTo(num, me.hearts, { from: shown ?? 0 });
  shown = me.hearts;
  const notice = $('#shop-notice');
  if (me.hackatimeBanned) {
    notice.replaceChildren(h('div', { class: 'notice bad mb-24' }, 'Hackatime has banned your account, so you can’t order from the shop here.'));
  } else if (!me.eligible) {
    notice.replaceChildren(h('div', { class: 'notice warn mb-24' },
      me.verification === 'pending' ? 'Hack Club is still checking your identity. You can order once you’re verified.'
        : me.verification === 'ineligible' ? 'Your Hack Club account isn’t eligible for YSWS programs, so you can’t order.'
          : h('span', {}, 'Verify your identity with Hack Club to order. ', h('a', { href: '/account' }, 'See how on your account page.'))));
  } else notice.replaceChildren();
}

function itemCard(item) {
  const ordered = me?.ordered?.[item.id] || 0;
  const soldOut = item.stock !== null && item.stock <= 0;
  const limit = item.maxPerUser !== null && ordered >= item.maxPerUser;
  const short = me && me.hearts < item.price;
  const button = h('button', { type: 'button', class: 'c-btn primary' }, soldOut ? 'Sold out' : limit ? 'Limit reached' : 'Get it');
  button.disabled = soldOut || limit || (me && (!me.eligible || short || me.hackatimeBanned));
  if (!me) button.disabled = false;
  button.addEventListener('click', () => (me ? order(item, button) : location.assign(signInUrl())));
  const glyph = [...item.name.match(/[\p{L}\p{N}]/u)?.[0] || '♥'][0].toUpperCase();
  const meta = [];
  if (item.stock !== null) meta.push(`${item.stock} left`);
  if (item.maxPerUser !== null) meta.push(`${item.maxPerUser} per person`);
  if (item.regions) meta.push(item.regions);
  const progress = me && short ? h('p', { class: 'fine' }, `You need ${item.price - me.hearts} more ♥`) : null;
  return h('article', { class: 'item' },
    h('div', { class: `pic ${item.color}` }, item.image ? h('img', { src: item.image, alt: '', loading: 'lazy' }) : h('span', { class: 'glyph', 'aria-hidden': 'true' }, glyph)),
    h('div', { class: 'item-body' },
      h('h3', {}, item.name),
      h('p', { class: 'desc' }, item.description),
      meta.length ? h('p', { class: 'fine' }, meta.join(' · ')) : null,
      h('div', { class: 'item-foot' }, h('span', { class: 'price' }, h('span', { class: 'heart' }, '♥'), ` ${item.price}`), button),
      progress));
}

async function order(item, button) {
  const ok = await dialog({
    title: `Get ${item.name}?`,
    body: [
      h('p', {}, `It costs ${item.price} ♥. You have ${me.hearts} ♥.`),
      h('p', { class: 'muted' }, 'We send it to the address on your Hack Club account (auth.hackclub.com), so check that the address is right first. An admin usually sends it within a couple of weeks. If they can’t send it, you get your hearts back.'),
      h('p', { class: 'error', 'data-error-for': 'form' }),
    ],
    actions: [{ label: 'Not now', value: null }, { label: `Spend ${item.price} ♥`, value: true, primary: true, submit: true }],
    onSubmit: (form) => send(`/api/shop/items/${item.id}/order`).then((r) => { me.hearts = r.hearts; return r; }),
  });
  if (!ok) return;
  burst(button, 20);
  toast(`Ordered! See it on your account page.`, 'good');
  showHearts(me.hearts);
  load();
}

async function load() {
  try {
    await siteConfig();
    const data = await api('/api/shop');
    me = data.me || null;
    meBox();
    grid.replaceChildren(...data.items.map(itemCard));
    if (!data.items.length) {
      grid.replaceChildren(h('div', { class: 'empty' }, h('h3', {}, 'The shop is being stocked.'), h('p', { class: 'muted' }, 'Keep making games in the meantime. Your hearts won’t expire.'),
        h('a', { class: 'c-btn primary', href: editorUrl() }, 'Open the editor')));
    }
  } catch (e) {
    grid.replaceChildren(h('div', { class: 'notice bad' }, e.message));
  }
}

load();
