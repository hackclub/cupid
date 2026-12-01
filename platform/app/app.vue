<script setup lang="ts">
useHead({ titleTemplate: (title) => (title ? `${title} · Cupid` : 'Cupid') });
</script>

<template>
  <NuxtLayout><NuxtPage /></NuxtLayout>
  <Toasts />
</template>
