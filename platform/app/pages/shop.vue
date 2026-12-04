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

/** Each item with its button and notes for the person looking. */
const cards = computed(() => items.value.map((item) => {
  const m = me.value;
  const ordered = m?.ordered?.[item.id] || 0;
  const soldOut = item.stock !== null && item.stock <= 0;
  const limit = item.maxPerUser !== null && ordered >= item.maxPerUser;
  const free = Boolean(m?.free?.includes(item.id));
  const price = free ? 0 : item.price;
  const short = Boolean(m && m.coins < price);
  const needsShip = Boolean(item.needsShip && m && !m.shipped);
  const meta: string[] = [];
  if (item.needsShip) meta.push(item.price ? 'After your first approved ship' : 'Free once a reviewer approves your first ship');
  if (item.firstFree) meta.push(free ? `Your first one is free, then ${item.price} coins` : m?.shipped && ordered ? 'You got your free one' : 'Your first one is free after an approved ship');
  if (item.digital) meta.push('Digital, sent by email');
  if (item.stock !== null) meta.push(`${item.stock} left`);
  if (item.maxPerUser !== null) meta.push(`${item.maxPerUser} per person`);
  if (item.regions) meta.push(item.regions);
  return {
    item,
    price,
    free,
    label: soldOut ? 'Sold out' : limit ? 'Limit reached' : needsShip ? 'Ship a game first' : 'Get it',
    disabled: m ? Boolean(soldOut || limit || needsShip || !m.eligible || short || m.hackatimeBanned) : false,
    meta: meta.join(' · '),
    need: m && short ? price - m.coins : 0,
  };
}));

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
        <article v-for="c in cards" :key="c.item.id" :class="['item', { pinned: c.item.pinned }]">
          <div :class="['pic', c.item.image ? 'showcase' : 'plain', c.item.color]">
            <img v-if="c.item.image" :src="c.item.image" alt="" loading="lazy">
            <span v-else class="glyph" aria-hidden="true">{{ initialOf(c.item.name).toUpperCase() }}</span>
            <span v-if="c.item.pinned" class="item-tag featured">Featured</span>
            <span v-if="c.free" class="item-tag free">Free for you</span>
          </div>
          <div class="item-body">
            <h3>{{ c.item.name }}</h3>
            <p class="desc">{{ c.item.description }}</p>
            <p v-if="c.meta" class="fine">{{ c.meta }}</p>
          </div>
          <div class="item-foot">
            <span class="price"><CoinAmount v-if="c.price" :n="c.price" /><b v-else>Free</b></span>
            <button type="button" class="c-btn primary" :disabled="c.disabled" @click="get(c.item, c.price, $event)">{{ c.label }}</button>
            <p v-if="c.need" class="fine need">You need {{ c.need }} more coins.</p>
          </div>
        </article>
      </template>
    </div>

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
