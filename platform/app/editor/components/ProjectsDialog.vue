<script setup>
// The Projects dialog's body (projects-dialog.js): your projects on the
// left, to open, rename, duplicate or delete, and a new project from a
// template on the right. It renders both columns into the
// <div class="projects-layout"> it's mounted in. store.js does the work
// (actions); this keeps the list up to date.
import { ref, shallowRef } from 'vue';
import { timeAgo } from '../ui.js';
import EditorIcon from './EditorIcon.vue';

const props = defineProps({
  /** The projects when the dialog opens: [{id, name, updated}] */
  projects: { type: Array, required: true },
  /** [BLANK, ...examples] (templates.js) */
  templates: { type: Array, required: true },
  /** {current(), open(p), create(template, name), rename(p), duplicate(p), remove(p)} */
  actions: { type: Object, required: true },
  /** Closes the dialog. */
  close: { type: Function, required: true },
});

const list = shallowRef(props.projects);
const blank = props.templates[0];
const examples = props.templates.slice(1);
const chosen = shallowRef(blank);
const name = ref('My Game');

const isCurrent = (p) => p.id === props.actions.current();

function open(p) {
  const current = isCurrent(p);
  props.close();
  if (!current) props.actions.open(p);
}

/** Rename, duplicate or delete; the list changes once it's done. */
async function act(action, p) {
  const next = await props.actions[action](p);
  // The last project is gone: the first-run screen takes over.
  if (next && !next.length) props.close();
  else if (next) list.value = next;
}

function choose(t) {
  const prevDefault = chosen.value === blank ? 'My Game' : chosen.value.name;
  if (!name.value.trim() || name.value === prevDefault) name.value = t === blank ? 'My Game' : t.name;
  chosen.value = t;
}

function create() {
  const n = name.value.trim() || chosen.value.name;
  props.close();
  props.actions.create(chosen.value, n);
}
</script>

<template>
  <div>
    <h3 class="section-title">Your projects</h3>
    <div class="project-list" role="list">
      <div
        v-for="p in list"
        :key="p.id"
        :class="['project-item', { current: isCurrent(p) }]"
        role="listitem"
        tabindex="0"
        @click="open(p)"
        @keydown.enter.self="open(p)"
      >
        <span class="preview-icon"><EditorIcon :name="isCurrent(p) ? 'folderOpen' : 'folder'" /></span>
        <div class="project-info">
          <div class="project-title">{{ p.name }}</div>
          <div class="project-meta">{{ isCurrent(p) ? 'Open now · ' : '' }}Edited {{ timeAgo(p.updated) }}</div>
        </div>
        <div class="project-actions">
          <button type="button" class="icon-btn small" title="Rename" :aria-label="`Rename ${p.name}`" @click.stop="act('rename', p)"><EditorIcon name="pencil" :size="15" /></button>
          <button type="button" class="icon-btn small" title="Duplicate" :aria-label="`Duplicate ${p.name}`" @click.stop="act('duplicate', p)"><EditorIcon name="copy" :size="15" /></button>
          <button type="button" class="icon-btn small" title="Delete" :aria-label="`Delete ${p.name}`" @click.stop="act('remove', p)"><EditorIcon name="trash" :size="15" /></button>
        </div>
      </div>
      <p v-if="!list.length" class="projects-footer-note">No projects yet.</p>
    </div>
  </div>
  <div>
    <h3 class="section-title">New project</h3>
    <button type="button" class="template-card template-blank" :aria-pressed="String(blank === chosen)" @click="choose(blank)" @dblclick="create">
      <strong>{{ blank.name }}</strong><span>{{ blank.description }}</span>
    </button>
    <template v-if="examples.length">
      <h4 class="section-title template-group-title">Examples</h4>
      <div class="template-grid" role="group" aria-label="Examples">
        <button v-for="t in examples" :key="t.id || t.name" type="button" class="template-card" :aria-pressed="String(t === chosen)" @click="choose(t)" @dblclick="create">
          <strong>{{ t.name }}</strong><span>{{ t.description }}</span>
        </button>
      </div>
    </template>
    <div class="new-project-row">
      <input v-model="name" class="input" type="text" placeholder="Project name" aria-label="New project name" spellcheck="false" @keydown.enter.prevent="create">
      <button type="button" class="btn primary" @click="create"><EditorIcon name="plus" />Create</button>
    </div>
  </div>
</template>
