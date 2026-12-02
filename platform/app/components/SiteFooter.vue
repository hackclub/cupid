<script setup lang="ts">
const { account } = useAccount();
const editorUrl = useEditorUrl();
</script>

<template>
  <footer class="footer">
    <nav class="footer-links" aria-label="More">
      <NuxtLink to="/">Home</NuxtLink>
      <NuxtLink v-if="account.user" to="/games">Games</NuxtLink>
      <a :href="editorUrl">Make a game</a>
      <NuxtLink to="/guides">Guides</NuxtLink>
      <NuxtLink to="/docs/cupid">cupid.lua docs</NuxtLink>
      <NuxtLink to="/shop">Shop</NuxtLink>
      <NuxtLink to="/devlogs">Devlogs</NuxtLink>
      <NuxtLink to="/#faq">FAQ</NuxtLink>
      <a href="https://hackatime.hackclub.com/">Hackatime</a>
    </nav>
    <p class="footer-about">Cupid is a <a href="https://hackclub.com/">Hack Club</a> You Ship, We Ship program. You make games with LÖVE, and the games run in your browser.</p>
    <nav class="footer-links footer-hq" aria-label="Hack Club">
      <a href="https://hackclub.com/">Hack Club</a>
      <a href="https://hackclub.com/privacy-and-terms">Terms &amp; Privacy Policy</a>
      <a href="https://forms.hackclub.com/bounty">Fulfillment bounty</a>
      <a href="https://security.hackclub.com/">Security</a>
    </nav>
  </footer>
</template>
