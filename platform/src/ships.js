// Ships and their review: the YSWS part.
//
// A ship is a version of a game sent for review. Its hours are the time
// Hackatime tracked for the game's projects since its last approved ship
// was shipped (Hackatime's own total for the projects, src/hackatime.js).
// Rules (README.md, "The rules"): signed in on the site, verified and
// YSWS-eligible with Hack Club, not banned by Hackatime, a screenshot of the
// running game (for the YSWS database), the game public with a cover
// (any picture), a description and a public code repository (with a
// README), a devlog since the last approved ship, at least SHIP_MIN_HOURS
// of new coding time, and no other ship of the game waiting. Shipping lists
// the game: in the gallery and on its owner's profile.
//
// Reviewers (and admins) work through the queue oldest first. Opening a
// ship claims it for REVIEW_CLAIM_MINUTES so two reviewers don't do the
// same one; a reviewer can take a ship that another has open (a tab left
// open keeps its claim). The hours start at the tracked time with the caps applied (only
// coding counts: art and sound time doesn't, and AI coding counts a third:
// src/hours.js); approving other hours takes a reason. Approving also takes
// the game's specific technical features, for the YSWS database's record
// (src/airtable.js), adds coins (hours × COINS_PER_HOUR, plus an optional
// bonus) to the ledger, and queues the ship for that database. Rejecting needs feedback; the owner
// can fix things and ship again.

import { HttpError, json, readJson, readOptionalJson, withPublicCors } from './http.js';
import { db, isUniqueViolation, nextId, rateLimit } from './db.js';
import { hasRole, isEligible, lockUser, requireRole, verificationOf } from './auth.js';
import { requireNda } from './nda.js';
import { MAX_PROJECTS, getRow, isOwner, isStaff, ownedRow, publicGame, slug, visibleRow } from './games.js';
import { countFrom, fetchGameHours, projectStats, projectsOf, refreshGameHours, trustLevel } from './hackatime.js';
import { fetchIdentity, hasFullAddress } from './hackclub.js';
import { discard, fileOf, save, serveFile, stage, stageCopy, sweepSoon } from './storage.js';
import { addEntry } from './ledger.js';
import { logAction } from './log.js';
import { LIMITS, cleanText, inspectImage } from './validate.js';
import { syncStatusOf } from './airtable.js';
import { dmUser, esc, post, quote } from './slack.js';
import { notify } from './notifications.js';
import { checkRepo, fewCommits, githubRepo } from './github.js';
import { fillDevlogHours, hasDevlogSinceShip } from './devlogs.js';
import { ensureGamePushed } from './githubrepos.js';
import { hoursOf as hours } from './hours.js';
import { approvedProjects, describeMatch, findDuplicates } from './duplicates.js';
import { loopsDue } from './loops.js';
import { addDirectReview, addPendingReview, closeReview, listPresets, pendingReview, pendingView, readCheck, returnReview, reviewHome, savePresets } from './reviews.js';

const SURVEY_MAX = 500;
const FEATURES_MAX = 1000;
// Characters of justification notes an approval needs, as in Ari.
const AUDIT_MIN = 100;

function parse(text, fallback) {
  try {
    return JSON.parse(text);
  } catch {
    return fallback;
  }
}

const hoursOfEach = (obj) => Object.fromEntries(Object.entries(obj || {}).map(([k, v]) => [k, hours(v)]));

/** The hours a reviewer starts from: the new time Hackatime tracked for the ship, to a tenth like every figure on the page. */
export const suggestedHours = (s) => hours(s.new_seconds);

/** A ship as its owner and reviewers see it. full: everything a reviewer sees. */
export function shipView(s, origin, { full = false } = {}) {
  const out = {
    id: s.id,
    gameId: s.game_id,
    gameTitle: s.title,
    gameVersion: s.game_version,
    status: s.status,
    // Rejected for good: the game can't be shipped again.
    final: Boolean(s.final),
    hours: hours(s.new_seconds),
    trackedHours: hours(s.tracked_seconds),
    approvedHours: s.approved_seconds != null ? hours(s.approved_seconds) : null,
    coins: s.coins ?? null,
    bonusCoins: s.bonus_coins ?? null,
    feedback: s.feedback || null,
    note: s.note || '',
    reviewer: s.reviewer_name || null,
    reviewedAt: s.reviewed_at || null,
    createdAt: s.created_at,
    fileUrl: `${origin}/api/games/${s.game_id}/ships/${s.id}/${slug(s.title)}.love`,
    screenshot: shipScreenshotUrl(s, origin),
  };
  if (full) {
    out.breakdown = hoursOfEach(parse(s.breakdown, {}));
    out.suggestedHours = suggestedHours(s);
    out.since = s.since_at || null;
    out.ranges = parse(s.ranges, {});
    out.repo = s.repo_url ? { url: s.repo_url, commits: s.repo_commits ?? null } : null;
    out.survey = parse(s.survey, {});
    out.nps = s.nps ?? null;
    out.justification = s.justification || null;
    out.features = s.features || null;
    out.auditNote = s.audit_note || null;
    out.flag = s.flag || null;
    out.hold = s.hold ? { kind: s.hold, note: s.hold_note || '', by: s.hold_by || null, at: s.hold_at || null } : null;
    // An admin's note for the reviewers, with why the ship was held.
    out.release = s.release_note ? {
      note: s.release_note, by: s.release_by || null, at: s.released_at || null, heldFor: s.hold_note || null, heldBy: s.hold_by || null,
    } : null;
    out.duplicates = {
      status: s.dup_status || null,
      matches: parse(s.dup_matches, []),
      errors: parse(s.dup_errors, []),
      checkedAt: s.dup_checked_at || null,
      cleared: parse(s.dup_cleared, []),
      justification: s.dup_justification || null,
    };
  }
  return out;
}

// ---------------------------------------------------------------------------
// Shipping

const dayOf = (t) => new Date(t).toISOString().slice(0, 10);
const dayAfter = (t) => dayOf(Date.parse(`${dayOf(t)}T00:00:00Z`) + 86400_000);

/**
 * Each project's dates for the YSWS record, as ISO days: from the day after
 * the last approved ship (or the project's first tracked day, if later) to
 * the day of this ship. Only projects with time in this ship.
 */
function projectRanges(stats, now) {
  const out = {};
  for (const [name, secs] of Object.entries(stats.projects)) {
    if (!secs) continue;
    const first = stats.ranges?.[name]?.first ? dayOf(stats.ranges[name].first) : null;
    let from = stats.since ? dayAfter(stats.since) : first;
    if (first && from && first > from) from = first;
    out[name] = { from: from || null, to: dayOf(now) };
  }
  return out;
}

/** An optional whole number from 0 to 10 (the NPS question), or null. */
function cleanNps(value) {
  if (value === undefined || value === null || value === '') return null;
  const n = Number(value);
  if (!Number.isInteger(n) || n < 0 || n > 10) throw new HttpError(422, 'Pick a number from 0 to 10, or leave it empty.', { field: 'nps' });
  return n;
}

/**
 * The ship's form: multipart/form-data with "data" (the JSON below) and a
 * required "screenshot" of the running game, a PNG, JPEG, GIF or WebP.
 */
async function readShip(ctx) {
  const { config, request } = ctx;
  const tooBig = () => new HttpError(413, `The screenshot can be at most ${Math.round(config.maxDevlogImageBytes / 1024 / 1024)} MB.`, { field: 'screenshot' });
  const missing = () => new HttpError(422, 'Add a screenshot of the running game.', { field: 'screenshot' });
  if (!/^multipart\/form-data/i.test(request.headers.get('Content-Type') || '')) {
    await readOptionalJson(request);
    throw missing();
  }
  let form;
  try {
    form = await request.formData();
  } catch {
    if (ctx.bodyTooBig) throw tooBig();
    throw new HttpError(400, 'The ship couldn’t be read.');
  }
  const data = form.get('data');
  const body = typeof data === 'string' && data ? parse(data, null) : {};
  if (!body || typeof body !== 'object') throw new HttpError(400, 'The ship couldn’t be read.');
  const file = form.get('screenshot');
  if (!file || typeof file === 'string' || !file.size) throw missing();
  if (file.size > config.maxDevlogImageBytes) throw tooBig();
  const bytes = new Uint8Array(await file.arrayBuffer());
  return { body, screenshot: { bytes, ...inspectImage(bytes, 'screenshot') } };
}

