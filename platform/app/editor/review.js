// The review editor: /editor?review=<ship id>, in a frame on the ship's
// review page (pages/review/[id].vue). It opens the game exactly as it was
// shipped, in memory only (fs-store.js useMemory): a reviewer can read it,
// run it and change it to try things out, and none of it is saved to their
// projects. It sends no coding time to Hackatime and has no projects,
// sharing or devlogs.

/** The ship under review, or null in the normal editor. */
export const reviewShipId = (() => {
  const id = new URLSearchParams(location.search).get('review');
  return id && /^\d+$/.test(id) ? id : null;
})();

export const reviewing = reviewShipId !== null;

/** The ship from the review API, and its files: {ship, files: {path: data}}. */
export async function fetchReviewCopy(unzip) {
  const res = await fetch(`/api/review/ships/${reviewShipId}`, { credentials: 'same-origin' });
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new Error(data?.error || `Couldn’t load the ship (error ${res.status}).`);
  const file = await fetch(data.ship.fileUrl, { credentials: 'same-origin' });
  if (!file.ok) throw new Error(`Couldn’t download the shipped game (error ${file.status}).`);
  const files = await unzip(new Uint8Array(await file.arrayBuffer()));
  return { ship: data.ship, files };
}
