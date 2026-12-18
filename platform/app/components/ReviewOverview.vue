<script setup lang="ts">
// A ship under review (pages/review/[id].vue), its Overview tab: the game as
// shipped, who made it, the checks on its code and the maker, and its hours.
const props = defineProps<{ data: any }>();
const { trust, codeNotes, duplicates, pastProjects, hours, lastApproved, approvedBefore, approvedEarlier, fromMaker } = useShipView(toRef(props, 'data'));
</script>

<template>
  <div class="stack">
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
        <dt>YSWS projects</dt>
        <dd v-if="pastProjects">
          <span class="row">
            <span :class="['c-chip', pastProjects.chip[1]]">{{ pastProjects.chip[0] }}</span>
            <span v-if="pastProjects.programs" class="fine">{{ pastProjects.programs }}<template v-if="pastProjects.since"> · first {{ pastProjects.since }}</template></span>
          </span>
          <p class="fine mt-8">Approved in any program, by their Hack Club email, not counting this game.</p>
          <p v-if="pastProjects.error" class="fine mt-8">{{ pastProjects.error }}</p>
          <p v-if="data.admin && pastProjects.status === 'off'" class="fine mt-8">The unified YSWS database isn’t checked: AIRTABLE_UNIFIED_TOKEN isn’t set.</p>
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

    <section v-if="hours" class="panel tint-blue">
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
  </div>
</template>
