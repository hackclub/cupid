<script setup>
// The field in a prompt (ui.js promptDialog): its label, the text input, and
// the message that says what's wrong with what was typed. state is
// { value, error }; typing clears the error.
defineProps({
  state: { type: Object, required: true },
  label: { type: String, default: '' },
  title: { type: String, default: '' },
  placeholder: { type: String, default: '' },
});
</script>

<template>
  <div class="field">
    <label v-if="label">{{ label }}</label>
    <input
      v-model="state.value"
      type="text"
      class="input"
      :placeholder="placeholder"
      spellcheck="false"
      autocomplete="off"
      :aria-label="label || title || undefined"
      @input="state.error = ''"
    >
    <div class="field-error" role="alert">{{ state.error }}</div>
  </div>
</template>
