// Browser-saved editor projects (IndexedDB "love-web-studio") and their
// publishing metadata in localStorage. Client-only: every function is a safe
// no-op during SSR or when storage is unavailable.

export interface BrowserProject {
  id: string;
  name: string;
  /** The Hackatime project its time goes to (editor/hackatime.js); older projects have none until opened. */
  hackatime?: string;
  created?: number;
  updated?: number;
}

export interface BrowserProjectEntry {
  project: BrowserProject;
  seconds: number;
}

const PUBLISHED_KEY = 'cupid-editor.published';
const REMIXES_KEY = 'cupid-editor.remixes';
const GUEST_KEY = 'cupid-editor.guest';
const LAST_PROJECT_KEY = 'lws.lastProject';

function readStorageJson(key: string): Record<string, any> {
  if (!import.meta.client) return {};
  try {
    const v = JSON.parse(localStorage.getItem(key) || '{}');
    return v && typeof v === 'object' ? v : {};
  } catch {
    return {};
  }
}

function writeStorageJson(key: string, value: Record<string, any>) {
  if (!import.meta.client) return;
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* storage full/off */ }
}

export function readGuestToken(): string | null {
  if (!import.meta.client) return null;
  try {
    return localStorage.getItem(GUEST_KEY) || null;
  } catch {
    return null;
  }
}

/** Removes any local editor mapping for a published game id (after deleting it on the site). */
export function forgetPublishedGame(gameId: string) {
  if (!import.meta.client || !gameId) return;
  const map = readStorageJson(PUBLISHED_KEY);
  let changed = false;
  for (const [projectId, entry] of Object.entries(map)) {
    if (entry?.id === gameId) {
      delete map[projectId];
      changed = true;
    }
  }
  if (changed) writeStorageJson(PUBLISHED_KEY, map);
}

/** Finds the local browser project id published as `gameId`, if that project still exists here. */
export async function localProjectIdForGame(gameId: string): Promise<string | null> {
  if (!import.meta.client || !gameId) return null;
  const map = readStorageJson(PUBLISHED_KEY);
  const match = Object.entries(map).find(([, entry]) => entry?.id === gameId);
  if (!match) return null;
  try {
    const { getProject } = await import('~/editor/fs-store.js');
    const existing = await getProject(match[0]);
    return existing ? match[0] : null;
  } catch {
    return null;
  }
}

/** Renames a project saved in this browser's IndexedDB. */
export async function renameBrowserProject(id: string, rawName: string): Promise<string> {
  const name = rawName.trim();
  if (!name) throw new Error('Please enter a name.');
  if (name.length > 80) throw new Error('That name is too long.');
  const { updateProject } = await import('~/editor/fs-store.js');
  await updateProject(id, { name });
  return name;
}

/** Deletes a project saved in this browser's IndexedDB and cleans up its localStorage references. */
export async function deleteBrowserProject(id: string): Promise<void> {
  if (!import.meta.client) return;
  const { deleteProject } = await import('~/editor/fs-store.js');
  await deleteProject(id);
  try {
    if (localStorage.getItem(LAST_PROJECT_KEY) === id) localStorage.removeItem(LAST_PROJECT_KEY);
  } catch { /* storage off */ }
  const published = readStorageJson(PUBLISHED_KEY);
  if (id in published) {
    delete published[id];
    writeStorageJson(PUBLISHED_KEY, published);
  }
  const remixes = readStorageJson(REMIXES_KEY);
  if (id in remixes) {
    delete remixes[id];
    writeStorageJson(REMIXES_KEY, remixes);
  }
}

/** Formats tracked seconds for display without ever showing "0 min" for positive time. */
export function trackedText(seconds: number): string {
  return seconds < 30 ? '< 1 min' : hoursText(seconds / 3600);
}

/**
 * Loads unpublished projects saved in this browser along with their tracked
 * coding time (from Cupid's kept heartbeats and Hackatime when connected).
 * onlyWithTime: omit projects with 0 tracked seconds (for the homepage).
 */
export async function fetchUnpublishedProjects(
  user: any,
  publishedGames: any[] | null,
  { onlyWithTime = true } = {},
): Promise<BrowserProjectEntry[]> {
  if (!import.meta.client) return [];
  const guest = readGuestToken();
  if (onlyWithTime && !user && !guest) return [];

  let projects: BrowserProject[] = [];
  try {
    const { listProjects } = await import('~/editor/fs-store.js');
    projects = await listProjects();
  } catch {
    return [];
  }
  if (!projects.length) return [];

  const publishedMap = readStorageJson(PUBLISHED_KEY);
  const publishedIds = new Set((publishedGames || []).map((g) => g.id));
  const publishedNames = new Set(
    (publishedGames || []).flatMap((g) => (g.hackatimeProjects || []).map((n: string) => String(n).toLowerCase())),
  );
  const unpublished = projects.filter((p) => {
    const pub = publishedMap[p.id];
    if (pub?.id && publishedIds.has(pub.id)) return false;
    if (p.name && publishedNames.has(String(p.hackatime || p.name).toLowerCase())) return false;
    return Boolean(p.name);
  });
  if (!unpublished.length) return [];

  let secondsByName: Record<string, number> = {};
  if (user || guest) {
    const names = [...new Set(unpublished.map((p) => String(p.hackatime || p.name)))].slice(0, 30);
    try {
      const res = await send<{ projects: Record<string, number> }>('/api/heartbeats/projects', {
        projects: names,
        ...(guest ? { guest } : {}),
      });
      secondsByName = res?.projects || {};
    } catch {
      secondsByName = {};
    }
  }

  return unpublished
    .map((project) => ({ project, seconds: Number(secondsByName[project.hackatime || project.name]) || 0 }))
    .filter((entry) => !onlyWithTime || entry.seconds > 0)
    .sort((a, b) => (b.project.updated || 0) - (a.project.updated || 0));
}
