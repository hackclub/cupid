<script setup>
// The first-run screen: what the editor shows, over the whole page, when
// this browser has no projects (a first visit, or after deleting them
// all). Offers Blank plus the examples from examples/index.json in a
// separate Examples category, a prominent link to the guides, a project
// name field, and opening an existing .love / .zip archive.
// store.js's startFirstGame creates the project the same way the Projects
// dialog does. Its words are in first-run-text.js.
import { onMounted, ref, shallowRef } from 'vue';
import TEXT from '../first-run-text.js';
import { BLANK, loadExampleIndex } from '../templates.js';
import { openArchiveAsProject, siteUrl, startFirstGame } from '../store.js';
import EditorBrand from './EditorBrand.vue';
import EditorIcon from './EditorIcon.vue';

const examples = shallowRef([]);
const chosen = shallowRef(BLANK);
const name = ref(TEXT.defaultName);
const busy = ref(false);
const archiveInput = ref(null);

const link = (path) => `${siteUrl()}${path}`;
const defaultNameFor = (t) => (t === BLANK ? TEXT.defaultName : t.name);

onMounted(async () => {
  examples.value = await loadExampleIndex();
});

/** The name follows the template until someone types their own. */
function choose(t) {
  const prevDefault = defaultNameFor(chosen.value);
  if (!name.value.trim() || name.value === prevDefault) name.value = defaultNameFor(t);
  chosen.value = t;
}

async function start() {
  if (busy.value) return;
  busy.value = true;
  try {
    await startFirstGame(chosen.value, name.value.trim() || defaultNameFor(chosen.value));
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
            <div class="first-run-guide">
              <div class="first-run-guide-copy">
                <span class="first-run-guide-icon"><EditorIcon name="book" :size="16" /></span>
                <div class="first-run-guide-text">
                  <strong>{{ TEXT.guideTitle }}</strong>
                  <span>{{ TEXT.guideText }}</span>
                </div>
              </div>
              <a class="btn pink first-run-guide-btn" :href="link('/guides')" target="_blank" rel="noopener">
                <span>{{ TEXT.guideCta }}</span>
                <EditorIcon name="popout" :size="13" />
              </a>
            </div>
            <div class="field">
              <span id="first-run-blank" class="section-title">{{ TEXT.blankLabel }}</span>
              <div class="first-run-blank" role="group" aria-labelledby="first-run-blank">
                <button
                  type="button"
                  class="template-card template-blank"
                  :data-choice="BLANK.id"
                  :aria-pressed="String(BLANK === chosen)"
                  @click="choose(BLANK)"
                  @dblclick="start"
                >
                  <strong>{{ BLANK.name }}</strong>
                  <span>{{ BLANK.description }}</span>
                </button>
              </div>
            </div>
            <div v-if="examples.length" class="field">
              <span id="first-run-examples" class="section-title">{{ TEXT.examplesLabel }}</span>
              <div class="template-grid first-run-examples" role="group" aria-labelledby="first-run-examples">
                <button
                  v-for="t in examples"
                  :key="t.id || t.name"
                  type="button"
                  class="template-card"
                  :data-choice="t.id"
                  :aria-pressed="String(t === chosen)"
                  @click="choose(t)"
                  @dblclick="start"
                >
                  <strong>{{ t.name }}</strong>
                  <span>{{ t.description }}</span>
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
          <a :href="link('/docs/cupid')" target="_blank" rel="noopener">{{ TEXT.docsLink }}</a>
          <span aria-hidden="true">·</span>
          <span>{{ TEXT.dropHint }}</span>
        </p>
      </div>
    </main>
  </div>
</template>
