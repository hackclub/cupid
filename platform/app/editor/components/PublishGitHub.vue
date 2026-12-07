<script setup>
// Required "Connect GitHub" step inside the Publish dialog when GitHub is not
// yet connected. Emits 'connected' with the updated user.
import { ref, onBeforeUnmount } from 'vue';
import { startGithubConnect } from '../account.js';
import EditorIcon from './EditorIcon.vue';

const props = defineProps({
  base: { type: String, required: true },
  user: { type: Object, required: true },
});
const emit = defineEmits(['connected', 'sign-out']);

const waiting = ref(false);
const blocked = ref(false);
const error = ref('');
let flow = null;

function start() {
  error.value = '';
  if (flow) {
    const p = flow.reopen();
    blocked.value = !p;
    return;
  }
  flow = startGithubConnect({ platformUrl: props.base });
  waiting.value = true;
  blocked.value = !flow.popup;
  flow.promise.then((u) => {
    flow = null;
    waiting.value = false;
    blocked.value = false;
    if (u?.github) emit('connected', u);
  });
}

onBeforeUnmount(() => {
  flow?.cancel();
  flow = null;
});
</script>

<template>
  <div class="publish-who">
    <EditorIcon name="heart" :size="14" />
    <span>Signed in as <strong>{{ user.displayName || user.username }}</strong> @{{ user.username }}</span>
    <span class="spacer" />
    <button type="button" class="btn small ghost" @click="emit('sign-out')">Sign out</button>
  </div>
  <div class="signin-card">
    <p><strong>Connect GitHub to create repositories automatically.</strong></p>
    <p style="font-size: 12px">Cupid handles GitHub for you — each game gets a public repository that updates automatically every time you post a devlog.</p>
    <button type="button" class="btn pink" @click="start">
      <EditorIcon name="github" />
      {{ waiting ? 'Open GitHub window again' : 'Connect GitHub' }}
    </button>
    <p v-if="blocked" style="font-size: 12px">Your browser blocked the GitHub window. Allow popups or click the button above to open it.</p>
    <p v-else-if="waiting" style="font-size: 12px">Finish authorizing GitHub in the window that opened — this dialog will continue automatically.</p>
    <div class="field-error" role="alert">{{ error }}</div>
  </div>
</template>
