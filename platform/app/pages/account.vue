<script setup lang="ts">
// Your account, kept short: coins in one line, a note about what's left
// to set up (only when something is), your games with the state of their
// latest ship, orders when there are some, and the rest (your avatar among
// it) under Settings.
const DESCRIPTION = 'Make a game in your browser, ship it, and get real things for the hours that you put in. Cupid is a Hack Club program for teenagers.';
useSeoMeta({ title: 'Your account', description: DESCRIPTION, ogTitle: 'Your account', ogDescription: DESCRIPTION, robots: 'noindex' });

const { data: config } = useSiteConfig();
const { account, refresh } = useAccount();
const editorUrl = useEditorUrl();
const signInUrl = useSignInUrl();
const route = useRoute();
const router = useRouter();
const user = computed(() => account.value.user);

const VERIFICATION: Record<string, [string, string, string]> = {
  verified: ['Verified', 'green', 'You can ship games and order from the shop.'],
  pending: ['Being checked', 'yellow', 'Hack Club is checking your identity (usually 1–2 days).'],
  unverified: ['Not verified yet', 'orange', 'Verify your identity with Hack Club to ship games and order prizes. You only do this once for all Hack Club programs.'],
  ineligible: ['Not eligible', 'bad', 'Your Hack Club account isn’t eligible for YSWS programs (ages 13–18 only). You can still make games and post devlogs.'],
};
const REASONS: Record<string, string> = { ship: 'Ship', bonus: 'Bonus', order: 'Order', refund: 'Refund', adjust: 'Correction', review: 'Review' };
const SHIP_LABEL: Record<string, string> = { pending: 'Waiting for review', approved: 'Shipped', rejected: 'Needs changes', final: 'Rejected' };
const orderChip = (status: string): [string, string] => ORDER_STATUS[status] || [status, ''];

// What the link that brought you here says (after signing up, connecting
// Hackatime, or an error on the way), once.
const query = route.query;
const one = (v: unknown) => String([v].flat()[0] || '');
const flash = one(query.error) ? { kind: 'bad', title: '', text: one(query.error) }
  : one(query.connected) === 'hackatime' ? { kind: 'ok', title: 'Hackatime is connected. ', text: 'Your hours will count from now on.' }
  : one(query.connected) === 'github' ? { kind: 'ok', title: 'GitHub is connected. ', text: 'Cupid creates and updates a repository for each of your games automatically.' }
    : one(query.welcome) ? { kind: 'ok', title: 'Account created. ', text: 'Finish setup below, or open the editor.' }
      : null;

import type { BrowserProjectEntry } from '~/utils/browserProjects';

// The page's data, once it's loaded.
const loaded = ref(false);
const ledger = ref<any>(null);
const games = ref<any[]>([]);
const ships = ref<any[]>([]);
const orders = ref<any[]>([]);
const sessions = ref<any[]>([]);
const localProjects = ref<BrowserProjectEntry[]>([]);
const manage = ref<any>(null);
const shownCoins = ref(0);

async function load() {
  // Known from the page (plugins/account.server.ts): the rest is asked for
  // while the account is asked again for fresh coins.
  if (account.value.loaded && account.value.user) {
    await Promise.all([refresh(), render()]);
    if (!account.value.user) router.replace(signInUrl.value);
    return;
  }
  const { user: u } = await refresh();
  if (!u) {
    router.replace(signInUrl.value);
    return;
  }
  await render();
}

async function render() {
  try {
    const [l, g, s, o, ses] = await Promise.all([
      api('/api/account/ledger'), api('/api/account/games'), api('/api/account/ships'), api('/api/account/orders'), api('/api/account/sessions'),
    ]);
    ledger.value = l;
    games.value = g.games;
    ships.value = s.ships;
    orders.value = o.orders;
    sessions.value = ses.sessions;
    if (account.value.user) account.value.user.coins = l.coins;
    displayName.value = account.value.user?.displayName ?? '';
    loaded.value = true;
    shownCoins.value = 0;
    setTimeout(() => countTo(0, l.coins, (n) => { shownCoins.value = n; }, 700), 120);
    localProjects.value = await fetchUnpublishedProjects(account.value.user, g.games, { onlyWithTime: false });
  } catch (e: any) {
    toast(e.message, 'bad');
  }
}

