<script setup lang="ts">
// "Delete this …?" before a devlog or a comment goes for good.
defineProps<{ open: boolean; title: string }>();
const emit = defineEmits<{ 'update:open': [boolean]; confirm: [] }>();

function confirm() {
  emit('update:open', false);
  emit('confirm');
}
</script>

<template>
  <AppDialog :open="open" :title="title" @update:open="emit('update:open', $event)">
    <p>You can’t undo this.</p>
    <template #foot>
      <button type="button" class="c-btn ghost" @click="emit('update:open', false)">Keep it</button>
      <button type="button" class="c-btn danger" @click="confirm">Delete</button>
    </template>
  </AppDialog>
</template>
