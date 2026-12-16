<script setup>
// What the Post devlog dialog shows (publish.js mounts it in a ui.js
// dialog): signing in, the form, and the game's link afterwards. Posting a
// devlog uploads the game with it: the first one makes the game's page. Its buttons change
// with what it shows, so they go in the dialog's own footer (footer). The
// site's side (packing, uploading, deleting) is publish.js's: site. The
// devlog being written is kept in this browser, per project, until it's
// posted (utils/drafts.ts): closing the dialog or the editor doesn't lose it.
// A project that isn't linked to a game yet (new, or rebuilt in a browser
// that lost the old one) can pick one of your games to update instead of
// making a new one. A game that clearly is this project is picked already:
// its Hackatime projects have this project's, or its title is the
// project's name (case and punctuation aside, and GitHub's "-main").
import { ref, shallowRef, computed, watch, onMounted, onBeforeUnmount } from 'vue';
import { loadDraft, saveDraft, clearDraft } from '../../utils/drafts';
import { confirmDialog, showMenu, toast } from '../ui.js';
import { isGithubRequired, refreshAccount, signOut } from '../account.js';
import PublishSignIn from './PublishSignIn.vue';
import PublishGitHub from './PublishGitHub.vue';
import PublishForm from './PublishForm.vue';
import PublishDone from './PublishDone.vue';

const props = defineProps({
  base: { type: String, required: true },
  host: { type: String, required: true },
  /** {id, name} */
  project: { type: Object, required: true },
  /** Who's signed in when the dialog opens, or null. */
  user: { type: Object, default: null },
  /** Whether the site requires a GitHub account before publishing. */
  githubRequired: { type: Boolean, default: false },
  /** What the project was published as when the dialog opens, or null. */
  existing: { type: Object, default: null },
  /** The project's PNGs (paths), and pngBlob(path). */
  pngs: { type: Array, default: () => [] },
  pngBlob: { type: Function, required: true },
  /** Promise<Blob|null>: a screenshot of the running game. */
  screenshot: { type: Function, default: null },
  /** {title, description, devlog}: the longest each can be. */
  limits: { type: Object, required: true },
  /** {published(), send({existing, user, title, description, devlog, shot, cover, say}), remove(game), myGames(), link(game)} */
  site: { type: Object, required: true },
  /** The dialog's footer and form (elements), and its finish(value). */
  footer: { default: null },
  form: { default: null },
  finish: { type: Function, required: true },
});

const SHOT_LABEL = 'This screenshot of your game was taken just now.';

const user = ref(props.user);
const githubRequired = ref(props.githubRequired);
const existing = ref(props.existing);
const viewFor = (u) => (!u ? 'signin' : githubRequired.value && !u.github ? 'github' : 'form');
const view = ref(viewFor(user.value)); // 'signin' | 'github' | 'form' | 'done'
const title = ref(props.existing?.title || props.project.name);
const description = ref(props.existing?.description || '');
const draftKey = `devlog.${props.project.id}`;
const draft = loadDraft(draftKey);
const devlog = ref(typeof draft?.value === 'string' ? draft.value : '');
const draftAt = ref(devlog.value ? draft.at : null);
watch(devlog, (text) => {
  saveDraft(draftKey, text, !text.trim());
  draftAt.value = null; // the note goes once it's edited
});
function discardDraft() {
  devlog.value = '';
  draftAt.value = null;
  clearDraft(draftKey);
}
// The first devlog's screenshot is the game's cover too, unless unticked.
const cover = ref(!props.existing);
const thumb = shallowRef(null); // the screenshot: {blob, url, label}
const busy = ref(false);
const progress = ref('');
const error = ref('');
const result = ref(null); // {id, url, version} once published
const done = ref(null); // {url, updated}
const formView = ref(null);