onMounted(async () => {
  if (Object.keys(route.query).length) await router.replace({ path: '/account', hash: route.hash });
  await load();
});

async function signOut() {
  await send('/api/auth/signout').catch(() => {});
  location.href = '/';
}

// Coins: the last 20 changes, behind a toggle.
const entries = computed(() => (ledger.value?.entries || []).slice(0, 20));

// Only what still needs doing: verification and Hackatime.
const verificationText = computed(() => (VERIFICATION[user.value?.verification || ''] || VERIFICATION.unverified!)[2]);
const needsHackatime = computed(() => Boolean(config.value?.accounts.hackatime && user.value && !user.value.hackatime));
const checking = ref(false);
async function checkAgain() {
  checking.value = true;
  try {
    const { user: fresh } = await send('/api/account/hackclub/refresh');
    checking.value = false;
    if (fresh.verification !== user.value?.verification) {
      account.value.user = fresh;
      toast(fresh.verification === 'verified' ? 'You’re verified. You can ship now.' : 'Updated.', 'good');
      render();
    } else toast('Nothing has changed yet.');
  } catch (e: any) {
    checking.value = false;
    toast(e.message, 'bad');
  }
}

// Your games, each with the state of its latest ship.
const approvedGameIds = computed(() => new Set(ships.value.filter((s) => s.status === 'approved').map((s) => s.gameId)));
const gameRows = computed(() => {
  const latest = new Map<string, any>();
  for (const s of ships.value) if (!latest.has(s.gameId)) latest.set(s.gameId, s);
  return games.value.map((g) => {
    const ship = latest.get(g.id);
    const meta: string[] = [];
    if (g.hackatime) meta.push(`${hoursText(g.hackatime.seconds / 3600)} tracked`);
    else if (user.value?.hackatime) meta.push('0 min tracked');
    if (g.approvedHours) meta.push(`${hoursText(g.approvedHours)} approved`);
    const chips: [string, string][] = [];
    if (g.repo?.url && g.repo.upToDate) chips.push(['On GitHub', 'blue']);
    if (g.status !== 'public') chips.push(['Hidden', 'bad']);
    else if (!g.listed && !ship) chips.push(['Unlisted', '']);
    if (ship) chips.push([SHIP_LABEL[shipStatus(ship)] || ship.status, ship.status === 'approved' ? 'green' : ship.status === 'pending' ? 'yellow' : 'bad']);
    const repoError = g.repo?.error ? `GitHub sync failed (${g.repo.error}). Retrying automatically.` : '';
    const canDelete = !(g.approvedHours > 0) && !approvedGameIds.value.has(g.id);
    return { game: g, canDelete, meta: meta.join(' · '), feedback: ship?.status === 'rejected' && ship.feedback ? ship.feedback : '', chips, repoError };
  });
});

const localRows = computed(() => localProjects.value.map((entry) => {
  const { project, seconds } = entry;
  const meta: string[] = [];
  if (seconds > 0) meta.push(`${trackedText(seconds)} tracked`);
  if (project.updated) meta.push(`Updated ${timeAgo(project.updated)}`);
  return {
    entry,
    project,
    href: `${editorUrl.value}#project=${encodeURIComponent(project.id)}`,
    meta: meta.join(' · '),
  };
}));

function onRenamedLocal(id: string, name: string) {
  localProjects.value = localProjects.value.map((e) => (e.project.id === id ? { ...e, project: { ...e.project, name } } : e));
}

function onDeletedLocal(id: string) {
  localProjects.value = localProjects.value.filter((e) => e.project.id !== id);
}

