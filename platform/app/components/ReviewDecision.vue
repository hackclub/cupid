<script setup lang="ts">
// The decision on a waiting ship: approving it (hours, a bonus multiplier, the evidence
// for the YSWS database, feedback) or sending it back with feedback. Both
// need justification notes, as in Ari: internal, and 100 characters or more
// to approve. A
// reviewer can also send it to an admin, or report it as possible fraud,
// with a reason and what they would do (the form filled in as that
// decision), or that they don't know. An admin can also reject the game for good
// (Stardance's permanent rejection): it can't be shipped again, and the
// feedback is the reason. Emits done once it's decided or sent. What
// they've typed is kept in this browser until then (utils/drafts.ts), so
// leaving the page and coming back finds it again.
//
// A reviewer's decision doesn't go to the maker: it waits for an admin
// (src/reviews.js). An admin opens the ship to find the form filled in
// with it, changes what they want, sends it out and grades the review in
// the same step, or puts the ship back in the queue.
const props = defineProps<{ data: any; check?: { grade: string; feedback: string; note: string } }>();
const emit = defineEmits<{ done: [] }>();

const ship = props.data.ship;
// What goes to the YSWS database as the screenshot: the ship's, or (ships from before) the cover.
const shot = ship.screenshot || props.data.game?.thumbnail || null;
const suggested: number = ship.suggestedHours;

// The duplicate check found the game's code elsewhere: approving needs a
// reason, unless an admin already gave one for these matches.
const dup = ship.duplicates || {};
const matches: any[] = dup.matches || [];
const allCleared = matches.every((m) => (dup.cleared || []).includes(`${m.source}:${m.id}`));

// The reviewer's decision that waits for this admin to check it.
const review = props.data.admin ? props.data.review : null;
const draft = review?.draft || {};
const text = (v: any) => (v == null ? '' : String(v));
const form = reactive<Record<string, any>>({
  hours: draft.hours != null ? String(draft.hours) : String(suggested), multiplier: text(draft.multiplier || 1), justification: text(draft.justification),
  features: text(draft.features), auditNote: text(draft.auditNote), feedback: text(draft.feedback),
  duplicateJustification: text(draft.duplicateJustification) || (allCleared ? dup.justification || '' : ''), reason: '', suggest: '',
});
// The admin's grade for the review (src/reviews.js GRADES), with feedback
// the reviewer sees and a note they don't. A reviewer who sent the ship to
// an admin is graded in the hold's panel, which passes its check in.
const held = review?.decision === 'held';
// What the reviewer who held it would do (src/ships.js readSuggestion).
const WOULD: Record<string, string> = { approved: 'approve it', rejected: 'send it back', final: 'reject the game for good' };
const would = held && draft.suggest && draft.suggest !== 'unsure'
  ? (draft.suggest === 'approved' ? `approve it (${hoursText(draft.hours)})` : WOULD[draft.suggest]) : null;
const check = props.check ?? reactive({ grade: '', feedback: '', note: '' });
const checkBody = () => (review ? { check: { ...check } } : {});
// The draft: the form and whether the reason's field is open, per reviewer and ship.
const sendKind = ref<'admin' | 'fraud' | null>(null);
const draftKey = `review.${useAccount().account.value.user?.username ?? 'reviewer'}.${ship.id}`;
const blank = JSON.stringify({ ...form, sendKind: null });
const restoredAt = ref<number | null>(null);
let restoring = true;
onMounted(() => {
  const d = loadDraft<Record<string, any>>(draftKey);
  if (d?.value && typeof d.value === 'object') {
    for (const k of Object.keys(form)) if (typeof d.value[k] === 'string') form[k] = d.value[k];
    if (d.value.sendKind === 'admin' || d.value.sendKind === 'fraud') sendKind.value = d.value.sendKind;
    restoredAt.value = d.at;
  }
  nextTick(() => { restoring = false; });
});
watch([form, sendKind], () => {
  if (restoring) return;
  const now = JSON.stringify({ ...form, sendKind: sendKind.value });
  saveDraft(draftKey, { ...form, sendKind: sendKind.value }, now === blank);
  restoredAt.value = null; // the note goes once it's edited
}, { deep: true });
function discardDraft() {
  Object.assign(form, JSON.parse(blank));
  sendKind.value = null;
  restoredAt.value = null;
  clearDraft(draftKey);
}

