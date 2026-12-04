<script setup lang="ts">
// The shop: items, your coins, and ordering (which takes the coins right
// away; an admin then sends it, or refunds it).
const DESCRIPTION = 'Make a game in your browser, ship it, and get real things for the hours that you put in. Cupid is a Hack Club program for teenagers.';
useSeoMeta({ title: 'Shop', description: DESCRIPTION, ogTitle: 'Shop', ogDescription: DESCRIPTION });

const { account } = useAccount();
const editorUrl = useEditorUrl();
const signInUrl = useSignInUrl();
const router = useRouter();

const state = ref<'loading' | 'items' | 'error'>('loading');
const loaded = ref(false);
const errorText = ref('');
const items = ref<any[]>([]);
const me = ref<any>(null);
const shownCoins = ref(0);
let shown: number | null = null;

async function load() {
  try {
    const data = await api('/api/shop');
    me.value = data.me || null;
    loaded.value = true;
    if (me.value) {
      countTo(shown ?? 0, me.value.coins, (n) => { shownCoins.value = n; });
      shown = me.value.coins;
    }
    items.value = data.items;
    state.value = 'items';
  } catch (e: any) {
    errorText.value = e.message;
    state.value = 'error';
  }
}
onMounted(load);

/**
 * Each item with its button and notes for the person looking. The items you
 * pinned come first, in the order you pinned them.
 */
const cards = computed(() => {
  const m = me.value;
  const pins: number[] = m?.pins || [];
  const list = items.value.map((item) => {
    const ordered = m?.ordered?.[item.id] || 0;
    const soldOut = item.stock !== null && item.stock <= 0;
    const limit = item.maxPerUser !== null && ordered >= item.maxPerUser;
    // A "first one free" item says so until you've had your free one, signed in or not.
    const firstFree = Boolean(item.firstFree && !ordered);
    const price = m?.free?.includes(item.id) ? 0 : item.price;
    const needsShip = Boolean((item.needsShip || firstFree) && m && !m.shipped);
    const short = Boolean(m && !needsShip && m.coins < price);
    const meta: string[] = [];
    if (item.needsShip) meta.push(item.price ? 'After your first approved ship' : 'Free once a reviewer approves your first ship');
    if (item.digital) meta.push('Digital, sent by email');
    if (item.stock !== null) meta.push(`${item.stock} left`);
    if (item.maxPerUser !== null) meta.push(`${item.maxPerUser} per person`);
    if (item.regions) meta.push(item.regions);
    const pinned = pins.includes(item.id);
    return {
      item,
      price,
      firstFree,
      pinned,
      label: soldOut ? 'Sold out' : limit ? 'Limit reached' : needsShip ? 'Ship a game first' : 'Get it',
      disabled: m ? Boolean(soldOut || limit || needsShip || !m.eligible || short || m.hackatimeBanned) : false,
      meta: meta.join(' · '),
      need: short ? price - m.coins : 0,
      // How far your coins go toward a pinned item, from 0 to 1.
      progress: pinned && m && price > 0 ? Math.min(1, m.coins / price) : null,
    };
  });
  return [...list.filter((c) => c.pinned).sort((x, y) => pins.indexOf(x.item.id) - pins.indexOf(y.item.id)), ...list.filter((c) => !c.pinned)];
});

// Pinning the items you want: they move to the front, with how far your coins go.
const pinBusy = ref(new Set<number>());
async function togglePin(item: any) {
  if (!me.value) {
    router.push(signInUrl.value);
    return;
  }
  if (pinBusy.value.has(item.id)) return;
  const pins: number[] = me.value.pins || [];
  const pin = !pins.includes(item.id);
  pinBusy.value.add(item.id);
  me.value.pins = pin ? [...pins, item.id] : pins.filter((x) => x !== item.id);
  try {
    await send(`/api/shop/items/${item.id}/pin`, undefined, pin ? 'PUT' : 'DELETE');
  } catch (err: any) {
    me.value.pins = pins;
    toast(err?.message || String(err), 'bad');
  } finally {
    pinBusy.value.delete(item.id);
  }
}

