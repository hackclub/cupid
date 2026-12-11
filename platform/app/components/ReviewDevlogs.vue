<script setup lang="ts">
// A ship under review (pages/review/[id].vue), its Devlogs tab.
const props = defineProps<{ data: any }>();
const { devlogTag } = useShipView(toRef(props, 'data'));
</script>

<template>
  <div class="panel">
    <h3>Devlogs ({{ data.devlogs.length }})</h3>
    <div v-if="data.devlogs.length" class="timeline mt-16">
      <article v-for="(d, i) in data.devlogs" :key="d.id ?? i" class="entry">
        <div class="entry-head">{{ timeAgo(d.createdAt) }}<span class="c-chip">v{{ d.gameVersion }}</span><span :class="['c-chip', devlogTag(d)[1]]">{{ devlogTag(d)[0] }}</span></div>
        <div class="entry-body"><p class="prose">{{ d.body }}</p><img v-if="d.image" :src="d.image" alt="" loading="lazy" @click="lightbox(d.image)"></div>
      </article>
    </div>
    <p v-else class="muted mt-8">This game has no devlogs.</p>
  </div>
</template>
