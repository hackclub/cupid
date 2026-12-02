<script setup>
// The account area in the top bar: "Sign in", or your coins (they light up
// when a reviewer approves a game) and your name, which opens the account
// menu.
import { computed } from 'vue';
import { state, coins, siteUrl, signInToSite, showAccountMenu } from '../store.js';
import EditorIcon from './EditorIcon.vue';

const n = computed(() => coins());
const name = computed(() => state.user?.displayName || state.user?.username);
</script>

<template>
  <div id="account-area" class="account-area">
    <button v-if="!state.user" type="button" class="btn ghost" title="Sign in with Hack Club to publish and ship" @click="signInToSite"><EditorIcon name="user" :size="14" /><span class="label">Sign in</span></button>
    <template v-else>
      <a :class="['coins', { bump: state.coinsBump }]" :href="`${siteUrl()}/account`" target="_blank" rel="noopener" :title="`You have ${n} coin${n === 1 ? '' : 's'}. Spend them in the shop.`"><span class="coin" aria-hidden="true" /><span class="n">{{ n }}</span></a>
      <button type="button" class="account-btn" aria-haspopup="menu" :title="`Signed in as @${state.user.username}`" @click="showAccountMenu($event.currentTarget)">
        <span class="avatar">{{ (name || '?').slice(0, 1) }}</span><span class="account-name">{{ name }}</span>
      </button>
    </template>
  </div>
</template>
