<script setup lang="ts">
// A modal dialog in the site's style: a title, the content, and buttons in
// the foot (the "foot" slot). v-model:open shows and hides it; closing it
// (the × in the title bar, Escape, a click outside it, or a button that sets
// open to false) emits close. It's a form: a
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

// A click on the backdrop closes it, but not a drag that started inside
// (selecting text) and ended outside.
let downOnBackdrop = false;
function onPointerDown(e: PointerEvent) { downOnBackdrop = e.target === el.value; }
function onClick(e: MouseEvent) {
  if (downOnBackdrop && e.target === el.value) el.value?.close();
  downOnBackdrop = false;
}

function onClose() {
  if (props.open) emit('update:open', false);
  emit('close');
}
</script>

<template>
  <dialog ref="el" class="c-dialog" :aria-label="title" @close="onClose" @pointerdown="onPointerDown" @click="onClick">
    <form method="dialog" @submit.prevent="emit('submit')">
      <div class="dialog-body">
        <h2>{{ title }}<button type="button" class="dialog-x" aria-label="Close" title="Close" @click="el?.close()">×</button></h2>
        <slot />
      </div>
      <div v-if="$slots.foot" class="dialog-foot"><slot name="foot" /></div>
    </form>
  </dialog>
</template>
