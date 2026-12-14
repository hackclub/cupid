<script setup lang="ts">
// An admin's grade for a reviewer's work (src/reviews.js GRADES): their
// decision on a ship, or their sending it to an admin. The grade, what it
// pays, feedback the reviewer sees and a note they don't. The parent keeps
// `check` and sends it with the decision.
const props = defineProps<{
  check: { grade: string; feedback: string; note: string };
  by: string;
  pay: { coins: number; longHours: number; longBonus: number; qualityBonus: number } | null;
  hours: number;
  errors?: Record<string, string>;
  canReturn?: boolean;
}>();

const GRADE_LABELS = [['accepted', 'Accepted'], ['high-quality', 'High quality'], ['declined', 'Not accepted']];
const coins = computed(() => {
  const { pay, check } = props;
  if (!pay || !check.grade || check.grade === 'declined') return 0;
  return pay.coins + (props.hours > pay.longHours ? pay.longBonus : 0) + (check.grade === 'high-quality' ? pay.qualityBonus : 0);
});
</script>

<template>
  <fieldset class="checks grade">
    <legend>Grade {{ by }}’s review</legend>
    <!-- eslint-disable-next-line vue/no-mutating-props -- the parent's reactive check, filled in here -->
    <label v-for="[g, label] in GRADE_LABELS" :key="g" class="check"><input v-model="check.grade" type="radio" name="grade" :value="g"><span>{{ label }}</span></label>
    <span class="error" data-error-for="grade">{{ errors?.grade }}</span>
    <p class="fine">{{ by }} gets <CoinAmount :n="coins" /> for this review.</p>
    <div class="field mt-8">
      <label for="check-feedback">Feedback for {{ by }}</label>
      <span class="hint">{{ by }} sees this on their review page. You must write feedback if you mark the review Not accepted<template v-if="canReturn"> or put the ship back in the queue</template>.</span>
      <!-- eslint-disable-next-line vue/no-mutating-props -->
      <textarea id="check-feedback" v-model="check.feedback" class="c-input area wide" name="checkFeedback" maxlength="2000" />
      <span class="error" data-error-for="checkFeedback">{{ errors?.checkFeedback }}</span>
    </div>
    <div class="field">
      <label for="check-note">Note for admins</label>
      <span class="hint">{{ by }} doesn’t see this note.</span>
      <!-- eslint-disable-next-line vue/no-mutating-props -->
      <textarea id="check-note" v-model="check.note" class="c-input area wide" name="checkNote" maxlength="2000" />
      <span class="error" data-error-for="checkNote">{{ errors?.checkNote }}</span>
    </div>
  </fieldset>
</template>
