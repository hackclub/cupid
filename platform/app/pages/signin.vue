<script setup lang="ts">
// Sign in: one button, off to Hack Club (and back to ?next=).
const DESCRIPTION = 'Make a game in your browser, ship it, and get real things for the hours that you put in. Cupid is a Hack Club program for teenagers.';
useSeoMeta({ title: 'Sign in', description: DESCRIPTION, ogTitle: 'Sign in', ogDescription: DESCRIPTION, robots: 'noindex' });

const route = useRoute();
const next = nextPath('/');
const signInHref = `/auth/hackclub?next=${encodeURIComponent(next)}`;
const error = String([route.query.error].flat()[0] || '');

const { ready } = useAccount();
onMounted(async () => {
  const { user } = await ready();
  if (user && !error) location.replace(next);
});
</script>

<template>
  <div class="wrap page center-page">
    <div class="auth-card c-in">
      <div class="auth-top" />
      <h1>Sign in</h1>
      <p class="lead">You sign in to Cupid with your Hack Club account. If you don't have one yet, you can make one when you sign in. Hack Club also checks that you are a teenager (13 to 18).</p>
      <div id="signin-error" :class="['notice', 'bad', 'mt-16', { 'c-nope': error }]" :hidden="!error">{{ error }}</div>
      <a id="hc-signin" class="c-btn primary big cta" :href="signInHref">Sign in with Hack Club</a>
      <p class="fine mt-16">This site keeps your username and your Hack Club ID. Hack Club keeps your name, email and address. We get them from Hack Club only when we need to send you something or to record a ship.</p>
    </div>
  </div>
</template>
