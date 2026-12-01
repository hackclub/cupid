<script setup>
// The toasts (ui.js toast): short notes in #toasts, at the bottom right.
// Each one gets .show a frame after it arrives and loses it before it goes,
// so the stylesheets can fade or blink it.
import OverlayNodes from './OverlayNodes.vue';
import EditorIcon from './EditorIcon.vue';

defineProps({
  toasts: { type: Array, required: true },
  host: { default: null }, // #toasts
});

const ICONS = { error: 'alert', success: 'check', info: 'info' };
const isNodes = (m) => m instanceof Node || Array.isArray(m);
</script>

<template>
  <Teleport v-if="toasts.length" :to="host || 'body'">
    <div
      v-for="t in toasts"
      :key="t.id"
      :class="['toast', t.type, { show: t.show }]"
      :role="t.type === 'error' ? 'alert' : 'status'"
    >
      <EditorIcon :name="ICONS[t.type] || 'info'" />
      <OverlayNodes v-if="isNodes(t.message)" tag="span" :nodes="t.message" />
      <span v-else>{{ t.message }}</span>
    </div>
  </Teleport>
</template>
