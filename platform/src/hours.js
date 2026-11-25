// The YSWS rules for how many of a ship's tracked hours can be approved:
// time that Hackatime files as "ai coding" counts at most a third, and art
// and asset time ("designing", which the editor sends for the sprite, sound
// and music tools) can be at most 30% of the approved total. Reviewers can
// approve less; approving more takes a written reason.

export const ART_SHARE = 0.3;
export const AI_SHARE = 1 / 3;

const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, Number(n) || 0));

/**
 * The most seconds a ship can be approved for: total is what Hackatime
 * tracked, designing and ai are its art and AI coding parts. AI coding
 * counts a third first; then, if art is more than 30% of what's left, the
 * total shrinks until it's 30%.
 */
export function cappedSeconds(total, { designing = 0, ai = 0 } = {}) {
  const t = Math.max(0, Number(total) || 0);
  const a = clamp(ai, 0, t);
  const afterAi = t - a + a * AI_SHARE;
  const d = clamp(designing, 0, afterAi);
  return Math.max(0, Math.round(Math.min(afterAi, (afterAi - d) / (1 - ART_SHARE))));
}

/** Hours with one decimal, rounded. */
export const hoursOf = (seconds) => Math.round(((seconds || 0) / 3600) * 10) / 10;

/** Hours with one decimal, rounded down (a suggestion never goes over a cap). */
export const hoursDown = (seconds) => Math.floor(((seconds || 0) / 3600) * 10 + 1e-9) / 10;
