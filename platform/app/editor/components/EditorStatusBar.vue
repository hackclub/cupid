<script setup>
// The status bar: web compatibility problems from the last check, a short
// message (flashStatus), the cursor, the indentation, today's coding time
// for Hackatime, the file's language and the engine's version.
import { computed } from 'vue';
import { state, showProblems, goToLine, showSettings } from '../store.js';
import EditorIcon from './EditorIcon.vue';

const errors = computed(() => state.problems.filter((i) => i.severity === 'error').length);
const count = computed(() => state.problems.length);
</script>

<template>
  <div id="statusbar">
    <button
      id="status-problems"
      :class="['status-item', { 'has-errors': errors, 'has-warnings': !errors && count }]"
      type="button"
      title="Web compatibility issues found by the last check"
      :hidden="!count"
      @click="showProblems"
    ><EditorIcon name="alert" :size="13" />{{ count }} web issue{{ count === 1 ? '' : 's' }}</button>
    <!-- A new message is a new element, so that it flashes. -->
    <span id="status-left" :key="state.status.id" :class="{ flash: state.status.id > 0 }">{{ state.status.text }}</span>
    <span class="spacer" />
    <button id="status-cursor" class="status-item" type="button" title="Go to line (Ctrl+G)" @click="goToLine">{{ state.cursor }}</button>
    <button id="status-indent" class="status-item" type="button" title="Indentation (change in Settings)" @click="showSettings('editor')">{{ state.indent }}</button>
    <button
      id="status-hackatime"
      :class="['status-item', 'hackatime', { on: state.hackatime?.on }]"
      type="button"
      :title="state.hackatime ? state.hackatime.title : 'Hackatime'"
      @click="showSettings('hackatime')"
    ><template v-if="state.hackatime"><EditorIcon name="clock" :size="12" />{{ state.hackatime.text }}</template></button>
    <span id="status-lang" class="status-item static">{{ state.lang }}</span>
    <span id="status-engine" class="status-item static" title="Engine version">{{ state.engine }}</span>
  </div>
</template>
