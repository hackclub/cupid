// Starts the site's services with the server (the database, its migrations
// and the background workers), and stops them when it closes.

export default defineNitroPlugin((nitroApp) => {
  const site = useCupidSite();
  nitroApp.hooks.hook('close', async () => {
    await (await site).stop();
  });
});