// An item's details, in a dialog, when you click it.
const detailOpen = ref(false);
const detailId = ref<number | null>(null);
const detail = computed(() => cards.value.find((c) => c.item.id === detailId.value) || null);
function open(c: any) {
  detailId.value = c.item.id;
  detailOpen.value = true;
}

// Ordering: a dialog, then the coins go right away.
const orderOpen = ref(false);
const orderItem = ref<any>(null);
const orderBusy = ref(false);
const orderError = ref('');
const orderErrorEl = ref<HTMLElement | null>(null);
let orderButton: HTMLElement | null = null;

function get(item: any, price: number, e: Event) {
  if (!me.value) {
    router.push(signInUrl.value);
    return;
  }
  orderButton = e.currentTarget as HTMLElement;
  detailOpen.value = false;
  orderItem.value = { ...item, price };
  orderError.value = '';
  orderOpen.value = true;
}

async function confirmOrder() {
  const item = orderItem.value;
  if (!item || orderBusy.value) return;
  orderBusy.value = true;
  try {
    const r = await send(`/api/shop/items/${item.id}/order`);
    me.value.coins = r.coins;
  } catch (err: any) {
    orderBusy.value = false;
    orderError.value = err?.message || String(err);
    await nextTick();
    replay(orderErrorEl.value, 'c-nope');
    return;
  }
  orderBusy.value = false;
  orderOpen.value = false;
  burst(orderButton, 20);
  toast('Ordered! See it on your account page.', 'good');
  if (account.value.user) account.value.user.coins = me.value.coins;
  load();
}
</script>

