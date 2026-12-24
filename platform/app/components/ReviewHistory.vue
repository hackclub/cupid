<script setup lang="ts">
// A ship under review (pages/review/[id].vue), its History tab: the game's
// earlier ships and the maker's other ships.
const props = defineProps<{ data: any }>();
const { earlier } = useShipView(toRef(props, 'data'));
const earlierMeta = (s: any) => `${timeAgo(s.createdAt)} · ${hoursText(s.approvedHours ?? s.hours)}${s.feedback ? ` · “${s.feedback}”` : ''}`;
</script>

<template>
  <div class="panel">
    <h3>Earlier ships</h3>
    <div v-if="earlier.length" class="list mt-16">
      <div v-for="(s, i) in earlier" :key="i" class="list-row">
        <div><div class="title">{{ s.gameTitle }} v{{ s.gameVersion }}</div><div class="meta">{{ earlierMeta(s) }}</div><p v-if="s.features" class="fine prose mt-8">Specific technical features: {{ s.features }}</p><p v-if="s.auditNote" class="fine prose mt-8">Justification notes: {{ s.auditNote }}</p></div>
        <StatusChip :status="shipStatus(s)" />
      </div>
    </div>
    <p v-else class="muted mt-8">No earlier ships.</p>
  </div>
</template>
