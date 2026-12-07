// Ships and their review: the YSWS part.
//
// A ship is a version of a game sent for review. Its hours are the time
// Hackatime tracked for the game's projects since its last approved ship
// was shipped (Hackatime's own total for the projects, src/hackatime.js).
// Rules (README.md, "The rules"): signed in on the site, verified and
// YSWS-eligible with Hack Club, not banned by Hackatime, the game public
// with a thumbnail, a description and a public code repository (with a
// README), a devlog since the last approved ship, at least SHIP_MIN_HOURS
// of new coding time, and no other ship of the game waiting. Shipping lists
// the game: in the gallery and on its owner's profile.
//
// Reviewers (and admins) work through the queue oldest first. Opening a
// ship claims it for REVIEW_CLAIM_MINUTES so two reviewers don't do the
// same one. The hours start at the tracked time with the caps applied (only
// coding counts: art and sound time doesn't, and AI coding counts a third:
// src/hours.js); approving other hours takes a reason. Approving also takes
// the game's specific technical features, for the YSWS database's record
// (src/airtable.js), adds coins (hours × COINS_PER_HOUR, plus an optional
// bonus) to the ledger, and queues the ship for that database. Rejecting needs feedback; the owner
// can fix things and ship again.

import { HttpError, json, readJson, readOptionalJson, withPublicCors } from './http.js';
import { db, isUniqueViolation, nextId, rateLimit } from './db.js';
import { hasRole, isEligible, requireRole, verificationOf } from './auth.js';
import { requireNda } from './nda.js';
import { getRow, isOwner, isStaff, ownedRow, publicGame, slug, visibleRow } from './games.js';
import { fetchGameHours, projectsOf, trustLevel } from './hackatime.js';
import { fetchIdentity } from './hackclub.js';
import { discard, fileOf, save, serveFile, stageCopy } from './storage.js';
import { addEntry } from './ledger.js';
import { logAction } from './log.js';
import { LIMITS, cleanText } from './validate.js';
import { syncStatusOf } from './airtable.js';
import { dmUser, esc, post, quote } from './slack.js';
import { checkRepo, fewCommits, githubRepo } from './github.js';
import { hasDevlogSinceShip } from './devlogs.js';
import { ensureGamePushed } from './githubrepos.js';
import { AI_SHARE, cappedSeconds, hoursOf as hours } from './hours.js';

const SURVEY_MAX = 500;
const FEATURES_MAX = 1000;

function parse(text, fallback) {
  try {
    return JSON.parse(text);
  } catch {
    return fallback;
  }
}

const hoursOfEach = (obj) => Object.fromEntries(Object.entries(obj || {}).map(([k, v]) => [k, hours(v)]));

/**
 * The hours a reviewer starts from: the tracked new time with the caps
 * applied, rounded to a tenth like every other figure on the page and in the
 * YSWS record (rounding down made 6.68 h show as 6.7 tracked but 6.6 allowed).
 */
export const suggestedHours = (s) => hours(s.capped_seconds ?? s.new_seconds);