// Which game a project that isn't linked yet posts to: '' makes a new one.
const games = ref([]); // your games on the site, when this project isn't linked
const target = ref('');
const guess = ref(null); // {id, why: 'hackatime' | 'title'}: the game picked already, and why
const picking = computed(() => !props.existing && games.value.length > 0 && view.value === 'form');
const sameName = (s) => String(s || '').trim().toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/[-_ ](main|master)$/, '').replace(/[^\p{L}\p{N}]+/gu, '');
function guessGame(list) {
  const own = props.project.hackatime || props.project.name;
  const byTime = list.filter((g) => (g.hackatimeProjects || []).includes(own));
  if (byTime.length === 1) return { id: byTime[0].id, why: 'hackatime' };
  const name = sameName(props.project.name);
  const byTitle = name ? list.filter((g) => sameName(g.title) === name) : [];
  return byTitle.length === 1 ? { id: byTitle[0].id, why: 'title' } : null;
}
async function loadGames() {
  if (props.existing || existing.value) return;
  try {
    games.value = await props.site.myGames();
  } catch {
    games.value = [];
  }
  const g = guessGame(games.value);
  if (g && !target.value && !existing.value) {
    guess.value = g;
    target.value = g.id;
  }
}
watch(target, (id) => {
  const game = games.value.find((g) => g.id === id);
  existing.value = game
    ? { id: game.id, url: game.playUrl, title: game.title, description: game.description || '', version: game.version }
    : null;
  title.value = game ? game.title : props.project.name;
  description.value = game ? game.description || '' : '';
  cover.value = !game;
});

if (user.value) {
  refreshAccount(props.base).then((u) => {
    githubRequired.value = isGithubRequired(props.base);
    if (!u && user.value) {
      user.value = null;
      view.value = 'signin';
      toast('You were signed out of the site. Sign in again to post.', { type: 'error' });
    } else if (u) {
      user.value = u;
      if (view.value !== 'done') view.value = viewFor(u);
      loadGames();
    }
  });
}

// ---------------------------------------------------------------------------
// The screenshot: of the running game, or a PNG from the project.

let unmounted = false;
function setThumb(blob, label) {
  if (unmounted) return;
  if (thumb.value?.url) URL.revokeObjectURL(thumb.value.url);
  thumb.value = blob ? { blob, url: URL.createObjectURL(blob), label } : null;
}

async function useScreenshot() {
  const blob = await props.screenshot?.();
  if (blob) setThumb(blob, SHOT_LABEL);
  else toast('Run the game first, then take a screenshot of it.', { type: 'info' });
}

function chooseThumb(anchor) {
  showMenu(anchor, [
    { label: 'Screenshot of the running game', icon: 'image', action: useScreenshot },
    ...(props.pngs.length ? [{ heading: 'From the project' }] : []),
    ...props.pngs.slice(0, 12).map((p) => ({ label: p, icon: 'image', action: () => setThumb(props.pngBlob(p), p) })),
  ]);
}

// Start with a screenshot when the game is running, else (the first time) the first PNG called cover/thumbnail/icon.
new Promise((resolve) => resolve(props.screenshot?.())).catch(() => null).then((blob) => {
  if (thumb.value) return;
  if (blob) setThumb(blob, SHOT_LABEL);
  else if (!props.existing) {
    const guess = props.pngs.find((p) => /(cover|thumb|thumbnail|icon|screenshot|title)\.png$/i.test(p));
    if (guess) setThumb(props.pngBlob(guess), guess);
  }
});

// ---------------------------------------------------------------------------
// Signing in and out

function onSignedIn(u) {
  user.value = u;
  githubRequired.value = isGithubRequired(props.base);
  existing.value = props.site.published();
  view.value = viewFor(u);
  loadGames();
}

function onGithubConnected(u) {
  user.value = u;
  view.value = 'form';
}

async function onSignOut() {
  await signOut({ platformUrl: props.base });
  user.value = null;
  view.value = 'signin';
}

// ---------------------------------------------------------------------------
// Posting, and removing the game

async function doPublish() {
  if (busy.value || view.value !== 'form') return;
  const name = title.value.trim();
  error.value = '';
  if (!devlog.value.trim()) {
    error.value = 'Say what you worked on.';
    formView.value?.focusDevlog();
    return;
  }
  if (!thumb.value) {
    error.value = 'Add a screenshot: run the game and take one, or pick a picture from the project.';
    return;
  }
  if (!name) {
    error.value = 'Give your game a title.';
    formView.value?.focusTitle();
    return;
  }
  busy.value = true;
  try {
    // Posting to a game picked from the list links this project to it from now on.
    if (target.value && existing.value?.id === target.value) {
      const game = games.value.find((g) => g.id === target.value);
      if (game) existing.value = props.site.link(game);
    }
    const res = await props.site.send({
      existing: existing.value,
      user: user.value,
      title: name,
      description: description.value.trim(),
      devlog: devlog.value.trim(),
      shot: thumb.value.blob,
      cover: cover.value,
      say: (text) => { progress.value = text; },
    });
    result.value = res;
    clearDraft(draftKey);
    draftAt.value = null;
    progress.value = '';
    done.value = { url: res.url, updated: Boolean(existing.value) };
    view.value = 'done';
  } catch (e) {
    progress.value = '';
    error.value = e.data?.code === 'sign-in' || e.status === 401 ? 'You were signed out of the site. Sign in again.' : e.message;
    // The game isn't on the site anymore (or isn't this account's): publishing makes a new one.
    if (e.gone) {
      existing.value = null;
      target.value = '';
    }
    if (e.data?.code === 'github-not-connected') {
      if (user.value) user.value = { ...user.value, github: null };
      githubRequired.value = true;
      view.value = 'github';
      error.value = '';
    }
    if (e.status === 401) {
      user.value = null;
      view.value = 'signin';
    }
  } finally {
    busy.value = false;
  }
}

