<script setup>
// The keyboard shortcuts section.
//   groups: [[title, [{label, keys: [[...combo]]}]]]
const props = defineProps({ groups: { type: Array, required: true } });
</script>

<template>
  <div class="shortcuts">
    <template v-for="([title, rows], g) in props.groups" :key="g">
      <h3>{{ title }}</h3>
      <div v-for="(r, i) in rows" :key="i" class="shortcut"><span>{{ r.label }}</span><span><template v-for="(combo, c) in r.keys" :key="c"><span v-if="c" class="setting-desc" style="display:inline;margin:0 6px">or</span><kbd v-for="(k, j) in combo" :key="j">{{ k }}</kbd></template></span></div>
    </template>
  </div>
</template>
