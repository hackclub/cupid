<script setup lang="ts">
// Where the editor's sign-in window ends up (/signin?next=/signed-in): the
// editor shares the site's sign-in, so there's nothing left to do here but
// tell it and close. The editor also notices by itself (app/editor/account.js).
definePageMeta({ layout: 'popup' });
useHead({ title: 'Signed in', meta: [{ name: 'robots', content: 'noindex' }] });

const { account, ready } = useAccount();
onMounted(async () => {
  const { user } = await ready();
  if (!user) return;
  try { new BroadcastChannel('cupid-account').postMessage({ changed: Date.now() }); } catch { /* no channel */ }
  setTimeout(() => window.close(), 600);
});
</script>

<template>
  <div class="auth-card c-in">
    <div class="auth-top" />
    <template v-if="!account.loaded">
      <p class="lead">Loading…</p>
    </template>
    <template v-else-if="account.user">
      <h1>You're signed in</h1>
      <p class="lead">Go back to the editor. You can close this window.</p>
    </template>
    <template v-else>
      <h1>You aren't signed in</h1>
      <p class="lead">Close this window and press Sign in in the editor again.</p>
    </template>
  </div>
</template>