const errors = reactive<Record<string, string>>({
  hours: '', multiplier: '', justification: '', features: '', auditNote: '', feedback: '', duplicateJustification: '', reason: '', kind: '', suggest: '', form: '',
  grade: '', checkFeedback: '', checkNote: '',
});

// Characters of justification notes an approval needs (src/ships.js).
const AUDIT_MIN = 100;
const auditLength = computed(() => [...form.auditNote.trim()].length);

const hrs = computed(() => Number(form.hours) || 0);
const fromHours = computed(() => Math.round(hrs.value * props.data.coinsPerHour));
const total = computed(() => fromHours.value + Math.round(fromHours.value * ((Number(form.multiplier) || 1) - 1)));
// 1, 1.1, 1.2 … up to the most that the site allows.
const multipliers = computed(() => Array.from({ length: Math.round(((props.data.maxMultiplier ?? 1) - 1) * 10) + 1 }, (_, i) => String(Math.round((1 + i / 10) * 10) / 10)));
// What a reviewer checks before approving (like Shipwrecked's checklist):
// Approve works once they're all ticked. Each one can be checked on this
// page: reviewers don't get Telescreen or the maker's heartbeats. Cupid
// looks for duplicates by itself.
const CHECKS = [
  { key: 'played', text: 'I played the game, and it runs.' },
  { key: 'devlogs', text: 'The devlogs match what’s in the game.' },
  { key: 'hours', text: 'The hours fit the work in the devlogs and commits.' },
  // The ship's screenshot goes to the YSWS database (ships from before it send the cover).
  { key: 'screenshot', text: 'The screenshot is of the running game, not artwork.' },
];
const checked = reactive<Record<string, boolean>>({});
const allChecked = computed(() => CHECKS.every((c) => checked[c.key]));

// The technical features from the game's earlier ships: a button adds one to
// this ship's, which they can still change. Nothing is filled in by itself,
// since the text goes to the YSWS database for this ship.
const { pastFeatures, pastNotes } = useShipView(toRef(props, 'data'));
const allPast = ref(false);
const shownPast = computed(() => (allPast.value ? pastFeatures.value : pastFeatures.value.slice(0, 1)));
const usesFeatures = (text: string) => form.features.includes(text.trim());
function addFeatures(text: string) {
  if (usesFeatures(text)) return;
  form.features = form.features.trim() ? `${form.features.trim()}\n${text.trim()}` : text.trim();
}

// The justification notes from the game's earlier ships, only to read: each
// ship needs its own, since they say what was checked and why its hours fit.
const allNotes = ref(false);
const shownNotes = computed(() => (allNotes.value ? pastNotes.value : pastNotes.value.slice(0, 1)));

// The reviewer's own feedback presets (src/reviews.js, only they see them):
// each button adds its text to the feedback, which they can still change.
type Preset = { label: string; body: string };
const presets = ref<Preset[]>(props.data.presets || []);
const editingPresets = ref(false);
const presetDraft = ref<Preset[]>([]);
const savingPresets = ref(false);
const presetError = ref('');
function addReason(r: string) {
  form.feedback = form.feedback.trim() ? `${form.feedback.trim()} ${r}` : r;
}
function editPresets() {
  if (editingPresets.value) {
    editingPresets.value = false;
    return;
  }
  presetDraft.value = presets.value.map((p) => ({ ...p }));
  if (!presetDraft.value.length) presetDraft.value.push({ label: '', body: '' });
  presetError.value = '';
  editingPresets.value = true;
}
async function savePresets() {
  if (savingPresets.value) return;
  // Rows left blank go; the rest keep their places, so an error's field names the right row.
  presetDraft.value = presetDraft.value.filter((p) => p.label.trim() || p.body.trim());
  presetError.value = '';
  try {
    const r = await busy(savingPresets, () => send<{ presets: Preset[] }>('/api/review/presets', { presets: presetDraft.value }, 'PUT'));
    presets.value = r.presets;
    editingPresets.value = false;
    toast('Presets saved.', 'good');
  } catch (err: any) {
    presetError.value = err?.message || String(err);
    await nextTick();
    const input = err?.data?.field ? (formEl.value?.elements.namedItem(err.data.field) as HTMLElement | null) : null;
    replay(input || formEl.value, 'c-nope');
    input?.focus();
  }
}

