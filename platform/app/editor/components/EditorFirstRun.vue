<script setup>
// The first-run screen: what the editor shows, over the whole page, when
// this browser has no projects (a first visit, or after deleting them
// all). Pick how to start (the first guide, a blank game or Coin Chase),
// name it, and click Start, or open an existing .love / .zip archive.
// store.js's startFirstGame makes the project the way the Projects dialog
// does. Its words are in first-run-text.js.
import { ref } from 'vue';
import TEXT from '../first-run-text.js';
import { openArchiveAsProject, siteUrl, startFirstGame } from '../store.js';
import EditorBrand from './EditorBrand.vue';
import EditorIcon from './EditorIcon.vue';

const CHOICES = Object.keys(TEXT.choices);
const ICONS = { guide: 'book', blank: 'code', example: 'play' };

const chosen = ref(CHOICES[0]);
const name = ref(TEXT.choices[chosen.value].name);
const busy = ref(false);
const archiveInput = ref(null);

const link = (path) => `${siteUrl()}${path}`;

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

async function onArchive(e) {
  const file = e.target.files?.[0];
  e.target.value = '';
  if (!file || busy.value) return;
  busy.value = true;
  try {
    await openArchiveAsProject(file);
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <div class="first-run">
    <header class="topbar">
      <!-- Where the file panel's button is: the logo stays put. -->
      <span class="icon-btn loading-spacer" aria-hidden="true" />
      <EditorBrand />
    </header>
    <main class="first-run-main">
      <div class="first-run-wrap">
        <form class="dialog first-run-window" aria-labelledby="first-run-title" @submit.prevent="start">
          <div class="dialog-header">
            <h2 id="first-run-title">{{ TEXT.title }}</h2>
          </div>
          <div class="dialog-body">
            <p class="dialog-message">{{ TEXT.intro }}</p>
            <div class="field">
              <span id="first-run-choices" class="section-title">{{ TEXT.choicesLabel }}</span>
              <div class="first-run-choices" role="group" aria-labelledby="first-run-choices">
                <button
                  v-for="c in CHOICES"
                  :key="c"
                  type="button"
                  class="template-card first-run-choice"
                  :data-choice="c"
                  :aria-pressed="String(c === chosen)"
                  @click="choose(c)"
                  @dblclick="start"
                >
                  <span class="first-run-choice-head">
                    <span class="first-run-choice-icon"><EditorIcon :name="ICONS[c] || 'code'" :size="15" /></span>
                    <span class="first-run-choice-tag">{{ TEXT.choices[c].tag }}</span>
                  </span>
                  <strong>{{ TEXT.choices[c].title }}</strong>
                  <span class="first-run-choice-text">{{ TEXT.choices[c].text }}</span>
                </button>
              </div>
            </div>
            <div class="field first-run-name-field">
              <label for="first-run-name">{{ TEXT.nameLabel }}</label>
              <input id="first-run-name" v-model="name" class="input" type="text" maxlength="80" spellcheck="false" autocomplete="off">
            </div>
          </div>
          <div class="dialog-footer">
            <button type="button" class="btn ghost left" :disabled="busy" @click="archiveInput?.click()">
              <EditorIcon name="package" :size="14" /><span>{{ TEXT.openArchive }}</span>
            </button>
            <button id="first-run-start" type="submit" class="btn primary cta" :disabled="busy">{{ TEXT.start }}</button>
          </div>
          <input ref="archiveInput" type="file" accept=".love,.zip,application/zip" hidden @change="onArchive">
        </form>
        <p class="first-run-links">
          <a :href="link('/guides')" target="_blank" rel="noopener">{{ TEXT.guidesLink }}</a>
          <span aria-hidden="true">·</span>
          <a :href="link('/docs/cupid')" target="_blank" rel="noopener">{{ TEXT.docsLink }}</a>
          <span aria-hidden="true">·</span>
          <span>{{ TEXT.dropHint }}</span>
        </p>
      </div>
    </main>
  </div>
</template>
