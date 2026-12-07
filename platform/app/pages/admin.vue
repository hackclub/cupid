<script setup lang="ts">
// Admin: the numbers and opening the gallery, people (roles, bans, coins,
// avatars), the shop, orders (with shipping addresses), reported games and
// comments, the YSWS database sync and the log. The tab is in the address
// (#users, #orders…).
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
  shop: async () => ({ ...(await api('/api/admin/shop')), ballot: await api('/api/admin/shop/proposals') }),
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
  render();
});

// Overview
const TILE_COLORS = ['pink', 'yellow', 'blue', 'green', 'violet', 'orange'];
function tiles(s: any): [any, string, string?][] {
  return [
    [s.dau?.today ?? 0, `DAU today (${s.dau?.minMinutes ?? 10}m+)`],
    [s.dau?.avg7d ?? 0, '7-day avg DAU'],
    [s.users, 'people'], [s.verified, 'verified'], [s.games, 'games'], [s.devlogs, 'devlogs'],
    [s.shipsPending, 'ships waiting', '/review'], [s.shipsApproved, 'ships approved'], [hoursText(s.hoursApproved), 'approved'],
    [s.coinsOut, 'coins given'], [s.coinsSpent, 'coins spent'], [s.ordersPending, 'orders to send', '#orders'],
    [s.reportsOpen, 'reported games', '#reports'], [s.commentsReported || 0, 'reported comments', '#reports'], [`${s.syncWaiting}/${s.syncFailed}`, 'sync waiting / failed', '#sync'],
    [s.nps?.score == null ? '–' : `${s.nps.score > 0 ? '+' : ''}${s.nps.score}`, `NPS (9–10 minus 0–6), from ${s.nps?.answers || 0} answer${s.nps?.answers === 1 ? '' : 's'}`],
    [s.shipsFlagged || 0, 'ships taken out of the queue (Hackatime bans)'],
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

async function removeItem(it: any) {
  const r = await send(`/api/admin/shop/items/${it.id}`, undefined, 'DELETE').catch((x) => toast(x.message, 'bad'));
  if (r) toast(r.deleted ? 'Removed.' : 'It has orders, so it was taken off sale instead.');
  render();
}

// The vote on new items: what's on the ballot, and its votes.
const proposal = reactive({ name: '', description: '', imageUrl: '', busy: false });
async function addProposal() {
  if (proposal.busy) return;
  proposal.busy = true;
  try {
    await send('/api/admin/shop/proposals', { name: proposal.name, description: proposal.description, imageUrl: proposal.imageUrl });
    Object.assign(proposal, { name: '', description: '', imageUrl: '' });
    toast('Added to the vote.', 'good');
    render();
  } catch (e: any) {
    toast(e.message, 'bad');
  } finally {
    proposal.busy = false;
  }
}
async function setProposalOpen(p: any, open: boolean) {
  const r = await send(`/api/admin/shop/proposals/${p.id}`, { open }, 'PATCH').catch((x) => toast(x.message, 'bad'));
  if (r) toast(open ? 'Voting on it is open again.' : 'Voting on it is closed.');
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
const orderDialog = reactive<{ open: boolean; order: any; note: string }>({ open: false, order: null, note: '' });
async function openOrder(id: number) {
  try {
    const { order } = await api(`/api/admin/orders/${id}`);
    Object.assign(orderDialog, { order, note: '', open: true });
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
    await send(`/api/admin/orders/${orderDialog.order.id}/${choice}`, { note: orderDialog.note });
    toast(choice === 'fulfil' ? 'Marked as sent.' : 'Rejected, and the coins were refunded.', 'good');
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
          <div class="steps tiles stagger">
            <template v-for="([v, l, href], i) in tiles(view.data)" :key="i">
              <NuxtLink v-if="href && href.startsWith('/')" :class="['step', TILE_COLORS[i % TILE_COLORS.length]]" :to="href"><span class="num">{{ String(v) }}</span><p>{{ l }}</p></NuxtLink>
              <a v-else-if="href" :class="['step', TILE_COLORS[i % TILE_COLORS.length]]" :href="href"><span class="num">{{ String(v) }}</span><p>{{ l }}</p></a>
              <div v-else :class="['step', TILE_COLORS[i % TILE_COLORS.length]]"><span class="num">{{ String(v) }}</span><p>{{ l }}</p></div>
            </template>
          </div>
          <section v-if="view.data.dau?.days?.length" class="box mt-24">
            <h2>Daily active users ({{ view.data.dau.minMinutes }}+ min logged, UTC)</h2>
            <div class="table-wrap">
              <table class="data">
                <thead><tr><th>Day (UTC)</th><th>Active users ({{ view.data.dau.minMinutes }}m+)</th><th>Coding hours</th></tr></thead>
                <tbody>
                  <tr v-for="d in view.data.dau.days" :key="d.day">
                    <td class="mono">{{ d.day }}</td>
                    <td><b>{{ d.users }}</b></td>
                    <td class="mono">{{ hoursText(d.hours) }}</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </section>
        </template>

        <AdminPeople v-else-if="view.tab === 'users'" :initial="view.data.users" />

        <template v-else-if="view.tab === 'shop'">
          <div class="toolbar"><button type="button" class="c-btn primary" @click="editing = { item: null }">New item</button></div>
          <div v-if="view.data.items.length" class="table-wrap">
            <table class="data">
              <thead><tr><th>Item</th><th>Price</th><th>Stock</th><th>Ordered</th><th>State</th><th /></tr></thead>
              <tbody>
                <tr v-for="it in view.data.items" :key="it.id">
                  <td><b>{{ it.name }}</b><div class="fine">{{ [it.sku ? `SKU ${it.sku}` : '', it.regions || ''].filter(Boolean).join(' · ') }}</div></td>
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

          <section class="box mt-24">
            <h2>Vote on new items</h2>
            <p class="fine mb-16">Shown on the shop’s Vote tab. Verified people with 30 minutes of coding time have one vote each. {{ view.data.ballot.voters }} {{ view.data.ballot.voters === 1 ? 'person has' : 'people have' }} voted.</p>
            <form class="mb-16" @submit.prevent="addProposal">
              <div class="field"><label>Name</label><input v-model="proposal.name" class="c-input wide" name="name" aria-label="Name" maxlength="80" required></div>
              <div class="field"><label>Description</label><input v-model="proposal.description" class="c-input wide" name="description" aria-label="Description" maxlength="1000"></div>
              <div class="field"><label>Picture link (https)</label><input v-model="proposal.imageUrl" class="c-input wide" name="imageUrl" aria-label="Picture link (https)" type="url"></div>
              <button type="submit" :class="['c-btn', 'primary', { busy: proposal.busy }]" :disabled="proposal.busy">Add to the vote</button>
            </form>
            <div v-if="view.data.ballot.proposals.length" class="table-wrap">
              <table class="data">
                <thead><tr><th>Item</th><th>Votes</th><th>State</th><th /></tr></thead>
                <tbody>
                  <tr v-for="p in view.data.ballot.proposals" :key="p.id">
                    <td><b>{{ p.name }}</b><div v-if="p.description" class="fine">{{ p.description }}</div></td>
                    <td>{{ String(p.votes) }}</td>
                    <td><span v-if="p.open" class="c-chip green">Open</span><span v-else class="c-chip">Closed</span></td>
                    <td>
                      <div class="row">
                        <button type="button" class="c-btn small" @click="setProposalOpen(p, !p.open)">{{ p.open ? 'Close voting' : 'Reopen' }}</button>
                        <AdminAction label="Remove" :path="`/api/admin/shop/proposals/${p.id}`" method="DELETE" cls="danger" @done="render" />
                      </div>
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
            <p v-else class="muted">Nothing on the ballot yet.</p>
          </section>
        </template>

        <template v-else-if="view.tab === 'orders'">
          <div class="toolbar">
            <div class="tabs">
              <button v-for="s in ORDER_STATUSES" :key="s" type="button" :aria-pressed="String(s === orderStatus)" @click="showOrders(s)">{{ orderTab(s, view.data.counts) }}</button>
            </div>
            <div class="grow" />
            <a v-if="view.data.counts.pending" class="c-btn small" href="/api/admin/orders.csv" download><Icon name="download" :size="14" />Download the pending orders for Theseus (CSV)</a>
          </div>
          <div v-if="view.data.orders.length" class="table-wrap">
            <table class="data">
              <thead><tr><th>#</th><th>Item</th><th>Who</th><th>Coins</th><th>When</th><th>State</th><th /></tr></thead>
              <tbody>
                <tr v-for="o in view.data.orders" :key="o.id">
                  <td class="mono">{{ String(o.id) }}</td>
                  <td><b>{{ o.itemName }}</b><div v-if="o.sku" class="fine mono">{{ o.sku }}</div></td>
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
      <input v-if="orderDialog.order.status === 'pending'" v-model="orderDialog.note" class="c-input wide" name="note" placeholder="A tracking number, or why it’s rejected (they will see this)">
      <p v-else-if="orderDialog.order.note">{{ orderDialog.order.note }}</p>
      <template #foot>
        <template v-if="orderDialog.order.status === 'pending'">
          <button type="button" class="c-btn ghost" @click="orderDialog.open = false">Close</button>
          <button type="button" class="c-btn danger" @click="decideOrder('reject')">Reject and refund</button>
          <button type="button" class="c-btn primary" @click="decideOrder('fulfil')">Mark as sent</button>
        </template>
        <button v-else type="button" class="c-btn primary" @click="orderDialog.open = false">Close</button>
      </template>
    </AppDialog>
  </div>
</template>
