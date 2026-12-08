// Unsent text, kept in this browser (localStorage) as it's typed, so that
// leaving a page and coming back finds it again: the devlog in the editor's
// Post devlog dialog, and a reviewer's decision on a ship. Sending it clears
// it, and a draft that hasn't changed for 30 days is dropped. Client-only:
// every function does nothing where storage is off or full.

const PREFIX = 'cupid.draft.';
const MAX_AGE = 30 * 86400_000;

export interface Draft<T> {
  /** When it was last saved (ms). */
  at: number;
  value: T;
}

let pruned = false;
/** Drops drafts that are too old (once per page load). */
function prune() {
  if (pruned) return;
  pruned = true;
  try {
    const now = Date.now();
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const k = localStorage.key(i);
      if (!k?.startsWith(PREFIX)) continue;
      let at = 0;
      try { at = Number(JSON.parse(localStorage.getItem(k) || '{}').at) || 0; } catch { /* not ours */ }
      if (now - at > MAX_AGE) localStorage.removeItem(k);
    }
  } catch { /* storage off */ }
}

/** The draft saved under key, or null. */
export function loadDraft<T = unknown>(key: string): Draft<T> | null {
  prune();
  try {
    const d = JSON.parse(localStorage.getItem(PREFIX + key) || 'null');
    return d && typeof d.at === 'number' && 'value' in d ? d : null;
  } catch {
    return null;
  }
}

/** Saves value under key; an empty draft (empty true) removes it instead. */
export function saveDraft(key: string, value: unknown, empty = false) {
  try {
    if (empty) localStorage.removeItem(PREFIX + key);
    else localStorage.setItem(PREFIX + key, JSON.stringify({ at: Date.now(), value }));
  } catch { /* storage off or full */ }
}

/** Forgets the draft under key (once it's sent). */
export function clearDraft(key: string) {
  try { localStorage.removeItem(PREFIX + key); } catch { /* storage off */ }
}
