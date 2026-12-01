<script setup>
// A few choices side by side. options: [[value, label, icon?]]
import SettingsIcon from './SettingsIcon.vue';

const props = defineProps({
  modelValue: { type: null, default: undefined },
  options: { type: Array, required: true },
});
const emit = defineEmits(['update:modelValue']);
</script>

<template>
  <div class="segmented" role="group">
    <button v-for="[value, label, iconName] in props.options" :key="String(value)" type="button" :aria-pressed="String(props.modelValue === value)" @click="emit('update:modelValue', value)"><SettingsIcon v-if="iconName" :name="iconName" :size="14" />{{ label }}</button>
  </div>
</template>
