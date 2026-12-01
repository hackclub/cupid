<script setup lang="ts">
// The site's skin (the editor has its own).
import '~/assets/css/site.css';
</script>

<template>
  <SiteHeader />
  <main id="main"><slot /></main>
  <SiteFooter />
</template>