/** POST /api/games/<id>/ships (readShip: {note, survey: {heard, doingWell, improve}, nps} and a screenshot): ship the game as it is now. */
export async function shipGame(ctx, id) {
  const { config } = ctx;
  const { user, row } = await ownedRow(ctx, id, { editor: false });
  const { body, screenshot } = await readShip(ctx);
  const note = cleanText('note', body.note, LIMITS.devlog, { label: 'note' });
  const survey = {};
  for (const key of ['heard', 'doingWell', 'improve']) {
    const v = cleanText(key, body.survey?.[key], SURVEY_MAX, { label: 'answer', words: false });
    if (v) survey[key] = v;
  }
  const nps = cleanNps(body.nps ?? body.survey?.nps);

  if (await db.get('SELECT 1 FROM ships WHERE game_id = $1 AND final LIMIT 1', id)) {
    throw new HttpError(409, 'An admin rejected this game, so you can’t ship it again.', { code: 'rejected' });
  }
  if (row.status !== 'public') throw new HttpError(409, 'This game is hidden right now, so it can’t be shipped.', { code: 'hidden' });
  if (!row.has_thumbnail) throw new HttpError(409, 'Give the game a cover first: choose Change cover on its page.', { code: 'no-thumbnail' });
  if (!row.description.trim()) throw new HttpError(409, 'Give the game a description first. Say what it is and how to play it.', { code: 'no-description' });
  if (!await hasDevlogSinceShip(row.id)) throw new HttpError(409, 'Post a devlog from the editor first: say what you made since your last ship, with a screenshot.', { code: 'no-devlog' });
  const waiting = () => new HttpError(409, 'This game already has a ship waiting for review.', { code: 'pending' });
  if (await db.get("SELECT 1 FROM ships WHERE game_id = $1 AND status = 'pending'", id)) throw waiting();
  await rateLimit(`ship:u:${user.id}`, config.shipLimit, 'shipped');

  // Eligibility, asked fresh (someone may just have been verified). If Hack
  // Club can't be reached, what it said last counts.
  let fresh = user;
  let identity = null;
  try {
    identity = await fetchIdentity(config, user);
    fresh = await db.get('SELECT * FROM users WHERE id = $1', user.id);
  } catch (e) {
    if (e.status !== 502 && e.status !== 503) throw e;
  }
  if (!isEligible(config, fresh)) {
    const v = verificationOf(fresh);
    throw new HttpError(403, v === 'pending'
      ? 'Hack Club is still checking your identity. You can ship once you’re verified.'
      : v === 'ineligible'
        ? 'Your Hack Club account isn’t eligible for YSWS programs (they’re for teenagers, 13 to 18).'
        : 'Verify your identity with Hack Club first (auth.hackclub.com), then ship.', { code: 'not-eligible', verification: v });
  }
  // The YSWS database needs the maker's address with every ship.
  if (identity && !hasFullAddress(identity)) {
    throw new HttpError(409, 'Add your full address to your Hack Club account first (auth.hackclub.com/addresses), then ship again.', { code: 'no-address' });
  }

  if (!config.hackatime) throw new HttpError(503, 'Hackatime isn’t set up on this site yet, so the site can’t count hours for ships.', { code: 'hackatime-off' });
  if (!fresh.hackatime_id) throw new HttpError(409, 'Connect Hackatime on your account page first, so that your hours are counted.', { code: 'not-connected' });
  // The time since the last approved ship, by project, with each project's
  // dates. A ban that Hackatime reports here stops it.
  const now = Date.now();
  const stats = await fetchGameHours(config, id, { until: now, ranges: true });
  let game = await getRow(id);
  if (!game) throw new HttpError(404, "This game doesn't exist, or it was deleted.");
  const newSeconds = stats.seconds;
  const need = Math.round(config.ysws.shipMinHours * 3600);
  if (newSeconds < need) {
    throw new HttpError(409, `This ship has ${hours(newSeconds)} h of new coding time, but a ship needs at least ${config.ysws.shipMinHours} h. Keep going!`, {
      code: 'not-enough-hours', newHours: hours(newSeconds), minHours: config.ysws.shipMinHours,
    });
  }

  // The code: Cupid creates and updates each game's public GitHub repository automatically.
  if (config.githubApp) {
    if (!fresh.github_id) {
      throw new HttpError(409, 'Connect GitHub to create repositories automatically.', { code: 'github-not-connected' });
    }
    if (!game.github_url || game.github_pushed_version !== game.version) {
      await ensureGamePushed(config, id);
      game = await getRow(id);
      if (!game) throw new HttpError(404, "This game doesn't exist, or it was deleted.");
    }
  }
  if (!game.github_url) {
    throw new HttpError(409, 'Cupid couldn’t create a GitHub repository for this game yet. Please try again in a moment.', { code: 'no-repo' });
  }
  const repo = await checkRepo(config, game.github_url);
  if (repo.checked && !repo.exists) {
    throw new HttpError(409, 'GitHub can’t find this game’s repository, or it was made private. Make it public on GitHub or publish again from the editor.', { code: 'repo-missing' });
  }
  if (repo.checked && !repo.readme) {
    throw new HttpError(409, 'This game’s GitHub repository is missing its README. Publish again from the editor to restore it.', { code: 'no-readme' });
  }

  // The ship keeps a copy of the game as it is now (R2 copies it inside the
  // bucket first; PostgreSQL in the transaction). The ship and its copy are
  // written together; a second ship of the game at the same moment hits
  // the unique index ships_one_pending and gets a 409.
  const source = await fileOf('source', id);
  if (!source) throw new HttpError(409, "This game's file is missing. Publish it again from the editor.", { code: 'no-file' });
  const shipId = await nextId('ships');
  const copy = await stageCopy(source, 'ship', shipId);
  let shot = null;
  let ship;
  try {
    shot = await stage('shipshot', shipId, screenshot.bytes, screenshot.type, screenshot.ext);
    ship = await db.tx(async () => {
      const s = await db.get(`INSERT INTO ships (id, game_id, user_id, game_version, title, tracked_seconds, new_seconds, breakdown, note, survey, nps,
          since_at, categories, category_breakdown, capped_seconds, ranges, hackatime_user, repo_url, repo_commits, created_at, screenshot_ext)
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21) RETURNING *`,
      shipId, id, user.id, game.version, game.title, stats.allTime, newSeconds, JSON.stringify(stats.projects), note, JSON.stringify(survey), nps,
      stats.since, '{}', '{}', newSeconds,
      JSON.stringify(projectRanges(stats, now)), fresh.hackatime_id, game.github_url, repo.checked ? repo.commits : null, now, screenshot.ext);
      await save(copy);
      await save(shot);
      await db.run('UPDATE games SET listed = true WHERE id = $1', id);
      await post(ctx.config, 'reviewChannel', `A ship is waiting for review: “${esc(game.title)}” by ${esc(user.display_name)}. ${ctx.config.publicOrigin}/review`);
      return s;
    });
  } catch (e) {
    await discard(copy);
    await discard(shot);
    if (isUniqueViolation(e, 'ships_one_pending')) throw waiting();
    throw e;
  }
  // Is it already somewhere else? Looked up after the answer, so Airtable
  // never slows a ship down; the review page looks again.
  checkDuplicates(ctx.config, ship.id).catch((e) => console.error(`Duplicate check of ship ${ship.id}: ${e.message}`));
  await loopsDue(user.id);
  return json({ ship: shipView(ship, ctx.origin) }, 201);
}

/** GET /api/games/<id>/ships: its owner and staff see every ship; others the approved ones. */
export async function listGameShips(ctx, id) {
  const row = await visibleRow(ctx, id);
  const mine = isOwner(ctx, row) || isStaff(ctx);
  const rows = await db.all(`SELECT * FROM ships WHERE game_id = $1 ${mine ? '' : "AND status = 'approved'"} ORDER BY created_at DESC LIMIT 100`, id);
  return json({
    ships: rows.map((s) => {
      const v = shipView(s, ctx.origin);
      if (!mine) return { id: v.id, status: v.status, approvedHours: v.approvedHours, gameVersion: v.gameVersion, reviewedAt: v.reviewedAt, createdAt: v.createdAt };
      return v;
    }),
  });
}

/**
 * DELETE /api/games/<id>/ships/<ship>: its maker takes a ship back before
 * anyone has reviewed it. It's deleted outright, with its copy of the game
 * and its screenshot: nothing was awarded or sent to the YSWS database, and
 * the game can ship again (with the same hours). Not once a reviewer has it
 * open or has decided it, and not while it's held for an admin. A game
 * that was never shipped before leaves the gallery again.
 */
