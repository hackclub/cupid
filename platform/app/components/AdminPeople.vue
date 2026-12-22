<script setup lang="ts">
// Admin, People: search, roles, bans, coins, avatars and emails. initial is
// the first list (everyone), which the page loaded.
const props = defineProps<{ initial: any[] }>();

const ROLES = ['user', 'reviewer', 'admin'];
const users = ref<any[]>(props.initial);
const q = ref('');
const role = ref('');

let seq = 0;
async function load() {
  const mine = ++seq;
  const p = new URLSearchParams({ q: q.value.trim(), role: role.value });
  try {
    const { users: list } = await api(`/api/admin/users?${p}`);
    if (mine === seq) users.value = list;
  } catch (e: any) {
    toast(e.message, 'bad');
  }
}
let timer: ReturnType<typeof setTimeout> | undefined;
watch(q, () => { clearTimeout(timer); timer = setTimeout(load, 250); });
watch(role, load);
onBeforeUnmount(() => clearTimeout(timer));

const who = (u: any) => encodeURIComponent(u.username);
const verificationColor = (u: any) => (u.verification === 'verified' ? 'green' : u.verification === 'ineligible' ? 'bad' : 'yellow');

async function setRole(u: any, e: Event) {
  const sel = e.target as HTMLSelectElement;
  try {
    await send(`/api/admin/users/${who(u)}/role`, { role: sel.value });
    toast(`@${u.username} now has the ${sel.value} role.`, 'good');
  } catch (err: any) {
    toast(err.message, 'bad');
    sel.value = u.role;
  }
}

// Emails: asked for one at a time, since Cupid keeps none and gets each one
// from Hack Club (src/admin.js). Shown until the admin leaves the page.
const emails = reactive<Record<string, { loading?: boolean; email?: string; error?: string }>>({});
async function showEmail(u: any) {
  if (emails[u.username]?.loading) return;
  emails[u.username] = { loading: true };
  try {
    const { email } = await api(`/api/admin/users/${who(u)}/email`);
    emails[u.username] = { email };
  } catch (e: any) {
    emails[u.username] = { error: e.message };
  }
}

// The dialogs: ban, change coins, remove the avatar. One user at a time.
const target = ref<any>(null);
const banOpen = ref(false);
const coinsOpen = ref(false);
const avatarOpen = ref(false);
const ban = reactive({ reason: '', addresses: false });
const coins = reactive<{ delta: any; note: string }>({ delta: '', note: '' });
const errors = reactive<Record<string, string>>({ delta: '', note: '', form: '' });
const submitting = ref(false);
const banError = ref<HTMLElement | null>(null);
const coinsError = ref<HTMLElement | null>(null);

function clearErrors() {
  for (const k in errors) errors[k] = '';
}

/** Shows an API error next to its field, or in the form's error line, and wiggles it. */
async function showError(formError: HTMLElement | null, err: any) {
  clearErrors();
  const field = err?.data?.field;
  errors[field && field in errors && field !== 'form' ? field : 'form'] = err?.message || String(err);
  await nextTick();
  const form = formError?.closest('form');
  const input = field ? (form?.elements.namedItem(field) as HTMLElement | null) : null;
  replay(input || formError || form, 'c-nope');
  input?.focus();
}

async function banOrUnban(u: any) {
  if (u.status === 'banned') {
    await send(`/api/admin/users/${who(u)}/unban`).catch((e) => toast(e.message, 'bad'));
    return load();
  }
  target.value = u;
  Object.assign(ban, { reason: '', addresses: false });
  clearErrors();
  banOpen.value = true;
}

async function submitBan() {
  if (submitting.value) return;
  submitting.value = true;
  try {
    await send(`/api/admin/users/${who(target.value)}/ban`, { reason: ban.reason, addresses: ban.addresses });
    banOpen.value = false;
    load();
  } catch (err) {
    showError(banError.value, err);
  } finally {
    submitting.value = false;
  }
}

function changeCoins(u: any) {
  target.value = u;
  Object.assign(coins, { delta: '', note: '' });
  clearErrors();
  coinsOpen.value = true;
}

async function submitCoins() {
  if (submitting.value) return;
  submitting.value = true;
  try {
    await send(`/api/admin/users/${who(target.value)}/coins`, { delta: Number(coins.delta), note: coins.note });
    coinsOpen.value = false;
    load();
  } catch (err) {
    showError(coinsError.value, err);
  } finally {
    submitting.value = false;
  }
}

function askRemoveAvatar(u: any) {
  target.value = u;
  avatarOpen.value = true;
}

async function removeAvatar() {
  avatarOpen.value = false;
  await send(`/api/admin/users/${who(target.value)}/avatar`, undefined, 'DELETE').catch((e) => toast(e.message, 'bad'));
  load();
}
</script>

