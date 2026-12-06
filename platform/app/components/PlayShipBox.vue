<script setup lang="ts">
// Shipping, for the game's owner: the ship that waits for review (or what
// the last one got), the new time against what a ship needs, what's still
// missing, and the ship dialog (a note for the reviewer and a short survey).
const props = defineProps<{ game: any; config: any }>();
const emit = defineEmits<{ shipped: [] }>();
const route = useRoute();
const router = useRouter();
const { refresh } = useAccount();

const loaded = ref(false);
const loadError = ref('');
const ships = ref<any[]>([]);
const user = ref<any>(null);
const meterWidth = ref('0%');
const shipButton = ref<HTMLButtonElement | null>(null);

const pending = computed(() => ships.value.find((s) => s.status === 'pending'));
const last = computed(() => ships.value.find((s) => s.status !== 'pending'));
const min = computed(() => props.config.ysws.shipMinHours);
const newH = computed(() => (props.game.newSeconds ?? Math.max(0, (props.game.trackedSeconds || 0) - (props.game.shippedSeconds || 0))) / 3600);
const hackatimeUrl = computed(() => `/auth/hackatime?next=${encodeURIComponent(route.path)}`);
const githubOn = computed(() => Boolean(props.config?.accounts?.github));
const githubUrl = computed(() => `/auth/github?next=${encodeURIComponent(route.path)}`);

/** What a ship still needs: a line each (verify, hackatime and github are lines with links). */
const missing = computed(() => {
  const u = user.value || {};
  const g = props.game;
  const list: { key: string; text?: string }[] = [];
  if (u.verification !== 'verified') list.push(u.verification === 'pending' ? { key: 'verify', text: 'Hack Club is checking your identity' } : { key: 'verify-link' });
  if (!u.hackatime) list.push({ key: 'hackatime-link' });
  if (githubOn.value && !u.github) list.push({ key: 'github-link' });
  else if (!githubOn.value && !g.githubUrl) list.push({ key: 'repo', text: 'Waiting for a GitHub repository' });
  if (!(g.hackatimeProjects || []).length) list.push({ key: 'projects', text: 'Publish it from the editor, which links its Hackatime project' });
  if (!g.thumbnail) list.push({ key: 'thumbnail', text: 'Add a thumbnail (re-publish from the editor)' });
  if (!g.description) list.push({ key: 'description', text: 'Add a description (re-publish from the editor)' });
  if (!(newH.value >= min.value)) list.push({ key: 'hours', text: `Track at least ${min.value} h of new coding time` });
  return list;
});

async function load() {
  try {
    const [{ ships: list }, acc] = await Promise.all([api(`/api/games/${props.game.id}/ships`), refresh()]);
    ships.value = list;
    user.value = acc.user;
    loadError.value = '';
    loaded.value = true;
    meterWidth.value = '0%';
    setTimeout(() => { meterWidth.value = `${Math.min(100, (newH.value / Math.max(min.value, 0.01)) * 100)}%`; }, 60);
  } catch (e: any) {
    loadError.value = e.message;
  }
}
onMounted(() => {
  load();
  const connected = Array.isArray(route.query.connected) ? route.query.connected[0] : route.query.connected;
  const err = Array.isArray(route.query.error) ? route.query.error[0] : route.query.error;
  if (connected === 'github') {
    toast('GitHub is connected. Cupid will create your game’s repository automatically.', 'good');
    router.replace({ query: {} });
  } else if (connected === 'hackatime') {
    toast('Hackatime is connected.', 'good');
    router.replace({ query: {} });
  } else if (err) {
    toast(String(err), 'bad');
    router.replace({ query: {} });
  }
});

// ---------------------------------------------------------------------------
// The ship dialog

const shipOpen = ref(false);
const shipBusy = ref(false);
const surveyKey = ref(0);
const dlg = ref<{ $el: HTMLElement } | null>(null);
const form = reactive({ note: '', heard: '', doingWell: '', improve: '', nps: '' });
const errors = reactive<Record<string, string>>({ note: '', nps: '', form: '' });

/** "How likely are you to recommend Cupid to a friend?", 10 down to 0. */
const NPS = Array.from({ length: 11 }, (_, n) => ({ value: String(10 - n), label: n === 0 ? '10: very likely' : n === 10 ? '0: not likely' : String(10 - n) }));

/** The API's message by its field (err.data.field) or in the form's error line, and a wiggle. */

function openShip() {
  Object.assign(form, { note: '', heard: '', doingWell: '', improve: '', nps: '' });
  for (const k of Object.keys(errors)) errors[k] = '';
  surveyKey.value++;
  shipOpen.value = true;
}

