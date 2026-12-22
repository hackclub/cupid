<script setup lang="ts">
// Admin: what needs doing, the analytics and opening the gallery, people
// (roles, bans, coins, avatars, emails), the shop, orders (with shipping addresses),
// reported games and comments, the YSWS database sync and the log. The tab
// is in the address (#users, #orders…).
useHead({
  title: 'Admin',
  meta: [
    { name: 'description', content: DESCRIPTION },
    { property: 'og:title', content: 'Admin' },
    { property: 'og:description', content: DESCRIPTION },
    { name: 'robots', content: 'noindex' },
  ],
});

const route = useRoute();
const router = useRouter();
const { ready } = useAccount();
const signInUrl = useSignInUrl();

const tab = ref('overview');
const allowed = ref<boolean | null>(null);
const orderStatus = ref('pending');
// The tab that's showing, with what it loaded; or why it couldn't load.
const view = ref<{ tab: string; data: any } | null>(null);
const failure = ref('');
const viewKey = ref(0);

const LOADERS: Record<string, () => Promise<any>> = {
  overview: () => api('/api/admin/stats'),
  users: () => api(`/api/admin/users?${new URLSearchParams({ q: '', role: '' })}`),
  shop: () => api('/api/admin/shop'),
  orders: () => api(`/api/admin/orders?status=${orderStatus.value}`),
  reports: () => api('/api/admin/reports'),
  sync: () => api('/api/admin/sync'),
  log: () => api('/api/admin/log'),
};
const fromHash = (hash: string) => (Object.hasOwn(LOADERS, hash.slice(1)) ? hash.slice(1) : 'overview');

let seq = 0;
async function render() {
  const t = tab.value;
  const mine = ++seq;
  try {
    const data = await LOADERS[t]!();
    if (mine !== seq) return;
    view.value = { tab: t, data };
    failure.value = '';
  } catch (e: any) {
    if (mine !== seq) return;
    view.value = null;
    failure.value = e.message;
  }
  viewKey.value++;
}

function select(t: string) {
  tab.value = t;
  router.replace({ hash: `#${t}` });
  render();
}

// Links to a tab (#orders) and going back and forward.
watch(() => route.hash, (hash) => {
  if (!allowed.value || fromHash(hash) === tab.value) return;
  tab.value = fromHash(hash);
  render();
});

onMounted(async () => {
  const { user } = await ready();
  if (!user) {
    navigateTo(signInUrl.value, { replace: true });
    return;
  }
  if (!hasRole(user, 'admin')) {
    allowed.value = false;
    return;
  }
  allowed.value = true;
  tab.value = fromHash(route.hash);
  // Back from connecting HCB (/auth/hcb/callback).
  const one = (v: unknown) => String([v].flat()[0] || '');
  if (one(route.query.connected) === 'hcb') toast('HCB is connected. Grant orders are sent through it now.', 'good');
  else if (one(route.query.error)) toast(one(route.query.error), 'bad');
  if (Object.keys(route.query).length) router.replace({ path: '/admin', hash: route.hash });
  render();
});

// Overview: what needs someone now (each links to it), then the analytics.
type TodoItem = { value: string; label: string; sub?: string; href: string; tone: 'idle' | 'action' | 'bad' };
function todo(s: any): TodoItem[] {
  const waiting = Math.max(0, (s.shipsPending || 0) - (s.shipsHeld || 0));
  const held = s.shipsHeld || 0;
  const orders = s.ordersPending || 0;
  const games = s.reportsOpen || 0;
  const comments = s.commentsReported || 0;
  const syncW = s.syncWaiting || 0;
  const syncF = s.syncFailed || 0;
  return [
    { value: num(waiting), label: waiting === 1 ? 'Ship waiting for review' : 'Ships waiting for review', href: '/review', tone: waiting > 0 ? 'action' : 'idle' },
    { value: num(held), label: held === 1 ? 'Ship held for admins' : 'Ships held for admins', href: '/review', tone: held > 0 ? 'action' : 'idle' },
    { value: num(orders), label: orders === 1 ? 'Order to send' : 'Orders to send', href: '#orders', tone: orders > 0 ? 'action' : 'idle' },
    { value: num(games), label: games === 1 ? 'Reported game' : 'Reported games', href: '#reports', tone: games > 0 ? 'action' : 'idle' },
    { value: num(comments), label: comments === 1 ? 'Reported or hidden comment' : 'Reported or hidden comments', href: '#reports', tone: comments > 0 ? 'action' : 'idle' },
    { value: `${num(syncW)} / ${num(syncF)}`, label: 'YSWS sync', sub: 'waiting / failed', href: '#sync', tone: syncF > 0 ? 'bad' : syncW > 0 ? 'action' : 'idle' },
  ];
}

