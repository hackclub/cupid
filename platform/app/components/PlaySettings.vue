<script setup lang="ts">
// A game's settings, for its owner: the Hackatime projects whose time counts
// for it, and its code repository. Open until both are set.
const props = defineProps<{ game: any; me: any }>();
const emit = defineEmits<{ saved: [any] }>();

const startOpen = !((props.game.hackatimeProjects || []).length > 0 && Boolean(props.game.githubUrl));
const projects = ref<string[]>([...(props.game.hackatimeProjects || [])]);
const picker = ref('');
const repo = ref<string>(props.game.githubUrl || '');
const options = ref<any[]>([]);
const busy = ref(false);
const formEl = ref<HTMLFormElement | null>(null);
const errors = reactive<Record<string, string>>({ hackatimeProjects: '', githubUrl: '', form: '' });

// The person's Hackatime projects to pick from (not ones another game has).
onMounted(() => {
  if (!props.me?.hackatime) return;
  api('/api/account/hackatime-projects').then(({ projects: all }) => {
    options.value = all.filter((p: any) => !p.game || p.game.id === props.game.id);
  }).catch(() => {});
});

/** The API's message by its field (err.data.field) or in the form's error line, and a wiggle. */

function add() {
  const name = picker.value.trim();
  if (name && !projects.value.includes(name)) projects.value.push(name);
  picker.value = '';
}

function unlink(name: string) {
  projects.value = projects.value.filter((n) => n !== name);
}

async function save() {
  if (busy.value) return;
  busy.value = true;
  try {
    const { game: g } = await send(`/api/games/${props.game.id}`, { hackatimeProjects: projects.value, githubUrl: repo.value.trim() }, 'PATCH');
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
        <span class="label">Hackatime projects</span>
        <span class="hint">Hours from these projects count for this game (the editor links its own automatically).</span>
        <div class="row">
          <template v-if="projects.length">
            <span v-for="p in projects" :key="p" class="c-chip blue">{{ p }}<button type="button" class="c-btn small ghost" :aria-label="`Unlink ${p}`" @click="unlink(p)"><Icon name="x" :size="12" /></button></span>
          </template>
          <span v-else class="fine">None linked.</span>
        </div>
        <div class="row">
          <div class="grow"><input v-model="picker" class="c-input wide" list="ht-projects" placeholder="Project name" aria-label="Hackatime project to link"></div>
          <button type="button" class="c-btn small" @click="add">Add</button>
        </div>
        <datalist id="ht-projects">
          <option v-for="(p, i) in options" :key="i" :value="p.name">{{ hoursText(p.seconds / 3600) }}</option>
        </datalist>
        <span class="error" data-error-for="hackatimeProjects">{{ errors.hackatimeProjects }}</span>
      </div>
      <div class="field">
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
