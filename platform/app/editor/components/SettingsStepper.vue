<script setup>
// A number with − and + buttons, kept between min and max.
const props = defineProps({
  modelValue: { type: Number, required: true },
  min: { type: Number, required: true },
  max: { type: Number, required: true },
  step: { type: Number, default: 1 },
  unit: { type: String, default: '' },
});
const emit = defineEmits(['update:modelValue']);

const change = (d) => emit('update:modelValue', Math.min(props.max, Math.max(props.min, props.modelValue + d)));
</script>

<template>
  <div class="number-stepper"><button type="button" aria-label="Decrease" @click="change(-props.step)">−</button><output>{{ `${props.modelValue}${props.unit}` }}</output><button type="button" aria-label="Increase" @click="change(props.step)">+</button></div>
</template>
