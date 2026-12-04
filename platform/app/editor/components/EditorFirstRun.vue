<script setup>
// The first-run screen: what the editor shows, over the whole page, when
// this browser has no projects (a first visit, or after deleting them
// all). A name, how to start (the first guide, a blank game or Coin
// Chase), and one button. store.js's startFirstGame makes the project the
// way the Projects dialog does. Its words are in first-run-text.js.
import { onMounted, ref } from 'vue';
import TEXT from '../first-run-text.js';
import { startFirstGame } from '../store.js';
import EditorBrand from './EditorBrand.vue';

const CHOICES = Object.keys(TEXT.choices);
const chosen = ref(CHOICES[0]);
const name = ref(TEXT.choices[chosen.value].name);
const busy = ref(false);
const field = ref(null);

/** The name follows the choice until someone types their own. */
function choose(c) {
  if (!name.value.trim() || name.value === TEXT.choices[chosen.value].name) name.value = TEXT.choices[c].name;
  chosen.value = c;
}

async function start() {
  if (busy.value) return;
  busy.value = true;
  try {
    await startFirstGame(chosen.value, name.value.trim() || TEXT.choices[chosen.value].name);
  } finally {
    busy.value = false;
  }
}

onMounted(() => field.value?.select());
</script>

<template>
  <div class="first-run">
    <header class="topbar">
      <!-- Where the file panel's button is: the logo stays put. -->
      <span class="icon-btn loading-spacer" aria-hidden="true" />
      <EditorBrand />
    </header>
    <main class="first-run-main">
      <form class="dialog first-run-window" aria-labelledby="first-run-title" @submit.prevent="start">
        <div class="dialog-header">
          <h2 id="first-run-title">{{ TEXT.title }}</h2>
        </div>
        <div class="dialog-body">
          <p class="dialog-message">{{ TEXT.intro }}</p>
          <div class="field">
            <label for="first-run-name">{{ TEXT.nameLabel }}</label>
            <input id="first-run-name" ref="field" v-model="name" class="input" type="text" maxlength="80" spellcheck="false" autocomplete="off">
          </div>
          <div class="field">
            <span id="first-run-choices" class="section-title">{{ TEXT.choicesLabel }}</span>
            <div class="first-run-choices" role="group" aria-labelledby="first-run-choices">
              <button
                v-for="c in CHOICES"
                :key="c"
                type="button"
                class="template-card"
                :data-choice="c"
                :aria-pressed="String(c === chosen)"
                @click="choose(c)"
                @dblclick="start"
              >
                <strong>{{ TEXT.choices[c].title }}</strong><span>{{ TEXT.choices[c].text }}</span>
              </button>
            </div>
          </div>
        </div>
        <div class="dialog-footer">
          <button id="first-run-start" type="submit" class="btn primary cta" :disabled="busy">{{ TEXT.start }}</button>
        </div>
      </form>
    </main>
  </div>
</template>
