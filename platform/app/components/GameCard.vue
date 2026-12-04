<script setup lang="ts">
// A game's card in a grid. Its line under the title shows only what there
// is: the owner, plays and likes (none at zero), with dots between them.
const props = withDefaults(defineProps<{ game: any; showOwner?: boolean }>(), { showOwner: true });

const meta = computed(() => {
  const g = props.game;
  const out: { text: string; cls?: string }[] = [];
  if (props.showOwner && g.owner) out.push({ text: g.owner.displayName });
  if (g.plays > 0) out.push({ text: plays(g.plays) });
  if (g.likes > 0) out.push({ text: likes(g.likes), cls: 'like-count' });
  return out;
});
</script>

<template>
  <NuxtLink class="card c-card" :to="`/play/${game.id}`">
    <GameThumb :game="game">
      <span v-if="game.approvedHours > 0" class="card-badge c-chip green">Shipped</span>
    </GameThumb>
    <div class="card-body">
      <h3 class="card-title" :title="game.title">{{ game.title }}</h3>
      <p v-if="meta.length" class="card-meta">
        <template v-for="(m, i) in meta" :key="i"><span v-if="i" aria-hidden="true">·</span><span :class="m.cls">{{ m.text }}</span></template>
      </p>
    </div>
  </NuxtLink>
</template>
