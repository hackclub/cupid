<script setup lang="ts">
// Someone's profile: their name, numbers and games.
const DESCRIPTION = 'Games made on Cupid.';
const route = useRoute();
const username = String(route.params.name || '');

const profile = ref<any>(null);
const missing = ref('');
const games = ref<any[] | null>(null);
const gamesFailed = ref(false);

useSeoMeta({ title: computed(() => profile.value?.displayName || 'Profile'), description: DESCRIPTION, ogTitle: 'Profile', ogDescription: DESCRIPTION });

onMounted(async () => {
  try {
    const { user } = await api(`/api/users/${encodeURIComponent(username)}`);
    profile.value = user;
  } catch (e: any) {
    missing.value = e.message;
    games.value = [];
    return;
  }
  try {
    games.value = (await api(`/api/games?user=${encodeURIComponent(profile.value.username)}&limit=48`)).games;
  } catch {
    gamesFailed.value = true;
    games.value = [];
  }
});

</script>

<template>
  <div class="wrap page">
    <div class="band">
      <div id="profile-head" class="row profile-head">
        <template v-if="missing">
          <h1>Nobody here</h1>
          <p class="lead">{{ missing }}</p>
        </template>
        <template v-else-if="profile">
          <Avatar :user="profile" big />
          <div>
            <h1>{{ profile.displayName }}</h1>
            <p class="muted mt-8">
              @{{ profile.username }} · joined {{ timeAgo(profile.createdAt) }}<template v-if="profile.games"> · {{ profile.games }} game{{ profile.games === 1 ? '' : 's' }}</template><template v-if="profile.ships"> · {{ profile.ships }} ship{{ profile.ships === 1 ? '' : 's' }} ({{ hoursText(profile.hours) }})</template><span v-if="profile.likes" class="like-count"> · {{ likes(profile.likes) }}</span> <span v-if="profile.role" class="c-chip violet">{{ profile.role }}</span>
            </p>
          </div>
        </template>
      </div>
    </div>
    <section v-if="!missing" class="box mt-16" aria-labelledby="games-title">
      <h2 id="games-title">Games</h2>
      <div id="games" class="grid stagger">
        <SkeletonCards v-if="games === null" :count="4" />
        <template v-else>
          <div v-if="!missing && !gamesFailed && !games.length" class="empty"><h3>No games yet.</h3></div>
          <GameCard v-for="g in games" :key="g.id" :game="g" :show-owner="false" />
        </template>
      </div>
    </section>
  </div>
</template>
