<script setup lang="ts">
// A game's comments: newest first, a page at a time, the form for a new
// one (or a line that says why there's none), liking, deleting and
// reporting. Everything people write is shown as text.
const props = defineProps<{ game: any; me: any; reasons: { id: string; label: string }[] }>();
// +1 or -1 when a comment is posted or deleted, for the count by the game.
const emit = defineEmits<{ count: [delta: number] }>();

const COMMENT_MAX = 1000;
const signInUrl = useSignInUrl();

const comments = ref<any[]>([]);
const loadErrors = ref<string[]>([]);
const loaded = ref(false);
const cursor = ref<string | null>(null);
const loadingMore = ref(false);
const showEmpty = computed(() => loaded.value && !comments.value.length && !loadErrors.value.length);

const text = ref('');
const posting = ref(false);
const formEl = ref<HTMLFormElement | null>(null);
const errors = reactive<Record<string, string>>({ body: '', form: '' });

const deleting = ref<any>(null);
const deleteOpen = ref(false);
const reportPath = ref('');
const reportOpen = ref(false);

/** The API's message by its field (err.data.field) or in the form's error line, and a wiggle. */

async function load() {
  const p = new URLSearchParams({ limit: '20' });
  if (cursor.value) p.set('cursor', cursor.value);
  try {
    const data = await api(`/api/games/${props.game.id}/comments?${p}`);
    comments.value.push(...data.comments);
    cursor.value = data.next;
    loaded.value = true;
  } catch (e: any) {
    loadErrors.value.push(e.message);
  }
}
onMounted(load);

async function loadMore() {
  if (loadingMore.value) return;
  loadingMore.value = true;
  try {
    await load();
  } finally {
    loadingMore.value = false;
  }
}

async function post() {
  if (posting.value) return;
  posting.value = true;
  try {
    const { comment } = await send(`/api/games/${props.game.id}/comments`, { body: text.value });
    text.value = '';
    comments.value.unshift(comment);
    emit('count', 1);
  } catch (err) {
    showFormError(formEl.value, errors, err);
  } finally {
    posting.value = false;
  }
}

function askDelete(c: any) {
  deleting.value = c;
  deleteOpen.value = true;
}

async function deleteComment() {
  const c = deleting.value;
  if (!c) return;
  try {
    await send(`/api/comments/${c.id}`, undefined, 'DELETE');
    comments.value = comments.value.filter((x) => x.id !== c.id);
    emit('count', -1);
  } catch (e: any) {
    toast(e.message, 'bad');
  }
}

const liking = new Set<string>();
async function toggleLike(c: any) {
  if (!props.me) {
    await navigateTo(signInUrl.value);
    return;
  }
  if (liking.has(c.id)) return;
  liking.add(c.id);
  const was = [Boolean(c.liked), c.likes];
  c.liked = !was[0];
  c.likes = Math.max(0, was[1] + (c.liked ? 1 : -1));
  try {
    const r = await send(`/api/comments/${c.id}/like`, { liked: c.liked });
    c.liked = r.liked;
    c.likes = r.likes;
  } catch (e: any) {
    [c.liked, c.likes] = was;
    toast(e.message, 'bad');
  } finally {
    liking.delete(c.id);
  }
}

function report(c: any) {
  reportPath.value = `/api/comments/${c.id}/report`;
  reportOpen.value = true;
}

const profile = (c: any) => `/u/${encodeURIComponent(c.author.username)}`;
</script>

<template>
  <section class="box mt-16" aria-labelledby="comments-title">
    <h2 id="comments-title">Comments</h2>
    <template v-if="!me">
      <p v-if="!showEmpty" class="fine mb-8"><NuxtLink :to="signInUrl">Sign in</NuxtLink> to write a comment.</p>
    </template>
    <p v-else-if="me.hackatimeBanned" class="fine mb-8">Hackatime has banned your account, so you can’t comment here.</p>
    <p v-else-if="game.status === 'hidden'" class="fine mb-8">This game is hidden; comments are off.</p>
    <form v-else ref="formEl" class="comment-form" novalidate @submit.prevent="post">
      <textarea v-model="text" class="c-input area" name="body" :maxlength="COMMENT_MAX" placeholder="Write a comment" aria-label="Your comment" />
      <span class="error" data-error-for="body">{{ errors.body }}</span>
      <div class="row">
        <CharCounter :value="text" :max="COMMENT_MAX" />
        <button type="submit" :class="['c-btn', 'small', 'primary', { busy: posting }]" :disabled="posting"><span v-if="posting" class="spinner" aria-hidden="true" />Post comment</button>
      </div>
      <p class="error" data-error-for="form">{{ errors.form }}</p>
    </form>
    <div id="comments" class="comments">
      <article v-for="c in comments" :key="c.id" class="comment">
        <NuxtLink :to="profile(c)" tabindex="-1" aria-hidden="true"><Avatar :user="c.author" /></NuxtLink>
        <div>
          <div class="comment-head">
            <NuxtLink :to="profile(c)">{{ c.author.displayName }}</NuxtLink>
            <time :datetime="new Date(c.createdAt).toISOString()">{{ timeAgo(c.createdAt) }}</time>
          </div>
          <p class="comment-body">{{ c.body }}</p>
          <div class="comment-actions">
            <span v-if="c.yours" class="like-count fine" :hidden="!c.likes"><Icon name="heart" :size="12" /> {{ likes(c.likes) }}</span>
            <button v-else type="button" class="c-btn small ghost like-btn" :aria-pressed="String(Boolean(c.liked))" :aria-label="`Like (${likes(c.likes)})`" @click="toggleLike(c)"><Icon name="heart" :size="12" /><span v-if="c.likes" class="count">{{ formatCount(c.likes) }}</span></button>
            <button v-if="c.canDelete" type="button" class="c-btn small ghost" @click="askDelete(c)">Delete</button>
            <button v-if="me && !c.yours" type="button" class="c-btn small ghost" @click="report(c)">Report</button>
          </div>
        </div>
      </article>
      <p v-if="showEmpty" class="muted" data-empty>No comments yet.<template v-if="!me"> <NuxtLink :to="signInUrl">Sign in</NuxtLink> to write one.</template></p>
      <div v-for="(message, i) in loadErrors" :key="`error-${i}`" class="notice bad">{{ message }}</div>
    </div>
    <div class="row center mt-16">
      <button type="button" :class="['c-btn', 'small', { busy: loadingMore }]" :hidden="!cursor" :disabled="loadingMore" @click="loadMore"><span v-if="loadingMore" class="spinner" aria-hidden="true" />Show older comments</button>
    </div>
    <PlayDeleteDialog v-model:open="deleteOpen" title="Delete this comment?" @confirm="deleteComment" />
    <PlayReportDialog v-model:open="reportOpen" title="Report this comment" :path="reportPath" :reasons="reasons" />
  </section>
</template>
