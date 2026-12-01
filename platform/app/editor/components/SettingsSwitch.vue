<script setup>
// An on/off setting.
const props = defineProps({ modelValue: { type: Boolean, default: false } });
const emit = defineEmits(['update:modelValue']);
</script>

<template>
  <button type="button" class="switch" role="switch" :aria-checked="String(props.modelValue)" @click="emit('update:modelValue', !props.modelValue)" />
</template>
