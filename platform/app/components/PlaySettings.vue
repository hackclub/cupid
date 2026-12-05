<script setup lang="ts">
// A game's settings, for its owner: title, description, code repository, and
// deleting unshipped games. Open until a repository or description is set.
// The game's Hackatime project comes from the editor when it's published.
const props = defineProps<{ game: any; me: any; hasPendingShip?: boolean; hasApprovedShip?: boolean }>();
const emit = defineEmits<{ saved: [any]; deleted: [] }>();

const startOpen = !props.game.githubUrl || !props.game.description;
const title = ref<string>(props.game.title || '');
const description = ref<string>(props.game.description || '');
const repo = ref<string>(props.game.githubUrl || '');
const busy = ref(false);
const formEl = ref<HTMLFormElement | null>(null);
const errors = reactive<Record<string, string>>({ title: '', description: '', githubUrl: '', form: '' });

const isShipped = computed(() => Boolean(props.game.approvedHours > 0 || props.hasApprovedShip));

async function save() {
  if (busy.value) return;
  busy.value = true;
  try {
    const { game: g } = await send(`/api/games/${props.game.id}`, {
      title: title.value.trim(),
      description: description.value.trim(),
      githubUrl: repo.value.trim(),
    }, 'PATCH');
    for (const k of Object.keys(errors)) errors[k] = '';
    toast('Saved.', 'good');
    emit('saved', g);
  } catch (err) {
    showFormError(formEl.value, errors, err);
  } finally {
    busy.value = false;
  }
}

const deleteOpen = ref(false);
const deleting = ref(false);

async function removeGame() {
  if (deleting.value) return;
  deleting.value = true;
  try {
    await send(`/api/games/${props.game.id}`, undefined, 'DELETE');
    forgetPublishedGame(props.game.id);
    deleteOpen.value = false;
    toast('Game deleted.');
    emit('deleted');
  } catch (e: any) {
    toast(e?.message || 'Could not delete game.', 'bad');
  } finally {
    deleting.value = false;
  }
}
</script>

<template>
  <details class="panel game-settings" :open="startOpen">
    <summary>Game settings</summary>
    <form ref="formEl" novalidate @submit.prevent="save">
      <div class="field">
        <label for="gs-title">Title</label>
        <input id="gs-title" v-model="title" class="c-input wide" name="title" maxlength="60">
        <span class="error" data-error-for="title">{{ errors.title }}</span>
      </div>
      <div class="field mt-16">
        <label for="gs-desc">Description <span class="subtle">(required to ship)</span></label>
        <textarea id="gs-desc" v-model="description" class="c-input area wide" name="description" maxlength="1000" placeholder="What is your game? How do you play it?" />
        <CharCounter :value="description" :max="1000" />
        <span class="error" data-error-for="description">{{ errors.description }}</span>
      </div>
      <div class="field mt-16">
        <label for="gs-repo">Code repository <span class="subtle">(required to ship)</span></label>
        <input id="gs-repo" v-model="repo" class="c-input wide" name="githubUrl" type="url" placeholder="https://github.com/you/your-game">
        <span class="hint">Public GitHub, GitLab, Codeberg or Bitbucket repo with a README (what the game is and how to play it) and commit history.</span>
        <span class="error" data-error-for="githubUrl">{{ errors.githubUrl }}</span>
      </div>
      <p class="error" data-error-for="form">{{ errors.form }}</p>
      <div class="row mt-16">
        <button type="submit" :class="['c-btn', 'blue', { busy }]" :disabled="busy"><span v-if="busy" class="spinner" aria-hidden="true" />Save</button>
      </div>
    </form>
    <div class="game-settings-danger">
      <p v-if="isShipped" class="fine">Shipped games can’t be deleted because they’re part of Hack Club’s YSWS records. Ask in #cupid-help if you need help with one.</p>
      <template v-else>
        <button type="button" class="c-btn small danger" @click="deleteOpen = true">Delete game</button>
      </template>
    </div>
  </details>

  <AppDialog v-model:open="deleteOpen" :title="`Delete “${game.title}”?`">
    <p>This permanently deletes the game’s page, devlogs, comments and plays from Cupid.<template v-if="hasPendingShip"> Its pending ship will also be withdrawn from review.</template> Any copy saved in your browser editor stays.</p>
    <template #foot>
      <button type="button" class="c-btn ghost" @click="deleteOpen = false">Keep it</button>
      <button type="button" :class="['c-btn', 'danger', { busy: deleting }]" :disabled="deleting" @click="removeGame"><span v-if="deleting" class="spinner" aria-hidden="true" />Delete game</button>
    </template>
  </AppDialog>
</template>