// The gallery stays closed until an admin opens it here. Opening it
// shows a confirm dialog first; closing it again doesn't.
const galleryDialog = ref(false);
const galleryBusy = ref(false);
async function setGallery(open: boolean) {
  galleryDialog.value = false;
  galleryBusy.value = true;
  try {
    const r = await send('/api/admin/gallery', { open });
    toast(r.open ? 'The gallery is open.' : 'The gallery is closed.', 'good');
  } catch (e: any) {
    toast(e.message, 'bad');
  } finally {
    galleryBusy.value = false;
  }
  render();
}

// Shop
const editing = ref<{ item: any } | null>(null);
async function togglePin(it: any) {
  const r = await send(`/api/admin/shop/items/${it.id}`, { pinned: !it.pinned }, 'PATCH').catch((x) => toast(x.message, 'bad'));
  if (r) toast(r.item.pinned ? 'Pinned to the top of the shop.' : 'Unpinned.');
  render();
}

async function disconnectHcb() {
  const r = await send('/api/admin/hcb', undefined, 'DELETE').catch((x) => toast(x.message, 'bad'));
  if (r) toast('HCB is disconnected. Grant orders wait until someone connects it again.');
  render();
}

async function removeItem(it: any) {
  const r = await send(`/api/admin/shop/items/${it.id}`, undefined, 'DELETE').catch((x) => toast(x.message, 'bad'));
  if (r) toast(r.deleted ? 'Removed.' : 'It has orders, so it was taken off sale instead.');
  render();
}

// Orders. Theseus (Hack Club's fulfillment) takes the pending orders as a CSV
// file, with the addresses (the export goes in the log).
const ORDER_STATUSES = ['pending', 'fulfilled', 'rejected', 'all'];
const orderTab = (s: string, counts: any) => (s === 'all' ? 'All' : `${s[0]!.toUpperCase()}${s.slice(1)}${counts[s] != null ? ` (${counts[s]})` : ''}`);
function showOrders(s: string) {
  orderStatus.value = s;
  render();
}
const orderDialog = reactive<{ open: boolean; order: any; note: string; hcbId: string }>({ open: false, order: null, note: '', hcbId: '' });
async function openOrder(id: number) {
  try {
    const { order } = await api(`/api/admin/orders/${id}`);
    Object.assign(orderDialog, { order, note: '', hcbId: '', open: true });
  } catch (e: any) {
    toast(e.message, 'bad');
  }
}
function orderLine(o: any) {
  return `${o.user.displayName} (@${o.user.username}${o.user.slackId ? `, ${o.user.slackId}` : ''}) · ${o.price} coins · ${timeAgo(o.createdAt)} `;
}
function addressText(a: any) {
  return [a.name, a.line1, a.line2, [a.city, a.state, a.postalCode].filter(Boolean).join(', '), a.country, a.phone, a.email].filter(Boolean).join('\n');
}
async function decideOrder(choice: 'fulfil' | 'reject') {
  orderDialog.open = false;
  try {
    const r = await send(`/api/admin/orders/${orderDialog.order.id}/${choice}`, { note: orderDialog.note });
    toast(choice === 'reject' ? 'Rejected, and the coins were refunded.'
      : r.grant ? `${r.grant.toppedUp ? 'Topped up their card grant by' : 'Sent a card grant of'} ${usd(r.grant.cents)}.`
      : 'Marked as sent.', 'good');
  } catch (e: any) {
    toast(e.message, 'bad');
  }
  render();
}