<template>
  <div class="wrap page">
    <div class="band">
      <div class="section-title">
        <h1>Shop</h1>
        <div id="shop-me">
          <div v-if="me" class="shop-balance"><span class="label">Your coins</span><span class="amount"><span class="coin" aria-hidden="true" />{{ formatCount(shownCoins) }}</span></div>
          <NuxtLink v-else-if="loaded" class="c-btn ink" :to="signInUrl">Sign in to shop</NuxtLink>
        </div>
      </div>
    </div>
    <div id="shop-notice">
      <template v-if="me">
        <div v-if="me.hackatimeBanned" class="notice bad mb-24">Hackatime has banned your account, so you can’t order from the shop here.</div>
        <div v-else-if="!me.eligible" class="notice warn mb-24">
          <template v-if="me.verification === 'pending'">Hack Club is still checking your identity. You can order once you’re verified.</template>
          <template v-else-if="me.verification === 'ineligible'">Your Hack Club account isn’t eligible for YSWS programs, so you can’t order.</template>
          <span v-else>Verify your identity with Hack Club to order. <NuxtLink to="/account">See how on your account page.</NuxtLink></span>
        </div>
      </template>
    </div>
    <div id="items" class="shop-grid stagger">
      <div v-if="state === 'error'" class="notice bad">{{ errorText }}</div>
      <template v-else-if="state === 'items'">
        <div v-if="!items.length" class="empty">
          <h3>The shop is being stocked.</h3>
          <p class="muted">Keep making games in the meantime. Your coins won’t expire.</p>
          <a class="c-btn primary" :href="editorUrl">Open the editor</a>
        </div>
        <article v-for="c in cards" :key="c.item.id" :class="['item', { mine: c.pinned }]" @click="open(c)">
          <div :class="['pic', c.item.image ? 'showcase' : 'plain', c.item.color]">
            <img v-if="c.item.image" :src="c.item.image" alt="" loading="lazy">
            <span v-else class="glyph" aria-hidden="true">{{ initialOf(c.item.name).toUpperCase() }}</span>
            <button type="button" :class="['pin', { on: c.pinned }]" :aria-pressed="c.pinned" :title="c.pinned ? 'Unpin' : 'Pin it: pinned items come first'" @click.stop="togglePin(c.item)">
              <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M10.5 1.5 14.5 5.5 12.6 6.2 10 8.8 10.4 12.3 9.3 13.4 6.6 10.7 3 14.3 1.7 13 5.3 9.4 2.6 6.7 3.7 5.6 7.2 6 9.8 3.4z" /></svg>
              <span class="sr-only">{{ c.pinned ? 'Unpin' : 'Pin' }} {{ c.item.name }}</span>
            </button>
          </div>
          <div class="item-body">
            <h3><button type="button" class="item-name" @click.stop="open(c)">{{ c.item.name }}</button></h3>
            <p class="desc">{{ c.item.description }}</p>
            <p v-if="c.meta" class="fine">{{ c.meta }}</p>
          </div>
          <div v-if="c.progress !== null" class="item-progress" :title="`${Math.round(c.progress * 100)}% of the way there`"><span :style="{ width: `${c.progress * 100}%` }" /></div>
          <div class="item-foot">
            <span class="price"><b v-if="c.firstFree" class="free-first">Free for first ship</b><CoinAmount v-else-if="c.price" :n="c.price" /><b v-else>Free</b></span>
            <button type="button" class="c-btn primary" :disabled="c.disabled" @click.stop="get(c.item, c.price, $event)">{{ c.label }}</button>
          </div>
        </article>
      </template>
    </div>

    <AppDialog v-if="detail" v-model:open="detailOpen" class="item-dialog" :title="detail.item.name">
      <div :class="['pic', 'big', detail.item.image ? 'showcase' : 'plain', detail.item.color]">
        <img v-if="detail.item.image" :src="detail.item.image" alt="">
        <span v-else class="glyph" aria-hidden="true">{{ initialOf(detail.item.name).toUpperCase() }}</span>
      </div>
      <p class="detail-desc">{{ detail.item.description }}</p>
      <p v-if="detail.meta" class="fine">{{ detail.meta }}</p>
      <p v-if="detail.firstFree" class="fine">Your first pack is free once a reviewer approves one of your ships. After that, a pack costs {{ detail.item.price }} coins.</p>
      <p class="detail-price"><b v-if="detail.firstFree" class="free-first">Free for first ship</b><CoinAmount v-else-if="detail.price" :n="detail.price" /><b v-else>Free</b></p>
      <p v-if="detail.need" class="fine">You need {{ detail.need }} more coins.</p>
      <template #foot>
        <button type="button" class="c-btn ghost" @click="detailOpen = false">Close</button>
        <button type="button" class="c-btn ghost" @click="togglePin(detail.item)">{{ detail.pinned ? 'Unpin' : 'Pin' }}</button>
        <button type="button" class="c-btn primary" :disabled="detail.disabled" @click="get(detail.item, detail.price, $event)">{{ detail.label }}</button>
      </template>
    </AppDialog>

    <AppDialog v-if="orderItem" v-model:open="orderOpen" :title="`Get ${orderItem.name}?`" @submit="confirmOrder">
      <template v-if="me">
        <p v-if="orderItem.price">It costs {{ orderItem.price }} coins. You have {{ me.coins }}.</p>
        <p v-else>It’s free.</p>
        <p v-if="orderItem.digital" class="muted">An admin sends it to the email on your Hack Club account, usually within a couple of weeks. If they can’t, you get your coins back.</p>
        <p v-else class="muted">We send it to the address on your Hack Club account (auth.hackclub.com), so check that the address is right first. An admin usually sends it within a couple of weeks. If they can’t send it, you get your coins back.</p>
      </template>
      <p ref="orderErrorEl" class="error" data-error-for="form">{{ orderError }}</p>
      <template #foot>
        <button type="button" class="c-btn ghost" @click="orderOpen = false">Not now</button>
        <button type="submit" :class="['c-btn', 'primary', { busy: orderBusy }]" :disabled="orderBusy"><span v-if="orderBusy" class="spinner" aria-hidden="true" />{{ orderItem.price ? `Spend ${orderItem.price} coins` : 'Get it' }}</button>
      </template>
    </AppDialog>
  </div>
</template>
