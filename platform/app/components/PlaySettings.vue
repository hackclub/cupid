<script setup lang="ts">
// A game's settings, for its owner: its code repository. Open until it's
// set. The game's Hackatime project comes from the editor when it's
// published; there's no linking others.
const props = defineProps<{ game: any; me: any }>();
const emit = defineEmits<{ saved: [any] }>();

const startOpen = !props.game.githubUrl;
const repo = ref<string>(props.game.githubUrl || '');
const busy = ref(false);
const formEl = ref<HTMLFormElement | null>(null);
const errors = reactive<Record<string, string>>({ githubUrl: '', form: '' });

async function save() {
  if (busy.value) return;
  busy.value = true;
  try {
    const { game: g } = await send(`/api/games/${props.game.id}`, { githubUrl: repo.value.trim() }, 'PATCH');
    toast('Saved.', 'good');
    emit('saved', g);
  } catch (err) {
    showFormError(formEl.value, errors, err);
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <details class="panel game-settings" :open="startOpen">
    <summary>Game settings</summary>
    <form ref="formEl" novalidate @submit.prevent="save">
      <div class="field mt-16">
        <label>Code repository <span class="subtle">(required to ship)</span></label>
        <input v-model="repo" class="c-input wide" name="githubUrl" type="url" placeholder="https://github.com/you/your-game">
        <span class="hint">Public GitHub, GitLab, Codeberg or Bitbucket repo with a README (what the game is and how to play it) and commit history.</span>
        <span class="error" data-error-for="githubUrl">{{ errors.githubUrl }}</span>
      </div>
      <p class="error" data-error-for="form">{{ errors.form }}</p>
      <div class="row mt-16">
        <button type="submit" :class="['c-btn', 'blue', { busy }]" :disabled="busy"><span v-if="busy" class="spinner" aria-hidden="true" />Save</button>
      </div>
    </form>
  </details>
</template>
