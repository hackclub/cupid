// After signing in with Hack Club for the first time: pick a username.

import { $, api, send, nextPath, showError, busy, siteConfig, burst } from './site.js';

const form = $('#signup');

async function main() {
  const state = await api('/api/auth/signup').catch(() => ({ pending: false }));
  if (!state.pending) {
    location.replace(`/signin?error=${encodeURIComponent('Sign in with Hack Club first.')}&next=${encodeURIComponent(nextPath('/'))}`);
    return;
  }
  siteConfig().then((c) => { $('#username-rules').textContent = c.accounts.usernameRules; }).catch(() => {});
  form.username.focus();
  form.username.addEventListener('input', () => {
    const v = form.username.value;
    const clean = v.toLowerCase().replace(/[^a-z0-9_-]/g, '');
    if (clean !== v) form.username.value = clean;
  });
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const button = form.querySelector('button[type="submit"]');
    try {
      await busy(button, () => send('/api/auth/signup', { username: form.username.value, displayName: form.displayName.value }));
      burst(button, 16);
      const next = nextPath('/');
      setTimeout(() => location.replace(next === '/' ? '/account?welcome=1' : next), 450);
    } catch (err) {
      showError(form, err);
    }
  });
}

main();
