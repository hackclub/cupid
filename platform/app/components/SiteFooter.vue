<script setup lang="ts">
const { account } = useAccount();
const { data: config } = useSiteConfig();
</script>

<template>
  <footer class="footer">
    <nav class="footer-links" aria-label="Footer">
      <NuxtLink v-if="account.user && config?.gallery.open" to="/devlogs">Devlogs</NuxtLink>
      <NuxtLink to="/#faq">FAQ</NuxtLink>
      <a href="https://hackatime.hackclub.com/">Hackatime</a>
      <a href="https://hackclub.com/privacy-and-terms">Terms &amp; Privacy Policy</a>
      <a href="https://forms.hackclub.com/bounty">Fulfillment bounty</a>
      <a href="https://security.hackclub.com/">Security</a>
    </nav>
    <p class="footer-about">Cupid is a <a href="https://hackclub.com/">Hack Club</a> You Ship, We Ship program.</p>
  </footer>
</template>
