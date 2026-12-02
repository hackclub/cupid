<script setup>
// "Drop to import", over the page while files are dragged over it. Files
// dropped anywhere but on the file tree (which takes its own drops) are
// imported at the top of the project; a single .love or .zip dropped on the
// game panel opens as a new project. While files are dragged, #app gets
// .resizing (EditorApp.vue), which keeps the drop away from the game's frame
// and the code editor.
import { onBeforeUnmount, onMounted } from 'vue';
import { state, dropFiles } from '../store.js';
import EditorIcon from './EditorIcon.vue';

let depth = 0;
const hasFiles = (e) => [...(e.dataTransfer?.types || [])].includes('Files');

function endDrag() {
  depth = 0;
  state.dropping = false;
}

function onEnter(e) {
  if (!hasFiles(e)) return;
  depth++;
  state.dropping = true;
}

function onLeave() {
  depth = Math.max(0, depth - 1);
  if (!depth) endDrag();
}

function onOver(e) {
  if (!hasFiles(e)) return;
  e.preventDefault();
  e.dataTransfer.dropEffect = 'copy';
}

function onDrop(e) {
  if (!hasFiles(e)) return;
  if (e.target.closest?.('#file-tree')) { endDrag(); return; } // the tree handles it
  e.preventDefault();
  e.stopPropagation();
  endDrag();
  dropFiles(e.dataTransfer, !!e.target.closest?.('#game-panel'));
}

onMounted(() => {
  window.addEventListener('dragenter', onEnter);
  window.addEventListener('dragleave', onLeave);
  window.addEventListener('dragover', onOver);
  window.addEventListener('drop', onDrop, true);
});

onBeforeUnmount(() => {
  window.removeEventListener('dragenter', onEnter);
  window.removeEventListener('dragleave', onLeave);
  window.removeEventListener('dragover', onOver);
  window.removeEventListener('drop', onDrop, true);
});
</script>

<template>
  <div id="drop-overlay" :hidden="!state.dropping">
    <div class="drop-card">
      <span><EditorIcon name="upload" :size="28" /></span>
      <strong>Drop to import</strong>
      <span>Files, folders, or a .love / .zip</span>
    </div>
  </div>
</template>
