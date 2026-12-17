<script setup lang="ts">
// The banner (logo, coins and account) and the tab bar. The account shows
// once the browser knows who's signed in; until then a placeholder holds
// its place. Coins count up from what this browser last saw.
const { account } = useAccount();
const editorUrl = useEditorUrl();
const { data: config } = useSiteConfig();
const signInUrl = useSignInUrl();
const user = computed(() => account.value.user);
// The tab of the section the page belongs to is lit. Pages outside the tabs
// (your account, signing in) light none. Games covers a game's pages,
// profiles and devlogs, but its tab only shows once you sign in and an
// admin has opened the gallery (admins see it before, to check it).
const route = useRoute();
const SECTIONS: [RegExp, string][] = [
  [/^\/(games|play|u|devlogs)(\/|$)/, 'games'],
  [/^\/guides(\/|$)/, 'guides'],
  [/^\/docs(\/|$)/, 'docs'],
  [/^\/shop(\/|$)/, 'shop'],
  [/^\/review(\/|$)/, 'review'],
  [/^\/admin(\/|$)/, 'admin'],
];
const tab = computed(() => {
  if (route.path === '/') return 'home';
  const found = SECTIONS.find(([re]) => re.test(route.path))?.[1];
  if (found === 'games' && account.value.loaded && !user.value) return null;
  return found || null;
});
const current = (name: string) => (tab.value === name ? 'page' : undefined);

const COINS_KEY = 'cupid.coins-seen';
const shown = ref<number>(user.value?.coins ?? 0);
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
          <NotificationsMenu />
          <NuxtLink v-if="route.path !== '/shop'" id="coins-chip" ref="chip" :class="['coins-chip', { bump: bumping }]" to="/account#coins" title="Your coins">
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
      <NuxtLink to="/" :aria-current="current('home')">Home</NuxtLink>
      <NuxtLink v-if="user && (config?.gallery.open || hasRole(user, 'admin'))" to="/games" :aria-current="current('games')">Games</NuxtLink>
      <a :href="editorUrl">Editor</a>
      <NuxtLink to="/shop" :aria-current="current('shop')">Shop</NuxtLink>
      <NuxtLink to="/guides" :aria-current="current('guides')">Guides</NuxtLink>
      <NuxtLink to="/docs/cupid" :aria-current="current('docs')">Docs</NuxtLink>
      <NuxtLink v-if="hasRole(user, 'reviewer')" to="/review" :aria-current="current('review')">Review</NuxtLink>
      <NuxtLink v-if="hasRole(user, 'admin')" to="/admin" :aria-current="current('admin')">Admin</NuxtLink>
    </nav>
  </header>
</template>
