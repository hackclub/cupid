// Sign in: one button, off to Hack Club (and back to ?next=).

import { $, nextPath, account } from './site.js';

const params = new URLSearchParams(location.search);
const next = nextPath('/');
$('#hc-signin').href = `/auth/hackclub?next=${encodeURIComponent(next)}`;
const error = params.get('error');
if (error) {
  const box = $('#signin-error');
  box.textContent = error;
  box.hidden = false;
  box.classList.add('c-nope');
}
account().then((user) => {
  if (user && !error) location.replace(next);
});
