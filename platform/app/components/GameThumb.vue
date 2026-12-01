<script setup lang="ts">
// A game's thumbnail, or a color block with its first letter.
defineProps<{ game: { id: string; title: string; thumbnail?: string | null } }>();
</script>

<template>
  <div v-if="game.thumbnail" class="thumb"><img :src="game.thumbnail" alt="" loading="lazy" decoding="async"><slot /></div>
  <div v-else :class="['thumb', 'placeholder', `shade-${shadeOf(game.id)}`]"><span>{{ initialOf(game.title).toUpperCase() }}</span><slot /></div>
</template>
