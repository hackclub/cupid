<script setup>
// A setting with a list of choices. options: [[value, label]]; values can be
// numbers, so the <select> works with their strings.
import { computed } from 'vue';

const props = defineProps({
  modelValue: { type: null, default: undefined },
  options: { type: Array, required: true },
});
const emit = defineEmits(['update:modelValue']);

const selected = computed({
  get: () => String(props.modelValue),
  set: (v) => emit('update:modelValue', props.options.find(([value]) => String(value) === v)?.[0]),
});
</script>

<template>
  <select v-model="selected" class="select">
    <option v-for="[value, label] in props.options" :key="String(value)" :value="String(value)">{{ label }}</option>
  </select>
</template>
