// The YSWS rules for how many of a ship's tracked hours can be approved:
// only coding counts. Time that Hackatime files as "designing" (the
// editor's art, sound, music and scene tools send it) doesn't count at all,
// and time that it files as "ai coding" counts at most a third (Hack Club's
// rule). Reviewers can approve less; approving more takes a written reason.

export const AI_SHARE = 1 / 3;

const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, Number(n) || 0));

/**
 * The most seconds a ship can be approved for: total is what Hackatime
 * tracked, designing and ai are its art and AI coding parts. Designing time
 * is left out, and AI coding counts a third.
 */
export function cappedSeconds(total, { designing = 0, ai = 0 } = {}) {
  const t = Math.max(0, Number(total) || 0);
  const a = clamp(ai, 0, t);
  const d = clamp(designing, 0, t - a);
  return Math.max(0, Math.round(t - d - a + a * AI_SHARE));
}

/** Hours with one decimal, rounded. */
export const hoursOf = (seconds) => Math.round(((seconds || 0) / 3600) * 10) / 10;

/** Hours with one decimal, rounded down (a suggestion never goes over a cap). */
export const hoursDown = (seconds) => Math.floor(((seconds || 0) / 3600) * 10 + 1e-9) / 10;
