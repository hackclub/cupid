<script setup lang="ts">
// After signing in with Hack Club for the first time: pick a username.
const DESCRIPTION = 'Make a game in your browser, ship it, and get real things for the hours that you put in. Cupid is a Hack Club program for teenagers.';
useSeoMeta({ title: 'Pick a username', description: DESCRIPTION, ogTitle: 'Pick a username', ogDescription: DESCRIPTION, robots: 'noindex' });

const { data: config } = useSiteConfig();
const router = useRouter();
const next = nextPath('/');

const username = ref('');
const errors = reactive({ username: '', form: '' });
const busy = ref(false);
const usernameEl = ref<HTMLInputElement | null>(null);
const formErrorEl = ref<HTMLElement | null>(null);
const submitEl = ref<HTMLButtonElement | null>(null);

onMounted(async () => {
  const state = await api('/api/auth/signup').catch(() => ({ pending: false }));
  if (!state.pending) {
    router.replace({ path: '/signin', query: { error: 'Sign in with Hack Club first.', next } });
    return;
  }
  usernameEl.value?.focus();
});

/** Only lower-case letters, numbers, - and _, as people type. */
function onInput(e: Event) {
  const el = e.target as HTMLInputElement;
  const clean = el.value.toLowerCase().replace(/[^a-z0-9_-]/g, '');
  if (clean !== el.value) el.value = clean;
  username.value = clean;
}

async function submit() {
  busy.value = true;
  try {
    await send('/api/auth/signup', { username: username.value });
    busy.value = false;
    burst(submitEl.value, 16);
    setTimeout(() => location.replace(next === '/' ? '/account?welcome=1' : next), 450);
  } catch (err: any) {
    busy.value = false;
    showError(err);
  }
}

/** The error next to its field, or in the form's error line, and a wiggle. */
async function showError(err: any) {
  errors.username = '';
  errors.form = '';
  const message = err?.message || String(err);
  const onField = err?.data?.field === 'username';
  if (onField) errors.username = message;
  else errors.form = message;
  await nextTick();
  replay(onField ? usernameEl.value : formErrorEl.value, 'c-nope');
  if (onField) usernameEl.value?.focus();
}
</script>

<template>
  <div class="wrap page center-page">
    <div class="auth-card c-in">
      <div class="auth-top yellow" />
      <h1>Pick a username</h1>
      <p class="lead">This is how people see you here. Use a nickname, not your real name.</p>
      <form id="signup" class="mt-16" novalidate @submit.prevent="submit">
        <div class="field">
          <label for="username">Username</label>
          <input id="username" ref="usernameEl" class="c-input wide" name="username" autocomplete="username" required maxlength="20" spellcheck="false" autocapitalize="none" :value="username" @input="onInput">
          <span id="username-rules" class="hint">{{ config?.accounts.usernameRules || '3 to 20 characters long, using lower-case letters, numbers, - and _. It must start with a letter or number.' }}</span>
          <span class="error" data-error-for="username">{{ errors.username }}</span>
        </div>
        <p ref="formErrorEl" class="error" data-error-for="form">{{ errors.form }}</p>
        <button ref="submitEl" :class="['c-btn', 'primary', 'big', 'cta', { busy }]" type="submit" :disabled="busy"><span v-if="busy" class="spinner" aria-hidden="true" />Make my account</button>
      </form>
    </div>
  </div>
</template>