// A grant order: dollars, and what sending it does.
const usd = (cents: number) => `$${(cents / 100).toFixed(cents % 100 ? 2 : 0)}`;
function grantLine(o: any) {
  const g = o.grant;
  const check = g.preauth ? ' The card is enabled once HCB has checked what they’re buying.' : '';
  return g.card && !g.card.unfinished
    ? `Sending it adds ${usd(g.cents)} to the card grant they already have for this (${usd(g.card.cents)} so far).`
    : `Sending it makes them a ${usd(g.cents)} card grant on HCB, emailed to them.${check}`;
}
// After a grant that didn't finish: an admin checked HCB.
async function grantOutcome(went: boolean) {
  orderDialog.open = false;
  try {
    await send(`/api/admin/orders/${orderDialog.order.id}/grant`, { went, hcbId: orderDialog.hcbId.trim(), note: orderDialog.note });
    toast(went ? 'Marked as sent.' : 'It’s waiting again, so you can send it.', 'good');
  } catch (e: any) {
    toast(e.message, 'bad');
  }
  render();
}

// Reports
const reportLine = (r: any) => `${r.reason}${r.note ? `: “${r.note}”` : ''} (${r.reporter}, ${timeAgo(r.createdAt)})`;
const plural = (n: number) => `${n} open report${n === 1 ? '' : 's'}`;

// YSWS sync
function retried(j: any, r: any) {
  if (r) toast(`Sync job #${j.id}: ${r.status}${r.error ? ` (${r.error})` : ''}`, r.status === 'done' ? 'good' : 'bad');
  render();
}
const syncColor = (status: string) => (status === 'done' ? 'green' : status === 'failed' ? 'bad' : 'yellow');
</script>

<script lang="ts">
const DESCRIPTION = 'Make a game in your browser, ship it, and get real things for the hours that you put in. Cupid is a Hack Club program for teenagers.';
const TABS: [string, string][] = [['overview', 'Overview'], ['users', 'People'], ['shop', 'Shop'], ['orders', 'Orders'], ['reports', 'Reports'], ['sync', 'YSWS sync'], ['log', 'Log']];
</script>