/** A ship as its owner and reviewers see it. full: everything a reviewer sees. */
export function shipView(s, origin, { full = false } = {}) {
  const out = {
    id: s.id,
    gameId: s.game_id,
    gameTitle: s.title,
    gameVersion: s.game_version,
    status: s.status,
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
  };
  if (full) {
    out.breakdown = hoursOfEach(parse(s.breakdown, {}));
    out.categories = hoursOfEach(parse(s.categories, {}));
    out.categoryBreakdown = Object.fromEntries(Object.entries(parse(s.category_breakdown, {})).map(([k, v]) => [k, hoursOfEach(v)]));
    out.suggestedHours = suggestedHours(s);
    out.since = s.since_at || null;
    out.ranges = parse(s.ranges, {});
    out.repo = s.repo_url ? { url: s.repo_url, commits: s.repo_commits ?? null } : null;
    out.survey = parse(s.survey, {});
    out.nps = s.nps ?? null;
    out.justification = s.justification || null;
    out.features = s.features || null;
    out.additional = s.additional || null;
    out.flag = s.flag || null;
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

/** POST /api/games/<id>/ships {note, survey: {heard, doingWell, improve}, nps}: ship the game as it is now. */
export async function shipGame(ctx, id) {
  const { config } = ctx;
  const { user, row } = await ownedRow(ctx, id, { editor: false });
  const body = await readOptionalJson(ctx.request);
  const note = cleanText('note', body.note, LIMITS.devlog, { label: 'note' });
  const survey = {};
  for (const key of ['heard', 'doingWell', 'improve']) {
    const v = cleanText(key, body.survey?.[key], SURVEY_MAX, { label: 'answer', words: false });
    if (v) survey[key] = v;
  }
  const nps = cleanNps(body.nps ?? body.survey?.nps);

  if (row.status !== 'public') throw new HttpError(409, 'This game is hidden right now, so it can’t be shipped.', { code: 'hidden' });
  if (!row.has_thumbnail) throw new HttpError(409, 'Give the game a thumbnail first. To add one, publish the game again from the editor with a thumbnail.', { code: 'no-thumbnail' });
  if (!row.description.trim()) throw new HttpError(409, 'Give the game a description first. Say what it is and how to play it.', { code: 'no-description' });
  if (!await hasDevlogSinceShip(row.id)) throw new HttpError(409, 'Post a devlog from the editor first: say what you made since your last ship, with a screenshot.', { code: 'no-devlog' });
  const waiting = () => new HttpError(409, 'This game already has a ship waiting for review.', { code: 'pending' });
  if (await db.get("SELECT 1 FROM ships WHERE game_id = $1 AND status = 'pending'", id)) throw waiting();
  await rateLimit(`ship:u:${user.id}`, config.shipLimit, 'shipped');

  // Eligibility, asked fresh (someone may just have been verified). If Hack
  // Club can't be reached, what it said last counts.
  let fresh = user;
  try {
    await fetchIdentity(config, user);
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

  if (!config.hackatime) throw new HttpError(503, 'Hackatime isn’t set up on this site yet, so the site can’t count hours for ships.', { code: 'hackatime-off' });
  if (!fresh.hackatime_id) throw new HttpError(409, 'Connect Hackatime on your account page first, so that your hours are counted.', { code: 'not-connected' });
  // The time since the last approved ship, split by category and project,
  // with each project's dates. A ban that Hackatime reports here stops it.
  const now = Date.now();
  const stats = await fetchGameHours(config, id, { until: now, categories: true, perProject: true, ranges: true });
  let game = await getRow(id);
  if (!game) throw new HttpError(404, "This game doesn't exist, or it was deleted.");
  const newSeconds = stats.seconds;
  const categories = stats.categories || {};
  // Only coding counts, so the smallest ship is measured in coding time.
  const counted = cappedSeconds(newSeconds, categories);
  const need = Math.round(config.ysws.shipMinHours * 3600);
  if (counted < need) {
    const art = counted < newSeconds ? ' Time in the art, sound and music tools doesn’t count.' : '';
    throw new HttpError(409, `This ship has ${hours(counted)} h of new coding time, but a ship needs at least ${config.ysws.shipMinHours} h.${art} Keep going!`, {
      code: 'not-enough-hours', newHours: hours(newSeconds), countedHours: hours(counted), minHours: config.ysws.shipMinHours,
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
  let ship;
  try {
    ship = await db.tx(async () => {
      const s = await db.get(`INSERT INTO ships (id, game_id, user_id, game_version, title, tracked_seconds, new_seconds, breakdown, note, survey, nps,
          since_at, categories, category_breakdown, capped_seconds, ranges, hackatime_user, repo_url, repo_commits, created_at)
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20) RETURNING *`,
      shipId, id, user.id, game.version, game.title, stats.allTime, newSeconds, JSON.stringify(stats.projects), note, JSON.stringify(survey), nps,
      stats.since, JSON.stringify(categories), JSON.stringify(stats.perProject || {}), counted,
      JSON.stringify(projectRanges(stats, now)), fresh.hackatime_id, game.github_url, repo.checked ? repo.commits : null, now);
      await save(copy);
      await db.run('UPDATE games SET listed = true WHERE id = $1', id);
      await post(ctx.config, 'reviewChannel', `A ship is waiting for review: “${esc(game.title)}” by ${esc(user.display_name)}. ${ctx.config.publicOrigin}/review`);
      return s;
    });
  } catch (e) {
    await discard(copy);
    if (isUniqueViolation(e, 'ships_one_pending')) throw waiting();
    throw e;
  }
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

// ---------------------------------------------------------------------------
// Review

const nameOf = (u) => (u ? u.display_name || u.username : 'admin token');

function claimHolder(ship, now = Date.now()) {
  return ship.claimed_by && ship.claimed_until > now ? ship.claimed_by : null;
}

/** GET /api/review/queue: waiting ships, oldest first, and the latest decisions. */
export async function reviewQueue(ctx) {
  const { user } = await requireReviewer(ctx);
  const now = Date.now();
  const waiting = await db.all(`SELECT s.*, g.has_thumbnail, g.version, u.username, u.display_name, c.display_name AS claimer
    FROM ships s JOIN games g ON g.id = s.game_id JOIN users u ON u.id = s.user_id LEFT JOIN users c ON c.id = s.claimed_by
    WHERE s.status = 'pending' ORDER BY s.created_at ASC, s.id ASC LIMIT 200`);
  const decided = await db.all(`SELECT s.*, g.has_thumbnail, g.version, u.username, u.display_name FROM ships s JOIN users u ON u.id = s.user_id
    LEFT JOIN games g ON g.id = s.game_id WHERE s.status <> 'pending' ORDER BY s.reviewed_at DESC NULLS LAST LIMIT 20`);
  const counts = await db.get(`SELECT
      COUNT(*) FILTER (WHERE status = 'pending') AS pending,
      COUNT(*) FILTER (WHERE status = 'approved') AS approved,
      COUNT(*) FILTER (WHERE status = 'rejected') AS rejected,
      COUNT(*) FILTER (WHERE status <> 'pending' AND reviewed_at > $1) AS today
    FROM ships`, now - 86400_000);
  const item = (s) => ({
    ...shipView(s, ctx.origin),
    owner: { username: s.username, displayName: s.display_name },
    thumbnail: s.has_thumbnail ? `${ctx.origin}/api/games/${s.game_id}/thumbnail.png?v=${s.version}` : null,
    claimedBy: claimHolder(s, now) ? s.claimer || 'someone' : null,
    claimedByYou: Boolean(user && claimHolder(s, now) === user.id),
  });
  return json({
    waiting: waiting.map(item),
    decided: decided.map((s) => ({
      ...shipView(s, ctx.origin),
      flag: s.flag || null,
      owner: { username: s.username, displayName: s.display_name },
      thumbnail: s.has_thumbnail ? `${ctx.origin}/api/games/${s.game_id}/thumbnail.png?v=${s.version}` : null,
    })),
    counts: { pending: counts.pending || 0, approved: counts.approved || 0, rejected: counts.rejected || 0, today: counts.today || 0 },
    airtable: Boolean(ctx.config.airtable),
    coinsPerHour: ctx.config.ysws.coinsPerHour,
    maxMultiplier: ctx.config.ysws.maxMultiplier,
  });
}

async function reviewShipRow(id) {
  const ship = await db.get('SELECT * FROM ships WHERE id = $1', Number(id));
  if (!ship) throw new HttpError(404, 'That ship doesn’t exist.');
  return ship;
}

/** GET /api/review/ships/<id>: everything a reviewer needs about a ship. Fresh hours when Hackatime answers. */
export async function reviewShip(ctx, id) {
  const { config } = ctx;
  const { user } = await requireReviewer(ctx);
  const ship = await reviewShipRow(id);
  const game = await getRow(ship.game_id);
  const owner = await db.get('SELECT * FROM users WHERE id = $1', ship.user_id);
  let live = null;
  let liveError = null;
  if (ship.status === 'pending' && config.hackatime) {
    try {
      live = await fetchGameHours(config, ship.game_id, { categories: true });
    } catch (e) {
      liveError = e.message;
    }
  }
  const trust = owner ? await trustLevel(config, owner) : null;
  // The code: what GitHub says now (kept for a few minutes), next to what it said when shipped.
  const repoUrl = ship.repo_url || game?.github_url || null;
  const repoNow = repoUrl && ship.status === 'pending' ? await checkRepo(config, repoUrl) : null;
  const commits = repoNow?.checked ? repoNow.commits : ship.repo_commits;
  const devlogCount = (await db.get('SELECT COUNT(*) AS n FROM devlogs WHERE game_id = $1', ship.game_id)).n;
  const history = await db.all('SELECT * FROM ships WHERE game_id = $1 AND id <> $2 ORDER BY created_at DESC LIMIT 50', ship.game_id, ship.id);
  const otherGames = await db.all(`SELECT s.*, g.title AS current_title FROM ships s JOIN games g ON g.id = s.game_id
    WHERE s.user_id = $1 AND s.game_id <> $2 ORDER BY s.created_at DESC LIMIT 20`, ship.user_id, ship.game_id);
  const devlogs = await db.all('SELECT id, body, image_ext, hackatime_seconds, game_version, created_at FROM devlogs WHERE game_id = $1 ORDER BY created_at DESC LIMIT 100', ship.game_id);
  const claimer = claimHolder(ship) ? await db.get('SELECT username, display_name FROM users WHERE id = $1', ship.claimed_by) : null;
  return json({
    ship: shipView(ship, ctx.origin, { full: true }),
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
      categories: hoursOfEach(live.categories),
      suggested: hours(cappedSeconds(live.seconds, live.categories)),
    } : null,
    hoursError: liveError,
    devlogCount,
    rules: { designingCounts: false, aiShare: AI_SHARE },
    history: history.map((s) => shipView(s, ctx.origin)),
    otherShips: otherGames.map((s) => ({ ...shipView(s, ctx.origin), gameTitle: s.current_title })),
    devlogs: devlogs.map((d) => ({
      id: d.id, body: d.body, image: d.image_ext ? `${ctx.origin}/api/devlogs/${d.id}/image.${d.image_ext}` : null,
      hours: d.hackatime_seconds != null ? hours(d.hackatime_seconds) : null, gameVersion: d.game_version, createdAt: d.created_at,
    })),
    sync: await syncStatusOf(ship.id),
    coinsPerHour: config.ysws.coinsPerHour,
    maxMultiplier: config.ysws.maxMultiplier,
  });
}

function checkCanDecide(ship, user) {
  if (ship.status !== 'pending') throw new HttpError(409, `This ship was already ${ship.status}.`, { code: 'decided' });
  if (user && ship.user_id === user.id) throw new HttpError(403, "You can't review your own ship.", { code: 'own-ship' });
  const holder = claimHolder(ship);
  if (holder && (!user || holder !== user.id)) throw new HttpError(409, 'Another reviewer has this ship open right now.', { code: 'claimed' });
}

/**
 * The part of an UPDATE's WHERE that lets reviewer $<n> decide a ship: it's
 * still pending, it isn't theirs, and nobody else holds a live claim on it.
 * Checked in the UPDATE itself, so two reviewers at the same moment can't
 * both get it (the second waits for the first's row lock, then sees its
 * change and matches nothing).
 */
const decidable = (n, now) => `status = 'pending' AND user_id IS DISTINCT FROM $${n}
  AND (claimed_by IS NULL OR claimed_until <= ${Number(now)} OR claimed_by = $${n})`;

/** After an UPDATE matched nothing: the reason, from the row as it is now. */
async function whyNot(id, user) {
  const ship = await reviewShipRow(id);
  checkCanDecide(ship, user);
  return new HttpError(409, 'Someone already reviewed this ship.', { code: 'decided' });
}

/** POST /api/review/ships/<id>/claim: hold it for REVIEW_CLAIM_MINUTES. */
export async function claimShip(ctx, id) {
  const { user } = await requireReviewer(ctx);
  if (!user) throw new HttpError(400, 'Only reviewers who are signed in on the site can claim ships.');
  const ship = await reviewShipRow(id);
  checkCanDecide(ship, user);
  const now = Date.now();
  const until = now + ctx.config.ysws.claimMinutes * 60_000;
  const res = await db.run(`UPDATE ships SET claimed_by = $1, claimed_until = $2 WHERE id = $3 AND ${decidable(1, now)}`, user.id, until, ship.id);
  if (!res.rowCount) {
    await whyNot(ship.id, user);
    throw new HttpError(409, 'Another reviewer has this ship open right now.', { code: 'claimed' });
  }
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
 * POST /api/review/ships/<id>/approve {hours, justification, multiplier, feedback}.
 * hours defaults to the tracked new time; anything else needs a justification.
 */
export async function approveShip(ctx, id) {
  const { config } = ctx;
  const { user, actor } = await requireReviewer(ctx);
  const body = await readJson(ctx.request);
  const ship = await reviewShipRow(id);
  checkCanDecide(ship, user);
  // The hours start at the suggestion (the tracked time with the caps).
  // Less is fine with a reason (when in doubt, deflate); more than the caps
  // allow takes a reason too.
  const suggested = suggestedHours(ship);
  const given = body.hours === undefined || body.hours === null || body.hours === '' ? suggested : Number(body.hours);
  if (!Number.isFinite(given) || given < 0 || given > 1000) throw new HttpError(422, 'Hours must be a number from 0 to 1000.', { field: 'hours' });
  const approvedHours = Math.round(given * 10) / 10;
  const justification = cleanText('justification', body.justification, LIMITS.feedback, { label: 'justification', words: false });
  if (approvedHours < suggested - 0.05 && !justification) {
    throw new HttpError(422, `You approved less than the ${suggested} h that the rules allow for this ship. Say why in the justification: what you saw, and what you didn’t count.`, { field: 'justification' });
  }
  if (approvedHours > suggested + 0.05 && !justification) {
    throw new HttpError(422, `That’s more than the ${suggested} h that the rules allow for this ship (only coding counts: art and sound time doesn’t, and AI coding counts a third). To approve more, say why in the justification.`, { field: 'justification' });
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
  const additional = cleanText('additional', body.additional, LIMITS.feedback, { label: 'additional justification', words: false });
  const feedback = cleanText('feedback', body.feedback, LIMITS.feedback, { label: 'feedback', words: false });
  const fromHours = Math.round(approvedHours * config.ysws.coinsPerHour);
  const bonus = Math.round(fromHours * (multiplier - 1));
  const total = fromHours + bonus;
  const approvedSeconds = Math.round(approvedHours * 3600);
  const now = Date.now();
  // One transaction: the ship's decision, the game's totals, the coins,
  // the YSWS job and the log, all or nothing, once.
  const decided = await db.tx(async () => {
    const row = await db.get(`UPDATE ships SET status = 'approved', reviewer_id = $1, reviewer_name = $2, reviewed_at = $3, approved_seconds = $4,
        justification = $5, feedback = $6, coins = $7, bonus_coins = $8, features = $10, additional = $11, claimed_by = NULL, claimed_until = NULL
      WHERE id = $9 AND ${decidable(1, now)} RETURNING *`,
    user?.id ?? null, nameOf(user), now, approvedSeconds, justification || null, feedback || null, total, bonus, ship.id, features, additional || null);
    if (!row) throw await whyNot(ship.id, user);
    await db.run('UPDATE games SET shipped_seconds = GREATEST(shipped_seconds, $1), approved_seconds = approved_seconds + $2 WHERE id = $3',
      row.tracked_seconds, approvedSeconds, row.game_id);
    if (fromHours > 0) await addEntry(row.user_id, fromHours, 'ship', { ref: `ship:${row.id}`, note: `${approvedHours} h approved for “${row.title}”`, actor });
    if (bonus > 0) await addEntry(row.user_id, bonus, 'bonus', { ref: `ship:${row.id}`, note: `Quality bonus (×${multiplier}) for “${row.title}”`, actor });
    await db.run('INSERT INTO sync_queue (ship_id, next_at, created_at, updated_at) VALUES ($1, $2, $2, $2)', row.id, now);
    await dmUser(config, row.user_id, `A reviewer approved “${esc(row.title)}”! You got ${total} coins.${feedback ? `\n${quote(feedback)}` : ''}\n${config.publicOrigin}/play/${row.game_id}`);
    await logAction(actor, 'approve', `ship:${row.id}`, `${approvedHours} h, ${total} coins${bonus ? ` (×${multiplier}, ${bonus} bonus)` : ''}`);
    return row;
  });
  return json({ ship: shipView(decided, ctx.origin, { full: true }), coins: total });
}

/** POST /api/review/ships/<id>/reject {feedback}: feedback is required, so the owner knows what to fix. */
export async function rejectShip(ctx, id) {
  const { user, actor } = await requireReviewer(ctx);
  const body = await readJson(ctx.request);
  const ship = await reviewShipRow(id);
  checkCanDecide(ship, user);
  const feedback = cleanText('feedback', body.feedback, LIMITS.feedback, { label: 'feedback', required: true, words: false });
  const now = Date.now();
  const decided = await db.tx(async () => {
    const row = await db.get(`UPDATE ships SET status = 'rejected', reviewer_id = $1, reviewer_name = $2, reviewed_at = $3, feedback = $4,
        claimed_by = NULL, claimed_until = NULL
      WHERE id = $5 AND ${decidable(1, now)} RETURNING *`, user?.id ?? null, nameOf(user), now, feedback, ship.id);
    if (!row) throw await whyNot(ship.id, user);
    await dmUser(ctx.config, row.user_id, `A reviewer sent “${esc(row.title)}” back. What to change:\n${quote(feedback)}\nFix it, post a devlog from the editor and ship it again: ${ctx.config.publicOrigin}/play/${row.game_id}`);
    await logAction(actor, 'reject', `ship:${row.id}`, feedback.slice(0, 200));
    return row;
  });
  return json({ ship: shipView(decided, ctx.origin, { full: true }) });
}

/** The account's ships, newest first (account page, editor). */
export async function shipsOf(userId, origin, limit = 100) {
  return (await db.all('SELECT * FROM ships WHERE user_id = $1 ORDER BY created_at DESC LIMIT $2', userId, limit)).map((s) => shipView(s, origin));
}

/** Whether a signed-in user may see the review page (for the header). */
export const canReview = (user) => hasRole(user, 'reviewer');

/** A reviewer (or admin) who may review: with a signed Hack Club NDA (nda.js). */
async function requireReviewer(ctx) {
  const who = requireRole(ctx, 'reviewer');
  if (who.user) await requireNda(ctx.config, who.user);
  return who;
}

