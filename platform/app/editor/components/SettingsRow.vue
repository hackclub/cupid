<script setup>
// One setting: its label and description, and its control.
//   row: {key?, label, desc?, descLink?: {href, text}, control: {type, ...}}
// control types: switch, select {options}, segmented {options},
// stepper {min, max, step?, unit?}, hackatime (the Hackatime row's own).
import SettingsSwitch from './SettingsSwitch.vue';
import SettingsSelect from './SettingsSelect.vue';
import SettingsSegmented from './SettingsSegmented.vue';
import SettingsStepper from './SettingsStepper.vue';
import HackatimeSetting from './HackatimeSetting.vue';

const props = defineProps({
  row: { type: Object, required: true },
  modelValue: { type: null, default: undefined },
});
const emit = defineEmits(['update:modelValue']);
const set = (v) => emit('update:modelValue', v);
</script>

<template>
  <div class="setting-row">
    <div class="setting-text">
      <div class="setting-label">{{ props.row.label }}</div>
      <div v-if="props.row.desc" class="setting-desc"><span v-if="props.row.descLink"><a :href="props.row.descLink.href" target="_blank" rel="noopener">{{ props.row.descLink.text }}</a>{{ props.row.desc }}</span><template v-else>{{ props.row.desc }}</template></div>
    </div>
    <div class="setting-control">
      <SettingsSwitch v-if="props.row.control.type === 'switch'" :model-value="props.modelValue" @update:model-value="set" />
      <SettingsSelect v-else-if="props.row.control.type === 'select'" :model-value="props.modelValue" :options="props.row.control.options" @update:model-value="set" />
      <SettingsSegmented v-else-if="props.row.control.type === 'segmented'" :model-value="props.modelValue" :options="props.row.control.options" @update:model-value="set" />
      <SettingsStepper
        v-else-if="props.row.control.type === 'stepper'"
        :model-value="props.modelValue"
        :min="props.row.control.min"
        :max="props.row.control.max"
        :step="props.row.control.step"
        :unit="props.row.control.unit"
        @update:model-value="set"
      />
      <HackatimeSetting v-else-if="props.row.control.type === 'hackatime'" />
    </div>
  </div>
</template>
