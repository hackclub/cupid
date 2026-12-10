<script setup lang="ts">
// Review: the ship queue (oldest first) and one ship at a time: the game as
// shipped, running; its code and hours (by Hackatime project); its
// devlogs; and approving (hours, bonus, the evidence for the YSWS database,
// feedback) or sending it back with feedback. Opening a ship claims it for
// a while, so two reviewers don't do the same one. A ship whose code is
// already in a YSWS database, or that a reviewer sent to the admins, is held:
// only admins see it, first, until they decide it or send it back.
useHead({
  title: 'Review',
  meta: [
    { name: 'description', content: DESCRIPTION },
    { property: 'og:title', content: 'Review' },
    { property: 'og:description', content: DESCRIPTION },
    { name: 'robots', content: 'noindex' },
  ],
});

const route = useRoute();
const { ready } = useAccount();
const signInUrl = useSignInUrl();

const queue = ref<any>(null);
const notice = ref<{ kind: 'bad' | 'warn'; text: string } | null>(null);
const denied = ref(false);
// Reviewing needs a signed Hack Club NDA (src/nda.js): the queue says so with code 'nda'.
const needsNda = ref('');
const currentId = ref<number | null>(null);
// What the right side shows: the hint to pick a ship, a ship loading, an
// error, a ship, or that no other ships are waiting.
const detail = ref<{ state: 'pick' | 'loading' | 'error' | 'ship' | 'clear'; message?: string; data?: any }>({ state: 'pick' });
const detailKey = ref(0);
const detailEl = ref<HTMLElement | null>(null);

async function loadQueue() {
  try {
    queue.value = await api('/api/review/queue');
  } catch (e: any) {
    if (e.status === 401) navigateTo(signInUrl.value, { replace: true });
    else if (e.data?.code === 'nda') needsNda.value = e.message;
    else notice.value = { kind: 'bad', text: e.message };
    return;
  }
  if (!queue.value.airtable) {
    notice.value = { kind: 'warn', text: 'Sending ships to the YSWS database (Airtable) is turned off on this site. Approved ships wait in a queue until an admin sets it up.' };
  }
}

const DECIDED: Record<string, string> = { approved: 'approved', rejected: 'sent back', final: 'rejected' };
function queueMeta(s: any, decided: boolean) {
  return decided
    ? `${s.flag === 'hackatime-banned' ? 'out of the queue (Hackatime ban)' : DECIDED[shipStatus(s)] || s.status} · ${s.reviewer || ''} · ${timeAgo(s.reviewedAt)}`
    : `${hoursText(s.hours)} · ${s.owner.displayName} · ${timeAgo(s.createdAt)}${s.claimedBy && !s.claimedByYou ? ` · opened by ${s.claimedBy}` : ''}`;
}

async function open(id: number) {
  currentId.value = id;
  detail.value = { state: 'loading' };
  let data: any;
  try {
    const peek = await api(`/api/review/ships/${id}`);
    if (peek.ship.status === 'pending' && !(peek.claim && !peek.claim.byYou)) {
      await send(`/api/review/ships/${id}/claim`).catch((e) => toast(e.message, 'bad'));
    }
    data = await api(`/api/review/ships/${id}`);
  } catch (e: any) {
    detail.value = { state: 'error', message: e.message };
    return;
  }
  if (currentId.value !== id) return;
  loadQueue();
  detail.value = { state: 'ship', data };
  detailKey.value++;
  await nextTick();
  detailEl.value?.scrollIntoView({ block: 'start', behavior: 'smooth' });
}

async function next() {
  const done = currentId.value;
  currentId.value = null;
  await loadQueue();
  const following = queue.value?.waiting.find((s: any) => s.id !== done && !s.claimedBy);
  if (following) open(following.id);
  else {
    detail.value = { state: 'clear' };
    detailKey.value++;
  }
}

onMounted(async () => {
  const { user } = await ready();
  if (!user) {
    navigateTo(signInUrl.value, { replace: true });
    return;
  }
  if (!hasRole(user, 'reviewer')) {
    denied.value = true;
    return;
  }
  await loadQueue();
  const wanted = Number(route.query.ship);
  if (wanted) open(wanted);
});