async function onDeletedGame(id: string) {
  games.value = games.value.filter((g) => g.id !== id);
  ships.value = ships.value.filter((s) => s.gameId !== id);
  localProjects.value = await fetchUnpublishedProjects(account.value.user, games.value, { onlyWithTime: false });
}

// Your avatar: upload a picture (cut to a square in the browser), or go back to the letter.
const fileEl = ref<HTMLInputElement | null>(null);
const picking = ref(false);
const removing = ref(false);

/**
 * Makes a square PNG of size×size from a picture: the middle of it, cut to a
 * square. Small pictures (pixel art) are scaled up without blurring.
 */
async function squarePng(file: File, size = 128): Promise<Blob> {
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    throw new Error('This browser can’t open that picture. Try a PNG or JPEG file.');
  }
  const side = Math.min(bitmap.width, bitmap.height);
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const g = canvas.getContext('2d')!;
  g.imageSmoothingEnabled = side > size;
  g.imageSmoothingQuality = 'high';
  g.drawImage(bitmap, (bitmap.width - side) / 2, (bitmap.height - side) / 2, side, side, 0, 0, size, size);
  bitmap.close?.();
  return new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('That picture couldn’t be turned into an avatar.'))), 'image/png'));
}

function avatarChanged(url: string | null) {
  if (account.value.user) account.value.user.avatar = url;
}

async function onFile() {
  const input = fileEl.value;
  const f = input?.files?.[0];
  if (input) input.value = '';
  if (!f) return;
  picking.value = true;
  try {
    const r = await api('/api/account/avatar', { method: 'PUT', headers: { 'Content-Type': 'image/png' }, body: await squarePng(f) });
    picking.value = false;
    toast('Your avatar is saved.', 'good');
    avatarChanged(r.avatar);
  } catch (e: any) {
    picking.value = false;
    toast(e.message, 'bad');
  }
}

async function removeAvatar() {
  removing.value = true;
  try {
    await send('/api/account/avatar', undefined, 'DELETE');
    removing.value = false;
    avatarChanged(null);
  } catch (e: any) {
    removing.value = false;
    toast(e.message, 'bad');
  }
}

// Display name.
const displayName = ref('');
const nameError = ref('');
const savingName = ref(false);
const nameForm = ref<HTMLFormElement | null>(null);
const nameInput = ref<HTMLInputElement | null>(null);
async function saveName() {
  savingName.value = true;
  try {
    const r = await send('/api/account', { displayName: displayName.value }, 'PATCH');
    savingName.value = false;
    nameError.value = '';
    if (account.value.user) Object.assign(account.value.user, r.user);
    toast('Saved.', 'good');
  } catch (err: any) {
    savingName.value = false;
    const onField = err?.data?.field === 'displayName';
    nameError.value = onField ? err.message : '';
    if (!onField) toast(err?.message || String(err), 'bad');
    await nextTick();
    replay(onField ? nameInput.value : nameForm.value, 'c-nope');
    if (onField) nameInput.value?.focus();
  }
}

// GitHub: a repository for each game.
const githubOn = computed(() => Boolean(config.value?.accounts.github));
async function disconnectGithub() {
  await send('/api/account/github', undefined, 'DELETE').catch((e) => toast(e.message, 'bad'));
  if (account.value.user) account.value.user.github = null;
  toast('GitHub is disconnected. Reconnect it before posting devlogs or shipping. Your repositories stay on GitHub.');
}

// Hackatime.
const disconnectOpen = ref(false);
async function disconnect() {
  disconnectOpen.value = false;
  await send('/api/account/hackatime', undefined, 'DELETE').catch((e) => toast(e.message, 'bad'));
  if (account.value.user) account.value.user.hackatime = false;
  render();
}

