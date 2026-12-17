// Who's signed in, found while the server renders the page, so the header
// (coins, account, the Review and Admin tabs) is right from the first paint
// and pages can ask for their data at once instead of first asking who's
// signed in. Without a session cookie nobody is signed in on the site (the
// editor's tokens aren't cookies), so nothing needs asking.

const SESSION_COOKIE = 'cupid_session';

export default defineNuxtPlugin(async () => {
  const state = useState<any>('account', () => ({ loaded: false, user: null, eligible: false, via: null }));
  const cookie = useRequestHeaders(['cookie']).cookie || '';
  if (!new RegExp(`(?:^|;\\s*)${SESSION_COOKIE}=`).test(cookie)) {
    state.value = { loaded: true, user: null, eligible: false, via: null };
    return;
  }
  try {
    const d = await useRequestFetch()<{ user: any; eligible?: boolean; via?: string }>('/api/account');
    state.value = { loaded: true, user: d.user, eligible: Boolean(d.eligible), via: d.via ?? null };
  } catch {
    // The browser asks again once the page is open (useAccount).
  }
});