// The parts of the ship that's open.
const data = computed(() => (detail.value.state === 'ship' ? detail.value.data : null));
const trust = computed(() => TRUST[data.value?.owner?.hackatimeTrust]);

/** The notes after the code link: checked or not, found, README, commits. */
const codeNotes = computed(() => {
  const code = data.value?.code;
  if (!code) return [];
  const notes: [string, string][] = [];
  if (!code.checked) notes.push([code.host === 'GitHub' ? 'not checked' : `on ${code.host}`, 'yellow']);
  else {
    if (code.exists === false) notes.push(['GitHub can’t find it', 'bad']);
    if (code.readme === false) notes.push(['no README', 'bad']);
    if (code.commits != null) notes.push([`${code.commits} commit${code.commits === 1 ? '' : 's'}${code.fewCommits ? ` for ${hoursText(data.value.ship.hours)}` : ''}`, code.fewCommits ? 'orange' : 'green']);
  }
  return notes;
});

// An update: the game has an approved ship from before this one, and this
// ship counts only the time since then, never the game's whole total.
const approvedEarlier = computed(() => {
  const d = data.value;
  if (!d) return [];
  return d.history.filter((s: any) => s.status === 'approved' && s.createdAt < d.ship.createdAt).sort((a: any, b: any) => b.createdAt - a.createdAt);
});
const lastApproved = computed(() => approvedEarlier.value[0] || null);
const approvedBefore = computed(() => approvedEarlier.value.reduce((t: number, s: any) => t + (s.approvedHours || 0), 0));

const hours = computed(() => {
  const d = data.value;
  if (!d) return null;
  const { ship } = d;
  const live = d.hours;
  return {
    live,
    rows: Object.entries(ship.breakdown || {}).map(([name, hrs]: [string, any]) => ({
      name,
      all: hoursText(hrs),
      now: live?.breakdown?.[name] != null ? hoursText(live.breakdown[name]) : '–',
    })),
    since: lastApproved.value && ship.since
      ? `Counted from ${day(ship.since)}, when the last approved ship was shipped, to ${day(ship.createdAt)}. The game has ${hoursText(ship.trackedHours)} in all, with the earlier ships.`
      : ship.since ? `Counted from ${day(ship.since)} to ${day(ship.createdAt)}.` : `All the time tracked until ${day(ship.createdAt)}.`,
  };
});

/**
 * Where a devlog falls: in this ship, after it, or in an earlier ship. A
 * devlog keeps the game's total when it was posted, so in an update its
 * hours so far are that total minus the total at the last approved ship.
 */
function devlogTag(d: any): [string, string] {
  const ship = data.value.ship;
  const last = lastApproved.value;
  const what = last ? 'update' : 'ship';
  if (d.createdAt > ship.createdAt) return ['After this ship', ''];
  if (last && d.createdAt <= last.createdAt) return ['Earlier ship', ''];
  if (d.hours == null) return [`In this ${what}`, 'blue'];
  return [`${hoursText(Math.max(0, last ? d.hours - last.trackedHours : d.hours))} into this ${what}`, 'blue'];
}

// The duplicate check (src/duplicates.js): what it found, and where it looked.
const duplicates = computed(() => {
  const d = data.value?.ship.duplicates;
  if (!d) return null;
  const sources = [data.value.duplicateSources?.unified && 'the unified YSWS database', data.value.duplicateSources?.cupid && 'Cupid’s Airtable'].filter(Boolean).join(' and ');
  const cleared = new Set(d.cleared || []);
  const matches = (d.matches || []).map((m: any) => ({
    ...m,
    where: m.source === 'cupid' ? 'Another Cupid game' : (m.programs.join(', ') || 'Another program'),
    approved: m.approvedAt && Date.parse(m.approvedAt) > 0 ? day(Date.parse(m.approvedAt)) : '',
    cleared: cleared.has(`${m.source}:${m.id}`),
  }));
  const chip: [string, string] = d.status === 'match' ? [`Found ${matches.length === 1 ? 'once' : `${matches.length} times`}`, 'bad']
    : d.status === 'error' ? ['Couldn’t check', 'yellow']
      : d.status === 'ok' ? ['None found', 'green']
        : d.status === 'off' ? ['Not checked', 'yellow'] : ['Checking…', 'blue'];
  return { ...d, matches, chip, sources };
});