const less = computed(() => hrs.value < suggested - 0.05);
const more = computed(() => hrs.value > suggested + 0.05);

const formEl = ref<HTMLFormElement | null>(null);
const formError = ref<HTMLElement | null>(null);
const approveEl = ref<HTMLButtonElement | null>(null);
const approving = ref(false);
const rejecting = ref(false);
// Rejecting for good asks once more, in a box under the buttons.
const confirmingFinal = ref(false);
const rejectingFinal = ref(false);
// sendKind: sending it to an admin ('admin') or reporting fraud ('fraud') shows the reason's field.
const holding = ref(false);
// Fraud isn't approved: a reviewer who switches to it picks again.
watch(sendKind, (k) => {
  if (k === 'fraud' && form.suggest === 'approved') form.suggest = '';
});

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
  const named = field ? formEl.value?.elements.namedItem(field) : null;
  // A group of radio buttons (what they'd do) comes back as a list: its first one.
  const input = (named instanceof RadioNodeList ? named[0] : named) as HTMLElement | null | undefined;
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
      hours: form.hours, multiplier: form.multiplier, justification: form.justification, features: form.features, auditNote: form.auditNote, feedback: form.feedback,
      duplicateJustification: matches.length ? form.duplicateJustification : undefined, ...checkBody(),
    }));
    clearDraft(draftKey);
    if (r.review) {
      toast('Your review was sent to an admin to check.', 'good');
    } else {
      burst(approveEl.value, 24);
      toast(`Approved. ${props.data.owner?.displayName || 'The maker'} gets ${r.coins} coins.`, 'good');
    }
    emit('done');
  } catch (err) {
    showError(err);
  }
}

async function hold() {
  if (!sendKind.value || holding.value) return;
  try {
    // With what they'd do, the decision's fields go too, for the admin to start from.
    await busy(holding, () => send(`/api/review/ships/${ship.id}/hold`, {
      kind: sendKind.value, reason: form.reason, suggest: form.suggest || undefined,
      hours: form.hours, multiplier: form.multiplier, justification: form.justification, features: form.features, auditNote: form.auditNote,
      feedback: form.feedback, duplicateJustification: matches.length ? form.duplicateJustification : undefined,
    }));
    clearDraft(draftKey);
    toast(sendKind.value === 'fraud' ? 'Reported to the admins.' : 'Sent to the admins.');
    emit('done');
  } catch (err) {
    showError(err);
  }
}

// Putting the ship back in the queue: the review doesn't count, and the
// grade's feedback tells the reviewer why.
const returning = ref(false);
async function putBack() {
  if (returning.value) return;
  try {
    await busy(returning, () => send(`/api/review/ships/${ship.id}/return`, { feedback: check.feedback, note: check.note }));
    clearDraft(draftKey);
    toast('The ship is back in the queue.');
    emit('done');
  } catch (err) {
    showError(err);
  }
}

async function reject(final = false) {
  const flag = final ? rejectingFinal : rejecting;
  if (flag.value) return;
  try {
    const r = await busy(flag, () => send(`/api/review/ships/${ship.id}/reject`, { feedback: form.feedback, auditNote: form.auditNote, final, ...checkBody() }));
    clearDraft(draftKey);
    toast(r.review ? 'Your review was sent to an admin to check.' : final ? 'Rejected. The game can’t be shipped again.' : 'The ship was sent back with your feedback.');
    emit('done');
  } catch (err) {
    confirmingFinal.value = false;
    showError(err);
  }
}
</script>

