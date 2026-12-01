// The site's own server code (src/: the API, signing in, the editor and the
// player) running inside Nuxt's server. It starts once: the plugin
// (plugins/site.ts) starts it when the server does, and requests wait for
// it (middleware/site.ts).

import { configProblems, loadConfig } from '~~/src/config.js';
import { logSettings, startServices } from '~~/src/server.js';

type Config = ReturnType<typeof loadConfig>;
interface Site {
  config: Config;
  stop: () => Promise<void>;
}

let starting: Promise<Site> | null = null;

/** The running site: its settings and how to stop it. */
export function useCupidSite(): Promise<Site> {
  starting ??= (async () => {
    const config = loadConfig();
    const problems = configProblems(config);
    if (problems.length) {
      for (const p of problems) console.error(`Can't start: ${p}`);
      process.exit(1);
    }
    try {
      const stop = await startServices(config);
      console.log(`${config.programName} on ${config.publicOrigin}`);
      logSettings(config);
      return { config, stop };
    } catch (e) {
      console.error(`Can't start: ${(e as Error).message}`);
      process.exit(1);
    }
  })();
  return starting;
}