<template>
  <div class="wrap page">
    <div class="band">
      <div class="section-title"><h1>Admin</h1></div>
    </div>
    <div id="admin-tabs" class="tabs wraps mb-24" role="tablist" :hidden="allowed === false">
      <button v-for="[id, label] in TABS" :key="id" type="button" role="tab" :data-tab="id" :aria-selected="String(id === tab)" @click="allowed && select(id)">{{ label }}</button>
    </div>
    <div id="admin-body">
      <div v-if="allowed === false" class="empty"><h3>Only admins can see this page</h3></div>
      <div v-else-if="failure" class="notice bad">{{ failure }}</div>
      <div v-else-if="view" :key="viewKey" class="c-in">
        <template v-if="view.tab === 'overview'">
          <div v-if="!view.data.airtable" class="notice warn mb-24">Sending ships to the YSWS database is turned off. To turn it on, set AIRTABLE_TOKEN and AIRTABLE_BASE_ID (see README.md). Until then, approved ships wait in the queue.</div>
          <div id="gallery-state" :class="['notice', 'row', 'between', 'mb-24', view.data.gallery?.open ? 'ok' : 'info']">
            <span v-if="view.data.gallery?.open">The gallery is open. People see everyone’s games on the games page and everyone’s devlogs on the devlogs page.</span>
            <span v-else>The gallery is closed. Only admins see the list of games and everyone’s devlogs. Games and profiles still work by their links.</span>
            <button v-if="view.data.gallery?.open" type="button" :class="['c-btn', 'small', { busy: galleryBusy }]" :disabled="galleryBusy" @click="setGallery(false)"><span v-if="galleryBusy" class="spinner" aria-hidden="true" />Close the gallery</button>
            <button v-else type="button" :class="['c-btn', 'small', 'primary', { busy: galleryBusy }]" :disabled="galleryBusy" @click="galleryDialog = true"><span v-if="galleryBusy" class="spinner" aria-hidden="true" />Open the gallery</button>
          </div>
          <div class="an-todo-wrap">
            <h2 class="an-h">What needs doing</h2>
            <div class="an-todo">
              <template v-for="(item, i) in todo(view.data)" :key="i">
                <NuxtLink v-if="item.href.startsWith('/')" :class="['an-stat', 'link', item.tone]" :to="item.href">
                  <span class="an-stat-value">{{ item.value }}</span>
                  <span class="an-stat-label">{{ item.label }}</span>
                  <span v-if="item.sub" class="an-stat-sub">{{ item.sub }}</span>
                </NuxtLink>
                <a v-else :class="['an-stat', 'link', item.tone]" :href="item.href">
                  <span class="an-stat-value">{{ item.value }}</span>
                  <span class="an-stat-label">{{ item.label }}</span>
                  <span v-if="item.sub" class="an-stat-sub">{{ item.sub }}</span>
                </a>
              </template>
            </div>
          </div>
          <AdminAnalytics />
        </template>

        <AdminPeople v-else-if="view.tab === 'users'" :initial="view.data.users" />

        <template v-else-if="view.tab === 'shop'">
          <div class="box mb-16">
            <div class="row">
              <div class="grow">
                <b>HCB card grants</b>
                <p v-if="!view.data.hcb.on" class="fine">Off. Set HCB_CLIENT_ID, HCB_CLIENT_SECRET and HCB_ORG (deploy/env.example), then connect HCB here. Until then, grant orders can’t be sent.</p>
                <p v-else-if="view.data.hcb.connected" class="fine">Connected by @{{ view.data.hcb.connectedBy }} {{ timeAgo(view.data.hcb.connectedAt) }}. Grant orders are sent from <a :href="view.data.hcb.url" target="_blank" rel="noopener">{{ view.data.hcb.org }}</a> when you send them.</p>
                <p v-else class="fine">Not connected. Connect with an HCB account that manages <a :href="view.data.hcb.url" target="_blank" rel="noopener">{{ view.data.hcb.org }}</a>, so grant orders can be sent.</p>
              </div>
              <a v-if="view.data.hcb.on && !view.data.hcb.connected" class="c-btn small primary" href="/auth/hcb?next=%2Fadmin%23shop">Connect HCB</a>
              <a v-else-if="view.data.hcb.on" class="c-btn small" href="/auth/hcb?next=%2Fadmin%23shop">Connect again</a>
              <button v-if="view.data.hcb.connected" type="button" class="c-btn small danger" @click="disconnectHcb">Disconnect</button>
            </div>
          </div>
          <div class="toolbar"><button type="button" class="c-btn primary" @click="editing = { item: null }">New item</button></div>
          <div v-if="view.data.items.length" class="table-wrap">
            <table class="data">
              <thead><tr><th>Item</th><th>Price</th><th>Stock</th><th>Ordered</th><th>State</th><th /></tr></thead>
              <tbody>
                <tr v-for="it in view.data.items" :key="it.id">
                  <td><b>{{ it.name }}</b><div class="fine">{{ [it.grantCents ? `${usd(it.grantCents)} grant` : '', it.sku ? `SKU ${it.sku}` : '', it.regions || ''].filter(Boolean).join(' · ') }}</div></td>
                  <td class="mono"><CoinAmount :n="it.price" /></td>
                  <td>{{ it.stock ?? '∞' }}</td>
                  <td>{{ String(it.ordered) }}</td>
                  <td><span v-if="it.active" class="c-chip green">On sale</span><span v-else class="c-chip">Off sale</span> <span v-if="it.pinned" class="c-chip pink">Pinned</span></td>
                  <td>
                    <div class="row">
                      <button type="button" class="c-btn small" @click="editing = { item: it }"><Icon name="edit" :size="14" />Edit</button>
                      <button type="button" class="c-btn small" @click="togglePin(it)">{{ it.pinned ? 'Unpin' : 'Pin' }}</button>
                      <button type="button" class="c-btn small danger" @click="removeItem(it)">Remove</button>
                    </div>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
          <div v-else class="empty"><h3>No items yet</h3><p class="muted">Add the first thing that people can get.</p></div>

        </template>

        <template v-else-if="view.tab === 'orders'">
          <div class="toolbar">
            <div class="tabs">
              <button v-for="s in ORDER_STATUSES" :key="s" type="button" :aria-pressed="String(s === orderStatus)" @click="showOrders(s)">{{ orderTab(s, view.data.counts) }}</button>
            </div>
            <div class="grow" />
            <a v-if="view.data.parcels" class="c-btn small" href="/api/admin/orders.csv" download><Icon name="download" :size="14" />Download the pending orders for Theseus (CSV)</a>
          </div>
          <div v-if="view.data.orders.length" class="table-wrap">
            <table class="data">
              <thead><tr><th>#</th><th>Item</th><th>Who</th><th>Coins</th><th>When</th><th>State</th><th /></tr></thead>
              <tbody>
                <tr v-for="o in view.data.orders" :key="o.id">
                  <td class="mono">{{ String(o.id) }}</td>
                  <td><b>{{ o.itemName }}</b><div v-if="o.grantCents" class="fine">{{ usd(o.grantCents) }} grant{{ o.grantState === 'unknown' ? ' · check HCB' : '' }}</div><div v-else-if="o.sku" class="fine mono">{{ o.sku }}</div></td>
                  <td><NuxtLink :to="`/u/${o.user.username}`">{{ o.user.displayName }}</NuxtLink></td>
                  <td class="mono">{{ String(o.price) }}</td>
                  <td>{{ timeAgo(o.createdAt) }}</td>
                  <td><StatusChip :status="o.status" /></td>
                  <td><button type="button" class="c-btn small" @click="openOrder(o.id)">Open</button></td>
                </tr>
              </tbody>
            </table>
          </div>
          <div v-else class="empty"><h3>No orders here</h3></div>
        </template>

        <template v-else-if="view.tab === 'reports'">
          <div v-if="!view.data.games.length && !(view.data.comments || []).length" class="empty"><h3>No reports</h3><p class="muted">No games or comments are hidden or reported.</p></div>
          <template v-else>
            <template v-if="view.data.games.length">
              <h2 class="mb-8">Games</h2>
              <div class="list">
                <div v-for="g in view.data.games" :key="g.id" class="list-row">
                  <div>
                    <div class="title"><NuxtLink :to="`/play/${g.id}`">{{ g.title }}</NuxtLink></div>
                    <div class="meta">{{ g.owner ? `@${g.owner.username}` : '–' }} · {{ plural(g.openReports) }}{{ g.hiddenBy ? ` · hidden by ${g.hiddenBy}` : '' }}</div>
                    <div v-for="(r, i) in g.reports" :key="i" class="meta">{{ reportLine(r) }}</div>
                  </div>
                  <div class="row">
                    <AdminAction v-if="g.status === 'public'" label="Hide" :path="`/api/admin/games/${g.id}/hide`" @done="render" />
                    <AdminAction label="Restore" :path="`/api/admin/games/${g.id}/restore`" @done="render" />
                    <AdminAction label="Delete" :path="`/api/admin/games/${g.id}`" method="DELETE" cls="danger" @done="render" />
                  </div>
                </div>
              </div>
            </template>
            <template v-if="(view.data.comments || []).length">
              <h2 class="mt-24 mb-8">Comments</h2>
              <div class="list">
                <div v-for="c in view.data.comments" :key="c.id" class="list-row">
                  <div>
                    <div class="meta"><NuxtLink :to="`/u/${c.author.username}`">@{{ c.author.username }}</NuxtLink> on <NuxtLink :to="`/play/${c.gameId}`">{{ c.gameTitle }}</NuxtLink> · {{ timeAgo(c.createdAt) }} · {{ plural(c.openReports) }}{{ c.status === 'hidden' ? ' · hidden' : '' }}</div>
                    <p class="prose">{{ c.body }}</p>
                    <div v-for="(r, i) in c.reports" :key="i" class="meta">{{ reportLine(r) }}</div>
                  </div>
                  <div class="row">
                    <AdminAction :label="c.status === 'hidden' ? 'Show it again' : 'Keep it'" :path="`/api/admin/comments/${c.id}/restore`" @done="render" />
                    <AdminAction label="Delete" :path="`/api/comments/${c.id}`" method="DELETE" cls="danger" @done="render" />
                  </div>
                </div>
              </div>
            </template>
          </template>
        </template>

        <template v-else-if="view.tab === 'sync'">
          <div v-if="view.data.airtable" class="notice ok mb-24">Sending approved ships to the Airtable table “{{ view.data.airtable.table }}” ({{ view.data.airtable.fields }} field names).</div>
          <div v-else class="notice warn mb-24">Sending ships to the YSWS database is turned off. Set AIRTABLE_TOKEN and AIRTABLE_BASE_ID to turn it on. Until then, the ships below wait here.</div>
          <div v-if="view.data.jobs.length" class="table-wrap">
            <table class="data">
              <thead><tr><th>#</th><th>Ship</th><th>State</th><th>Tries</th><th>Record</th><th>Last error</th><th /></tr></thead>
              <tbody>
                <tr v-for="j in view.data.jobs" :key="j.id">
                  <td class="mono">{{ String(j.id) }}</td>
                  <td><NuxtLink :to="`/review?ship=${j.shipId}`">{{ j.title }}</NuxtLink></td>
                  <td><span :class="['c-chip', syncColor(j.status)]">{{ j.status }}</span></td>
                  <td>{{ String(j.attempts) }}</td>
                  <td class="mono">{{ j.recordId || '–' }}</td>
                  <td class="fine">{{ j.error || '' }}</td>
                  <td><AdminAction v-if="j.status !== 'done'" label="Retry now" :path="`/api/admin/sync/${j.id}/retry`" @done="retried(j, $event)" /></td>
                </tr>
              </tbody>
            </table>
          </div>
          <div v-else class="empty"><h3>No ships have been approved yet</h3></div>
        </template>

        <template v-else-if="view.tab === 'log'">
          <div v-if="view.data.log.length" class="table-wrap">
            <table class="data">
              <thead><tr><th>When</th><th>Who</th><th>What</th><th>On</th><th /></tr></thead>
              <tbody>
                <tr v-for="(r, i) in view.data.log" :key="i">
                  <td>{{ timeAgo(r.at) }}</td>
                  <td>{{ r.actor }}</td>
                  <td><span class="c-chip violet">{{ r.action }}</span></td>
                  <td class="mono">{{ r.target }}</td>
                  <td class="fine">{{ r.detail }}</td>
                </tr>
              </tbody>
            </table>
          </div>
          <div v-else class="empty"><h3>The log is empty</h3></div>
        </template>
      </div>
    </div>

    <AdminItemDialog v-if="editing && view?.tab === 'shop'" :item="editing.item" :colors="view.data.colors" :pricing="view.data.pricing" @saved="render" @close="editing = null" />

    <AppDialog v-model:open="galleryDialog" title="Open the gallery?">
      <p>People will see everyone’s games on the games page and everyone’s devlogs on the devlogs page. You can close the gallery again here.</p>
      <template #foot>
        <button type="button" class="c-btn ghost" @click="galleryDialog = false">Not yet</button>
        <button type="button" class="c-btn primary" @click="setGallery(true)">Open the gallery</button>
      </template>
    </AppDialog>

    <AppDialog v-if="orderDialog.order" v-model:open="orderDialog.open" :title="`Order #${orderDialog.order.id}: ${orderDialog.order.itemName}`">
      <p>{{ orderLine(orderDialog.order) }}<StatusChip :status="orderDialog.order.status" /></p>
      <pre v-if="orderDialog.order.address" class="code">{{ addressText(orderDialog.order.address) }}</pre>
      <p v-else class="muted">{{ orderDialog.order.status === 'pending' ? 'This order has no address.' : 'The address was removed when the order was finished.' }}</p>
      <template v-if="orderDialog.order.grant">
        <p v-if="orderDialog.order.grantState === 'unknown'" class="error">
          Sending this {{ usd(orderDialog.order.grantCents) }} grant didn’t finish, so it may or may not have gone. Look for it on HCB<template v-if="orderDialog.order.grant.card?.url"> (<a :href="orderDialog.order.grant.card.url" target="_blank" rel="noopener">their card grant</a>)</template>, then say whether it went.
        </p>
        <p v-else-if="orderDialog.order.status === 'pending'">{{ grantLine(orderDialog.order) }}</p>
        <p v-if="orderDialog.order.status === 'pending' && !orderDialog.order.grant.hcb.connected" class="error">HCB isn’t connected, so this can’t be sent yet. Connect it in the Shop tab.</p>
        <p v-if="orderDialog.order.status === 'fulfilled' && orderDialog.order.grant.card?.url"><a :href="orderDialog.order.grant.card.url" target="_blank" rel="noopener">Their card grant on HCB</a></p>
        <input v-if="orderDialog.order.grantState === 'unknown' && orderDialog.order.grant.card?.unfinished" v-model="orderDialog.hcbId" class="c-input wide" name="hcbId" placeholder="If it went: its id on HCB (cdg_…), so later orders top it up">
      </template>
      <input v-if="orderDialog.order.status === 'pending'" v-model="orderDialog.note" class="c-input wide" name="note" :placeholder="orderDialog.order.grant ? 'A note for them, or why it’s rejected (they will see this)' : 'A tracking number, or why it’s rejected (they will see this)'">
      <p v-else-if="orderDialog.order.note">{{ orderDialog.order.note }}</p>
      <template #foot>
        <template v-if="orderDialog.order.grantState === 'unknown'">
          <button type="button" class="c-btn ghost" @click="orderDialog.open = false">Close</button>
          <button type="button" class="c-btn" @click="grantOutcome(false)">It didn’t go</button>
          <button type="button" class="c-btn primary" @click="grantOutcome(true)">It went</button>
        </template>
        <template v-else-if="orderDialog.order.status === 'pending' && orderDialog.order.grant">
          <button type="button" class="c-btn ghost" @click="orderDialog.open = false">Close</button>
          <button type="button" class="c-btn danger" @click="decideOrder('reject')">Reject and refund</button>
          <button type="button" class="c-btn primary" :disabled="!orderDialog.order.grant.hcb.connected" @click="decideOrder('fulfil')">Send {{ usd(orderDialog.order.grant.cents) }} on HCB</button>
        </template>
        <template v-else-if="orderDialog.order.status === 'pending'">
          <button type="button" class="c-btn ghost" @click="orderDialog.open = false">Close</button>
          <button type="button" class="c-btn danger" @click="decideOrder('reject')">Reject and refund</button>
          <button type="button" class="c-btn primary" @click="decideOrder('fulfil')">Mark as sent</button>
        </template>
        <button v-else type="button" class="c-btn primary" @click="orderDialog.open = false">Close</button>
      </template>
    </AppDialog>
  </div>
</template>
