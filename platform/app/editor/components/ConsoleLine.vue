<script setup>
// One entry in the console's output: a line of game output or an editor
// message, a separator ("Run · 1:47:24 PM"), or an error with its traceback.
// The markup (classes, data-level, the .ts span) is what editor.css styles.
import ConsoleIcon from './ConsoleIcon.vue';
import ConsoleText from './ConsoleText.vue';

defineProps({
  /** {kind: 'text' | 'separator' | 'error', cls, level, ts, text, parts, trace} */
  line: { type: Object, required: true },
  timestamps: Boolean,
  hidden: Boolean,
});
</script>

<!-- Children are written without whitespace between them: lines are pre-wrap. -->
<template>
  <div v-if="line.kind === 'separator'" class="line separator" data-level="meta" :hidden="hidden"><span>{{ line.text }}</span></div>
  <div v-else-if="line.kind === 'error'" class="line error-block" data-level="err" :hidden="hidden">
    <div class="error-title"><ConsoleIcon name="alert" :size="14" /><span><span class="ts" :hidden="!timestamps">{{ line.ts }}</span><ConsoleText :parts="line.parts" /></span></div>
    <pre v-if="line.trace" class="error-trace"><ConsoleText :parts="line.trace" /></pre>
  </div>
  <div v-else :class="line.cls" :data-level="line.level" :hidden="hidden"><span class="ts" :hidden="!timestamps">{{ line.ts }}</span><ConsoleText :parts="line.parts" /></div>
</template>