export async function withdrawShip(ctx, id, shipId) {
  const { user } = await ownedRow(ctx, id, { editor: false });
  const now = Date.now();
  const gone = await db.tx(async () => {
    const ship = await db.get('SELECT * FROM ships WHERE id = $1 AND game_id = $2 FOR UPDATE', Number(shipId), id);
    if (!ship) throw new HttpError(404, 'That ship doesn’t exist.');
    if (ship.status !== 'pending') throw new HttpError(409, 'This ship was already reviewed, so it can’t be withdrawn.', { code: 'reviewed' });
    if (await db.get('SELECT 1 FROM reviews WHERE ship_id = $1 LIMIT 1', ship.id)) {
      throw new HttpError(409, 'A reviewer already got to this ship, so it can’t be withdrawn.', { code: 'reviewed' });
    }
    if (ship.hold) throw new HttpError(409, 'An admin is checking this ship, so it can’t be withdrawn right now.', { code: 'held' });
    if (claimHolder(ship, now)) throw new HttpError(409, 'A reviewer has this ship open right now, so it can’t be withdrawn. Try again later.', { code: 'claimed' });
    await db.run('DELETE FROM ships WHERE id = $1', ship.id);
    await db.run('UPDATE games SET listed = false WHERE id = $1 AND NOT EXISTS (SELECT 1 FROM ships WHERE game_id = $1)', id);
    return ship;
  });
  await logAction(`@${user.username}`, 'withdraw-ship', `ship:${gone.id}`, `of game:${id}, v${gone.game_version}`);
  sweepSoon();
  await loopsDue(user.id);
  return json({ id: gone.id, withdrawn: true });
}

/** GET /api/games/<id>/ships/<ship>/<name>.love: the game as shipped (public for public games, so the sandboxed player can fetch it). */
export async function getShipFile(ctx, id, shipId) {
  const row = await visibleRow(ctx, id);
  const ship = await db.get('SELECT * FROM ships WHERE id = $1 AND game_id = $2', Number(shipId), id);
  if (!ship) throw new HttpError(404, 'That ship doesn’t exist.');
  const res = await serveFile('ship', ship.id, ctx.request, {
    'Content-Type': 'application/octet-stream',
    'Content-Disposition': `attachment; filename="${slug(ship.title)}-v${ship.game_version}.love"`,
    'Cache-Control': 'public, max-age=3600',
  });
  if (!res) throw new HttpError(404, "This ship's file is missing.");
  return row.status === 'public' ? withPublicCors(res) : res;
}

