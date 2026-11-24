// Where the editor's "Connect Hackatime" window ends up
// (/auth/hackatime?next=/hackatime-connected): the editor is checking in the
// background, so this only says what happened.

import { $, h, burst } from './site.js';

const params = new URLSearchParams(location.search);
const panel = $('#panel');
const error = params.get('error');

const close = h('button', { type: 'button', class: 'c-btn primary mt-16' }, 'Close this window');
close.addEventListener('click', () => window.close());

panel.setAttribute('aria-busy', 'false');
const top = h('div', { class: 'auth-top blue' });
if (error) {
  panel.replaceChildren(top,
    h('h1', {}, "Connecting Hackatime didn't work"),
    h('p', { class: 'lead' }, error),
    h('p', { class: 'fine mt-16' }, 'Close this window and choose Connect Hackatime in the editor to try again.'),
    close);
} else {
  panel.replaceChildren(top,
    h('h1', {}, 'Hackatime is connected'),
    h('p', { class: 'lead' }, 'You can close this window and go back to the editor. The editor gets your Hackatime key automatically.'),
    h('p', { class: 'fine mt-16' }, 'You can disconnect it any time on your account page.'),
    close);
  setTimeout(() => burst(panel.querySelector('h1'), 12), 200);
}
