<script setup lang="ts">
// A new devlog, for the game's owner: what they worked on, and a screenshot
// (picked, or dropped on the box).
const props = defineProps<{ gameId: string }>();
const emit = defineEmits<{ posted: [any] }>();

const text = ref('');
const fileEl = ref<HTMLInputElement | null>(null);
const dropEl = ref<HTMLLabelElement | null>(null);
const preview = ref<{ url: string; name: string } | null>(null);
const over = ref(false);
const busy = ref(false);
const formEl = ref<HTMLFormElement | null>(null);
const postButton = ref<HTMLButtonElement | null>(null);
const errors = reactive<Record<string, string>>({ body: '', image: '', form: '' });

/** The API's message by its field (err.data.field) or in the form's error line, and a wiggle. */

function clearPreview() {
  if (preview.value) URL.revokeObjectURL(preview.value.url);
  preview.value = null;
}

function onFile() {
  const f = fileEl.value?.files?.[0];
  if (!f) return;
  errors.image = '';
  clearPreview();
  preview.value = { url: URL.createObjectURL(f), name: f.name };
}

function onDrop(e: DragEvent) {
  over.value = false;
  const files = e.dataTransfer?.files;
  if (files?.[0] && fileEl.value) {
    fileEl.value.files = files;
    onFile();
  }
}

async function post() {
  if (busy.value) return;
  const fd = new FormData();
  fd.append('body', text.value);
  const f = fileEl.value?.files?.[0];
  if (f) fd.append('image', f);
  busy.value = true;
  try {
    const { devlog } = await api(`/api/games/${props.gameId}/devlogs`, { method: 'POST', body: fd });
    text.value = '';
    if (fileEl.value) fileEl.value.value = '';
    for (const k of Object.keys(errors)) errors[k] = '';
    clearPreview();
    emit('posted', devlog);
    burst(postButton.value, 10);
    toast('Posted.', 'good');
  } catch (err: any) {
    showFormError(formEl.value, errors, err);
    if (err?.data?.field === 'image') nextTick(() => replay(dropEl.value, 'c-nope'));
  } finally {
    busy.value = false;
  }
}

onBeforeUnmount(clearPreview);
</script>

<template>
  <form ref="formEl" class="panel mb-24" novalidate @submit.prevent="post">
    <div class="field">
      <textarea id="devlog-body" v-model="text" class="c-input area wide" name="body" maxlength="2000" placeholder="What did you build or change?" aria-label="New devlog" required />
      <CharCounter :value="text" :max="2000" />
      <span class="error" data-error-for="body">{{ errors.body }}</span>
    </div>
    <div class="field">
      <label ref="dropEl" :class="['file-drop', { over }]" @dragover.prevent="over = true" @dragenter.prevent="over = true" @dragleave="over = false" @drop.prevent="onDrop">
        <Icon name="image" :size="20" />
        <span class="fine"><template v-if="preview"><img :src="preview.url" alt=""> {{ preview.name }}</template><template v-else>Add a screenshot (required, up to 2 MB)</template></span>
        <input ref="fileEl" type="file" name="image" accept="image/png,image/jpeg,image/gif,image/webp" hidden @change="onFile">
      </label>
      <span class="error" data-error-for="image">{{ errors.image }}</span>
    </div>
    <p class="error" data-error-for="form">{{ errors.form }}</p>
    <div class="row end mt-16">
      <button ref="postButton" type="submit" :class="['c-btn', 'primary', { busy }]" :disabled="busy"><span v-if="busy" class="spinner" aria-hidden="true" />Post devlog</button>
    </div>
  </form>
</template>
