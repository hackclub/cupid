// Hours as the site shows them. A ship's hours are all the time Hackatime
// tracked for its game: the editor only ever sends coding time.

/** Hours with one decimal, rounded. */
export const hoursOf = (seconds) => Math.round(((seconds || 0) / 3600) * 10) / 10;