// Where else you're signed in.
const others = computed(() => sessions.value.filter((x) => !x.current));
const othersText = computed(() => {
  const n = others.value.length;
  const editors = others.value.filter((x) => x.kind === 'editor').length;
  return `You’re also signed in ${n === 1 ? 'in one other place' : `in ${n} other places`}${editors ? `, including ${editors === 1 ? 'an editor' : `${editors} editors`}` : ''}.`;
});
async function signOutOthers() {
  const r = await send('/api/account/sessions/revoke-others').catch((e) => toast(e.message, 'bad'));
  if (r) {
    toast(`You’re now signed out in ${r.revoked} other place${r.revoked === 1 ? '' : 's'}.`, 'good');
    load();
  }
}

// Deleting the account.
const deleteOpen = ref(false);
const deleting = ref(false);
const confirmText = ref('');
const deleteErrors = reactive({ confirm: '', form: '' });
const confirmInput = ref<HTMLInputElement | null>(null);
const deleteFormError = ref<HTMLElement | null>(null);
function openDelete() {
  confirmText.value = '';
  deleteErrors.confirm = '';
  deleteErrors.form = '';
  deleteOpen.value = true;
}
async function deleteAccount() {
  if (deleting.value) return;
  deleting.value = true;
  try {
    await send('/api/account', { confirm: confirmText.value }, 'DELETE');
  } catch (err: any) {
    deleting.value = false;
    const onField = err?.data?.field === 'confirm';
    deleteErrors.confirm = onField ? err.message : '';
    deleteErrors.form = onField ? '' : err?.message || String(err);
    await nextTick();
    replay(onField ? confirmInput.value : deleteFormError.value, 'c-nope');
    if (onField) confirmInput.value?.focus();
    return;
  }
  deleting.value = false;
  deleteOpen.value = false;
  location.href = '/';
}
</script>

