<script setup>
// The settings dialog's body: sections on the left, rows of label + control
// on the right, and a search box that filters rows across all sections.
// It renders the nav and the content side by side, into the
// <div class="settings-layout"> it's mounted in (settings-dialog.js).
//   sections: [{id, label, icon, rows: [row], searchable?} | {id, label, icon, shortcuts, searchable: false}]
//   section: the one to show first
import { computed, provide, reactive, ref, onUnmounted } from 'vue';
import { confirmDialog } from '../ui.js';
import { settings } from '../settings.js';
import EditorIcon from './EditorIcon.vue';
import SettingsRow from './SettingsRow.vue';
import SettingsShortcuts from './SettingsShortcuts.vue';

const props = defineProps({
  sections: { type: Array, required: true },
  section: { type: String, default: 'appearance' },
});

// The settings' values, kept up to date while the dialog is open.
const values = reactive(settings.all());
const offSettings = settings.onChange((key, value) => { values[key] = value; });

// Whether the settings are still open, for the Hackatime row's Connect flow,
// which carries on while they are (settings-dialog.js unmounts this when the
// dialog closes).
const open = ref(true);
provide('cupid.settingsOpen', open);

onUnmounted(() => {
  offSettings();
  open.value = false;
});

const current = ref(props.sections.some((s) => s.id === props.section) ? props.section : 'appearance');
const query = ref('');
const content = ref(null);

const q = computed(() => query.value.trim().toLowerCase());
const shown = computed(() => props.sections.find((s) => s.id === current.value));
const descText = (r) => (r.descLink ? `${r.descLink.text}${r.desc}` : r.desc || '');
const matches = computed(() => {
  if (!q.value) return [];
  return props.sections
    .filter((s) => s.searchable !== false)
    .map((s) => ({ section: s, rows: s.rows.filter((r) => `${r.label} ${descText(r)} ${r.keywords || ''} ${s.label}`.toLowerCase().includes(q.value)) }))
    .filter((m) => m.rows.length);
});

const rowKey = (r) => r.key || r.label;

function pick(id) {
  current.value = id;
  query.value = '';
  if (content.value) content.value.scrollTop = 0;
}

async function reset() {
  if (await confirmDialog({ title: 'Reset settings', message: 'Put every setting back to its default?', okLabel: 'Reset' })) settings.reset();
}
</script>

<template>
  <nav class="settings-nav" aria-label="Settings sections">
    <button v-for="s in props.sections" :key="s.id" type="button" :data-id="s.id" :aria-current="String(!q && s.id === current)" @click="pick(s.id)"><EditorIcon :name="s.icon" :size="15" />{{ s.label }}</button>
    <div class="nav-spacer" />
    <button type="button" @click="reset"><EditorIcon name="restart" :size="15" />Reset to defaults</button>
  </nav>
  <div ref="content" class="settings-content">
    <div class="settings-search">
      <EditorIcon name="search" :size="14" />
      <input v-model="query" class="input" type="search" placeholder="Search settings" aria-label="Search settings" spellcheck="false">
    </div>
    <template v-if="q">
      <div v-for="m in matches" :key="m.section.id" class="settings-section">
        <h3>{{ m.section.label }}</h3>
        <SettingsRow v-for="r in m.rows" :key="rowKey(r)" :row="r" :model-value="r.key ? values[r.key] : undefined" @update:model-value="(v) => settings.set(r.key, v)" />
      </div>
      <div v-if="!matches.length" class="settings-empty">No settings match your search.</div>
    </template>
    <div v-else :key="shown.id" class="settings-section">
      <h3>{{ shown.label }}</h3>
      <SettingsShortcuts v-if="shown.shortcuts" :groups="shown.shortcuts" />
      <template v-else>
        <SettingsRow v-for="r in shown.rows" :key="rowKey(r)" :row="r" :model-value="r.key ? values[r.key] : undefined" @update:model-value="(v) => settings.set(r.key, v)" />
      </template>
    </div>
  </div>
</template>
