<script setup lang="ts">
// A modal dialog in the site's style: a title, the content, and buttons in
// the foot (the "foot" slot). v-model:open shows and hides it; closing it
// (Escape, or a button that sets open to false) emits close. It's a form: a
// type="submit" button in the foot (or Enter in a field) emits submit.
const props = defineProps<{ title: string; open: boolean }>();
const emit = defineEmits<{ 'update:open': [boolean]; close: []; submit: [] }>();
const el = ref<HTMLDialogElement | null>(null);

watch(() => props.open, (open) => {
  if (!el.value) return;
  if (open && !el.value.open) el.value.showModal();
  if (!open && el.value.open) el.value.close();
}, { flush: 'post' });
onMounted(() => { if (props.open) el.value?.showModal(); });

function onClose() {
  if (props.open) emit('update:open', false);
  emit('close');
}
</script>

<template>
  <dialog ref="el" class="c-dialog" :aria-label="title" @close="onClose">
    <form method="dialog" @submit.prevent="emit('submit')">
      <div class="dialog-body">
        <h2>{{ title }}</h2>
        <slot />
      </div>
      <div v-if="$slots.foot" class="dialog-foot"><slot name="foot" /></div>
    </form>
  </dialog>
</template>
