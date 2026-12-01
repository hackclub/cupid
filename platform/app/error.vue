<script setup lang="ts">
import '~/assets/css/site.css';
// Not found (and any other error a page can't recover from).
const props = defineProps<{ error: { statusCode?: number; message?: string } }>();
const missing = computed(() => (props.error?.statusCode ?? 404) === 404);
useHead({ title: missing.value ? 'Not found' : 'Something went wrong' });
</script>

<template>
  <NuxtLayout>
    <div class="wrap notfound">
      <h1>{{ missing ? 404 : 'Oops' }}</h1>
      <p v-if="missing" class="lead mt-16">There is nothing at this address. The page may have been deleted, or the link may have a typo.</p>
      <p v-else class="lead mt-16">Something went wrong on this page. Try again in a moment.</p>
      <div class="row mt-24"><a class="c-btn primary" href="/">Home</a><a class="c-btn" href="/games">Games</a></div>
    </div>
  </NuxtLayout>
  <Toasts />
</template>
