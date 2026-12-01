<script setup lang="ts">
import '~/assets/css/site.css';
// Small windows that another window opened (the editor's sign-in, Hackatime
// connected): no header or footer.
useHead({ bodyAttrs: { class: 'popup' } });
</script>

<template>
  <main id="main"><slot /></main>
</template>