async function removeGame() {
  const game = existing.value;
  if (!game) return;
  const ok = await confirmDialog({ title: 'Remove from the site?', message: `This deletes “${game.title}” from ${props.host}, along with its page, devlogs and plays. Your project in this editor won't be deleted.`, okLabel: 'Remove', danger: true });
  if (!ok) return;
  try {
    await props.site.remove(game);
    toast('Your game was removed from the site.', { type: 'success' });
    props.finish({ deleted: game.id });
  } catch (e) {
    error.value = e.message;
  }
}

// ---------------------------------------------------------------------------
// The footer's buttons

const actions = computed(() => {
  if (view.value === 'signin' || view.value === 'github') return [{ label: 'Cancel', value: null, ghost: true }];
  if (view.value === 'done') {
    return [
      { label: 'Close', value: 'done', ghost: true },
      { label: 'Open the game\'s page', value: 'open', primary: true, submit: true },
    ];
  }
  return [
    ...(existing.value && !target.value ? [{ label: 'Remove from the site', value: 'delete', ghost: true, left: true }] : []),
    { label: 'Cancel', value: null, ghost: true },
    { label: 'Post devlog', value: 'publish', primary: true, submit: true },
  ];
});

// A submit button submits the dialog's form (so Enter in the title publishes);
// without a form, it acts on its click like the others.
const submits = (a) => Boolean(a.submit && props.form);

function onAction(value) {
  if (value === null) props.finish(null);
  else if (value === 'done') props.finish(result.value);
  else if (value === 'open') {
    window.open(result.value?.url || existing.value?.url, '_blank', 'noopener');
    props.finish(result.value);
  } else if (value === 'delete') removeGame();
  else if (value === 'publish') doPublish();
}

function onSubmit(e) {
  e.preventDefault();
  if (result.value) onAction('open');
  else doPublish();
}

onMounted(() => props.form?.addEventListener('submit', onSubmit));
onBeforeUnmount(() => {
  unmounted = true;
  props.form?.removeEventListener('submit', onSubmit);
  if (thumb.value?.url) URL.revokeObjectURL(thumb.value.url);
});
</script>

<template>
  <PublishSignIn v-if="view === 'signin'" :base="base" :host="host" @signed-in="onSignedIn" />
  <PublishGitHub v-else-if="view === 'github'" :base="base" :user="user" @connected="onGithubConnected" @sign-out="onSignOut" />
  <PublishForm
    v-else-if="view === 'form'"
    ref="formView"
    v-model:title="title"
    v-model:description="description"
    v-model:devlog="devlog"
    v-model:cover="cover"
    v-model:target="target"
    :games="picking ? games : []"
    :guess="guess && guess.id === target ? guess.why : ''"
    :draft-at="draftAt"
    :user="user"
    :existing="existing"
    :thumb="thumb"
    :progress="progress"
    :error="error"
    :limits="limits"
    @choose-thumb="chooseThumb"
    @sign-out="onSignOut"
    @discard-draft="discardDraft"
  />
  <PublishDone v-else-if="view === 'done'" :url="done.url" :updated="done.updated" />
  <Teleport :to="footer" :disabled="!footer">
    <button
      v-for="a in actions"
      :key="a.label"
      :type="submits(a) ? 'submit' : 'button'"
      :class="['btn', { pink: a.primary, ghost: a.ghost, left: a.left }]"
      :value="a.value ?? ''"
      :disabled="busy"
      @click="submits(a) || onAction(a.value)"
    >{{ a.label }}</button>
  </Teleport>
</template>
