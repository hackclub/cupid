<script setup lang="ts">
// A game's card in a grid.
withDefaults(defineProps<{ game: any; showOwner?: boolean }>(), { showOwner: true });
</script>

<template>
  <NuxtLink class="card c-card" :to="`/play/${game.id}`">
    <GameThumb :game="game">
      <span v-if="game.approvedHours > 0" class="card-badge c-chip green">Shipped</span>
    </GameThumb>
    <div class="card-body">
      <h3 class="card-title" :title="game.title">{{ game.title }}</h3>
      <p class="card-meta">
        <template v-if="showOwner && game.owner"><span>{{ game.owner.displayName }}</span><span aria-hidden="true">·</span></template>
        <span>{{ plays(game.plays) }}</span>
        <template v-if="game.likes > 0"><span aria-hidden="true">·</span><span class="like-count">{{ likes(game.likes) }}</span></template>
        <template v-if="game.hackatime?.seconds"><span aria-hidden="true">·</span><span>{{ hoursText(game.hackatime.seconds / 3600) }}</span></template>
      </p>
    </div>
  </NuxtLink>
</template>
