<script setup>
// A modal dialog (ui.js openDialog). It is a native <dialog> opened with
// showModal(): it sits in the top layer, keeps focus inside, closes on
// Escape, and gives focus back to what had it when it closes.
//
// The body is DOM nodes built with h() (one node, an array, or text), which
// go in as they are, or Vue content: a VNode or a component. Vue content can
// inject('editorDialog') to get { finish(value), el() }.
//
// A dialog doesn't change once it's open: callers (publish.js) add their own
// nodes to it in onOpen, so Vue never re-renders it.
import { isVNode, onMounted, provide, ref } from 'vue';
import EditorIcon from './EditorIcon.vue';
import OverlayNodes from './OverlayNodes.vue';

const props = defineProps({
  // { title, body, actions, className, wide, onOpen, initialFocus, closed(result), failed(error) }
  dialog: { type: Object, required: true },
});

const d = props.dialog;
const actions = d.actions || [];
const isComponent = (b) => b != null && typeof b === 'object' && !(b instanceof Node) && !Array.isArray(b)
  && (typeof b.setup === 'function' || typeof b.render === 'function');
const vueBody = isVNode(d.body) ? () => d.body : isComponent(d.body) ? d.body : null;

const el = ref(null);
let dlg = null;
let result = null;

function finish(value) {
  result = value;
  dlg?.close();
}

provide('editorDialog', { finish, el: () => dlg });

function onAction(a, e) {
  if (a.submit) return; // the form's submit handles it
  e.preventDefault();
  if (a.validate && !a.validate()) return;
  finish(a.value);
}

function onSubmit(e) {
  // Without actions the form is left alone: method="dialog" closes it, or the
  // caller handles the submit (publish.js).
  if (!actions.length) return;
  e.preventDefault();
  const submitAction = actions.find((a) => a.submit);
  if (!submitAction) return;
  if (submitAction.validate && !submitAction.validate()) return;
  finish(submitAction.value);
}

function onClose() {
  d.closed(result);
}

function onClick(e) {
  if (e.target === dlg) finish(null); // backdrop
}

onMounted(() => {
  dlg = el.value;
  try {
    dlg.showModal();
    dlg.finish = finish;
    d.onOpen?.(dlg, finish);
    (d.initialFocus ? dlg.querySelector(d.initialFocus) : null)?.focus();
  } catch (err) {
    d.failed(err, dlg.open);
  }
});
</script>

<template>
  <dialog ref="el" :class="['dialog', dialog.wide && 'wide', dialog.className]" :aria-label="dialog.title" @click="onClick" @close="onClose">
    <form method="dialog" @submit="onSubmit">
      <div class="dialog-header">
        <h2>{{ dialog.title }}</h2>
        <button type="button" class="icon-btn dialog-close" title="Close" aria-label="Close" @click="finish(null)">
          <EditorIcon name="x" />
        </button>
      </div>
      <div v-if="vueBody" class="dialog-body">
        <component :is="vueBody" />
      </div>
      <OverlayNodes v-else class="dialog-body" :nodes="dialog.body" />
      <div v-if="actions.length" class="dialog-footer">
        <button
          v-for="(a, i) in actions"
          :key="i"
          :type="a.submit ? 'submit' : 'button'"
          :class="['btn', a.primary && 'primary', a.danger && 'danger', a.ghost && 'ghost', a.left && 'left']"
          :value="a.value"
          @click="onAction(a, $event)"
        >{{ a.label }}</button>
      </div>
    </form>
  </dialog>
</template>