async function ship() {
  if (shipBusy.value) return;
  shipBusy.value = true;
  try {
    await send(`/api/games/${props.game.id}/ships`, {
      note: form.note,
      survey: { heard: form.heard, doingWell: form.doingWell, improve: form.improve },
      nps: form.nps,
    });
  } catch (err) {
    showFormError(dlg.value?.$el, errors, err);
    return;
  } finally {
    shipBusy.value = false;
  }
  shipOpen.value = false;
  burst(shipButton.value, 18);
  toast('Shipped. A reviewer will play it soon.', 'good');
  await load();
  emit('shipped');
}
</script>

<template>
  <div id="ship-box" class="ship-box">
    <template v-if="!loaded">
      <h2>Ship it</h2>
      <p class="fine">{{ loadError || 'Loading…' }}</p>
    </template>
    <template v-else>
      <h2>{{ pending ? 'Waiting for review' : 'Ship it' }}</h2>
      <template v-if="pending">
        <p class="mt-8">You shipped {{ hoursText(pending.hours) }} of new time {{ timeAgo(pending.createdAt) }}. A reviewer will play it soon.</p>
      </template>
      <div v-else-if="user?.hackatimeBanned" class="notice bad mt-8">Hackatime has banned your account, so you can’t ship games or order from the shop here.</div>
      <template v-else>
        <div v-if="last?.status === 'rejected'" class="notice bad mt-8"><b>Your last ship needs changes: </b>{{ last.feedback || '' }}</div>
        <p v-else-if="last?.status === 'approved'" class="fine">Last ship approved: {{ hoursText(last.approvedHours) }}, {{ last.coins }} coins.</p>
        <div :class="['meter', { full: newH >= min }]" role="progressbar" aria-valuemin="0" :aria-valuemax="String(min)" :aria-valuenow="String(Math.round(newH * 10) / 10)"><i :style="{ width: meterWidth }" /></div>
        <p class="fine">{{ hoursText(newH) }} / {{ min }} h coding time since last ship (art, sound and music tools don’t count).</p>
        <template v-if="missing.length">
          <p class="mt-8">Before you can ship:</p>
          <ul class="checklist">
            <li v-for="c in missing" :key="c.key" class="no">
              <span v-if="c.key === 'verify-link'">Verify with Hack Club at <a href="https://auth.hackclub.com/" rel="noopener">auth.hackclub.com</a></span>
              <span v-else-if="c.key === 'hackatime-link'"><a :href="hackatimeUrl">Connect Hackatime</a></span>
              <span v-else-if="c.key === 'github-link'"><a :href="githubUrl">Connect GitHub</a> to create repositories automatically</span>
              <template v-else>{{ c.text }}</template>
            </li>
          </ul>
        </template>
        <button ref="shipButton" type="button" class="c-btn primary big cta" :disabled="missing.length > 0" @click="openShip"><Icon name="ship" :size="18" />Ship this version</button>
      </template>
    </template>

    <AppDialog ref="dlg" v-model:open="shipOpen" title="Ship this version?" @submit="ship">
      <p class="muted">A reviewer plays this exact version, reads your devlogs and checks your hours. You can keep working while you wait.</p>
      <div class="field">
        <label>Note for the reviewer <span class="subtle">(optional)</span></label>
        <textarea v-model="form.note" class="c-input area wide" name="note" maxlength="2000" placeholder="What did you make? What should the reviewer try?" />
        <CharCounter :value="form.note" :max="2000" />
        <span class="error" data-error-for="note">{{ errors.note }}</span>
      </div>
      <details :key="surveyKey" class="survey">
        <summary>Tell us about Cupid (optional)</summary>
        <div class="field"><label>How did you hear about Cupid?</label><input v-model="form.heard" class="c-input wide" name="heard" maxlength="500"></div>
        <div class="field"><label>What are we doing well?</label><input v-model="form.doingWell" class="c-input wide" name="doingWell" maxlength="500"></div>
        <div class="field"><label>How can we improve?</label><input v-model="form.improve" class="c-input wide" name="improve" maxlength="500"></div>
        <div class="field">
          <label>How likely are you to recommend Cupid to a friend?</label>
          <select v-model="form.nps" class="c-input" name="nps">
            <option value="">Pick a number</option>
            <option v-for="o in NPS" :key="o.value" :value="o.value">{{ o.label }}</option>
          </select>
          <span class="error" data-error-for="nps">{{ errors.nps }}</span>
        </div>
      </details>
      <p class="error" data-error-for="form">{{ errors.form }}</p>
      <template #foot>
        <button type="button" class="c-btn ghost" @click="shipOpen = false">Cancel</button>
        <button type="submit" :class="['c-btn', 'primary', { busy: shipBusy }]" :disabled="shipBusy"><span v-if="shipBusy" class="spinner" aria-hidden="true" />Ship it</button>
      </template>
    </AppDialog>
  </div>
</template>
