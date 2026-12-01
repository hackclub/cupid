<script setup lang="ts">
// A ship's game as it was shipped: a cover with a play button, then the
// player. The player runs in a sandbox with no storage of its own, so it asks
// this page for its saves (player.html?saves=parent): {type: 'load-save'}
// before the game starts, answered with {type: 'save-data', data}, then
// {type: 'save', data} for each new save. They're kept in localStorage under
// ship:<id>, apart from the game page's (utils/gameSaves.ts).
const props = defineProps<{ ship: any; thumbnail?: string | null }>();

const { data: config } = useSiteConfig();
const player = ref<{ src: string; sandbox: string } | null>(null);
const frame = ref<HTMLIFrameElement | null>(null);

function play() {
  // Where the player runs: '' for this site (then it's sandboxed with no origin), else PLAYER_URL's origin.
  const origin = config.value?.playerOrigin || '';
  const file = `/api/games/${props.ship.gameId}/ships/${props.ship.id}/${slug(props.ship.gameTitle)}.love`;
  player.value = {
    src: `${origin}/player/player.html?${new URLSearchParams({ game: file, ...SAVES_QUERY })}`,
    sandbox: `allow-scripts allow-pointer-lock${origin ? ' allow-same-origin' : ''}`,
  };
}

// Saves go through the page (utils/gameSaves.ts), under ship:<id>.
watch(frame, (el) => { if (el) keepSaves(el, `ship:${props.ship.id}`); }, { flush: 'post' });
</script>

<script lang="ts">
function slug(title: string) {
  return (title || 'game').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^\w-]+/g, '-').replace(/^-+|-+$/g, '').toLowerCase().slice(0, 60) || 'game';
}
</script>

<template>
  <div class="stage">
    <iframe v-if="player" ref="frame" :sandbox="player.sandbox" :src="player.src" :title="ship.gameTitle" allow="fullscreen; autoplay; gamepad" allowfullscreen />
    <button v-else type="button" class="cover" aria-label="Play the shipped version" @click="play">
      <img v-if="thumbnail" :src="thumbnail" alt="">
      <span class="play-big"><svg viewBox="0 0 24 24" aria-hidden="true"><polygon points="6 3 21 12 6 21" /></svg></span>
    </button>
  </div>
</template>