<template>
  <form ref="formEl" class="panel decide" novalidate @submit.prevent="approve">
    <h3>{{ review ? 'Check the review' : 'Your decision' }}</h3>
    <p v-if="held && would" class="notice mt-8"><b>{{ review.by }}</b> sent this ship to an admin {{ timeAgo(review.createdAt) }} and would <b>{{ would }}</b>. Their review is filled in below. Grade the hold above, then decide the ship here or send it back to the reviewers.</p>
    <p v-else-if="held" class="notice mt-8"><b>{{ review.by }}</b> sent this ship to an admin {{ timeAgo(review.createdAt) }}{{ draft.suggest === 'unsure' ? ' and didn’t know what to do' : '' }}. Grade that above, then decide the ship here or send it back to the reviewers.</p>
    <p v-else-if="review" class="notice mt-8"><b>{{ review.by }}</b> chose <b>{{ review.decision === 'approved' ? `Approve (${hoursText(draft.hours)})` : 'Needs changes' }}</b> {{ timeAgo(review.createdAt) }}. Their review is filled in below. Change what you want, grade the review, and send the decision out.</p>
    <p v-if="restoredAt" class="draft-note fine">This is what you wrote {{ timeAgo(restoredAt) }} and didn’t send. <button type="button" class="c-btn small" @click="discardDraft">Discard it</button></p>
    <div class="row">
      <div class="field"><label>Hours <span class="subtle">(Hackatime tracked {{ hoursText(suggested) }})</span></label><input v-model="form.hours" class="c-input" name="hours" type="number" min="0" max="1000" step="0.1" inputmode="decimal"><span class="error" data-error-for="hours">{{ errors.hours }}</span></div>
      <div v-if="multipliers.length > 1" class="field"><label>Quality bonus</label><select v-model="form.multiplier" class="c-input" name="multiplier"><option v-for="m in multipliers" :key="m" :value="m">{{ m === '1' ? 'None' : `×${m}` }}</option></select><span class="error" data-error-for="multiplier">{{ errors.multiplier }}</span></div>
      <div class="grow" />
      <b class="big-hours">+<CoinAmount :n="total" /></b>
    </div>
    <div class="field" :hidden="!less && !more">
      <label>{{ more ? 'Why more than Hackatime tracked' : 'Deflation justification' }}</label>
      <textarea
        v-model="form.justification" class="c-input area wide" name="justification" maxlength="2000"
        :placeholder="more
          ? `Hackatime tracked ${hoursText(suggested)} for this ship. Say why it deserves more.`
          : `Why you approved fewer than ${hoursText(suggested)}: what you saw, and what you didn’t count. When in doubt, approve fewer hours.`"
      />
      <span class="error" data-error-for="justification">{{ errors.justification }}</span>
    </div>
    <div v-if="matches.length" class="field">
      <label>Duplicate justification</label>
      <textarea v-model="form.duplicateJustification" class="c-input area wide" name="duplicateJustification" maxlength="2000" placeholder="This game’s code is already somewhere else (see Duplicates above). Say what this ship adds, in 40 characters or more. It goes to the YSWS database." />
      <span class="error" data-error-for="duplicateJustification">{{ errors.duplicateJustification }}</span>
    </div>
    <div class="field">
      <label>Specific technical features</label>
      <textarea v-model="form.features" class="c-input area wide" name="features" maxlength="1000" required placeholder="For the YSWS database; the maker doesn’t see it. What took real work, for example realtime multiplayer, procedurally generated levels or save files, not “a fun game”." />
      <CharCounter :value="form.features" :max="1000" />
      <div v-if="pastFeatures.length" class="past-features">
        <div v-for="s in shownPast" :key="s.id" class="past-feature">
          <div class="row between">
            <span class="fine">From v{{ s.gameVersion }}, {{ s.status === 'approved' ? 'approved' : 'sent back' }} {{ timeAgo(s.reviewedAt || s.createdAt) }}</span>
            <button type="button" class="c-btn small" :disabled="usesFeatures(s.features)" @click="addFeatures(s.features)">{{ usesFeatures(s.features) ? 'Added' : 'Use this' }}</button>
          </div>
          <p class="prose">{{ s.features }}</p>
        </div>
        <button v-if="pastFeatures.length > 1" type="button" class="c-btn small ghost" :aria-expanded="String(allPast)" @click="allPast = !allPast">{{ allPast ? 'Show only the latest' : `Show ${pastFeatures.length - 1} more from earlier ships` }}</button>
      </div>
      <span class="error" data-error-for="features">{{ errors.features }}</span>
    </div>
    <div class="field">
      <label>Justification notes</label>
      <textarea v-model="form.auditNote" class="c-input area wide" name="auditNote" maxlength="2000" required :placeholder="`Internal: the maker never sees them. What you checked, and why the hours fit the work. An approval needs ${AUDIT_MIN} characters; they go to the YSWS database as the additional justification.`" />
      <div class="counter" aria-live="polite">{{ auditLength }} / {{ AUDIT_MIN }} to approve</div>
      <div v-if="pastNotes.length" class="past-features past-notes">
        <div v-for="s in shownNotes" :key="s.id" class="past-feature">
          <span class="fine">Notes on v{{ s.gameVersion }}, {{ s.status === 'approved' ? `approved for ${hoursText(s.approvedHours)}` : 'sent back' }} by {{ s.reviewer || 'a reviewer' }} {{ timeAgo(s.reviewedAt || s.createdAt) }}</span>
          <p class="prose">{{ s.auditNote }}</p>
        </div>
        <button v-if="pastNotes.length > 1" type="button" class="c-btn small ghost" :aria-expanded="String(allNotes)" @click="allNotes = !allNotes">{{ allNotes ? 'Show only the latest' : `Show ${pastNotes.length - 1} more from earlier ships` }}</button>
      </div>
      <span class="error" data-error-for="auditNote">{{ errors.auditNote }}</span>
    </div>
    <div class="field">
      <label>Feedback for the maker</label>
      <textarea v-model="form.feedback" class="c-input area wide" name="feedback" maxlength="2000" placeholder="What did you like? What should they try next? Feedback is required if the ship needs changes." />
      <div class="row reasons">
        <span class="fine">Your presets:</span>
        <button v-for="(p, i) in presets" :key="i" type="button" class="c-btn small preset" :title="p.body" @click="addReason(p.body)">{{ p.label || p.body }}</button>
        <span v-if="!presets.length" class="fine subtle">none yet</span>
        <button type="button" class="c-btn small ghost" :aria-expanded="String(editingPresets)" aria-controls="preset-editor" @click="editPresets">{{ presets.length ? 'Edit presets' : 'Add presets' }}</button>
      </div>
      <div v-if="editingPresets" id="preset-editor" class="preset-editor">
        <p class="hint">Only you see these. Each one becomes a button that adds its text to the feedback.</p>
        <div v-for="(p, i) in presetDraft" :key="i" class="preset-row">
          <input v-model="p.label" class="c-input" :name="`preset-${i}-label`" maxlength="60" placeholder="Button name (optional)" @keydown.enter.prevent>
          <textarea v-model="p.body" class="c-input area" :name="`preset-${i}-body`" maxlength="2000" placeholder="The text it adds" />
          <button type="button" class="c-btn small ghost" @click="presetDraft.splice(i, 1)">Remove</button>
        </div>
        <div class="row">
          <button type="button" class="c-btn small" @click="presetDraft.push({ label: '', body: '' })">Add a preset</button>
          <button v-if="form.feedback.trim()" type="button" class="c-btn small" @click="presetDraft.push({ label: '', body: form.feedback.trim() })">Add the feedback above</button>
          <div class="grow" />
          <button type="button" class="c-btn small ghost" @click="editingPresets = false">Cancel</button>
          <button type="button" :class="['c-btn', 'small', { busy: savingPresets }]" :disabled="savingPresets" @click="savePresets"><span v-if="savingPresets" class="spinner" aria-hidden="true" />Save presets</button>
        </div>
        <p class="error">{{ presetError }}</p>
      </div>
      <CharCounter :value="form.feedback" :max="2000" />
      <span class="error" data-error-for="feedback">{{ errors.feedback }}</span>
    </div>
    <fieldset class="checks">
      <legend>Before you approve</legend>
      <template v-for="c in CHECKS" :key="c.key">
        <label class="check"><input v-model="checked[c.key]" type="checkbox" :name="`check-${c.key}`"><span>{{ c.text }}</span></label>
        <!-- The screenshot as it goes to the YSWS database; the full size opens in a new tab. -->
        <a v-if="c.key === 'screenshot' && shot" class="check-cover" :href="shot" target="_blank" rel="noopener" title="Open the screenshot"><img :src="shot" alt="The ship’s screenshot"></a>
      </template>
    </fieldset>
    <ReviewGrade v-if="review && !held" :check="check" :by="review.by" :pay="data.reviewPay" :hours="ship.hours" :errors="errors" can-return />
    <p ref="formError" class="error" data-error-for="form">{{ errors.form }}</p>
    <div class="decide-actions">
      <button ref="approveEl" type="submit" :class="['c-btn', 'green', 'big', 'cta', { busy: approving }]" value="approve" :disabled="approving" :aria-disabled="!allChecked" :title="allChecked ? '' : 'Tick each check first'"><span v-if="approving" class="spinner" aria-hidden="true" /><Icon name="check" :size="18" />Approve</button>
      <button type="button" :class="['c-btn', 'danger', 'big', { busy: rejecting }]" :disabled="rejecting" @click="reject()"><span v-if="rejecting" class="spinner" aria-hidden="true" /><Icon name="x" :size="18" />Needs changes</button>
      <button v-if="data.admin" type="button" class="c-btn ink big" :aria-expanded="String(confirmingFinal)" aria-controls="reject-final" @click="confirmingFinal = !confirmingFinal"><Icon name="flag" :size="18" />Reject</button>
    </div>
    <div v-if="data.admin && confirmingFinal" id="reject-final" class="notice bad mt-16">
      <p><b>Reject “{{ ship.gameTitle }}”?</b> {{ data.owner?.displayName || 'The maker' }} won’t be able to ship this game again. Your feedback goes to them as the reason, so say why.</p>
      <div class="row mt-8">
        <button type="button" :class="['c-btn', 'danger', { busy: rejectingFinal }]" :disabled="rejectingFinal" @click="reject(true)"><span v-if="rejectingFinal" class="spinner" aria-hidden="true" />Reject</button>
        <button type="button" class="c-btn ghost" @click="confirmingFinal = false">Cancel</button>
      </div>
    </div>
    <div v-if="review && !held" class="send-on mt-16 row">
      <span class="fine">Should another reviewer look at this ship?</span>
      <button type="button" :class="['c-btn', 'small', { busy: returning }]" :disabled="returning" @click="putBack"><span v-if="returning" class="spinner" aria-hidden="true" />Put the ship back in the queue</button>
    </div>
    <div v-if="!data.admin" class="send-on mt-16">
      <div class="row">
        <span class="fine">Not sure?</span>
        <button type="button" class="c-btn small" :aria-pressed="String(sendKind === 'admin')" @click="sendKind = sendKind === 'admin' ? null : 'admin'">Send to an admin</button>
        <button type="button" class="c-btn small" :aria-pressed="String(sendKind === 'fraud')" @click="sendKind = sendKind === 'fraud' ? null : 'fraud'">Report fraud</button>
      </div>
      <div v-if="sendKind" class="field mt-8">
        <label for="hold-reason">{{ sendKind === 'fraud' ? 'What looks like fraud' : 'What an admin should look at' }}</label>
        <textarea id="hold-reason" v-model="form.reason" class="c-input area wide" name="reason" maxlength="2000" placeholder="20 characters or more. The maker doesn’t see it: they still see “in review”." />
        <span class="error" data-error-for="reason">{{ errors.reason || errors.kind }}</span>
      </div>
      <fieldset v-if="sendKind" class="checks would mt-8">
        <legend>What would you do?</legend>
        <span class="hint">Fill in the decision above as you would send it: the admin starts from it. Pick “I don’t know” only if you really can’t tell.</span>
        <div class="row">
          <label v-if="sendKind !== 'fraud'" class="check"><input v-model="form.suggest" type="radio" name="suggest" value="approved"><span>Approve</span></label>
          <label class="check"><input v-model="form.suggest" type="radio" name="suggest" value="rejected"><span>Needs changes</span></label>
          <label class="check"><input v-model="form.suggest" type="radio" name="suggest" value="final"><span>Reject for good</span></label>
          <label class="check"><input v-model="form.suggest" type="radio" name="suggest" value="unsure"><span>I don’t know</span></label>
        </div>
        <span class="error" data-error-for="suggest">{{ errors.suggest }}</span>
      </fieldset>
      <div v-if="sendKind">
        <div class="row mt-8">
          <button type="button" :class="['c-btn', { busy: holding }]" :disabled="holding" @click="hold"><span v-if="holding" class="spinner" aria-hidden="true" />{{ sendKind === 'fraud' ? 'Report it' : 'Send it' }}</button>
        </div>
      </div>
    </div>
  </form>
</template>
