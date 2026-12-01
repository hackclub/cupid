<script setup lang="ts">
// Someone's avatar: their picture when they uploaded one, otherwise their
// first letter on a color.
const props = defineProps<{ user: { avatar?: string | null; displayName?: string; username?: string } | null; big?: boolean }>();
const name = computed(() => props.user?.displayName || props.user?.username || '?');
</script>

<template>
  <img v-if="user?.avatar" :class="['avatar', { big }]" :src="user.avatar" alt="" loading="lazy" decoding="async">
  <span v-else :class="['avatar', `shade-${shadeOf(user?.username || name)}`, { big }]" aria-hidden="true">{{ initialOf(name) }}</span>
</template>
