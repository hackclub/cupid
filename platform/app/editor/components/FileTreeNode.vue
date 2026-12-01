<script setup>
// One row of the file tree: a folder or a file. It only draws the row; the
// tree (FileTree.vue) listens to it, and its listeners land on the row.
import { computed, ref } from 'vue';
import { iconFor, assetKind } from '../file-types.js';
import FileTreeIcon from './FileTreeIcon.vue';

const props = defineProps({
  /** {path, name, kind: 'file'|'dir', data, depth, open, dirty} */
  node: { type: Object, required: true },
  active: Boolean,
  focusable: Boolean,
  dropTarget: Boolean,
  dragging: Boolean,
});
const emit = defineEmits({
  /** The "More actions" button: where to show the menu. */
  menu: (point) => typeof point?.x === 'number',
});

const isDir = computed(() => props.node.kind === 'dir');
const typeIcon = computed(() => (isDir.value
  ? (props.node.open ? 'folderOpen' : 'folder')
  : iconFor(props.node.path, props.node.data)));

const el = ref(null);
defineExpose({ focus: () => el.value?.focus() });

function onMenu(e) {
  const r = e.currentTarget.getBoundingClientRect();
  emit('menu', { x: r.left, y: r.bottom + 2 });
}
</script>

<template>
  <div
    ref="el"
    class="tree-row"
    :class="[node.kind, { active, 'drop-target': dropTarget, dragging }]"
    role="treeitem"
    :aria-level="node.depth + 1"
    :aria-expanded="isDir ? String(node.open) : null"
    :aria-selected="String(active)"
    :aria-current="active ? 'true' : null"
    :tabindex="focusable ? 0 : -1"
    draggable="true"
    :title="node.path"
    :style="{ '--depth': node.depth }"
    :data-path="node.path"
    :data-kind="node.kind"
    :data-asset="isDir ? '' : assetKind(node.path)"
  >
    <span class="twisty"><FileTreeIcon v-if="isDir" :name="node.open ? 'chevronDown' : 'chevronRight'" :size="14" /></span>
    <FileTreeIcon :name="typeIcon" :size="15" />
    <span class="name">{{ node.name }}</span>
    <span v-if="node.dirty" class="dirty-dot" title="Unsaved changes" aria-label="Unsaved changes" />
    <button
      type="button"
      class="row-menu icon-btn"
      tabindex="-1"
      title="More actions"
      :aria-label="`Actions for ${node.name}`"
      @click.stop="onMenu"
    >
      <FileTreeIcon name="more" :size="14" />
    </button>
  </div>
</template>
