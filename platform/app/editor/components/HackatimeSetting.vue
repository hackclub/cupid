<script>
// Hackatime: the site keeps the editor's coding time, before signing in too,
// and sends it to Hackatime once the account is connected to Hackatime with
// Hackatime's own sign-in (OAuth, on the site: platform/src/hackatime.js and
// heartbeats.js). The editor never holds a Hackatime key.
//
// The Connect flow lives at the module's level, not in each row: a row is
// made again whenever the settings show it, and one connection at a time
// carries on while the settings stay open.
import { settings } from '../settings.js';
import { formatTime, lastStatus, refreshStatus, onStatus } from '../hackatime.js';
import { account, refreshAccount, signIn, onChange as onAccountChange } from '../account.js';

const CONNECT_POLL = 2000;
const CONNECT_FOR = 3 * 60_000;
let connecting = null;

const siteUrl = () => String(settings.get('platformUrl') || '').replace(/\/+$/, '');
const siteHost = () => {
  try {
    return new URL(siteUrl()).host;
  } catch {
    return siteUrl();
  }
};

function openHackatimeWindow() {
  const url = `${siteUrl()}/auth/hackatime?next=${encodeURIComponent('/hackatime-connected')}`;
  const w = 520;
  const hgt = 720;
  const left = Math.max(0, Math.round((screenX || 0) + ((outerWidth || w) - w) / 2));
  const top = Math.max(0, Math.round((screenY || 0) + ((outerHeight || hgt) - hgt) / 3));
  return window.open(url, 'cupid-hackatime', `popup=yes,width=${w},height=${hgt},left=${left},top=${top}`);
}

/**
 * Connect Hackatime: signs in to the site if needed, then opens the site's
 * Hackatime window and asks the site every 2 seconds (for 3 minutes, or
 * until the settings close: isOpen() says) until sending works. Called from
 * the click: windows are only opened while it still counts. done() runs at
 * the end.
 */
function connectHackatime(setStatus, done, isOpen) {
  if (connecting) {
    // A second press while waiting: bring the window back (or open it again).
    if (!connecting.popup || connecting.popup.closed) connecting.popup = openHackatimeWindow();
    else connecting.popup.focus();
    return;
  }
  const job = { popup: null };
  connecting = job;
  const user = account();
  // Signed in and not sending yet: open the window right away, from the click.
  if (user && (!user.hackatime || lastStatus()?.hackatime === 'stopped')) job.popup = openHackatimeWindow();
  const closePopup = () => {
    try { if (job.popup && !job.popup.closed) job.popup.close(); } catch { /* another origin */ }
  };
  // After a failure, its message stays until the status changes again.
  let failed = false;
  const fail = (text) => {
    failed = true;
    closePopup();
    setStatus(text, 'error');
  };

  (async () => {
    if (!user) {
      setStatus(`First, sign in to ${siteHost()} in the window that opened.`);
      let signedIn = null;
      try {
        signedIn = await signIn();
      } catch (e) {
        fail(e.message);
        return;
      }
      if (!signedIn) {
        setStatus('');
        return;
      }
    }
    let s = await refreshStatus();
    if (s?.hackatime === 'off') return fail(`Hackatime isn’t set up on ${siteHost()} yet.`);
    if (s?.hackatime === 'connected') {
      closePopup();
      return;
    }
    if (!job.popup) job.popup = openHackatimeWindow();
    if (!job.popup) return fail('Your browser blocked the Hackatime window. Press Connect Hackatime again.');
    setStatus('Finish connecting in the Hackatime window. This message changes when you are done.');
    const until = Date.now() + CONNECT_FOR;
    for (;;) {
      await new Promise((r) => setTimeout(r, CONNECT_POLL));
      if (!isOpen()) return closePopup();
      if (Date.now() > until) return fail("Hackatime wasn't connected within 3 minutes. Press Connect Hackatime to try again.");
      await refreshAccount();
      if (!account()) return fail(`You were signed out of ${siteHost()}. Press Connect Hackatime to sign in again.`);
      s = await refreshStatus();
      if (s?.hackatime === 'connected') break;
    }
    closePopup();
  })().finally(() => {
    if (connecting === job) connecting = null;
    if (!failed) done();
  });
}
</script>

<script setup>
import { inject, ref, onUnmounted } from 'vue';

// From SettingsDialog.vue: false once the settings close.
const settingsOpen = inject('cupid.settingsOpen', ref(true));
const label = ref('Connect Hackatime');
const hidden = ref(false);
const text = ref('');
const kind = ref('');

const setStatus = (t, k = '') => {
  text.value = t;
  kind.value = k;
};

const show = () => {
  if (connecting) return; // connecting shows its own progress
  const s = lastStatus();
  hidden.value = false;
  label.value = 'Connect Hackatime';
  if (!s) {
    setStatus('Checking…');
    hidden.value = true;
  } else if (s.error) {
    setStatus(s.error, 'error');
    hidden.value = true;
  } else if (!s.signedIn) {
    setStatus(`${formatTime(s.seconds)} today, kept on ${siteHost()} until you sign in and connect.`);
  } else if (s.hackatime === 'connected') {
    setStatus(`Connected. ${formatTime(s.seconds)} today.`, 'ok');
    hidden.value = true;
  } else if (s.hackatime === 'stopped') {
    setStatus('Hackatime stopped taking your time. Connect it again to send what’s waiting.', 'error');
    label.value = 'Reconnect';
  } else if (s.hackatime === 'banned') {
    setStatus('Hackatime has banned this account.', 'error');
    hidden.value = true;
  } else if (s.hackatime === 'off') {
    setStatus(`Hackatime isn’t set up on ${siteHost()} yet.`, 'error');
    hidden.value = true;
  } else {
    setStatus(`${formatTime(s.seconds)} today, waiting for Hackatime.`);
  }
};

// Follow the site's status, who's signed in, and the settings (the site's
// address), for as long as the row is shown.
const offs = [onStatus(show), onAccountChange(show), settings.onChange(show)];
onUnmounted(() => { for (const off of offs) off(); });
refreshStatus();
show();

const connect = () => connectHackatime(setStatus, show, () => settingsOpen.value);
const color = () => (kind.value === 'ok' ? 'var(--ok)' : kind.value === 'error' ? 'var(--bad)' : '');
</script>

<template>
  <div style="display: flex; flex-direction: column; align-items: flex-end; gap: 6px; max-width: 100%">
    <button type="button" class="btn green" :hidden="hidden" @click="connect">{{ label }}</button>
    <div class="setting-desc" role="status" style="min-height: 1.4em; text-align: right" :style="{ color: color() }">{{ text }}</div>
  </div>
</template>
