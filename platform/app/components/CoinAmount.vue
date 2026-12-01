<script setup lang="ts">
// An amount of coins: the coin, the number, and the word for screen readers.
defineProps<{ n: number }>();
</script>

<template>
  <span class="coin" aria-hidden="true" /> {{ formatCount(n) }}<span class="sr-only"> coin{{ n === 1 ? '' : 's' }}</span>
</template>
