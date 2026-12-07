<script setup lang="ts">
// The decision on a waiting ship: approving it (hours, a bonus multiplier, the evidence
// for the YSWS database, feedback) or sending it back with feedback. Emits
// done once it's decided.
const props = defineProps<{ data: any }>();
const emit = defineEmits<{ done: [] }>();

const TELESCREEN = 'https://telescreen.hackclub.com/';
const ship = props.data.ship;
const suggested: number = ship.suggestedHours;

const form = reactive<Record<string, any>>({
  hours: String(suggested), multiplier: '1', justification: '', features: '', additional: '', feedback: '',
});
const errors = reactive<Record<string, string>>({
  hours: '', multiplier: '', justification: '', features: '', additional: '', feedback: '', form: '',
});

const hrs = computed(() => Number(form.hours) || 0);
const fromHours = computed(() => Math.round(hrs.value * props.data.coinsPerHour));
const total = computed(() => fromHours.value + Math.round(fromHours.value * ((Number(form.multiplier) || 1) - 1)));
// 1, 1.1, 1.2 … up to the most that the site allows.
const multipliers = computed(() => Array.from({ length: Math.round(((props.data.maxMultiplier ?? 1) - 1) * 10) + 1 }, (_, i) => String(Math.round((1 + i / 10) * 10) / 10)));
// What a reviewer checks before approving (like Shipwrecked's checklist):
// Approve works once they're all ticked.
const CHECKS = [
  { key: 'played', text: 'I played the game, and it runs.' },
  { key: 'devlogs', text: 'The devlogs match what’s in the game.' },
  { key: 'hours', text: 'The hours look right in Telescreen.', link: true },
  { key: 'unique', text: 'It isn’t already in the Unified YSWS database.' },
];
const checked = reactive<Record<string, boolean>>({});
const allChecked = computed(() => CHECKS.every((c) => checked[c.key]));

// Common reasons to send a ship back: each adds its sentence to the feedback.
const REASONS = [
  'The game doesn’t start, or crashes.',
  'The devlogs don’t explain the hours.',
  'Some of the code isn’t in the repository.',
  'It’s too close to the tutorial or the game it remixes.',
];
function addReason(r: string) {
  form.feedback = form.feedback.trim() ? `${form.feedback.trim()} ${r}` : r;
}

const less = computed(() => hrs.value < suggested - 0.05);
const more = computed(() => hrs.value > suggested + 0.05);

const formEl = ref<HTMLFormElement | null>(null);
const formError = ref<HTMLElement | null>(null);
const approveEl = ref<HTMLButtonElement | null>(null);
const approving = ref(false);
const rejecting = ref(false);

/** Runs fn with a button showing it's busy. */
async function busy<T>(flag: Ref<boolean>, fn: () => Promise<T>) {
  flag.value = true;
  try {
    return await fn();
  } finally {
    flag.value = false;
  }
}

/** Shows an API error next to its field, or in the form's error line, and wiggles it. */
async function showError(err: any) {
  for (const k in errors) errors[k] = '';
  const field = err?.data?.field;
  errors[field && field in errors && field !== 'form' ? field : 'form'] = err?.message || String(err);
  await nextTick();
  const input = field ? (formEl.value?.elements.namedItem(field) as HTMLElement | null) : null;
  replay(input || formError.value || formEl.value, 'c-nope');
  input?.focus();
}

async function approve() {
  if (approving.value) return;
  if (!allChecked.value) {
    showError({ message: 'Tick each check before you approve.' });
    return;
  }
  try {
    const r = await busy(approving, () => send(`/api/review/ships/${ship.id}/approve`, {
      hours: form.hours, multiplier: form.multiplier, justification: form.justification, features: form.features, additional: form.additional, feedback: form.feedback,
    }));
    burst(approveEl.value, 24);
    toast(`Approved. ${props.data.owner?.displayName || 'The maker'} gets ${r.coins} coins.`, 'good');
    emit('done');
  } catch (err) {
    showError(err);
  }
}

async function reject() {
  try {
    await busy(rejecting, () => send(`/api/review/ships/${ship.id}/reject`, { feedback: form.feedback }));
    toast('The ship was sent back with your feedback.');
    emit('done');
  } catch (err) {
    showError(err);
  }
}
</script>

