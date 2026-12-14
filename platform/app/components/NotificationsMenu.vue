<script setup lang="ts">
// The envelope in the banner: how many notifications are new, and a list of
// the latest ones that opens under it (src/notifications.js). Opening the
// list reads them all, as on Stardance; the rows that were new stay lit
// until it closes. The count is asked for again every two minutes while
// the page is in view, and when it comes back into view; when it grows,
// the account is asked again too, so the coins in the banner keep up (and
// when opening the list finds new ones).
interface Note {
  id: string;
  type: 'ship-approved' | 'ship-returned' | 'ship-rejected' | 'comment' | 'like' | 'order-sent' | 'order-refused' | 'coins' | 'review-paid' | 'review-declined';
  unread: boolean;
  createdAt: number;
  link: string | null;
  title: string | null;
  actor: { username: string; displayName: string; avatar: string | null } | null;
  count: number;
  coins: number | null;
  delta: number | null;
  refund: number | null;
  item: string | null;
  grant: boolean;
  highQuality: number | null;
  returned: boolean;
  text: string | null;
}

const { account, refresh } = useAccount();
const route = useRoute();
const unread = computed(() => account.value.user?.notifications ?? 0);

const open = ref(false);
const state = ref<'loading' | 'ready' | 'error'>('loading');
const items = ref<Note[]>([]);
const root = ref<HTMLElement | null>(null);
const button = ref<HTMLButtonElement | null>(null);

function setUnread(n: number) {
  if (account.value.user) account.value.user.notifications = n;
}

// Only the latest load counts, if the list is opened twice quickly. The
// rows from last time stay up while it loads again.
let loads = 0;
async function load() {
  const mine = ++loads;
  if (state.value !== 'ready') state.value = 'loading';
  let data: { notifications: Note[]; unread: number };
  try {
    data = await api('/api/account/notifications');
  } catch {
    if (mine === loads) state.value = 'error';
    return;
  }
  if (mine !== loads) return;
  items.value = data.notifications;
  state.value = 'ready';
  if (data.unread > 0) {
    try {
      await send('/api/account/notifications/read');
      setUnread(0);
    } catch { /* they stay new, and show as new next time */ }
    // New ones may have brought coins.
    refresh().catch(() => {});
  }
}

function toggle() {
  open.value = !open.value;
  if (open.value) load();
}

function close({ focus = false } = {}) {
  if (!open.value) return;
  open.value = false;
  if (focus) button.value?.focus();
}

function onPointer(e: PointerEvent) {
  if (open.value && root.value && !root.value.contains(e.target as Node)) close();
}
function onKey(e: KeyboardEvent) {
  if (e.key === 'Escape' && open.value) close({ focus: true });
}
// Tabbing past the last row closes it too.
function onFocus(e: FocusEvent) {
  if (open.value && root.value && !root.value.contains(e.target as Node)) close();
}

let timer: ReturnType<typeof setInterval> | null = null;
async function poll() {
  if (document.visibilityState !== 'visible' || open.value || !account.value.user) return;
  try {
    const { unread: n } = await api<{ unread: number }>('/api/account/notifications/unread');
    if (n > unread.value) await refresh();
    else setUnread(n);
  } catch { /* try again next time */ }
}
function onVisible() {
  if (document.visibilityState === 'visible') poll();
}

onMounted(() => {
  document.addEventListener('pointerdown', onPointer);
  document.addEventListener('keydown', onKey);
  document.addEventListener('focusin', onFocus);
  document.addEventListener('visibilitychange', onVisible);
  timer = setInterval(poll, 120_000);
});
onBeforeUnmount(() => {
  document.removeEventListener('pointerdown', onPointer);
  document.removeEventListener('keydown', onKey);
  document.removeEventListener('focusin', onFocus);
  document.removeEventListener('visibilitychange', onVisible);
  if (timer) clearInterval(timer);
});
watch(() => route.fullPath, () => close());

const linkTag = resolveComponent('NuxtLink');
const others = (n: Note) => n.count - 1;
const plural = (n: number, one: string, many: string) => `${formatCount(n)} ${n === 1 ? one : many}`;
</script>