const SHOT_TYPES = { png: 'image/png', jpg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp' };

/** A ship's screenshot, or null (ships from before screenshots send the game's cover). */
export const shipScreenshotUrl = (s, origin) => (s.screenshot_ext ? `${origin}/api/games/${s.game_id}/ships/${s.id}/screenshot.${s.screenshot_ext}` : null);

/** GET /api/games/<id>/ships/<ship>/screenshot.<ext>: public for public games, like the ship's file (the YSWS database fetches it). */
export async function getShipScreenshot(ctx, id, shipId) {
  await visibleRow(ctx, id);
  const ship = await db.get('SELECT * FROM ships WHERE id = $1 AND game_id = $2', Number(shipId), id);
  if (!ship?.screenshot_ext) throw new HttpError(404, 'That picture doesn’t exist.');
  const res = await serveFile('shipshot', ship.id, ctx.request, { 'Content-Type': SHOT_TYPES[ship.screenshot_ext], 'Cache-Control': 'public, max-age=86400' });
  if (!res) throw new HttpError(404, 'That picture doesn’t exist.');
  return res;
}

/**
 * Ships from before screenshots get the game's cover as their screenshot
 * (it was a screenshot of the game then: covers had to be), so it stays
 * theirs when the cover changes. Run at start; does nothing once done.
 */
export async function backfillShipScreenshots() {
  const rows = await db.all('SELECT s.id, s.game_id FROM ships s JOIN games g ON g.id = s.game_id WHERE s.screenshot_ext IS NULL AND g.has_thumbnail ORDER BY s.id');
  let done = 0;
  for (const s of rows) {
    const cover = await fileOf('thumbnail', s.game_id);
    if (!cover) continue;
    const copy = await stageCopy(cover, 'shipshot', s.id, 'png');
    try {
      await db.tx(async () => {
        const row = await db.get("UPDATE ships SET screenshot_ext = 'png' WHERE id = $1 AND screenshot_ext IS NULL RETURNING id", s.id);
        if (!row) throw Object.assign(new Error('already has one'), { skip: true });
        await save(copy);
      });
      done++;
    } catch (e) {
      if (!e.skip) await discard(copy);
      if (!e.skip) console.error(`Ship ${s.id}'s screenshot from the cover: ${e.message}`);
    }
  }
  if (done) console.log(`Ships: gave ${done} older ship(s) their game's cover as the screenshot`);
  return done;
}

// ---------------------------------------------------------------------------
// Review

const nameOf = (u) => (u ? u.display_name || u.username : 'admin token');

function claimHolder(ship, now = Date.now()) {
  return ship.claimed_by && ship.claimed_until > now ? ship.claimed_by : null;
}

/** Admins (and the admin token, with no user) decide held ships. */
const isAdmin = (user) => !user || hasRole(user, 'admin');

// Telescreen's Hackatime workbench (Stardance uses the same address).
// Only admins get it: other reviewers don't get Telescreen.
const TELESCREEN_HACKATIME = 'https://telescreen.hackclub.com/workbench/hackatime/overview';

/** The maker's Hackatime projects in Telescreen, or null without a numeric Hackatime ID. */
export function telescreenUrl(hackatimeId, projects = []) {
  const id = String(hackatimeId ?? '');
  if (!/^\d+$/.test(id)) return null;
  const names = projects.filter(Boolean);
  return `${TELESCREEN_HACKATIME}?u=${id}${names.length ? `&p=${names.map(encodeURIComponent).join(',')}` : ''}`;
}

const heldError = () => new HttpError(403, 'This ship waits for an admin. It comes back to the queue when they send it back.', { code: 'held' });

// ---------------------------------------------------------------------------
// Holds and duplicates: a held ship leaves the reviewers' queue and waits at the top of the
// admins'. The duplicate check holds a ship by itself; a reviewer sends one
// with a reason. The maker still sees "in review".

const HOLD_KINDS = ['admin', 'fraud'];
const HOLD_REASON_MIN = 20;
const HOLD_SUGGESTIONS = ['approved', 'rejected', 'final', 'unsure'];
const DUP_JUSTIFICATION_MIN = 40;
// The review page looks for duplicates again when the last look is older.
const DUP_RECHECK_MS = 10 * 60_000;
const matchKey = (m) => `${m.source}:${m.id}`;

/**
 * Looks for a pending ship's game in the unified YSWS database and Cupid's
 * Airtable (src/duplicates.js) and keeps what it found on the ship. A match
 * that no admin let through holds the ship for the admins. Returns the
 * ship's row as it is now.
 */
export async function checkDuplicates(config, shipId) {
  const ship = await db.get(`SELECT s.*, g.github_url FROM ships s LEFT JOIN games g ON g.id = s.game_id
    WHERE s.id = $1`, shipId);
  if (!ship || ship.status !== 'pending') return ship;
  const codeUrl = ship.repo_url || ship.github_url;
  // The game's own records in Cupid's Airtable, one per approved ship, aren't duplicates.
  const own = await db.all(`SELECT q.record_id FROM sync_queue q JOIN ships s ON s.id = q.ship_id
    WHERE s.game_id = $1 AND q.record_id IS NOT NULL`, ship.game_id);
  const found = await findDuplicates(config, { codeUrl, gameId: ship.game_id, recordIds: own.map((r) => r.record_id) });
  const now = Date.now();
  let row = await db.get(`UPDATE ships SET dup_status = $1, dup_matches = $2, dup_errors = $3, dup_checked_at = $4 WHERE id = $5 RETURNING *`,
    found.status, JSON.stringify(found.matches), JSON.stringify(found.errors), now, ship.id);
  const cleared = new Set(parse(row.dup_cleared, []));
  const fresh = found.matches.filter((m) => !cleared.has(matchKey(m)));
  if (!fresh.length) return row;
  const note = `Its code (${codeUrl}) is already in ${fresh.map(describeMatch).join('; ')}.`;
  const held = await db.get(`UPDATE ships SET hold = 'duplicate', hold_note = $1, hold_by = 'Duplicate check', hold_at = $2,
      claimed_by = NULL, claimed_until = NULL, release_note = NULL, release_by = NULL, released_at = NULL
    WHERE id = $3 AND status = 'pending' AND hold IS NULL RETURNING *`, note, now, ship.id);
  if (!held) return row;
  await logAction('Duplicate check', 'hold', `ship:${ship.id}`, note.slice(0, 200));
  await post(config, 'adminChannel', `A ship waits for an admin: “${esc(ship.title)}”. ${esc(note)} ${config.publicOrigin}/review?ship=${ship.id}`);
  return held;
}

/** GET /api/review/queue: waiting ships, oldest first, and the latest decisions. */
export async function reviewQueue(ctx) {
  const { user } = await requireReviewer(ctx);
  const admin = isAdmin(user);
  const now = Date.now();
  // Reviewers don't see held ships, or ships whose review waits for an
  // admin; admins see those first.
  const waiting = await db.all(`SELECT s.*, g.has_thumbnail, g.thumbnail_v, g.version, u.username, u.display_name, c.display_name AS claimer,
      r.reviewer_name AS review_by, r.decision AS review_decision
    FROM ships s JOIN games g ON g.id = s.game_id JOIN users u ON u.id = s.user_id LEFT JOIN users c ON c.id = s.claimed_by
      LEFT JOIN reviews r ON r.ship_id = s.id AND r.status = 'pending'
    WHERE s.status = 'pending'${admin ? '' : ' AND s.hold IS NULL AND r.id IS NULL'}
    ORDER BY (s.hold IS NOT NULL) DESC, (r.id IS NOT NULL) DESC, s.created_at ASC, s.id ASC LIMIT 200`);
  const decided = await db.all(`SELECT s.*, g.has_thumbnail, g.thumbnail_v, g.version, u.username, u.display_name FROM ships s JOIN users u ON u.id = s.user_id
    LEFT JOIN games g ON g.id = s.game_id WHERE s.status <> 'pending' ORDER BY s.reviewed_at DESC NULLS LAST LIMIT 20`);
  const checking = "EXISTS (SELECT 1 FROM reviews r WHERE r.ship_id = ships.id AND r.status = 'pending')";
  const counts = await db.get(`SELECT
      COUNT(*) FILTER (WHERE status = 'pending'${admin ? '' : ` AND hold IS NULL AND NOT ${checking}`}) AS pending,
      COUNT(*) FILTER (WHERE status = 'pending' AND hold IS NOT NULL) AS held,
      COUNT(*) FILTER (WHERE status = 'pending' AND ${checking}) AS checking,
      COUNT(*) FILTER (WHERE status = 'approved') AS approved,
      COUNT(*) FILTER (WHERE status = 'rejected') AS rejected,
      COUNT(*) FILTER (WHERE status <> 'pending' AND reviewed_at > $1) AS today
    FROM ships`, now - 86400_000);
  const item = (s) => ({
    ...shipView(s, ctx.origin),
    owner: { username: s.username, displayName: s.display_name },
    thumbnail: s.has_thumbnail ? `${ctx.origin}/api/games/${s.game_id}/thumbnail.png?v=${s.thumbnail_v || s.version}` : null,
    claimedBy: claimHolder(s, now) ? s.claimer || 'someone' : null,
    claimedByYou: Boolean(user && claimHolder(s, now) === user.id),
    hold: s.hold ? { kind: s.hold, note: s.hold_note || '', by: s.hold_by || null, at: s.hold_at || null } : null,
    review: s.review_by ? { by: s.review_by, decision: s.review_decision } : null,
  });
  return json({
    waiting: waiting.map(item),
    decided: decided.map((s) => ({
      ...shipView(s, ctx.origin),
      flag: s.flag || null,
      owner: { username: s.username, displayName: s.display_name },
      thumbnail: s.has_thumbnail ? `${ctx.origin}/api/games/${s.game_id}/thumbnail.png?v=${s.thumbnail_v || s.version}` : null,
    })),
    counts: {
      pending: counts.pending || 0, held: admin ? counts.held || 0 : 0, checking: counts.checking || 0, approved: counts.approved || 0, rejected: counts.rejected || 0, today: counts.today || 0,
    },
    admin,
    airtable: Boolean(ctx.config.airtable),
    coinsPerHour: ctx.config.ysws.coinsPerHour,
    maxMultiplier: ctx.config.ysws.maxMultiplier,
  });
}

async function reviewShipRow(id) {
  const ship = await db.get(`SELECT s.*, EXISTS (SELECT 1 FROM reviews r WHERE r.ship_id = s.id AND r.status = 'pending') AS review_waiting
    FROM ships s WHERE s.id = $1`, Number(id));
  if (!ship) throw new HttpError(404, 'That ship doesn’t exist.');
  return ship;
}

/** GET /api/review/ships/<id>: everything a reviewer needs about a ship. Fresh hours when Hackatime answers. */
export async function reviewShip(ctx, id) {
  const { config } = ctx;
  const { user } = await requireReviewer(ctx);
  let ship = await reviewShipRow(id);
  const pending = ship.status === 'pending';
  // Airtable, Hackatime and GitHub are asked at the same time, not one after
  // another: each can take a second or more. The duplicate check only writes
  // the ship's duplicate and hold fields, which nothing else here reads.
  const dupDue = pending && (ship.dup_checked_at == null || ship.dup_status === 'error' || Date.now() - ship.dup_checked_at > DUP_RECHECK_MS);
  const [game, owner] = await Promise.all([getRow(ship.game_id), db.get('SELECT * FROM users WHERE id = $1', ship.user_id)]);
  const repoUrl = ship.repo_url || game?.github_url || null;
  let liveError = null;
  const [checked, live, trust, repoNow, devlogCount, history, otherGames, devlogs, presets, pastProjects] = await Promise.all([
    dupDue ? checkDuplicates(config, ship.id).catch((e) => { console.error(`Duplicate check of ship ${ship.id}: ${e.message}`); return null; }) : null,
    pending && config.hackatime ? fetchGameHours(config, ship.game_id).catch((e) => { liveError = e.message; return null; }) : null,
    owner ? trustLevel(config, owner) : null,
    // The code: what GitHub says now (kept for a few minutes), next to what it said when shipped.
    repoUrl && pending ? checkRepo(config, repoUrl) : null,
    db.get('SELECT COUNT(*) AS n FROM devlogs WHERE game_id = $1', ship.game_id).then((r) => r.n),
    // With what the latest review of each wrote, for a ship that an admin sent back although its reviewer approved it.
    db.all(`SELECT s.*, (SELECT r.draft FROM reviews r WHERE r.ship_id = s.id AND r.status <> 'returned' ORDER BY r.created_at DESC, r.id DESC LIMIT 1) AS review_draft
      FROM ships s WHERE s.game_id = $1 AND s.id <> $2 ORDER BY s.created_at DESC LIMIT 50`, ship.game_id, ship.id),
    db.all(`SELECT s.*, g.title AS current_title FROM ships s JOIN games g ON g.id = s.game_id
      WHERE s.user_id = $1 AND s.game_id <> $2 ORDER BY s.created_at DESC LIMIT 20`, ship.user_id, ship.game_id),
    // First the hours of those that Hackatime couldn't count when they were posted.
    fillDevlogHours(config, ship.game_id).then(() => db.all('SELECT id, body, image_ext, hackatime_seconds, game_version, created_at FROM devlogs WHERE game_id = $1 ORDER BY created_at DESC LIMIT 100', ship.game_id)),
    listPresets(user),
    owner ? pastProjectsOf(config, owner, repoUrl) : null,
  ]);
  if (checked) ship = checked;
  const commits = repoNow?.checked ? repoNow.commits : ship.repo_commits;
  const counted = Object.keys(parse(ship.breakdown, {}));
  const claimer = claimHolder(ship) ? await db.get('SELECT username, display_name FROM users WHERE id = $1', ship.claimed_by) : null;
  return json({
    ship: shipView(ship, ctx.origin, { full: true }),
    presets,
    claim: claimer ? { by: claimer.display_name, byYou: Boolean(user && ship.claimed_by === user.id), until: ship.claimed_until } : null,
    game: game ? {
      ...publicGame(game, ctx.origin),
      status: game.status,
      hackatimeProjects: projectsOf(game),
      shippedHours: hours(game.shipped_seconds),
      approvedHoursTotal: hours(game.approved_seconds),
    } : null,
    owner: owner ? {
      username: owner.username,
      displayName: owner.display_name,
      slackId: owner.slack_id,
      verification: verificationOf(owner),
      eligible: isEligible(config, owner),
      hackatimeTrust: trust,
      hackatimeId: ship.hackatime_user || owner.hackatime_id || null,
      joinedAt: owner.created_at,
      status: owner.status,
    } : null,
    code: repoUrl ? {
      url: repoUrl,
      host: githubRepo(repoUrl) ? 'GitHub' : new URL(repoUrl).hostname,
      checked: repoNow ? repoNow.checked : ship.repo_commits != null,
      exists: repoNow?.checked ? repoNow.exists : null,
      readme: repoNow?.checked ? repoNow.readme : null,
      commits: commits ?? null,
      commitsWhenShipped: ship.repo_commits ?? null,
      fewCommits: fewCommits(commits, hours(ship.new_seconds)),
    } : null,
    hours: live ? {
      // Since the last approved ship, until now.
      trackedNow: hours(live.allTime),
      sinceLastApproved: hours(live.seconds),
      breakdown: hoursOfEach(live.projects),
      suggested: hours(live.seconds),
    } : null,
    hoursError: liveError,
    devlogCount,
    // Each with its technical features, so that a reviewer can use them again, and
    // its justification notes, to read (the maker never gets them). The notes are
    // only the ones that its decision went out with: a review that still waits isn't
    // for other reviewers (pendingView). A reviewer whose own game this is gets none.
    history: history.map((s) => ({
      ...shipView(s, ctx.origin),
      features: s.features || parse(s.review_draft, {})?.features || null,
      auditNote: user && user.id === ship.user_id ? null : s.audit_note || null,
    })),
    otherShips: otherGames.map((s) => ({ ...shipView(s, ctx.origin), gameTitle: s.current_title })),
    devlogs: devlogs.map((d) => ({
      id: d.id, body: d.body, image: d.image_ext ? `${ctx.origin}/api/devlogs/${d.id}/image.${d.image_ext}` : null,
      hours: d.hackatime_seconds != null ? hours(d.hackatime_seconds) : null, gameVersion: d.game_version, createdAt: d.created_at,
    })),
    sync: await syncStatusOf(ship.id),
    admin: isAdmin(user),
    // For an admin: the maker's other games this one could be merged into (mergeShipGame), related ones first.
    mergeInto: isAdmin(user) && game && !history.some((s) => s.status === 'approved') && ship.status !== 'approved'
      ? (await db.all(`SELECT id, title FROM games WHERE owner_id = $1 AND id <> $2
          ORDER BY (id IS NOT DISTINCT FROM $3 OR remix_of IS NOT DISTINCT FROM $2) DESC, updated_at DESC LIMIT 20`, game.owner_id, game.id, game.remix_of)).map((g) => ({ id: g.id, title: g.title }))
      : [],
    // A reviewer's decision that waits for an admin: admins get it to check and change.
    review: ship.status === 'pending' ? pendingView(await pendingReview(ship.id), user, isAdmin(user)) : null,
    reviewPay: config.ysws.reviewPay,
    // The projects that this ship counted, else the game's projects now.
    telescreenUrl: isAdmin(user)
      ? telescreenUrl(ship.hackatime_user || owner?.hackatime_id, counted.length ? counted : (game ? projectsOf(game) : []))
      : null,
    duplicateSources: { unified: Boolean(config.unified), cupid: Boolean(config.airtable) },
    pastProjects,
    coinsPerHour: config.ysws.coinsPerHour,
    maxMultiplier: config.ysws.maxMultiplier,
  });
}

/**
 * The maker's other approved projects in the unified YSWS database
 * (src/duplicates.js), found by their Hack Club email. Never throws: a
 * lookup that fails says so instead.
 */
async function pastProjectsOf(config, owner, codeUrl) {
  try {
    return await approvedProjects(config, { maker: owner.id, codeUrl, getEmail: async () => (await fetchIdentity(config, owner)).email });
  } catch (e) {
    console.error(`Past projects of user ${owner.id}: ${e.message}`);
    return { status: 'error', error: String(e.message || e).slice(0, 160) };
  }
}

function checkCanDecide(ship, user, { take = false } = {}) {
  if (ship.status !== 'pending') throw new HttpError(409, `This ship was already ${ship.status}.`, { code: 'decided' });
  if (user && ship.user_id === user.id) throw new HttpError(403, "You can't review your own ship.", { code: 'own-ship' });
  if (ship.hold && !isAdmin(user)) throw heldError();
  if (ship.review_waiting && !isAdmin(user)) throw new HttpError(409, 'Someone already reviewed this ship. It waits for an admin to check the review.', { code: 'checking' });
  const holder = take ? null : claimHolder(ship);
  if (holder && (!user || holder !== user.id)) throw new HttpError(409, 'Another reviewer has this ship open right now.', { code: 'claimed' });
}

/**
 * The part of an UPDATE's WHERE that lets reviewer $<n> decide a ship: it's
 * still pending, it isn't theirs, it isn't held for the admins (unless they
 * are one), and nobody else holds a live claim on it (take: a claim
 * doesn't stop them, for taking the ship from who has it open).
 * Checked in the UPDATE itself, so two reviewers at the same moment can't
 * both get it (the second waits for the first's row lock, then sees its
 * change and matches nothing).
 */
const decidable = (n, now, admin, take = false) => `status = 'pending' AND user_id IS DISTINCT FROM $${n}${admin ? '' : ` AND hold IS NULL
  AND NOT EXISTS (SELECT 1 FROM reviews r WHERE r.ship_id = ships.id AND r.status = 'pending')`}${take ? '' : `
  AND (claimed_by IS NULL OR claimed_until <= ${Number(now)} OR claimed_by = $${n})`}`;

/**
 * A reviewer's decision: it waits for an admin (src/reviews.js) instead of
 * going to the maker. The ship leaves the queue, so nobody else reviews it.
 */
async function submitReview(ctx, ship, user, decision, draft) {
  const now = Date.now();
  let review;
  try {
    review = await db.tx(async () => {
      const row = await db.get(`UPDATE ships SET claimed_by = NULL, claimed_until = NULL WHERE id = $2 AND ${decidable(1, now, false)} RETURNING *`, user.id, ship.id);
      if (!row) throw await whyNot(ship.id, user);
      const r = await addPendingReview(row, user, decision, draft);
      await logAction(`@${user.username}`, decision === 'approved' ? 'review-approve' : 'review-reject', `ship:${row.id}`,
        decision === 'approved' ? `${draft.hours} h${draft.multiplier > 1 ? ` ×${draft.multiplier}` : ''}` : String(draft.feedback).slice(0, 200));
      return r;
    });
  } catch (e) {
    // Two reviewers at the same moment: the second finds the first's review.
    if (isUniqueViolation(e)) throw new HttpError(409, 'Someone already reviewed this ship.', { code: 'checking' });
    throw e;
  }
  const what = decision === 'approved' ? `approve, ${draft.hours} h` : 'send back';
  await post(ctx.config, 'adminChannel', `${esc(nameOf(user))} reviewed “${esc(ship.title)}” (${what}). It waits for an admin to check: ${ctx.config.publicOrigin}/review/${ship.id}`);
  return json({ ship: shipView(await reviewShipRow(ship.id), ctx.origin, { full: true }), review: pendingView(review, user, false) });
}

/** After an UPDATE matched nothing: the reason, from the row as it is now. */
async function whyNot(id, user, options) {
  const ship = await reviewShipRow(id);
  checkCanDecide(ship, user, options);
  return new HttpError(409, 'Someone already reviewed this ship.', { code: 'decided' });
}

/**
 * POST /api/review/ships/<id>/claim {take}: hold it for REVIEW_CLAIM_MINUTES.
 * take: also when another reviewer has it open, who then loses it.
 */
export async function claimShip(ctx, id) {
  const { user } = await requireReviewer(ctx);
  if (!user) throw new HttpError(400, 'Only reviewers who are signed in on the site can claim ships.');
  const take = (await readOptionalJson(ctx.request)).take === true;
  const ship = await reviewShipRow(id);
  checkCanDecide(ship, user, { take });
  const now = Date.now();
  const until = now + ctx.config.ysws.claimMinutes * 60_000;
  const taken = take && claimHolder(ship, now) && ship.claimed_by !== user.id;
  const res = await db.run(`UPDATE ships SET claimed_by = $1, claimed_until = $2 WHERE id = $3 AND ${decidable(1, now, isAdmin(user), take)}`, user.id, until, ship.id);
  if (!res.rowCount) {
    await whyNot(ship.id, user, { take });
    throw new HttpError(409, 'Another reviewer has this ship open right now.', { code: 'claimed' });
  }
  if (taken) await logAction(`@${user.username}`, 'take-claim', `ship:${ship.id}`, '');
  return json({ claimed: true, until });
}

/** POST /api/review/ships/<id>/release */
export async function releaseShip(ctx, id) {
  const { user } = await requireReviewer(ctx);
  const ship = await reviewShipRow(id);
  if (user) await db.run('UPDATE ships SET claimed_by = NULL, claimed_until = NULL WHERE id = $1 AND claimed_by = $2', ship.id, user.id);
  return json({ released: true });
}

/**
 * An approval's fields from a request's body, checked: the hours (the time
 * Hackatime tracked unless given; less or more needs a justification), the
 * bonus multiplier, the technical features, the justification notes and the
 * feedback. Used by approving, and by a hold that would approve.
 */
function readApproval(config, ship, body) {
  // The hours start at the suggestion (the time Hackatime tracked). Less is
  // fine with a reason (when in doubt, deflate); more takes a reason too.
  const suggested = suggestedHours(ship);
  const given = body.hours === undefined || body.hours === null || body.hours === '' ? suggested : Number(body.hours);
  if (!Number.isFinite(given) || given < 0 || given > 1000) throw new HttpError(422, 'Hours must be a number from 0 to 1000.', { field: 'hours' });
  const approvedHours = Math.round(given * 10) / 10;
  const justification = cleanText('justification', body.justification, LIMITS.feedback, { label: 'justification', words: false });
  if (approvedHours < suggested - 0.05 && !justification) {
    throw new HttpError(422, `You approved less than the ${suggested} h that Hackatime tracked for this ship. Say why in the justification: what you saw, and what you didn’t count.`, { field: 'justification' });
  }
  if (approvedHours > suggested + 0.05 && !justification) {
    throw new HttpError(422, `That’s more than the ${suggested} h that Hackatime tracked for this ship. To approve more, say why in the justification.`, { field: 'justification' });
  }
  // A bonus for quality multiplies the coins from the hours (1 is none).
  const multiplier = body.multiplier === undefined || body.multiplier === '' || body.multiplier === null ? 1 : Number(body.multiplier);
  if (!Number.isFinite(multiplier) || multiplier < 1 || multiplier > config.ysws.maxMultiplier + 1e-9 || Math.abs(multiplier * 10 - Math.round(multiplier * 10)) > 1e-6) {
    throw new HttpError(422, `The multiplier must be from 1 to ${config.ysws.maxMultiplier}, in steps of 0.1.`, { field: 'multiplier' });
  }
  const features = cleanText('features', body.features, FEATURES_MAX, { label: 'list of technical features', required: true, words: false });
  if ([...features].length < 12) {
    throw new HttpError(422, 'Name the specific technical features that you saw, for example: realtime multiplayer, procedurally generated levels, save files.', { field: 'features' });
  }
  const auditNote = cleanAudit(body);
  if ([...auditNote].length < AUDIT_MIN) {
    throw new HttpError(422, `Approving needs ${AUDIT_MIN} characters or more of justification notes: what you checked, and why the hours fit the work.`, { field: 'auditNote' });
  }
  const feedback = cleanText('feedback', body.feedback, LIMITS.feedback, { label: 'feedback', words: false });
  return { approvedHours, multiplier, justification, features, auditNote, feedback };
}

/**
 * POST /api/review/ships/<id>/approve {hours, justification, multiplier, features, auditNote, feedback}.
 * hours defaults to the tracked new time; anything else needs a justification.
 */
export async function approveShip(ctx, id) {
  const { config } = ctx;
  const { user, actor } = await requireReviewer(ctx);
  const body = await readJson(ctx.request);
  const ship = await reviewShipRow(id);
  checkCanDecide(ship, user);
  const { approvedHours, multiplier, justification, features, auditNote, feedback } = readApproval(config, ship, body);
  const duplicateJustification = await duplicateGate(config, ship, user, body);
  if (!isAdmin(user)) {
    return submitReview(ctx, ship, user, 'approved', {
      hours: approvedHours, multiplier, justification: justification || null, features, auditNote, feedback: feedback || null, duplicateJustification,
    });
  }
  const review = await pendingReview(ship.id);
  const check = readCheck(body, review);
  // A held ship's review is graded too, but the admin decided it.
  const decider = review?.decision === 'held' ? null : review;
  const fromHours = Math.round(approvedHours * config.ysws.coinsPerHour);
  const bonus = Math.round(fromHours * (multiplier - 1));
  const total = fromHours + bonus;
  const approvedSeconds = Math.round(approvedHours * 3600);
  const now = Date.now();
  // One transaction: the ship's decision, the game's totals, the coins,
  // the YSWS job and the log, all or nothing, once.
  const decided = await db.tx(async () => {
    // $1 is who decides (for the checks); the ship keeps the reviewer's name ($13, $2).
    const row = await db.get(`UPDATE ships SET status = 'approved', reviewer_id = $13, reviewer_name = $2, reviewed_at = $3, approved_seconds = $4,
        justification = $5, feedback = $6, coins = $7, bonus_coins = $8, features = $10, audit_note = $11, dup_justification = $12,
        claimed_by = NULL, claimed_until = NULL, hold = NULL
      WHERE id = $9 AND ${decidable(1, now, true)} RETURNING *`,
    user?.id ?? null, decider?.reviewer_name ?? nameOf(user), now, approvedSeconds, justification || null, feedback || null, total, bonus, ship.id, features, auditNote,
    duplicateJustification, decider?.reviewer_id ?? user?.id ?? null);
    if (!row) throw await whyNot(ship.id, user);
    await db.run('UPDATE games SET shipped_seconds = GREATEST(shipped_seconds, $1), approved_seconds = approved_seconds + $2 WHERE id = $3',
      row.tracked_seconds, approvedSeconds, row.game_id);
    if (fromHours > 0) await addEntry(row.user_id, fromHours, 'ship', { ref: `ship:${row.id}`, note: `${approvedHours} h approved for “${row.title}”`, actor });
    if (bonus > 0) await addEntry(row.user_id, bonus, 'bonus', { ref: `ship:${row.id}`, note: `Quality bonus (×${multiplier}) for “${row.title}”`, actor });
    await db.run('INSERT INTO sync_queue (ship_id, next_at, created_at, updated_at) VALUES ($1, $2, $2, $2)', row.id, now);
    await notify(row.user_id, 'ship-approved', { gameId: row.game_id, params: { title: row.title, coins: total, ...(feedback ? { feedback } : {}) } });
    await dmUser(config, row.user_id, `A reviewer approved “${esc(row.title)}”! You got ${total} coins.${feedback ? `\n${quote(feedback)}` : ''}\n${config.publicOrigin}/play/${row.game_id}`);
    await logAction(actor, 'approve', `ship:${row.id}`, `${approvedHours} h, ${total} coins${bonus ? ` (×${multiplier}, ${bonus} bonus)` : ''}`);
    if (review) await closeReview(config, review, row, check, { sent: 'approved', admin: nameOf(user), actor });
    if (!decider) await addDirectReview(row, user, 'approved', 'approved');
    return row;
  });
  return json({ ship: shipView(decided, ctx.origin, { full: true }), coins: total });
}

/**
 * The reviewer's justification notes, as Ari asks for them: internal (the
 * maker never sees them) and required on every decision. An approval's go
 * to the YSWS record as its additional justification (src/airtable.js).
 */
const cleanAudit = (body) => cleanText('auditNote', body.auditNote, LIMITS.feedback, { label: 'justification notes', required: true, words: false });

/**
 * Before an approval: the duplicate check again, fresh. A database that
 * doesn't answer stops it (an outage is never "no match"). A match no
 * admin let through holds the ship, so only an admin goes on, with a
 * reason; one they let through uses the reason they gave then. Returns the
 * duplicate justification for the record, or null.
 */
async function duplicateGate(config, ship, user, body) {
  const checked = await checkDuplicates(config, ship.id);
  if (checked.hold && !isAdmin(user)) throw heldError();
  const errors = parse(checked.dup_errors, []);
  if (errors.length) {
    throw new HttpError(503, `Cupid couldn’t check whether this game is already in a YSWS database (${errors.join('; ')}). Try again in a minute.`, { code: 'duplicate-check' });
  }
  const matches = parse(checked.dup_matches, []);
  if (!matches.length) return null;
  const cleared = new Set(parse(checked.dup_cleared, []));
  const given = cleanText('duplicateJustification', body.duplicateJustification, LIMITS.feedback, { label: 'duplicate justification', words: false });
  const reason = given || (matches.every((m) => cleared.has(matchKey(m))) ? checked.dup_justification : '');
  if ([...(reason || '')].length < DUP_JUSTIFICATION_MIN) {
    throw new HttpError(422, `This game’s code is already in ${matches.map(describeMatch).join('; ')}. Say what this ship adds, in ${DUP_JUSTIFICATION_MIN} characters or more. It goes to the YSWS database as the duplicate justification.`, { field: 'duplicateJustification' });
  }
  return reason;
}

/**
 * What the reviewer who holds a ship would do with it: approve it, send it
 * back, or reject the game for good (only an admin can), each with the same
 * fields as that decision, so the admin finds them filled in; or 'unsure'
 * when they don't know, with only the reason. Approving isn't offered for
 * fraud. Returns the fields for the review's draft.
 */
function readSuggestion(config, ship, kind, body) {
  const suggest = body.suggest;
  if (!HOLD_SUGGESTIONS.includes(suggest) || (kind === 'fraud' && suggest === 'approved')) {
    throw new HttpError(422, 'Say what you would do with this ship, or that you don’t know.', { field: 'suggest' });
  }
  if (suggest === 'unsure') return { suggest };
  const duplicateJustification = cleanText('duplicateJustification', body.duplicateJustification, LIMITS.feedback, { label: 'duplicate justification', words: false });
  if (suggest === 'approved') {
    const a = readApproval(config, ship, body);
    return {
      suggest, hours: a.approvedHours, multiplier: a.multiplier, justification: a.justification || null, features: a.features, auditNote: a.auditNote,
      feedback: a.feedback || null, duplicateJustification: duplicateJustification || null,
    };
  }
  const feedback = cleanText('feedback', body.feedback, LIMITS.feedback, { label: 'feedback', required: true, words: false });
  return { suggest, feedback, auditNote: cleanAudit(body) };
}

/**
 * POST /api/review/ships/<id>/hold {kind: 'admin' | 'fraud', reason, suggest, ...}:
 * sends the ship to the admins, with what the reviewer would do (readSuggestion).
 */
export async function holdShip(ctx, id) {
  const { config } = ctx;
  const { user, actor } = await requireReviewer(ctx);
  const body = await readJson(ctx.request);
  const kind = body.kind;
  if (!HOLD_KINDS.includes(kind)) throw new HttpError(422, 'Send it to an admin, or report it as possible fraud.', { field: 'kind' });
  const reason = cleanText('reason', body.reason, LIMITS.feedback, { label: 'reason', required: true, words: false });
  if ([...reason].length < HOLD_REASON_MIN) {
    throw new HttpError(422, `Say what you saw, in ${HOLD_REASON_MIN} characters or more, so the admin knows where to look.`, { field: 'reason' });
  }
  const ship = await reviewShipRow(id);
  checkCanDecide(ship, user);
  const suggestion = readSuggestion(config, ship, kind, body);
  const now = Date.now();
  const row = await db.tx(async () => {
    const held = await db.get(`UPDATE ships SET hold = $1, hold_note = $2, hold_by = $3, hold_at = $4, claimed_by = NULL, claimed_until = NULL,
        release_note = NULL, release_by = NULL, released_at = NULL
      WHERE id = $5 AND ${decidable(6, now, isAdmin(user))} RETURNING *`, kind, reason, nameOf(user), now, ship.id, user?.id ?? null);
    if (!held) throw await whyNot(ship.id, user);
    // A reviewer's hold is work too: it waits as a review, for the admin to grade.
    if (!isAdmin(user)) await addPendingReview(held, user, 'held', { kind, reason, ...suggestion });
    return held;
  });
  await logAction(actor, kind === 'fraud' ? 'send-fraud' : 'send-admin', `ship:${row.id}`, reason.slice(0, 200));
  const would = { approved: `would approve ${suggestion.hours} h`, rejected: 'would send it back', final: 'would reject it for good', unsure: 'doesn’t know what to do' }[suggestion.suggest];
  await post(config, 'adminChannel', `${esc(nameOf(user))} ${kind === 'fraud' ? 'reported possible fraud in' : 'sent an admin'} “${esc(row.title)}” (${would}):\n${quote(reason)}\n${config.publicOrigin}/review?ship=${row.id}`);
  return json({ ship: shipView(row, ctx.origin, { full: true }) });
}

/**
 * POST /api/review/ships/<id>/unhold {note}: an admin sends a held ship
 * back to the reviewers, with a note for them. For a duplicate, the note
 * says why it isn't one (40 characters or more) and goes to the YSWS
 * database; those matches don't hold the ship again.
 */
export async function unholdShip(ctx, id) {
  const { user, actor } = await requireReviewer(ctx);
  if (!isAdmin(user)) throw new HttpError(403, 'Only admins can send a held ship back.');
  const body = await readJson(ctx.request);
  const ship = await reviewShipRow(id);
  if (ship.status !== 'pending') throw new HttpError(409, `This ship was already ${ship.status}.`, { code: 'decided' });
  if (!ship.hold) throw new HttpError(409, 'This ship isn’t held.', { code: 'not-held' });
  const note = cleanText('note', body.note, LIMITS.feedback, { label: 'note', required: true, words: false });
  const duplicate = ship.hold === 'duplicate';
  if (duplicate && [...note].length < DUP_JUSTIFICATION_MIN) {
    throw new HttpError(422, `Say why it isn’t a duplicate, in ${DUP_JUSTIFICATION_MIN} characters or more: what’s new since then. It goes to the YSWS database as the duplicate justification.`, { field: 'note' });
  }
  const review = await pendingReview(ship.id);
  const held = review?.decision === 'held' ? review : null;
  const check = readCheck(body, held);
  const cleared = new Set(parse(ship.dup_cleared, []));
  if (duplicate) for (const m of parse(ship.dup_matches, [])) cleared.add(matchKey(m));
  const now = Date.now();
  const row = await db.tx(async () => {
    const released = await db.get(`UPDATE ships SET hold = NULL, release_note = $1, release_by = $2, released_at = $3, dup_cleared = $4,
        dup_justification = CASE WHEN $5 THEN $1 ELSE dup_justification END
      WHERE id = $6 AND status = 'pending' AND hold = $7 RETURNING *`, note, nameOf(user), now, JSON.stringify([...cleared]), duplicate, ship.id, ship.hold);
    if (!released) throw new HttpError(409, 'Someone else changed this ship just now. Reload it.', { code: 'changed' });
    if (held) await closeReview(ctx.config, held, released, check, { sent: 'released', admin: nameOf(user), actor });
    await logAction(actor, 'release-hold', `ship:${released.id}`, `${ship.hold}: ${note.slice(0, 180)}`);
    return released;
  });
  return json({ ship: shipView(row, ctx.origin, { full: true }) });
}

/**
 * POST /api/review/ships/<id>/merge {into, check}: an admin merges the
 * ship's game into another game of the same maker, for one game shipped as
 * two (a copy made after losing the editor's project, say). The other game
 * gets this one's code as a new version, its Hackatime projects, devlogs
 * and comments; this game goes, with its ships. A reviewer's waiting review
 * is graded first (check, as when sending a hold back), and every review of
 * this game's ships moves to the other game's newest ship, so reviewers
 * keep their record. A ship the other game has waiting is counted again,
 * with both games' hours (up to when the later of the two was shipped) and
 * the merged code. Not for a game with approved ships: those are in the
 * YSWS database.
 */
export async function mergeShipGame(ctx, id) {
  const { config } = ctx;
  const { user, actor } = await requireReviewer(ctx);
  if (!isAdmin(user)) throw new HttpError(403, 'Only admins can merge games.');
  const body = await readJson(ctx.request);
  const ship = await reviewShipRow(id);
  const from = await getRow(ship.game_id);
  if (!from) throw new HttpError(404, "This ship's game doesn't exist.");
  const into = typeof body.into === 'string' ? await getRow(body.into) : null;
  if (!into || into.id === from.id) throw new HttpError(422, 'Pick the game to merge it into.', { field: 'into' });
  if (into.owner_id !== from.owner_id) throw new HttpError(422, 'Only two games of the same maker can be merged.', { field: 'into' });
  if (await db.get("SELECT 1 FROM ships WHERE game_id = $1 AND status = 'approved'", from.id)) {
    throw new HttpError(409, 'This game has approved ships, which are in the YSWS database, so it can’t be merged away.', { code: 'approved' });
  }
  const fromPending = await db.get("SELECT * FROM ships WHERE game_id = $1 AND status = 'pending'", from.id);
  const review = fromPending ? await pendingReview(fromPending.id) : null;
  const check = readCheck(body, review);
  const names = [...new Set([...projectsOf(into), ...projectsOf(from)])];
  if (names.length > MAX_PROJECTS) throw new HttpError(409, `Together the games track more than ${MAX_PROJECTS} Hackatime projects.`, { code: 'projects' });
  const source = await fileOf('source', from.id);
  if (!source) throw new HttpError(409, "This game's file is missing, so there's no code to merge.", { code: 'no-file' });
  // Where this game's reviews go: the other game's waiting ship, or else its newest.
  const target = await db.get("SELECT * FROM ships WHERE game_id = $1 ORDER BY (status = 'pending') DESC, created_at DESC LIMIT 1", into.id);
  const reviewed = await db.get('SELECT 1 FROM reviews r JOIN ships s ON s.id = r.ship_id WHERE s.game_id = $1 LIMIT 1', from.id);
  if (reviewed && !target) {
    throw new HttpError(409, 'Reviewers worked on this game’s ships, and the other game has no ship to keep their reviews on. Decide this ship instead.', { code: 'no-ship' });
  }
  const intoPending = target?.status === 'pending' ? target : null;
  let stats = null;
  if (intoPending) {
    const owner = await db.get('SELECT id, hackatime_id, hackatime_token, hackatime_trust FROM users WHERE id = $1', into.owner_id);
    const until = Math.max(Number(intoPending.created_at), Number(fromPending?.created_at || 0));
    stats = await projectStats(config, owner, names, { since: await countFrom(config, into.id), until, ranges: true });
  }

  const code = await stageCopy(source, 'source', into.id);
  // The waiting ship's copy keeps its key (ships/<id>.love), so R2 replaces it in place.
  let shipCode = null;
  try {
    if (intoPending) shipCode = await stageCopy(source, 'ship', intoPending.id);
    await db.tx(async () => {
      await lockUser(into.owner_id);
      if (review) await closeReview(config, review, fromPending, check, { sent: 'merged', admin: nameOf(user), actor });
      if (target) await db.run('UPDATE reviews SET ship_id = $1 WHERE ship_id IN (SELECT id FROM ships WHERE game_id = $2)', target.id, from.id);
      const g = await db.get(`UPDATE games SET version = version + 1, engine_version = $1, game_size = $2, hackatime_projects = $3, updated_at = $4,
          github_attempts = 0, github_next_at = 0, listed = listed OR $5
        WHERE id = $6 RETURNING version`, from.engine_version, from.game_size, JSON.stringify(names), Date.now(), from.listed, into.id);
      await save(code);
      // A devlog keeps the game's all-time hours when it was posted; this
      // game's go on from the other's (exact when one was made after the other).
      await db.run(`UPDATE devlogs SET game_id = $1, game_version = $2, hackatime_seconds = hackatime_seconds + $3 WHERE game_id = $4`,
        into.id, g.version, Number(into.hackatime_seconds) || 0, from.id);
      await db.run('UPDATE comments SET game_id = $1 WHERE game_id = $2', into.id, from.id);
      await db.run('UPDATE notifications SET game_id = $1 WHERE game_id = $2', into.id, from.id);
      await db.run('UPDATE games SET remix_of = $1 WHERE remix_of = $2 AND id <> $1', into.id, from.id);
      if (into.remix_of === from.id) await db.run('UPDATE games SET remix_of = NULL WHERE id = $1', into.id);
      if (intoPending) {
        await db.run(`UPDATE ships SET game_version = $1, tracked_seconds = $2, new_seconds = $3, capped_seconds = $3, breakdown = $4, ranges = $5, since_at = $6
          WHERE id = $7`, g.version, stats.allTime, stats.seconds, JSON.stringify(stats.projects),
        JSON.stringify(projectRanges(stats, Number(intoPending.created_at))), stats.since, intoPending.id);
        if (shipCode.backend === 'db') await db.run('DELETE FROM file_blobs WHERE key = $1', shipCode.key);
        await save(shipCode);
      }
      await db.run('DELETE FROM games WHERE id = $1', from.id);
      await logAction(actor, 'merge-game', `game:${from.id}`, `into game:${into.id}, from ship ${ship.id}${intoPending ? `, ship ${intoPending.id} counted again` : ''}`);
    });
  } catch (e) {
    await discard(code);
    throw e;
  }
  sweepSoon();
  refreshGameHours(config, into.id, { force: true });
  return json({ into: into.id, ship: target?.id ?? null, hours: stats ? hours(stats.seconds) : null });
}

/**
 * POST /api/review/ships/<id>/reject {feedback, auditNote, final}: feedback is
 * required, so the owner knows what to fix; so are the notes. final: true
 * rejects the game for good (admins only, as in Stardance's permanent
 * rejection): it can't be shipped again, and the feedback is the reason.
 */
export async function rejectShip(ctx, id) {
  const { user, actor } = await requireReviewer(ctx);
  const body = await readJson(ctx.request);
  const final = body.final === true;
  if (final && !isAdmin(user)) throw new HttpError(403, 'Only admins can reject a game. Send it to an admin instead.', { code: 'admin-only' });
  const ship = await reviewShipRow(id);
  checkCanDecide(ship, user);
  const feedback = cleanText('feedback', body.feedback, LIMITS.feedback, { label: 'feedback', required: true, words: false });
  const auditNote = cleanAudit(body);
  if (!isAdmin(user)) return submitReview(ctx, ship, user, 'rejected', { feedback, auditNote });
  const review = await pendingReview(ship.id);
  const check = readCheck(body, review);
  const decider = review?.decision === 'held' ? null : review;
  const now = Date.now();
  const decided = await db.tx(async () => {
    // The ship is decided by an admin: $1 for the checks, the reviewer's name on the ship.
    const row = await db.get(`UPDATE ships SET status = 'rejected', final = $7, reviewer_id = $8, reviewer_name = $2, reviewed_at = $3, feedback = $4,
        audit_note = $6, claimed_by = NULL, claimed_until = NULL, hold = NULL
      WHERE id = $5 AND ${decidable(1, now, true)} RETURNING *`, user?.id ?? null, decider?.reviewer_name ?? nameOf(user), now, feedback, ship.id, auditNote, final,
    decider?.reviewer_id ?? user?.id ?? null);
    if (!row) throw await whyNot(ship.id, user);
    if (review) await closeReview(ctx.config, review, row, check, { sent: final ? 'final' : 'rejected', admin: nameOf(user), actor });
    if (!decider) await addDirectReview(row, user, 'rejected', final ? 'final' : 'rejected');
    const url = `${ctx.config.publicOrigin}/play/${row.game_id}`;
    if (final) {
      await notify(row.user_id, 'ship-rejected', { gameId: row.game_id, params: { title: row.title, feedback } });
      await dmUser(ctx.config, row.user_id, `An admin rejected “${esc(row.title)}”, so you can’t ship it again. Reason:\n${quote(feedback)}\n${url}`);
    } else {
      await notify(row.user_id, 'ship-returned', { gameId: row.game_id, params: { title: row.title, feedback } });
      await dmUser(ctx.config, row.user_id, `A reviewer sent “${esc(row.title)}” back. What to change:\n${quote(feedback)}\nFix it, post a devlog from the editor and ship it again: ${url}`);
    }
    await logAction(actor, final ? 'reject-final' : 'reject', `ship:${row.id}`, feedback.slice(0, 200));
    return row;
  });
  return json({ ship: shipView(decided, ctx.origin, { full: true }) });
}

/** The account's ships, newest first (account page, editor). */
export async function shipsOf(userId, origin, limit = 100) {
  return (await db.all('SELECT * FROM ships WHERE user_id = $1 ORDER BY created_at DESC LIMIT $2', userId, limit)).map((s) => shipView(s, origin));
}

/** GET /api/review/home: the reviewer's own page (src/reviews.js). */
export const reviewerHome = (ctx) => reviewHome(ctx, { requireReviewer, isAdmin });
export const saveReviewPresets = (ctx) => savePresets(ctx, { requireReviewer });

/** POST /api/review/ships/<id>/return: an admin puts a reviewed ship back in the queue. */
export const returnReviewedShip = (ctx, id) => returnReview(ctx, id, {
  requireAdmin: async (c) => {
    const who = await requireReviewer(c);
    if (!isAdmin(who.user)) throw new HttpError(403, 'Only admins can check reviews.');
    return who;
  },
});

/** Whether a signed-in user may see the review page (for the header). */
export const canReview = (user) => hasRole(user, 'reviewer');

/** A reviewer (or admin) who may review: with a signed Hack Club NDA (nda.js). */
async function requireReviewer(ctx) {
  const who = requireRole(ctx, 'reviewer');
  if (who.user) await requireNda(ctx.config, who.user);
  return who;
}

