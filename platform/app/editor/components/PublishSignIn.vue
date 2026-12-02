<script setup>
// "Sign in with Hack Club", in the Publish dialog when no one is signed in.
// Emits 'signed-in' with the user.
import { ref } from 'vue';
import { signIn } from '../account.js';
import EditorIcon from './EditorIcon.vue';

const props = defineProps({
  base: { type: String, required: true },
  host: { type: String, required: true },
});
const emit = defineEmits(['signed-in']);

const error = ref('');

async function start() {
  error.value = '';
  try {
    const user = await signIn({ platformUrl: props.base });
    if (user) emit('signed-in', user);
  } catch (e) {
    error.value = e.message;
  }
}
</script>

<template>
  <div class="signin-card">
    <p>Your games are kept on {{ host }}, under your account. Sign in with your Hack Club account to publish your game, post devlogs and ship your game for coins.</p>
    <button type="button" class="btn hc-btn" @click="start"><EditorIcon name="heart" />Sign in with Hack Club</button>
    <p style="font-size: 12px">Don't have an account yet? You can make one in the window that opens. It's free.</p>
    <div class="field-error" role="alert">{{ error }}</div>
  </div>
</template>