<template>
  <div ref="root" class="notes">
    <button
      ref="button"
      type="button"
      :class="['notes-chip', { lit: open }]"
      :aria-expanded="open"
      aria-controls="notes-menu"
      :title="unread ? `Notifications (${unread} new)` : 'Notifications'"
      @click="toggle"
    >
      <!-- A letter with a heart seal, pixel art at 2x like the coin next to it. -->
      <svg class="notes-icon" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 12" width="32" height="24" shape-rendering="crispEdges" aria-hidden="true">
        <path fill="#160a2e" d="M1 0h14v1h-14zM0 1h1v10h-1zM15 1h1v10h-1zM1 11h14v1h-14z" />
        <path fill="#ffffff" d="M1 1h14v9h-14z" />
        <path fill="#ffcde1" d="M1 10h14v1h-14z" />
        <path fill="#ff8fbd" d="M1 1h1v1h-1zM2 2h1v1h-1zM3 3h1v1h-1zM4 4h1v1h-1zM14 1h1v1h-1zM13 2h1v1h-1zM12 3h1v1h-1zM11 4h1v1h-1z" />
        <path fill="#ec3750" d="M6 4h1v1h-1zM9 4h1v1h-1zM5 5h6v1h-6zM5 6h6v1h-6zM6 7h4v1h-4zM7 8h2v1h-2z" />
        <path fill="#ffcde1" d="M6 5h1v1h-1z" />
      </svg>
      <span v-if="unread" class="notes-count" aria-hidden="true">{{ unread > 99 ? '99+' : unread }}</span>
      <span class="sr-only">Notifications{{ unread ? `, ${unread} new` : '' }}</span>
    </button>

    <section v-if="open" id="notes-menu" class="notes-menu" aria-label="Notifications">
      <h2 class="notes-head">Notifications</h2>
      <p v-if="state === 'loading'" class="notes-msg">Loading…</p>
      <p v-else-if="state === 'error'" class="notes-msg">
        Couldn’t load notifications.
        <button type="button" class="c-btn small" @click="load">Try again</button>
      </p>
      <p v-else-if="!items.length" class="notes-empty">
        No news yet, check back later!
      </p>
      <ul v-else class="notes-list">
        <li v-for="n in items" :key="n.id" :class="['note', { unread: n.unread }]">
          <component :is="n.link ? linkTag : 'div'" :to="n.link || undefined" class="note-link" @click="n.link && close()">
            <Avatar v-if="n.actor" :user="n.actor" />
            <span v-else :class="['note-icon', n.type === 'ship-approved' || n.type === 'coins' || n.type === 'review-paid' || n.refund ? 'is-coin' : 'is-letter']" aria-hidden="true" />
            <span class="note-body">
              <span class="note-line">
                <template v-if="n.type === 'ship-approved'">
                  A reviewer approved <b>{{ n.title }}</b>.<template v-if="n.coins"> You got {{ plural(n.coins, 'coin', 'coins') }}.</template>
                </template>
                <template v-else-if="n.type === 'ship-returned'">
                  A reviewer sent <b>{{ n.title }}</b> back. Here’s what to change:
                </template>
                <template v-else-if="n.type === 'ship-rejected'">
                  An admin rejected <b>{{ n.title }}</b>, so you can’t ship it again. Here’s why:
                </template>
                <template v-else-if="n.type === 'comment'">
                  <b>{{ n.actor?.displayName || 'Someone' }}</b> commented on <b>{{ n.title }}</b>:
                </template>
                <template v-else-if="n.type === 'like'">
                  <template v-if="n.actor"><b>{{ n.actor.displayName }}</b><template v-if="others(n) > 0"> and {{ plural(others(n), 'other person', 'others') }}</template></template>
                  <template v-else>{{ plural(n.count, 'person', 'people') }}</template>
                  liked <b>{{ n.title }}</b>.
                </template>
                <template v-else-if="n.type === 'order-sent' && n.grant">
                  Your <b>{{ n.item }}</b> grant was sent. Check your email for your HCB card.
                </template>
                <template v-else-if="n.type === 'order-sent'">
                  Your order of <b>{{ n.item }}</b> is on its way.
                </template>
                <template v-else-if="n.type === 'order-refused'">
                  Your order of <b>{{ n.item }}</b> couldn’t be sent<template v-if="n.refund">, so you got your {{ plural(n.refund, 'coin', 'coins') }} back</template>.
                </template>
                <template v-else-if="n.type === 'review-paid' && n.count > 1">
                  An admin accepted {{ formatCount(n.count) }} of your reviews<template v-if="n.highQuality"> ({{ formatCount(n.highQuality) }} high quality)</template>. You got {{ plural(n.coins ?? 0, 'coin', 'coins') }}.
                </template>
                <template v-else-if="n.type === 'review-paid'">
                  An admin accepted your review of <b>{{ n.title }}</b><template v-if="n.highQuality"> as high quality</template>. You got {{ plural(n.coins ?? 0, 'coin', 'coins') }}.
                </template>
                <template v-else-if="n.type === 'review-declined' && n.returned">
                  An admin put <b>{{ n.title }}</b> back in the queue for another reviewer:
                </template>
                <template v-else-if="n.type === 'review-declined'">
                  An admin didn’t accept your review of <b>{{ n.title }}</b>:
                </template>
                <template v-else-if="n.type === 'coins'">
                  <template v-if="(n.delta ?? 0) > 0">An admin gave you {{ plural(n.delta ?? 0, 'coin', 'coins') }}.</template>
                  <template v-else>An admin removed {{ plural(-(n.delta ?? 0), 'coin', 'coins') }}.</template>
                </template>
              </span>
              <q v-if="n.text" class="note-quote">{{ n.text }}</q>
              <time class="note-time" :datetime="new Date(n.createdAt).toISOString()">{{ timeAgo(n.createdAt) }}</time>
            </span>
          </component>
        </li>
      </ul>
    </section>
  </div>
</template>
