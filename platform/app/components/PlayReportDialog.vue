<script setup lang="ts">
// Reporting a game or a comment: a reason and an optional note, sent to
// path. Moderators look at every report.
const props = defineProps<{ open: boolean; title: string; path: string; reasons: { id: string; label: string }[] }>();
const emit = defineEmits<{ 'update:open': [boolean] }>();

const dlg = ref<{ $el: HTMLElement } | null>(null);
const reason = ref('');
const note = ref('');
const busy = ref(false);
const errors = reactive<Record<string, string>>({ reason: '', form: '' });

// A new report starts empty.
watch(() => props.open, (open) => {
  if (!open) return;
  reason.value = '';
  note.value = '';
  for (const k of Object.keys(errors)) errors[k] = '';
});

/** The API's message by its field (err.data.field) or in the form's error line, and a wiggle. */

async function submit() {
  if (busy.value) return;
  busy.value = true;
  try {
    await send(props.path, { reason: reason.value, note: note.value });
    emit('update:open', false);
    toast('Thanks. A moderator will look at it.', 'good');
  } catch (err) {
    showFormError(dlg.value?.$el, errors, err);
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <AppDialog ref="dlg" :open="open" :title="title" @update:open="emit('update:open', $event)" @submit="submit">
    <p class="muted">Moderators look at every report. Thanks for keeping Cupid nice.</p>
    <div class="field">
      <select v-model="reason" class="c-input wide" name="reason" required>
        <option value="">Pick a reason</option>
        <option v-for="r in reasons" :key="r.id" :value="r.id">{{ r.label }}</option>
      </select>
      <span class="error" data-error-for="reason">{{ errors.reason }}</span>
    </div>
    <textarea v-model="note" class="c-input area wide" name="note" maxlength="500" placeholder="Anything else we should know? (optional)" />
    <p class="error" data-error-for="form">{{ errors.form }}</p>
    <template #foot>
      <button type="button" class="c-btn ghost" @click="emit('update:open', false)">Cancel</button>
      <button type="submit" :class="['c-btn', 'primary', { busy }]" :disabled="busy"><span v-if="busy" class="spinner" aria-hidden="true" />Send report</button>
    </template>
  </AppDialog>
</template>
