// Settings, from environment variables. `platform/.env` is read too when it
// exists (deploy/env.example lists every setting); variables already set in
// the environment win.

import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/** The unified YSWS database's Airtable base: Cupid reads it for duplicates and never writes to it. */
export const UNIFIED_YSWS_BASE = 'app3A5kJwYqxMLOgh';

// platform/: CUPID_ROOT, or the folder above src/. When the site runs from
// Nuxt's build (.output/), this file is bundled elsewhere, and then the
// folder it was started from is used (the Dockerfile sets CUPID_ROOT).
const nextToSrc = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const ROOT = resolve(process.env.CUPID_ROOT || (existsSync(join(nextToSrc, 'migrations')) ? nextToSrc : process.cwd()));

const int = (value, fallback) => {
  const n = Number.parseInt(value, 10);
  return Number.isFinite(n) ? n : fallback;
};
const num = (value, fallback) => {
  const n = Number.parseFloat(value);
  return Number.isFinite(n) ? n : fallback;
};
/** A Slack channel's id, from an id ("C0123ABC") or a link to it (…/archives/C0123ABC). */
export function channelId(value) {
  const v = String(value || '').trim();
  const m = /\/archives\/([CG][A-Z0-9]+)/.exec(v) || /^([CG][A-Z0-9]{6,})$/.exec(v);
  return m ? m[1] : null;
}
const list = (value) => String(value || '').split(',').map((s) => s.trim().replace(/\/+$/, '')).filter(Boolean);
const flag = (value) => /^(1|true|yes|on)$/i.test(String(value || ''));

// What Cupid asks Hack Club Auth for. Official (HQ) programs get address and
// birthday too, which the shop (shipping) and the unified YSWS database
// need; a community app must set HACKCLUB_SCOPE to
// "openid profile email name slack_id verification_status" (README.md).
export const DEFAULT_HACKCLUB_SCOPE = 'openid profile email name slack_id verification_status birthdate address basic_info';

