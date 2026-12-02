<script setup lang="ts">
// The banner (logo, coins and account) and the tab bar. The account shows
// once the browser knows who's signed in; until then a placeholder holds
// its place. Coins count up from what this browser last saw.
const { account } = useAccount();
const editorUrl = useEditorUrl();
const signInUrl = useSignInUrl();
const user = computed(() => account.value.user);
// The Guides and Docs tabs stay lit on their pages.
const route = useRoute();
const inGuides = computed(() => route.path === '/guides' || route.path.startsWith('/guides/'));
const inDocs = computed(() => route.path === '/docs' || route.path.startsWith('/docs/'));

const COINS_KEY = 'cupid.coins-seen';
const shown = ref(0);
const bumping = ref(false);
const chip = ref<{ $el: HTMLElement } | null>(null);

watch(() => user.value?.coins, (n) => {
  if (n == null || !import.meta.client) return;
  let seen: number | null = null;
  try { seen = Number(localStorage.getItem(COINS_KEY) ?? NaN); } catch { /* none */ }
  const from = Number.isFinite(seen) ? seen! : n;
  countTo(from, n, (v) => { shown.value = v; });
  if (from !== n) {
    bumping.value = false;
    requestAnimationFrame(() => { bumping.value = true; });
    if (n > from) nextTick(() => burst(chip.value?.$el, 8));
  }
  try { localStorage.setItem(COINS_KEY, String(n)); } catch { /* fine */ }
}, { immediate: true });
</script>

<template>
  <a class="skip" href="#main">Skip to the content</a>
  <header class="topbar">
    <div class="banner">
      <SiteLogo />
      <div id="topbar-account" class="topbar-right">
        <span v-if="!account.loaded" class="account-slot" aria-hidden="true" />
        <template v-else-if="user">
          <NuxtLink id="coins-chip" ref="chip" :class="['coins-chip', { bump: bumping }]" to="/account#coins" title="Your coins">
            <span class="coin" aria-hidden="true" /><span class="n">{{ formatCount(shown) }}</span><span class="sr-only">coins</span>
          </NuxtLink>
          <NuxtLink class="account-link" to="/account" :title="`Signed in as @${user.username}`">
            <Avatar :user="user" /><span>{{ user.displayName }}</span>
          </NuxtLink>
        </template>
        <NuxtLink v-else class="c-btn small ink" :to="signInUrl">Sign in</NuxtLink>
      </div>
    </div>
    <nav class="nav" aria-label="Site">
      <NuxtLink to="/">Home</NuxtLink>
      <NuxtLink v-if="user" to="/games">Games</NuxtLink>
      <a :href="editorUrl">Make a game</a>
      <NuxtLink to="/guides" :aria-current="inGuides ? 'page' : undefined">Guides</NuxtLink>
      <NuxtLink to="/docs" :aria-current="inDocs ? 'page' : undefined">Docs</NuxtLink>
      <NuxtLink to="/shop">Shop</NuxtLink>
      <NuxtLink v-if="hasRole(user, 'reviewer')" to="/review">Review</NuxtLink>
      <NuxtLink v-if="hasRole(user, 'admin')" to="/admin">Admin</NuxtLink>
    </nav>
  </header>
</template>
