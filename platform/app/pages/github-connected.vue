<script setup lang="ts">
// Where the editor's "Connect GitHub" window ends up
// (/auth/github?next=/github-connected): tells open editor/site tabs and closes.
definePageMeta({ layout: 'popup' });
useHead({
  title: 'GitHub',
  meta: [
    { name: 'description', content: DESCRIPTION },
    { property: 'og:title', content: 'GitHub' },
    { property: 'og:description', content: DESCRIPTION },
    { name: 'robots', content: 'noindex' },
  ],
});

const route = useRoute();
const raw = route.query.error;
const error = String((Array.isArray(raw) ? raw[0] : raw) ?? '');
const title = ref<HTMLElement | null>(null);

const closeWindow = () => window.close();

let burstTimer: ReturnType<typeof setTimeout> | undefined;
let closeTimer: ReturnType<typeof setTimeout> | undefined;
onMounted(() => {
  if (!error) {
    try { new BroadcastChannel('cupid-account').postMessage({ changed: Date.now() }); } catch { /* no channel */ }
    burstTimer = setTimeout(() => burst(title.value, 12), 180);
    closeTimer = setTimeout(() => window.close(), 700);
  }
});
onBeforeUnmount(() => {
  clearTimeout(burstTimer);
  clearTimeout(closeTimer);
});
</script>

<script lang="ts">
const DESCRIPTION = 'Make a game in your browser, ship it, and get real things for the hours that you put in. Cupid is a Hack Club program for teenagers.';
</script>

<template>
  <div id="panel" class="auth-card c-in" aria-busy="false">
    <div class="auth-top" />
    <template v-if="error">
      <h1>Connecting GitHub didn't work</h1>
      <p class="lead">{{ error }}</p>
      <p class="fine mt-16">Close this window and press Connect GitHub in the editor to try again.</p>
    </template>
    <template v-else>
      <h1 ref="title">GitHub is connected</h1>
      <p class="lead">Cupid will create and update repositories for your games automatically. You can close this window and go back to the editor.</p>
      <p class="fine mt-16">You can manage your GitHub connection any time on your account page.</p>
    </template>
    <button type="button" class="c-btn primary mt-16" @click="closeWindow">Close this window</button>
  </div>
</template>
