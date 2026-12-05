<script setup>
// The right pane: the game panel (its title, what the game is doing, its
// buttons, and the stage) and the console. The runner (runner.js) puts the
// player's frames in #game-stage, after the stage's own states (nothing
// running, starting, paused), which only ever show or hide. #console-panel is
// console.js's: app.js mounts the console in it.
import { computed } from 'vue';
import { state, isActiveRun, run, forgetSaves, toggleGameFullscreen, popOutGame } from '../store.js';
import EditorIcon from './EditorIcon.vue';

const LABELS = { loading: 'Starting…', paused: 'Paused', stopped: 'Stopped', crashed: 'Engine failed' };
const label = computed(() => (state.runState === 'running' ? (state.lastError ? 'Error' : 'Running') : LABELS[state.runState] || ''));
const active = computed(() => isActiveRun(state.runState));
</script>

<template>
  <section id="right-pane" aria-label="Game, guide, docs and console">
    <div id="game-panel">
      <div class="panel-header">
        <span id="game-title" class="panel-title">{{ state.gameTitle }}</span>
        <span id="game-state-label" class="panel-subtitle">{{ label }}</span>
        <div class="panel-actions">
          <button id="btn-forget-saves" class="icon-btn small" type="button" title="Forget this project's saves (cupid.save)" aria-label="Forget this project's saves" @click="forgetSaves"><EditorIcon name="trash" /></button>
          <button id="btn-game-fullscreen" class="icon-btn small" type="button" title="Fullscreen game" aria-label="Fullscreen game" @click="toggleGameFullscreen"><EditorIcon name="maximize" /></button>
          <button id="btn-popout" class="icon-btn small" type="button" title="Open the game in a new window" aria-label="Open game in a new window" @click="popOutGame"><EditorIcon name="popout" /></button>
        </div>
      </div>
      <div id="game-stage">
        <div id="game-empty" class="empty-state compact" :hidden="active">
          <button id="btn-run-big" class="play-big" type="button" title="Run (F5)" aria-label="Run the game" @click="run()"><EditorIcon name="play" :size="20" /></button>
          <p id="game-empty-text">
            <template v-if="state.runState === 'stopped'">Game stopped. Press <kbd>F5</kbd> to run it again</template>
            <template v-else>Press <kbd>F5</kbd> to run your game</template>
          </p>
        </div>
        <div id="game-loading" class="loading-state" :hidden="state.runState !== 'loading'"><span class="spinner" aria-hidden="true" />Starting LÖVE…</div>
        <div id="game-paused" class="paused-badge" :hidden="state.runState !== 'paused'"><span><EditorIcon name="pause" :size="20" /></span>Paused</div>
      </div>
    </div>
    <div class="splitter h" data-split="game" role="separator" aria-orientation="horizontal" aria-label="Resize bottom panel" tabindex="0" />
    <div id="console-panel" />
  </section>
</template>
