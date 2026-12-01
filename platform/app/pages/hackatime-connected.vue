<script setup lang="ts">
// Where the editor's "Connect Hackatime" window ends up
// (/auth/hackatime?next=/hackatime-connected): the editor is checking in the
// background, so this only says what happened.
definePageMeta({ layout: 'popup' });
useHead({
  title: 'Hackatime',
  meta: [
    { name: 'description', content: DESCRIPTION },
    { property: 'og:title', content: 'Hackatime' },
    { property: 'og:description', content: DESCRIPTION },
    { name: 'robots', content: 'noindex' },
  ],
});

const route = useRoute();
const raw = route.query.error;
const error = String((Array.isArray(raw) ? raw[0] : raw) ?? '');
const title = ref<HTMLElement | null>(null);

const closeWindow = () => window.close();

let timer: ReturnType<typeof setTimeout> | undefined;
onMounted(() => {
  if (!error) timer = setTimeout(() => burst(title.value, 12), 200);
});
onBeforeUnmount(() => clearTimeout(timer));
</script>

<script lang="ts">
const DESCRIPTION = 'Make a game in your browser, ship it, and get real things for the hours that you put in. Cupid is a Hack Club program for teenagers.';
</script>

<template>
  <div id="panel" class="auth-card c-in" aria-busy="false">
    <div class="auth-top blue" />
    <template v-if="error">
      <h1>Connecting Hackatime didn't work</h1>
      <p class="lead">{{ error }}</p>
      <p class="fine mt-16">Close this window and choose Connect Hackatime in the editor to try again.</p>
    </template>
    <template v-else>
      <h1 ref="title">Hackatime is connected</h1>
      <p class="lead">You can close this window and go back to the editor. The editor gets your Hackatime key automatically.</p>
      <p class="fine mt-16">You can disconnect it any time on your account page.</p>
    </template>
    <button type="button" class="c-btn primary mt-16" @click="closeWindow">Close this window</button>
  </div>
</template>