/** Reads the configuration. env defaults to process.env (plus platform/.env). */
export function loadConfig(env = null) {
  if (!env) {
    const file = process.env.ENV_FILE || join(ROOT, '.env');
    if (existsSync(file)) process.loadEnvFile(file);
    env = process.env;
  }
  const port = int(env.PORT, 8787);
  const publicUrl = new URL(env.PUBLIC_URL || `http://localhost:${port}`);
  const production = env.NODE_ENV === 'production';

  // The player runs untrusted games. With PLAYER_URL (another host name for
  // this same server, e.g. https://play.cupid.example) it runs there, where
  // the site's cookies never go. Without it, the player runs in a sandbox
  // with no origin of its own (no cookies, no storage). Either way, the
  // page around it keeps the game's saves (public/game-saves.js).
  let playerOrigin = null;
  if (env.PLAYER_URL) {
    playerOrigin = new URL(env.PLAYER_URL).origin;
    if (playerOrigin === publicUrl.origin) playerOrigin = null;
  }

  const config = {
    port,
    host: env.HOST || '127.0.0.1',
    // The address people use, behind any proxy: links, cookies (Secure when
    // https) and the CSRF check use it.
    publicOrigin: publicUrl.origin,
    playerOrigin,
    secureCookies: publicUrl.protocol === 'https:',
    production,
    publicDir: join(ROOT, 'public'),
    // The player and the engine, copied from the build by scripts/copy-player.sh.
    playerDir: resolve(env.PLAYER_DIR || join(ROOT, 'player')),

    // Everything is kept in PostgreSQL (src/db.js). Without DATABASE_URL,
    // outside production, PGlite keeps it in platform/data/pg.
    databaseUrl: env.DATABASE_URL || (production ? null : 'pglite:data/pg'),

    programName: env.PROGRAM_NAME || 'Cupid',
    // The editor is the site's own page, /editor (app/pages/editor/).
    // EDITOR_URL points the site's links at another copy instead.
    editorUrl: env.EDITOR_URL || `${publicUrl.origin}/editor/`,
    // Other editors that may publish for a signed-in person (CORS, and where
    // the sign-in popup may send its code). The editor at /editor/ always
    // may; in production nothing else does unless EDITOR_ORIGINS says so.
    editorOrigins: [...new Set([publicUrl.origin, ...list(env.EDITOR_ORIGINS ?? (production ? '' : 'http://localhost:8765,http://127.0.0.1:8765,http://localhost:8796,http://127.0.0.1:8796'))])],

    // Behind a reverse proxy (Nest's, or Caddy), the client's address is the
    // last one in X-Forwarded-For, believed only from the proxy: "1" trusts
    // connections from loopback and private addresses; or list the proxy's
    // addresses (a trailing * matches a prefix, e.g. "10.0.*,fd00:*").
    trustProxy: /^(0|false|no|off)?$/i.test(String(env.TRUST_PROXY || '')) ? false
      : flag(env.TRUST_PROXY) ? true : list(env.TRUST_PROXY),

    adminToken: env.ADMIN_TOKEN || '',
    // Slack ids of people who become admins when they sign in.
    adminSlackIds: list(env.ADMIN_SLACK_IDS),
    // Hack Club's NDA service (src/nda.js): reviewers must have signed it.
    // On in production; NDA_API_BASE=off turns it off, or points elsewhere.
    ndaApiBase: /^(0|false|no|off)$/i.test(String(env.NDA_API_BASE ?? ''))
      ? '' : (env.NDA_API_BASE || (production ? 'https://nda.hackclub.com' : '')).replace(/\/+$/, ''),
    // Cupid's Slack bot (src/slack.js): off without a token. The channels
    // are ids or links; each is optional.
    slack: env.SLACK_BOT_TOKEN?.trim() ? {
      token: env.SLACK_BOT_TOKEN.trim(),
      url: (env.SLACK_API_URL || 'https://slack.com/api').replace(/\/+$/, ''),
      channel: channelId(env.SLACK_CHANNEL),
      reviewChannel: channelId(env.SLACK_REVIEW_CHANNEL),
      adminChannel: channelId(env.SLACK_ADMIN_CHANNEL),
      spacingMs: Math.max(0, int(env.SLACK_SPACING_MS, 1100)),
    } : null,
    // Signs and encrypts stored tokens, the addresses on orders and IP
    // hashes. Required in production; otherwise made once and kept in the
    // database (db.js, ensureSecret).
    secret: env.SECRET || null,

    reportThreshold: Math.max(1, int(env.REPORT_THRESHOLD, 3)),
    maxGameBytes: int(env.MAX_GAME_BYTES, 25 * 1024 * 1024),
    maxThumbnailBytes: int(env.MAX_THUMBNAIL_BYTES, 1024 * 1024),
    maxDevlogImageBytes: int(env.MAX_DEVLOG_IMAGE_BYTES, 2 * 1024 * 1024),
    publishLimit: int(env.PUBLISH_LIMIT_PER_HOUR, 10),
    reportLimit: int(env.REPORT_LIMIT_PER_HOUR, 20),
    signupLimit: int(env.SIGNUP_LIMIT_PER_HOUR, 5),
    devlogLimit: int(env.DEVLOG_LIMIT_PER_HOUR, 10),
    commentLimit: int(env.COMMENT_LIMIT_PER_HOUR, 30),
    likeLimit: int(env.LIKE_LIMIT_PER_HOUR, 120),
    avatarLimit: int(env.AVATAR_LIMIT_PER_HOUR, 10),
    shipLimit: int(env.SHIP_LIMIT_PER_HOUR, 5),
    orderLimit: int(env.ORDER_LIMIT_PER_HOUR, 10),

    // The YSWS rules (README.md, "The rules").
    ysws: {
      shipMinHours: Math.max(0, num(env.SHIP_MIN_HOURS, 1)),
      // Coins were called hearts: the old names still work.
      coinsPerHour: Math.max(0, num(env.COINS_PER_HOUR || env.HEARTS_PER_HOUR, 10)),
      // The most that a reviewer can multiply a ship's coins by, as a bonus
      // for quality (1 turns bonuses off). They pick it in steps of 0.1.
      maxMultiplier: Math.min(3, Math.max(1, Math.round(num(env.MAX_MULTIPLIER, 1.5) * 10) / 10)),
      // How long a reviewer holds a ship they opened, so two don't review it at once.
      claimMinutes: Math.max(1, int(env.REVIEW_CLAIM_MINUTES, 20)),
      // What a reviewer earns for a review an admin accepted (src/reviews.js):
      // a coin, one more for a ship over longHours, one more for high quality.
      reviewPay: {
        coins: Math.max(0, int(env.REVIEW_COINS, 1)),
        longHours: Math.max(0, num(env.REVIEW_LONG_HOURS, 5)),
        longBonus: Math.max(0, int(env.REVIEW_LONG_BONUS, 1)),
        qualityBonus: Math.max(0, int(env.REVIEW_QUALITY_BONUS, 1)),
      },
      // Optional: the first day that counts (YYYY-MM-DD), sent to Hackatime.
      hoursSince: /^\d{4}-\d{2}-\d{2}$/.test(env.HOURS_SINCE || '') ? env.HOURS_SINCE : null,
      requireEligible: !/^(0|false|no|off)$/i.test(String(env.REQUIRE_YSWS_ELIGIBLE ?? 'on')),
    },

    // "Sign in with Hack Club" (https://auth.hackclub.com/docs/oidc-guide):
    // the only way in. Without the client id and secret nobody can sign in.
    hackclub: env.HACKCLUB_CLIENT_ID && env.HACKCLUB_CLIENT_SECRET ? {
      clientId: env.HACKCLUB_CLIENT_ID,
      clientSecret: env.HACKCLUB_CLIENT_SECRET,
      url: (env.HACKCLUB_AUTH_URL || 'https://auth.hackclub.com').replace(/\/+$/, ''),
      scope: env.HACKCLUB_SCOPE || DEFAULT_HACKCLUB_SCOPE,
    } : null,

    // "Connect Hackatime" (src/hackatime.js): the editor gets the API key
    // with one click, and games show (and ship) the hours tracked for them.
    hackatime: env.HACKATIME_CLIENT_ID && env.HACKATIME_CLIENT_SECRET ? {
      clientId: env.HACKATIME_CLIENT_ID,
      clientSecret: env.HACKATIME_CLIENT_SECRET,
      url: (env.HACKATIME_URL || 'https://hackatime.hackclub.com').replace(/\/+$/, ''),
      scope: 'profile read',
    } : null,
    // Sending the heartbeats the site keeps to Hackatime every 2 minutes
    // (src/heartbeats.js). "off" keeps them waiting (tests send by hand).
    hackatimeSend: !/^(0|false|no|off)$/i.test(String(env.HACKATIME_SEND ?? 'on')),

    // GitHub's API, to check that a game's repository is public, has a
    // README, and how many commits it has (src/github.js). GITHUB_TOKEN is
    // optional: it raises GitHub's limit from 60 requests an hour.
    github: {
      apiUrl: (env.GITHUB_API_URL || 'https://api.github.com').replace(/\/+$/, ''),
      token: env.GITHUB_TOKEN || '',
    },
    // "Connect GitHub" (src/githubrepos.js): a GitHub OAuth App whose
    // callback URL is <PUBLIC_URL>/auth/github/callback. Each game then gets
    // a repository on its owner's account.
    githubApp: env.GITHUB_CLIENT_ID && env.GITHUB_CLIENT_SECRET ? {
      clientId: env.GITHUB_CLIENT_ID,
      clientSecret: env.GITHUB_CLIENT_SECRET,
      url: (env.GITHUB_OAUTH_URL || 'https://github.com').replace(/\/+$/, ''),
    } : null,

    // HCB (src/hcb.js): grant prizes go out as card grants from the HCB
    // organization HCB_ORG (its slug), once an admin connects an HCB account
    // that manages it (Admin › Shop). The OAuth app's redirect URI is
    // <PUBLIC_URL>/auth/hcb/callback.
    hcb: env.HCB_CLIENT_ID && env.HCB_CLIENT_SECRET && env.HCB_ORG ? {
      clientId: env.HCB_CLIENT_ID,
      clientSecret: env.HCB_CLIENT_SECRET,
      org: env.HCB_ORG.trim(),
      url: (env.HCB_URL || 'https://hcb.hackclub.com').replace(/\/+$/, ''),
    } : null,

    // Cupid's Airtable (src/airtable.js): approved ships go to its "YSWS
    // Project Submission" table. Never the unified YSWS database's base:
    // with that base set here, nothing is sent at all.
    airtable: env.AIRTABLE_TOKEN && env.AIRTABLE_BASE_ID && env.AIRTABLE_BASE_ID !== UNIFIED_YSWS_BASE ? {
      token: env.AIRTABLE_TOKEN,
      baseId: env.AIRTABLE_BASE_ID,
      table: env.AIRTABLE_TABLE || 'YSWS Project Submission',
      // Everyone who signed up, for Loops (src/loops.js), and the id of
      // Cupid's Loops mailing list, which puts them on it.
      usersTable: env.AIRTABLE_USERS_TABLE || 'Users',
      loopsList: env.LOOPS_LIST_ID || 'cmxf83oiv085c0kx21yqs3k9f',
      url: (env.AIRTABLE_URL || 'https://api.airtable.com').replace(/\/+$/, ''),
      retryBaseMs: Math.max(10, int(env.AIRTABLE_RETRY_BASE_MS, 30_000)),
    } : null,

    // The unified YSWS database, read only, to look for duplicates
    // (src/duplicates.js). Its own token, with data.records:read on that
    // base alone. Cupid never writes to it.
    unified: env.AIRTABLE_UNIFIED_TOKEN ? {
      token: env.AIRTABLE_UNIFIED_TOKEN,
      baseId: UNIFIED_YSWS_BASE,
      table: env.AIRTABLE_UNIFIED_TABLE || 'tblzWWGUYHVH7Zyqf',
      url: (env.AIRTABLE_UNIFIED_URL || 'https://api.airtable.com').replace(/\/+$/, ''),
      // Its rows filed under this program alone are Cupid's own.
      program: env.UNIFIED_PROGRAM_NAME || 'Cupid',
    } : null,

    // Uploaded files go to Cloudflare R2 when these are set (src/r2.js),
    // and into PostgreSQL otherwise (src/storage.js).
    r2: R2_VARS.every((k) => env[k]) ? {
      accountId: env.R2_ACCOUNT_ID,
      accessKeyId: env.R2_ACCESS_KEY_ID,
      secretAccessKey: env.R2_SECRET_ACCESS_KEY,
      bucket: env.R2_BUCKET,
      // For tests and other S3-compatible stores; R2's own by default.
      endpoint: (env.R2_ENDPOINT || `https://${env.R2_ACCOUNT_ID}.r2.cloudflarestorage.com`).replace(/\/+$/, ''),
      region: 'auto',
    } : null,
    r2Missing: R2_VARS.some((k) => env[k]) ? R2_VARS.filter((k) => !env[k]) : [],
  };
  return config;
}