<template>
  <form ref="formEl" class="panel decide" novalidate @submit.prevent="approve">
    <h3>Your decision</h3>
    <div class="row">
      <div class="field"><label>Hours <span class="subtle">(the rules allow {{ hoursText(suggested) }})</span></label><input v-model="form.hours" class="c-input" name="hours" type="number" min="0" max="1000" step="0.1" inputmode="decimal"><span class="error" data-error-for="hours">{{ errors.hours }}</span></div>
      <div v-if="multipliers.length > 1" class="field"><label>Quality bonus</label><select v-model="form.multiplier" class="c-input" name="multiplier"><option v-for="m in multipliers" :key="m" :value="m">{{ m === '1' ? 'None' : `×${m}` }}</option></select><span class="error" data-error-for="multiplier">{{ errors.multiplier }}</span></div>
      <div class="grow" />
      <b class="big-hours">+<CoinAmount :n="total" /></b>
    </div>
    <div class="field" :hidden="!less && !more">
      <label>{{ more ? 'Why more than the rules allow' : 'Deflation justification' }}</label>
      <span class="hint">{{ more
        ? `The rules allow ${hoursText(suggested)} for this ship (only coding counts: art and sound time doesn’t, and AI coding counts a third). Say why it deserves more.`
        : `Why you approved fewer than ${hoursText(suggested)}: what you saw, and what you didn’t count. When in doubt, approve fewer hours.` }}</span>
      <textarea v-model="form.justification" class="c-input area wide" name="justification" maxlength="2000" />
      <span class="error" data-error-for="justification">{{ errors.justification }}</span>
    </div>
    <div class="field">
      <label>Specific technical features</label>
      <span class="hint">For the YSWS database; the maker doesn’t see it. What took real work, for example realtime multiplayer, procedurally generated levels or save files, not “a fun game”.</span>
      <textarea v-model="form.features" class="c-input area wide" name="features" maxlength="1000" required placeholder="Realtime multiplayer, procedurally generated levels, save files…" />
      <span class="error" data-error-for="features">{{ errors.features }}</span>
    </div>
    <div class="field">
      <label>Additional justification <span class="subtle">(optional, for the YSWS database)</span></label>
      <textarea v-model="form.additional" class="c-input area wide" name="additional" maxlength="2000" />
      <span class="error" data-error-for="additional">{{ errors.additional }}</span>
    </div>
    <div class="field">
      <label>Feedback for the maker</label>
      <textarea v-model="form.feedback" class="c-input area wide" name="feedback" maxlength="2000" placeholder="What did you like? What should they try next? Feedback is required if the ship needs changes." />
      <div class="row reasons"><span class="fine">Needs changes?</span><button v-for="r in REASONS" :key="r" type="button" class="c-btn small" @click="addReason(r)">{{ r }}</button></div>
      <CharCounter :value="form.feedback" :max="2000" />
      <span class="error" data-error-for="feedback">{{ errors.feedback }}</span>
    </div>
    <fieldset class="checks">
      <legend>Before you approve</legend>
      <label v-for="c in CHECKS" :key="c.key" class="check"><input v-model="checked[c.key]" type="checkbox" :name="`check-${c.key}`"><span>{{ c.text }}<template v-if="c.link"> <a :href="TELESCREEN" rel="noopener" target="_blank">Open Telescreen</a></template></span></label>
    </fieldset>
    <p ref="formError" class="error" data-error-for="form">{{ errors.form }}</p>
    <div class="decide-actions">
      <button ref="approveEl" type="submit" :class="['c-btn', 'green', 'big', 'cta', { busy: approving }]" value="approve" :disabled="approving" :aria-disabled="!allChecked" :title="allChecked ? '' : 'Tick each check first'"><span v-if="approving" class="spinner" aria-hidden="true" /><Icon name="check" :size="18" />Approve</button>
      <button type="button" :class="['c-btn', 'danger', 'big', { busy: rejecting }]" :disabled="rejecting" @click="reject"><span v-if="rejecting" class="spinner" aria-hidden="true" /><Icon name="x" :size="18" />Needs changes</button>
    </div>
  </form>
</template>