<template>
  <div class="toolbar">
    <div class="search"><input v-model="q" class="c-input" type="search" placeholder="Username, name or Slack id" aria-label="Search people"></div>
    <select v-model="role" class="c-input" aria-label="Role"><option value="">Everyone</option><option value="reviewer">Reviewers</option><option value="admin">Admins</option></select>
  </div>
  <div>
    <div class="table-wrap">
      <table class="data">
        <thead><tr><th>Who</th><th>Role</th><th>Hack Club</th><th>Coins</th><th>Status</th><th /></tr></thead>
        <tbody>
          <tr v-for="u in users" :key="u.username">
            <td>
              <div class="row">
                <Avatar :user="u" />
                <div>
                  <NuxtLink :to="`/u/${u.username}`"><b>{{ u.displayName }}</b></NuxtLink>
                  <div class="fine">@{{ u.username }}{{ u.slackId ? ` · ${u.slackId}` : '' }} · {{ timeAgo(u.createdAt) }}</div>
                  <div v-if="emails[u.username]?.email" class="row person-email"><span class="mono">{{ emails[u.username]!.email }}</span><CopyButton :text="emails[u.username]!.email!" /></div>
                  <div v-else-if="emails[u.username]?.error" class="fine person-email" role="status">{{ emails[u.username]!.error }}</div>
                </div>
              </div>
            </td>
            <td>
              <select class="c-input" :aria-label="`Role of ${u.username}`" @change="setRole(u, $event)">
                <option v-for="r in ROLES" :key="r" :value="r" :selected="r === u.role">{{ r }}</option>
              </select>
            </td>
            <td><span :class="['c-chip', verificationColor(u)]">{{ u.verification }}</span></td>
            <td class="mono"><CoinAmount :n="u.coins" /></td>
            <td>
              <span v-if="u.status === 'banned'" class="c-chip bad">Banned</span><span v-else class="c-chip green">Active</span>
              <span v-if="u.hackatimeTrust === 'red'" class="c-chip bad">Hackatime ban</span><span v-else-if="u.hackatimeTrust === 'yellow'" class="c-chip yellow">Hackatime: yellow</span>
            </td>
            <td>
              <div class="row">
                <button v-if="!emails[u.username]?.email" type="button" :class="['c-btn', 'small', { busy: emails[u.username]?.loading }]" :disabled="emails[u.username]?.loading" @click="showEmail(u)"><span v-if="emails[u.username]?.loading" class="spinner" aria-hidden="true" />Show email</button>
                <button type="button" class="c-btn small" @click="changeCoins(u)">Coins ±</button>
                <button v-if="u.avatar" type="button" class="c-btn small" @click="askRemoveAvatar(u)">Remove avatar</button>
                <button type="button" :class="['c-btn', 'small', u.status === 'banned' ? '' : 'danger']" @click="banOrUnban(u)">{{ u.status === 'banned' ? 'Unban' : 'Ban' }}</button>
              </div>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  </div>

  <AppDialog v-model:open="banOpen" :title="target ? `Ban @${target.username}?` : ''" @submit="submitBan">
    <p>They will be signed out everywhere, their games will be hidden, and their waiting ships will be rejected.</p>
    <input v-model="ban.reason" class="c-input wide" name="reason" placeholder="Reason (this goes in the log)">
    <label class="check"><input v-model="ban.addresses" type="checkbox" name="addresses">Also ban the networks that they used in the last 30 days</label>
    <p ref="banError" class="error" data-error-for="form">{{ errors.form }}</p>
    <template #foot>
      <button type="button" class="c-btn ghost" @click="banOpen = false">Cancel</button>
      <button type="submit" :class="['c-btn', 'danger', { busy: submitting }]" :disabled="submitting"><span v-if="submitting" class="spinner" aria-hidden="true" />Ban</button>
    </template>
  </AppDialog>

  <AppDialog v-model:open="coinsOpen" :title="target ? `Change @${target.username}'s coins` : ''" @submit="submitCoins">
    <p class="muted">They have {{ target?.coins }} coins. They will see the reason in their history.</p>
    <input v-model="coins.delta" class="c-input wide" name="delta" type="number" step="1" placeholder="e.g. 25 or -10">
    <span class="error" data-error-for="delta">{{ errors.delta }}</span>
    <input v-model="coins.note" class="c-input wide" name="note" placeholder="Reason">
    <span class="error" data-error-for="note">{{ errors.note }}</span>
    <p ref="coinsError" class="error" data-error-for="form">{{ errors.form }}</p>
    <template #foot>
      <button type="button" class="c-btn ghost" @click="coinsOpen = false">Cancel</button>
      <button type="submit" :class="['c-btn', 'primary', { busy: submitting }]" :disabled="submitting"><span v-if="submitting" class="spinner" aria-hidden="true" />Change</button>
    </template>
  </AppDialog>

  <AppDialog v-model:open="avatarOpen" :title="target ? `Remove @${target.username}'s avatar?` : ''">
    <p>They will get the letter avatar back. They can upload a new picture.</p>
    <template #foot>
      <button type="button" class="c-btn ghost" @click="avatarOpen = false">Cancel</button>
      <button type="button" class="c-btn danger" @click="removeAvatar">Remove it</button>
    </template>
  </AppDialog>
</template>