const R2_VARS = ['R2_ACCOUNT_ID', 'R2_ACCESS_KEY_ID', 'R2_SECRET_ACCESS_KEY', 'R2_BUCKET'];

/** Settings the site can't start with, as messages (an empty list when all is well). */
export function configProblems(config) {
  const problems = [];
  if (config.production && !config.databaseUrl) {
    problems.push('DATABASE_URL is not set. In production the site keeps everything in PostgreSQL: set DATABASE_URL to postgres://user:password@host:5432/database.');
  } else if (config.production && config.databaseUrl.startsWith('pglite:')) {
    problems.push("DATABASE_URL points at PGlite, which keeps its data on this machine's disk. In production, point it at PostgreSQL (postgres://…).");
  }
  if (config.production && (!config.secret || config.secret.length < 32)) {
    problems.push(`SECRET ${config.secret ? 'is too short' : 'is not set'}. In production it must be at least 32 characters (openssl rand -hex 32), and the same on every deploy: it encrypts stored tokens and the addresses on orders.`);
  }
  if (config.r2Missing.length) {
    problems.push(`R2 is only partly set up: ${config.r2Missing.join(', ')} ${config.r2Missing.length === 1 ? 'is' : 'are'} missing. Set all of ${R2_VARS.join(', ')} to keep files in R2, or none of them to keep files in PostgreSQL.`);
  }
  return problems;
}

