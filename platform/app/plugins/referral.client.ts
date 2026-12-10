// A page opened from a referral link (?ref=<code>, src/referrals.js) tells
// the site once, then takes ?ref out of the address, so a link copied from
// the page doesn't count for that referral link again. It runs in the
// browser only, so link previews (Slack's unfurls) count nothing.
export default defineNuxtPlugin((nuxtApp) => {
  nuxtApp.hook('app:mounted', () => {
    const router = useRouter();
    const route = router.currentRoute.value;
    const code = route.query.ref;
    if (typeof code !== 'string' || !code) return;
    send('/api/ref', { code }).catch(() => {});
    const query = { ...route.query };
    delete query.ref;
    router.replace({ query, hash: route.hash });
  });
});