// Sending a held ship back to the reviewers (admins only), with a note for them.
const unholdNote = ref('');
const unholdError = ref('');
const unholding = ref(false);
async function unhold() {
  const id = data.value?.ship.id;
  if (!id || unholding.value) return;
  unholding.value = true;
  unholdError.value = '';
  try {
    await send(`/api/review/ships/${id}/unhold`, { note: unholdNote.value });
    unholdNote.value = '';
    toast('Sent back to the reviewers.');
    next();
  } catch (e: any) {
    unholdError.value = e.message;
  } finally {
    unholding.value = false;
  }
}

const fromMaker = computed(() => data.value && (data.value.ship.note || Object.keys(data.value.ship.survey || {}).length));
const earlier = computed(() => (data.value ? [...data.value.history, ...data.value.otherShips] : []));
const earlierMeta = (s: any) => `${timeAgo(s.createdAt)} · ${hoursText(s.approvedHours ?? s.hours)}${s.feedback ? ` · “${s.feedback}”` : ''}`;
</script>

<script lang="ts">
const DESCRIPTION = 'Make a game in your browser, ship it, and get real things for the hours that you put in. Cupid is a Hack Club program for teenagers.';
const HOLD: Record<string, [string, string]> = { duplicate: ['Duplicate', 'bad'], fraud: ['Fraud report', 'bad'], admin: ['Sent to an admin', 'orange'] };
const TRUST: Record<string, [string, string]> = { blue: ['Blue', 'blue'], green: ['Green', 'green'], yellow: ['Yellow: look closely', 'yellow'], red: ['Banned by Hackatime', 'bad'] };
const day = (t: number) => (t ? new Date(t).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' }) : '');
</script>

<template>
  <div class="wrap page">
    <div class="band">
      <div class="section-title">
        <h1>Review</h1>
        <div id="review-counts" class="row">
          <template v-if="queue">
            <span class="c-chip yellow">{{ queue.counts.pending }} waiting</span>
            <span v-if="queue.counts.held" class="c-chip bad">{{ queue.counts.held }} held for admins</span>
            <span class="c-chip blue">{{ queue.counts.today }} today</span>
            <span class="c-chip green">{{ queue.counts.approved }} approved</span>
          </template>
        </div>
      </div>
    </div>
    <div id="review-notice"><div v-if="notice" :class="['notice', notice.kind]">{{ notice.text }}</div></div>
    <div class="review-layout mt-16">
      <div v-if="needsNda" class="empty">
        <h3>Sign the Hack Club NDA to review</h3>
        <p class="muted">{{ needsNda }}</p>
        <p class="mt-16"><a class="c-btn primary" href="https://nda.hackclub.com" rel="noopener" target="_blank">Sign it at nda.hackclub.com</a></p>
        <p class="fine mt-16">Signed already? It can take a minute to show up. <a href="/review">Reload this page</a>.</p>
      </div>
      <div :hidden="denied || Boolean(needsNda)">
        <div class="c-label mb-8">Waiting, oldest first</div>
        <div id="queue" class="queue">
          <template v-if="queue">
            <button v-for="s in queue.waiting" :key="s.id" type="button" class="queue-item" :aria-current="String(s.id === currentId)" @click="open(s.id)">
              <img v-if="s.thumbnail" :src="s.thumbnail" alt=""><span v-else class="ph" />
              <span><div class="t"><span v-if="s.hold" :class="['c-chip', HOLD[s.hold.kind]?.[1]]">{{ HOLD[s.hold.kind]?.[0] }}</span> {{ s.gameTitle }}</div><div class="m">{{ queueMeta(s, false) }}</div></span>
            </button>
            <div v-if="!queue.waiting.length" class="empty"><h3>All clear</h3><p class="muted">No ships are waiting.</p></div>
          </template>
        </div>
        <div class="c-label mt-24 mb-8">Decided lately</div>
        <div id="decided" class="queue">
          <template v-if="queue">
            <button v-for="s in queue.decided" :key="s.id" type="button" class="queue-item" :aria-current="String(s.id === currentId)" @click="open(s.id)">
              <img v-if="s.thumbnail" :src="s.thumbnail" alt=""><span v-else class="ph" />
              <span><div class="t">{{ s.gameTitle }}</div><div class="m">{{ queueMeta(s, true) }}</div></span>
            </button>
          </template>
        </div>
      </div>
      <div id="detail" ref="detailEl">
        <div v-if="denied" class="empty"><h3>Only reviewers can see this page</h3><p class="muted">Ask an admin if you’d like to help review.</p></div>
        <div v-else-if="detail.state === 'loading'" class="panel"><span class="spinner" /> Loading…</div>
        <div v-else-if="detail.state === 'error'" class="notice bad">{{ detail.message }}</div>
        <div v-else-if="detail.state === 'clear'" :key="detailKey" class="empty c-in"><h3>All clear</h3><p class="muted">No other ships are waiting.</p></div>
        <div v-else-if="data && hours" :key="detailKey" class="stack c-in">
          <div class="row between">
            <div>
              <div class="row mb-8">
                <StatusChip :status="shipStatus(data.ship)" />
                <span class="c-chip blue">v{{ data.ship.gameVersion }}</span>
                <span class="c-chip blue">{{ lastApproved ? 'Update · ' : '' }}{{ hoursText(data.ship.hours) }}</span>
                <span v-if="data.claim && !data.claim.byYou" class="c-chip orange">Opened by {{ data.claim.by }}</span>
                <span v-if="data.ship.flag === 'hackatime-banned'" class="c-chip bad">Out of the queue: Hackatime ban</span>
                <span v-if="data.ship.hold" :class="['c-chip', HOLD[data.ship.hold.kind]?.[1]]">Held: {{ HOLD[data.ship.hold.kind]?.[0] }}</span>
              </div>
              <h2><NuxtLink v-if="data.game" :to="`/play/${data.game.id}`">{{ data.ship.gameTitle }}</NuxtLink><template v-else>{{ data.ship.gameTitle }}</template></h2>
            </div>
            <div class="row">
              <NuxtLink v-if="data.game" class="c-btn small" :to="`/play/${data.game.id}`"><Icon name="play" :size="14" />Game page</NuxtLink>
              <NuxtLink v-if="data.game" class="c-btn small" :to="`/play/${data.game.id}/source`"><Icon name="code" :size="14" />Source</NuxtLink>
              <a class="c-btn small" :href="data.ship.fileUrl" download><Icon name="download" :size="14" />Shipped .love</a>
            </div>
          </div>

          <div v-if="data.ship.status === 'pending' && data.ship.hold" class="panel tint-orange">
            <h3>Held for an admin: {{ HOLD[data.ship.hold.kind]?.[0] }}</h3>
            <p class="prose mt-8">{{ data.ship.hold.note }}</p>
            <p class="fine mt-8">{{ data.ship.hold.by || 'Someone' }}, {{ timeAgo(data.ship.hold.at) }}. Reviewers don’t see this ship until an admin sends it back.</p>
            <form v-if="data.admin" class="mt-16" novalidate @submit.prevent="unhold">
              <div class="field">
                <label for="unhold-note">{{ data.ship.hold.kind === 'duplicate' ? 'Why it isn’t a duplicate' : 'A note for the reviewers' }}</label>
                <span class="hint">{{ data.ship.hold.kind === 'duplicate'
                  ? 'What’s new since then, in 40 characters or more. It goes to the YSWS database as the duplicate justification.'
                  : 'What you checked. Reviewers see it at the top of the ship.' }}</span>
                <textarea id="unhold-note" v-model="unholdNote" class="c-input area wide" name="note" maxlength="2000" />
                <span class="error">{{ unholdError }}</span>
              </div>
              <div class="row mt-8">
                <button type="submit" :class="['c-btn', { busy: unholding }]" :disabled="unholding"><span v-if="unholding" class="spinner" aria-hidden="true" />Send it back to the reviewers</button>
                <span class="fine">Or decide it below.</span>
              </div>
            </form>
          </div>
          <div v-else-if="data.ship.status === 'pending' && data.ship.release" class="panel tint-blue">
            <h3>From {{ data.ship.release.by || 'an admin' }}</h3>
            <p class="prose mt-8">{{ data.ship.release.note }}</p>
            <p v-if="data.ship.release.heldFor" class="fine mt-8">It was held because: {{ data.ship.release.heldFor }}</p>
          </div>

          <ReviewStage :ship="data.ship" :thumbnail="data.game?.thumbnail" />

          <div class="panel">
            <dl class="kv">
              <dt>Maker</dt>
              <dd><NuxtLink v-if="data.owner" :to="`/u/${data.owner.username}`">{{ data.owner.displayName }} (@{{ data.owner.username }})</NuxtLink><template v-else>–</template></dd>
              <dt>Hack Club</dt>
              <dd><span v-if="data.owner" :class="['c-chip', data.owner.eligible ? 'green' : 'bad']">{{ data.owner.verification }}</span><template v-else>–</template></dd>
              <dt>Code</dt>
              <dd>
                <span v-if="!data.code" class="muted">No repository (shipped before they were required)</span>
                <span v-else class="row">
                  <a :href="data.code.url" rel="noopener" target="_blank">{{ data.code.url.replace(/^https:\/\//, '') }}</a>
                  <span v-for="(n, i) in codeNotes" :key="i" :class="['c-chip', n[1]]">{{ n[0] }}</span>
                </span>
              </dd>
              <dt>Duplicates</dt>
              <dd v-if="duplicates">
                <span class="row">
                  <span :class="['c-chip', duplicates.chip[1]]">{{ duplicates.chip[0] }}</span>
                  <span v-if="duplicates.sources" class="fine">in {{ duplicates.sources }}<template v-if="duplicates.checkedAt">, {{ timeAgo(duplicates.checkedAt) }}</template></span>
                </span>
                <ul v-if="duplicates.matches.length" class="dup-list mt-8">
                  <li v-for="m in duplicates.matches" :key="`${m.source}:${m.id}`">
                    <b>{{ m.where }}</b>
                    <template v-if="m.approved"> · approved {{ m.approved }}</template>
                    <template v-if="m.codeUrl"> · <a :href="m.codeUrl" rel="noopener" target="_blank">code</a></template>
                    <template v-if="m.playableUrl"> · <a :href="m.playableUrl" rel="noopener" target="_blank">playable</a></template>
                    <span v-if="m.cleared" class="c-chip green">let through</span>
                  </li>
                </ul>
                <p v-if="duplicates.justification" class="fine mt-8">Duplicate justification: {{ duplicates.justification }}</p>
                <p v-for="(e, i) in duplicates.errors" :key="i" class="fine mt-8">{{ e }}</p>
                <p v-if="data.admin && !data.duplicateSources?.unified" class="fine mt-8">The unified YSWS database isn’t checked: AIRTABLE_UNIFIED_TOKEN isn’t set.</p>
              </dd>
              <dd v-else>–</dd>
              <dt>Hackatime</dt>
              <dd>
                <span class="row">
                  <span v-if="trust" :class="['c-chip', trust[1]]">{{ trust[0] }}</span><span v-else class="muted">{{ data.owner?.hackatimeTrust || 'unknown' }}</span>
                  <span v-if="data.owner?.hackatimeId" class="mono">ID {{ data.owner.hackatimeId }}</span>
                  <CopyButton v-if="data.owner?.hackatimeId" :text="String(data.owner.hackatimeId)" label="Copy the ID" />
                  <a v-if="data.telescreenUrl" :href="data.telescreenUrl" rel="noopener" target="_blank">Open the projects in Telescreen</a>
                </span>
              </dd>
              <dt>Slack</dt>
              <dd>{{ data.owner?.slackId || '–' }}</dd>
              <dt>Shipped</dt>
              <dd>{{ timeAgo(data.ship.createdAt) }}</dd>
              <dt>Description</dt>
              <dd class="prose">{{ data.game?.description || '–' }}</dd>
            </dl>
          </div>

          <section class="panel tint-blue">
            <div class="row between">
              <div><div class="c-label inherit">{{ lastApproved ? 'Hours in this update' : 'Hours in this ship' }}</div><div class="big-hours">{{ hoursText(data.ship.hours) }}</div></div>
              <div v-if="lastApproved"><div class="c-label inherit">Approved before this update</div><div>{{ hoursText(approvedBefore) }} in {{ approvedEarlier.length }} ship{{ approvedEarlier.length === 1 ? '' : 's' }}</div></div>
            </div>
            <p class="fine mt-8">{{ hours.since }}</p>
            <div v-if="hours.rows.length" class="table-wrap mt-16">
              <table class="data">
                <thead><tr><th>Hackatime project</th><th>{{ lastApproved ? 'In this update' : 'In this ship' }}</th><th>Up to now</th></tr></thead>
                <tbody>
                  <tr v-for="r in hours.rows" :key="r.name">
                    <td class="mono">{{ r.name }}</td><td><b>{{ r.all }}</b></td><td>{{ r.now }}</td>
                  </tr>
                </tbody>
              </table>
            </div>
            <p v-if="hours.live" class="fine mt-8">Up to now, with the time after it was shipped: {{ hoursText(hours.live.sinceLastApproved) }}.</p>
            <p v-if="data.hoursError" class="fine mt-8">Couldn’t get the current hours from Hackatime: {{ data.hoursError }}</p>
          </section>

          <div v-if="fromMaker" class="panel">
            <h3>From the maker</h3>
            <p v-if="data.ship.note" class="prose mt-8">{{ data.ship.note }}</p>
            <p v-if="data.ship.survey?.heard" class="fine mt-8">How they heard about Cupid: {{ data.ship.survey.heard }}</p>
          </div>

          <ReviewDecision v-if="data.ship.status === 'pending' && (!data.ship.hold || data.admin)" :data="data" @done="next" />
          <div v-else-if="data.ship.status !== 'pending'" class="panel">
            <h3>{{ data.ship.status === 'approved' ? `Approved by ${data.ship.reviewer} for ${hoursText(data.ship.approvedHours)} (${data.ship.coins} coins)` : `Sent back by ${data.ship.reviewer}` }}</h3>
            <p v-if="data.ship.feedback" class="prose mt-8">{{ data.ship.feedback }}</p>
            <p v-if="data.ship.features" class="fine mt-8">Specific technical features: {{ data.ship.features }}</p>
            <p v-if="data.ship.justification" class="fine mt-8">Justification: {{ data.ship.justification }}</p>
            <p v-if="data.ship.auditNote" class="fine mt-8">Justification notes: {{ data.ship.auditNote }}</p>
            <p v-if="data.ship.duplicates?.justification" class="fine mt-8">Duplicate justification: {{ data.ship.duplicates.justification }}</p>
            <p v-if="data.sync" class="fine mt-8">Sync to the YSWS database: {{ data.sync.status }}{{ data.sync.error ? ` (${data.sync.error})` : '' }}</p>
          </div>

          <div class="panel">
            <h3>Devlogs ({{ data.devlogs.length }})</h3>
            <div v-if="data.devlogs.length" class="timeline mt-16">
              <article v-for="(d, i) in data.devlogs" :key="d.id ?? i" class="entry">
                <div class="entry-head">{{ timeAgo(d.createdAt) }}<span class="c-chip">v{{ d.gameVersion }}</span><span :class="['c-chip', devlogTag(d)[1]]">{{ devlogTag(d)[0] }}</span></div>
                <div class="entry-body"><p class="prose">{{ d.body }}</p><img v-if="d.image" :src="d.image" alt="" loading="lazy" @click="lightbox(d.image)"></div>
              </article>
            </div>
            <p v-else class="muted mt-8">This game has no devlogs.</p>
          </div>

          <div v-if="earlier.length" class="panel">
            <h3>Earlier ships</h3>
            <div class="list mt-16">
              <div v-for="(s, i) in earlier" :key="i" class="list-row">
                <div><div class="title">{{ s.gameTitle }} v{{ s.gameVersion }}</div><div class="meta">{{ earlierMeta(s) }}</div></div>
                <StatusChip :status="shipStatus(s)" />
              </div>
            </div>
          </div>
        </div>
        <div v-else class="empty"><h3>Pick a ship</h3><p class="muted">When you open a ship from the queue, it is held for you for a while, so that nobody else reviews it at the same time.</p></div>
      </div>
    </div>
  </div>
</template>