<template>
  <div class="wrap page">
    <div class="band">
      <div id="account-head" class="row between">
        <template v-if="loaded && user">
          <div>
            <h1>{{ user.displayName }}</h1>
            <p class="muted mt-8">@{{ user.username }} · <NuxtLink :to="`/u/${user.username}`">See your profile</NuxtLink></p>
          </div>
          <button type="button" class="c-btn small ghost" @click="signOut">Sign out</button>
        </template>
        <h1 v-else>Your account</h1>
      </div>
      <div id="account-flash" class="mt-16">
        <div v-if="flash" :class="['notice', flash.kind, 'c-in']"><b v-if="flash.title">{{ flash.title }}</b>{{ flash.text }}</div>
      </div>
    </div>
    <div id="account" class="acct-stack mt-24">
      <template v-if="loaded && user && ledger">
        <section id="coins" class="acct-coins c-in">
          <p><span class="coin" aria-hidden="true" /> <span class="n">{{ formatCount(shownCoins) }}</span> coin{{ ledger.coins === 1 ? '' : 's' }}. <NuxtLink to="/shop">Go to the shop</NuxtLink></p>
          <details v-if="entries.length" class="acct-more">
            <summary>History</summary>
            <div class="table-wrap">
              <table class="data">
                <tbody>
                  <tr v-for="(e, i) in entries" :key="i">
                    <td>{{ timeAgo(e.createdAt) }}</td>
                    <td>{{ REASONS[e.reason] || e.reason }}</td>
                    <td>{{ e.note || '' }}</td>
                    <td :class="e.delta > 0 ? 'delta-plus' : 'delta-minus'">{{ e.delta > 0 ? '+' : '' }}{{ e.delta }}</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </details>
        </section>

        <div v-if="user.hackatimeBanned" class="notice bad c-in">Hackatime has banned your account, so you can’t ship games or order from the shop here. If you think that’s a mistake, ask in #hackatime-help on the Hack Club Slack.</div>
        <section v-else-if="user.verification !== 'verified' || needsHackatime || (githubOn && !user.github)" class="acct-setup c-in">
          <h2>Finish setting up</h2>
          <ul>
            <li v-if="user.verification !== 'verified'">
              <p>{{ verificationText }}</p>
              <div class="row mt-8">
                <a v-if="user.verification !== 'ineligible'" class="c-btn small primary" href="https://auth.hackclub.com/" rel="noopener">Verify on Hack Club</a>
                <button type="button" :class="['c-btn', 'small', { busy: checking }]" :disabled="checking" @click="checkAgain"><span v-if="checking" class="spinner" aria-hidden="true" />Check again</button>
              </div>
            </li>
            <li v-if="needsHackatime">
              <p>Connect Hackatime to track your coding hours for ships.</p>
              <div class="row mt-8"><a class="c-btn small primary" href="/auth/hackatime?next=/account">Connect Hackatime</a></div>
            </li>
            <li v-if="githubOn && !user.github">
              <p>Connect GitHub to create repositories automatically.</p>
              <div class="row mt-8"><a class="c-btn small primary" href="/auth/github?next=/account">Connect GitHub</a></div>
            </li>
          </ul>
        </section>

        <section class="acct-section c-in">
          <div class="box-head">
            <h2>Your games</h2>
            <a v-if="games.length || localRows.length" :href="editorUrl">Open editor</a>
          </div>
          <p v-if="!games.length && !localRows.length" class="muted">You haven’t posted a game yet. Make one in the editor, then press Post devlog. <a :href="editorUrl">Open the editor</a></p>
          <div v-if="games.length" class="list">
            <div v-for="r in gameRows" :key="r.game.id" class="list-row managed">
              <NuxtLink class="list-row-main" :to="`/play/${r.game.id}`">
                <div>
                  <div class="title">{{ r.game.title }}</div>
                  <div class="meta">{{ r.meta }}</div>
                  <div v-if="r.feedback" class="meta">“{{ r.feedback }}”</div>
                  <div v-if="r.repoError" class="meta">{{ r.repoError }}</div>
                </div>
                <div class="row"><span v-for="([text, color], i) in r.chips" :key="i" :class="['c-chip', color]">{{ text }}</span></div>
              </NuxtLink>
              <div v-if="r.canDelete" class="list-row-actions">
                <button type="button" class="icon-action danger" title="Delete game" :aria-label="`Delete ${r.game.title}`" @click="manage?.openDeleteGame(r.game)"><Icon name="trash" :size="14" /></button>
              </div>
            </div>
          </div>
          <template v-if="localRows.length">
            <h3 class="mt-16">Saved in this browser</h3>
            <div class="list mt-8">
              <div v-for="r in localRows" :key="r.project.id" class="list-row managed">
                <a class="list-row-main" :href="r.href">
                  <div>
                    <div class="title">{{ r.project.name }}</div>
                    <div v-if="r.meta" class="meta">{{ r.meta }}</div>
                  </div>
                  <span class="c-chip">No devlogs yet</span>
                </a>
                <div class="list-row-actions">
                  <button type="button" class="icon-action" title="Rename project" :aria-label="`Rename ${r.project.name}`" @click="manage?.openRenameLocal(r.entry)"><Icon name="edit" :size="14" /></button>
                  <button type="button" class="icon-action danger" title="Delete from this browser" :aria-label="`Delete ${r.project.name}`" @click="manage?.openDeleteLocal(r.entry)"><Icon name="trash" :size="14" /></button>
                </div>
              </div>
            </div>
          </template>
        </section>

        <section v-if="orders.length" id="orders" class="acct-section c-in">
          <h2>Orders</h2>
          <div class="list">
            <div v-for="(o, i) in orders" :key="i" class="list-row">
              <div>
                <div class="title">{{ o.itemName }}</div>
                <div class="meta">{{ timeAgo(o.createdAt) }} · {{ o.price ? `${o.price} coins` : 'Free' }}{{ o.note ? ` · ${o.note}` : '' }}</div>
              </div>
              <span :class="['c-chip', orderChip(o.status)[1]]" :data-status="o.status">{{ orderChip(o.status)[0] }}</span>
            </div>
          </div>
        </section>

        <details class="acct-settings c-in">
          <summary>Settings</summary>
          <div class="acct-settings-body">
            <div class="avatar-edit">
              <Avatar :user="user" big />
              <div>
                <div class="row">
                  <button type="button" :class="['c-btn', 'small', { busy: picking }]" :disabled="picking" @click="fileEl?.click()"><span v-if="picking" class="spinner" aria-hidden="true" />{{ user.avatar ? 'Change avatar' : 'Upload avatar' }}</button>
                  <button v-if="user.avatar" type="button" :class="['c-btn', 'small', 'ghost', { busy: removing }]" :disabled="removing" @click="removeAvatar"><span v-if="removing" class="spinner" aria-hidden="true" />Remove</button>
                  <input ref="fileEl" type="file" accept="image/png,image/jpeg,image/gif,image/webp" hidden aria-label="Pick a picture for your avatar" @change="onFile">
                </div>
              </div>
            </div>

            <form ref="nameForm" class="row" novalidate @submit.prevent="saveName">
              <div class="field grow">
                <label for="dn">Display name</label>
                <input id="dn" ref="nameInput" v-model="displayName" class="c-input wide" name="displayName" maxlength="40">
                <span class="error" data-error-for="displayName">{{ nameError }}</span>
              </div>
              <button type="submit" :class="['c-btn', { busy: savingName }]" :disabled="savingName"><span v-if="savingName" class="spinner" aria-hidden="true" />Save</button>
            </form>
            <p>Email and shipping address: manage them on <a href="https://auth.hackclub.com/" rel="noopener">auth.hackclub.com</a></p>

            <div v-if="user.hackatime" class="row between">
              <p>Hackatime: connected</p>
              <button type="button" class="c-btn small ghost" @click="disconnectOpen = true">Disconnect</button>
            </div>

            <div v-if="user.github" class="row between">
              <p>GitHub: <a :href="`https://github.com/${user.github}`" rel="noopener">@{{ user.github }}</a></p>
              <button type="button" class="c-btn small ghost" @click="disconnectGithub">Disconnect</button>
            </div>

            <div v-if="others.length" class="row between">
              <p>{{ othersText }}</p>
              <button type="button" class="c-btn small ghost" @click="signOutOthers">Sign out everywhere else</button>
            </div>

            <div class="row"><button type="button" class="c-btn small danger" @click="openDelete">Delete my account</button></div>
          </div>
        </details>
      </template>
    </div>

    <AppDialog v-model:open="disconnectOpen" title="Disconnect Hackatime?">
      <p>Your hours won’t count for your games until you connect it again. Nothing on Hackatime gets deleted.</p>
      <template #foot>
        <button type="button" class="c-btn ghost" @click="disconnectOpen = false">Keep it</button>
        <button type="button" class="c-btn danger" @click="disconnect">Disconnect</button>
      </template>
    </AppDialog>

    <AppDialog v-model:open="deleteOpen" title="Delete your account?" @submit="deleteAccount">
      <p>Your games, devlogs, comments, coins and ship history will be deleted for good. Games with approved ships stay in the YSWS records that Hack Club keeps. Type your username to confirm.</p>
      <input ref="confirmInput" v-model="confirmText" class="c-input wide" name="confirm" autocomplete="off" :placeholder="user?.username">
      <span class="error" data-error-for="confirm">{{ deleteErrors.confirm }}</span>
      <p ref="deleteFormError" class="error" data-error-for="form">{{ deleteErrors.form }}</p>
      <template #foot>
        <button type="button" class="c-btn ghost" @click="deleteOpen = false">Keep it</button>
        <button type="submit" :class="['c-btn', 'danger', { busy: deleting }]" :disabled="deleting"><span v-if="deleting" class="spinner" aria-hidden="true" />Delete everything</button>
      </template>
    </AppDialog>

    <ProjectManageDialogs
      ref="manage"
      @renamed-local="onRenamedLocal"
      @deleted-local="onDeletedLocal"
      @deleted-game="onDeletedGame"
    />
  </div>
</template>
