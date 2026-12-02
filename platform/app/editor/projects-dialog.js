// The Projects dialog (Ctrl+O): your projects, to open, rename, duplicate or
// delete, and a new project from a template. Its body is a Vue component
// (components/ProjectsDialog.vue) mounted in a ui.js dialog; store.js does
// the work.

import { createApp } from 'vue';
import { openDialog } from './ui.js';
import ProjectsDialog from './components/ProjectsDialog.vue';

/**
 * projects: the list to show; templates: [BLANK, ...examples];
 * actions: {current() -> id, open(project), create(template, name),
 *           rename(project), duplicate(project), remove(project)}
 * rename, duplicate and remove resolve with the new list (null if nothing
 * changed). Resolves with 'open-archive' (Open .love / .zip…) or null.
 */
export function openProjects({ projects, templates, actions }) {
  // The component renders the two columns into the layout itself, which
  // openDialog puts in the dialog's body.
  const body = document.createElement('div');
  body.className = 'projects-layout';
  let finish = null;
  const app = createApp(ProjectsDialog, { projects, templates, actions, close: () => finish?.(null) });
  app.mount(body);
  return openDialog({
    title: 'Projects',
    body,
    wide: true,
    actions: [
      { label: 'Open .love / .zip…', value: 'open-archive', ghost: true, left: true },
      { label: 'Close', value: null },
    ],
    onOpen: (dlg, f) => { finish = f; },
    initialFocus: '.project-item.current',
  }).finally(() => app.unmount());
}
