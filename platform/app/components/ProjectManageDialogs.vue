<script setup lang="ts">
// Shared dialogs for managing projects & unshipped games from lists
// (homepage and account page): rename/delete browser projects, and delete
// unshipped published games.
import type { BrowserProjectEntry } from '~/utils/browserProjects';

const emit = defineEmits<{
  renamedLocal: [id: string, name: string];
  deletedLocal: [id: string];
  deletedGame: [id: string];
}>();

// Rename browser project
const renameOpen = ref(false);
const renameEntry = ref<BrowserProjectEntry | null>(null);
const renameValue = ref('');
const renameError = ref('');
const renameBusy = ref(false);
const renameInput = ref<HTMLInputElement | null>(null);

function openRenameLocal(entry: BrowserProjectEntry) {
  renameEntry.value = entry;
  renameValue.value = entry.project.name;
  renameError.value = '';
  renameOpen.value = true;
  nextTick(() => renameInput.value?.select());
}

async function submitRenameLocal() {
  const entry = renameEntry.value;
  if (!entry || renameBusy.value) return;
  renameBusy.value = true;
  renameError.value = '';
  try {
    const name = await renameBrowserProject(entry.project.id, renameValue.value);
    renameOpen.value = false;
    toast('Project renamed.', 'good');
    emit('renamedLocal', entry.project.id, name);
  } catch (e: any) {
    renameError.value = e?.message || String(e);
    await nextTick();
    replay(renameInput.value, 'c-nope');
    renameInput.value?.focus();
  } finally {
    renameBusy.value = false;
  }
}

// Delete browser project
const delLocalOpen = ref(false);
const delLocalEntry = ref<BrowserProjectEntry | null>(null);
const delLocalBusy = ref(false);

function openDeleteLocal(entry: BrowserProjectEntry) {
  delLocalEntry.value = entry;
  delLocalOpen.value = true;
}

async function confirmDeleteLocal() {
  const entry = delLocalEntry.value;
  if (!entry || delLocalBusy.value) return;
  delLocalBusy.value = true;
  try {
    await deleteBrowserProject(entry.project.id);
    delLocalOpen.value = false;
    toast('Deleted from this browser.');
    emit('deletedLocal', entry.project.id);
  } catch (e: any) {
    toast(e?.message || 'Could not delete project.', 'bad');
  } finally {
    delLocalBusy.value = false;
  }
}

// Delete unshipped published game
const delGameOpen = ref(false);
const delGameTarget = ref<{ id: string; title: string; pendingShip?: boolean } | null>(null);
const delGameBusy = ref(false);

function openDeleteGame(game: { id: string; title: string; pendingShip?: boolean }) {
  delGameTarget.value = game;
  delGameOpen.value = true;
}

async function confirmDeleteGame() {
  const target = delGameTarget.value;
  if (!target || delGameBusy.value) return;
  delGameBusy.value = true;
  try {
    await send(`/api/games/${target.id}`, undefined, 'DELETE');
    forgetPublishedGame(target.id);
    delGameOpen.value = false;
    toast('Game deleted.');
    emit('deletedGame', target.id);
  } catch (e: any) {
    toast(e?.message || 'Could not delete game.', 'bad');
  } finally {
    delGameBusy.value = false;
  }
}

defineExpose({ openRenameLocal, openDeleteLocal, openDeleteGame });
</script>

<template>
  <AppDialog v-model:open="renameOpen" title="Rename project" @submit="submitRenameLocal">
    <div class="field">
      <label for="rename-local-input">Project name</label>
      <input id="rename-local-input" ref="renameInput" v-model="renameValue" class="c-input wide" maxlength="80" autocomplete="off">
      <span v-if="renameEntry && renameEntry.seconds > 0" class="hint">Renaming changes the project name sent to Hackatime for future coding time. Time already tracked stays under the old name.</span>
      <span class="error">{{ renameError }}</span>
    </div>
    <template #foot>
      <button type="button" class="c-btn ghost" @click="renameOpen = false">Cancel</button>
      <button type="submit" :class="['c-btn', 'primary', { busy: renameBusy }]" :disabled="renameBusy"><span v-if="renameBusy" class="spinner" aria-hidden="true" />Rename</button>
    </template>
  </AppDialog>

  <AppDialog v-model:open="delLocalOpen" :title="delLocalEntry ? `Delete “${delLocalEntry.project.name}”?` : 'Delete project?'">
    <p>This permanently deletes the project’s files saved in this browser. You can’t undo this.<template v-if="delLocalEntry && delLocalEntry.seconds > 0"> Coding time already tracked isn’t affected.</template></p>
    <template #foot>
      <button type="button" class="c-btn ghost" @click="delLocalOpen = false">Keep it</button>
      <button type="button" :class="['c-btn', 'danger', { busy: delLocalBusy }]" :disabled="delLocalBusy" @click="confirmDeleteLocal"><span v-if="delLocalBusy" class="spinner" aria-hidden="true" />Delete</button>
    </template>
  </AppDialog>

  <AppDialog v-model:open="delGameOpen" :title="delGameTarget ? `Delete “${delGameTarget.title}”?` : 'Delete game?'">
    <p>This permanently deletes the game’s page, devlogs, comments and plays from Cupid.<template v-if="delGameTarget?.pendingShip"> Its pending ship will also be withdrawn from review.</template> Any copy saved in your browser editor stays.</p>
    <template #foot>
      <button type="button" class="c-btn ghost" @click="delGameOpen = false">Keep it</button>
      <button type="button" :class="['c-btn', 'danger', { busy: delGameBusy }]" :disabled="delGameBusy" @click="confirmDeleteGame"><span v-if="delGameBusy" class="spinner" aria-hidden="true" />Delete game</button>
    </template>
  </AppDialog>
</template>
