<script setup>
// The open menu (ui.js showMenu): a list of items, separators ('-') and
// headings, placed below an element or at a point, kept inside the window.
// It goes in document.body, or in the open dialog its anchor is in: a modal
// dialog sits in the top layer, above everything in the page, so a menu
// opened from inside one has to live in it to show.
//
// The arrow keys move between items. Escape, or choosing an item, closes it
// and gives focus back to what had it before the menu opened.
import { onMounted, ref } from 'vue';
import EditorIcon from './EditorIcon.vue';

const props = defineProps({
  // { anchor, items, host, returnFocus, el, close() }
  menu: { type: Object, required: true },
});

const m = props.menu;
const items = (m.items || []).filter(Boolean);
const el = ref(null);

// Closes the menu. Focus in it goes back to what had it before the menu
// opened, so that it isn't lost when the menu goes (an action can move it on).
function close() {
  const back = el.value?.contains(document.activeElement) ? m.returnFocus : null;
  m.close();
  if (back?.isConnected) back.focus({ preventScroll: true });
}

function choose(item) {
  close();
  item.action?.();
}

function onKeydown(e) {
  const buttons = [...el.value.querySelectorAll('.menu-item')];
  const i = buttons.indexOf(document.activeElement);
  if (e.key === 'ArrowDown') { e.preventDefault(); buttons[(i + 1) % buttons.length]?.focus(); }
  else if (e.key === 'ArrowUp') { e.preventDefault(); buttons[(i - 1 + buttons.length) % buttons.length]?.focus(); }
  else if (e.key === 'Escape') { e.preventDefault(); close(); }
}

onMounted(() => {
  const menu = el.value;
  m.el = menu;
  const { anchor } = m;
  let x, y;
  if (anchor instanceof Element) {
    const r = anchor.getBoundingClientRect();
    x = r.left;
    y = r.bottom + 4;
    if (x + menu.offsetWidth > innerWidth - 8) x = r.right - menu.offsetWidth;
  } else ({ x, y } = anchor);
  x = Math.max(8, Math.min(x, innerWidth - menu.offsetWidth - 8));
  y = Math.max(8, Math.min(y, innerHeight - menu.offsetHeight - 8));
  menu.style.left = `${x}px`;
  menu.style.top = `${y}px`;
  [...menu.querySelectorAll('.menu-item')].find((b) => !b.disabled)?.focus();
});
</script>

<template>
  <Teleport :to="menu.host || 'body'">
    <div ref="el" class="menu" role="menu" @keydown="onKeydown">
      <template v-for="(item, i) in items" :key="i">
        <div v-if="item === '-'" class="menu-sep" role="separator" />
        <div v-else-if="item.heading" class="menu-heading">{{ item.heading }}</div>
        <button
          v-else
          type="button"
          :class="['menu-item', item.danger && 'danger']"
          role="menuitem"
          :disabled="Boolean(item.disabled)"
          @click="choose(item)"
        >
          <EditorIcon v-if="item.icon" :name="item.icon" />
          <span v-else class="icon" />
          <span class="menu-label">{{ item.label }}</span>
          <kbd v-if="item.shortcut">{{ item.shortcut }}</kbd>
        </button>
      </template>
    </div>
  </Teleport>
</template>
