<script setup lang="ts">
// A ship's or order's status as a colored chip.
const props = defineProps<{ status: string }>();
const chip = computed(() => STATUS_CHIP[props.status] || [props.status, '']);
</script>

<template>
  <span :class="['c-chip', chip[1]]" :data-status="status">{{ chip[0] }}</span>
</template>
