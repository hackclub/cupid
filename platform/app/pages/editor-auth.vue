<script setup lang="ts">
// The editor's sign-in popup: /editor-auth?origin=<editor>&state=<random>&challenge=<sha256 of its verifier>.
//
// After the person signs in here (if they aren't) and allows it, the site
// gives this page a one-time code bound to their account, the editor's
// origin and the challenge. The page posts {type: 'cupid-sign-in', state,
// code} to the window that opened it, addressed to that origin only, so no
// other site can receive it. The editor swaps the code, with its verifier,
// for an editor token. If the popup lost its opener (some sign-in pages cut
// it off), the code is shown to paste into the editor instead.
definePageMeta({ layout: 'popup' });
useHead({
  title: 'Sign in the editor',
  meta: [
    { name: 'description', content: DESCRIPTION },
    { property: 'og:title', content: 'Sign in the editor' },
    { property: 'og:description', content: DESCRIPTION },
    { name: 'robots', content: 'noindex' },
  ],
});

const MESSAGE = 'cupid-sign-in';
const route = useRoute();
const router = useRouter();
const param = (name: string) => {
  const v = route.query[name];
  return String((Array.isArray(v) ? v[0] : v) ?? '');
};
const origin = param('origin');
const state = param('state');
const challenge = param('challenge');
const host = (o: string) => o.replace(/^https?:\/\//, '');

const { data: siteConfig } = useSiteConfig();
const { account, ready, refresh } = useAccount();
const signInUrl = useSignInUrl();

// What the window shows: loading, a problem, the question, signed in, the
// code to paste, or cancelled.
const view = reactive({
  kind: 'loading' as 'loading' | 'problem' | 'ask' | 'signed-in' | 'code' | 'cancelled',
  text: '',
  user: null as any,
  code: '',
});
const allowing = ref(false);
const allowButton = ref<HTMLButtonElement | null>(null);
const codeBox = ref<HTMLInputElement | null>(null);

function problem(text: string) {
  view.kind = 'problem';
  view.text = text;
}

function tellEditor(message: { code?: string; error?: string }) {
  if (!window.opener) return false;
  try {
    window.opener.postMessage({ type: MESSAGE, state, ...message }, origin);
    return true;
  } catch {
    return false;
  }
}

async function showCode(code: string) {
  view.code = code;
  view.kind = 'code';
  await nextTick();
  codeBox.value?.select();
}

async function allow() {
  allowing.value = true;
  try {
    const { code } = await send('/api/auth/editor/code', { origin, challenge });
    if (tellEditor({ code })) {
      view.kind = 'signed-in';
      window.close();
    } else {
      showCode(code);
    }
  } catch (err: any) {
    if (err.status === 401) location.reload();
    else problem(err.message);
  }
}

function cancel() {
  tellEditor({ error: 'cancelled' });
  window.close();
  view.kind = 'cancelled';
}

async function switchUser() {
  await send('/api/auth/signout').catch(() => {});
  location.reload();
}

onMounted(async () => {
  let config: any = siteConfig.value;
  if (!config) {
    try {
      config = await api('/api/config');
    } catch (e: any) {
      problem(`The site couldn't be reached: ${e.message}`);
      return;
    }
  }
  if (!config.editorOrigins.includes(origin) || !/^[A-Za-z0-9_-]{8,100}$/.test(state) || !/^[A-Za-z0-9_-]{43}$/.test(challenge)) {
    problem("The request didn't come from a Cupid editor that this site works with.");
    return;
  }
  // Asked again if this visit already knew (it may have signed in since).
  const { user } = account.value.loaded ? await refresh() : await ready();
  if (!user) {
    router.replace(signInUrl.value);
    return;
  }
  view.user = user;
  view.kind = 'ask';
  await nextTick();
  allowButton.value?.focus();
});
</script>

<script lang="ts">
const DESCRIPTION = 'Make a game in your browser, ship it, and get real things for the hours that you put in. Cupid is a Hack Club program for teenagers.';
</script>

<template>
  <div id="panel" class="auth-card c-in" :aria-busy="String(view.kind === 'loading')">
    <div class="auth-top" />
    <p v-if="view.kind === 'loading'" class="lead">Loading…</p>
    <template v-else-if="view.kind === 'problem'">
      <h1>This sign-in didn't work</h1>
      <p class="lead">{{ view.text }}</p>
      <p class="fine mt-16">Close this window and click Sign in in the editor again.</p>
    </template>
    <template v-else-if="view.kind === 'ask'">
      <h1>Let the editor sign in as you?</h1>
      <p class="lead">If you allow this, the Cupid editor at <strong>{{ host(origin) }}</strong> can post devlogs and games as <strong>{{ view.user.displayName }}</strong>{{ ` (@${view.user.username}).` }}</p>
      <ul>
        <li>It can post devlogs (each one saves your game) and remove your games.</li>
        <li>It can see your coins and your ships.</li>
        <li>It can't ship, spend coins or change your account.</li>
        <li>You can sign it out any time on your account page.</li>
      </ul>
      <p class="fine">Only allow this if you just clicked Sign in in the editor yourself. <a href="#" @click.prevent="switchUser">Use another account</a></p>
      <div class="row end mt-16">
        <button type="button" class="c-btn ghost" @click="cancel">Cancel</button>
        <button ref="allowButton" type="button" class="c-btn primary" :disabled="allowing" @click="allow">Allow</button>
      </div>
    </template>
    <template v-else-if="view.kind === 'signed-in'">
      <h1>You're signed in</h1>
      <p class="lead">Go back to the editor. You can close this window.</p>
    </template>
    <template v-else-if="view.kind === 'code'">
      <h1>Paste this code into the editor</h1>
      <p class="lead">{{ `This window can't reach the editor, so copy this code and paste it into the editor at ${host(origin)}. The code works only once, and only for 5 minutes.` }}</p>
      <div class="row mt-16">
        <div class="grow"><input ref="codeBox" class="c-input wide mono" readonly :value="view.code" aria-label="Sign-in code"></div>
        <CopyButton :text="view.code" />
      </div>
      <p class="fine mt-16">Only paste it into the Cupid editor that you opened this window from. Never give it to anyone.</p>
    </template>
    <template v-else-if="view.kind === 'cancelled'">
      <h1>Cancelled</h1>
      <p class="lead">The editor is not signed in. You can close this window.</p>
    </template>
  </div>
</template>
