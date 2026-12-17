// What every page shares: talking to the site's API, the site's settings
// (/api/config), who's signed in (/api/account), toasts, and the links that
// depend on them.

/** An API error: the site's message, its status and its JSON ({error, code, field}). */
export class ApiError extends Error {
  status: number;
  data: any;
  constructor(message: string, status: number, data: any) {
    super(message);
    this.status = status;
    this.data = data;
  }
}

/** A request to the site's API from the browser: the JSON it answers, or an ApiError. */
export async function api<T = any>(path: string, options: RequestInit = {}): Promise<T> {
  const res = await fetch(path, options);
  let data: any = null;
  try {
    data = await res.json();
  } catch { /* not JSON */ }
  if (!res.ok) throw new ApiError(data?.error || `The request failed (error ${res.status}).`, res.status, data);
  return data as T;
}

/** A JSON request (POST unless method says otherwise). */
export function send<T = any>(path: string, body?: unknown, method = 'POST'): Promise<T> {
  return api<T>(path, {
    method,
    headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

export interface SiteConfig {
  name: string;
  editorUrl: string;
  editorOrigins: string[];
  playerOrigin: string | null;
  reportReasons: { id: string; label: string }[];
  limits: Record<string, any>;
  ysws: { shipMinHours: number; coinsPerHour: number; maxMultiplier: number; requireEligible: boolean; hoursSince: string | null };
  accounts: { hackclub: boolean; hackatime: boolean; github: boolean; usernameRules: string };
  airtable: boolean;
  gallery: { open: boolean };
}

/** The site's settings, rendered with the page and kept for the visit. */
export function useSiteConfig() {
  return useFetch<SiteConfig>('/api/config', { key: 'site-config', dedupe: 'defer', getCachedData: (key, app) => app.payload.data[key] ?? app.static.data[key] });
}

/** Where the editor is (EDITOR_URL), for "Make a game" links. */
export function useEditorUrl() {
  const { data } = useSiteConfig();
  return computed(() => data.value?.editorUrl || '/editor/');
}

export interface AccountUser {
  username: string;
  displayName: string;
  avatar: string | null;
  hackclub: boolean;
  hackatime: boolean;
  github: string | null;
  verified: boolean;
  verification: string;
  yswsEligible: boolean;
  hackatimeBanned: boolean;
  role: 'user' | 'reviewer' | 'admin';
  coins: number;
  createdAt: number;
  /** How many notifications they haven't read (src/notifications.js). */
  notifications: number;
}

interface AccountState {
  loaded: boolean;
  user: AccountUser | null;
  eligible: boolean;
  via: string | null;
}

let loading: Promise<AccountState> | null = null;

// The editor at /editor/ shares the site's sign-in (app/editor/account.js):
// the site's pages say on this channel when who's signed in changes (they
// remember the last one they saw), and refresh when the editor says so.
const CHANNEL = 'cupid-account';
const SEEN_KEY = 'cupid.account-seen';
let channel: BroadcastChannel | null = null;
let noted = false;

function noteSignedIn(username: string | null) {
  let seen: string | null = null;
  try {
    seen = localStorage.getItem(SEEN_KEY);
    localStorage.setItem(SEEN_KEY, username ?? '');
  } catch { /* storage off */ }
  if (seen !== null && seen !== (username ?? '')) {
    try { channel?.postMessage({ changed: Date.now() }); } catch { /* closed */ }
  }
}

/**
 * Who's signed in: found while the server renders the page
 * (plugins/account.server.ts), or else asked once per visit in the browser
 * (pages show the signed-out state until then): {loaded, user, eligible}.
 * refresh() asks again.
 */
export function useAccount() {
  const state = useState<AccountState>('account', () => ({ loaded: false, user: null, eligible: false, via: null }));
  const refresh = async (): Promise<AccountState> => {
    loading = api<{ user: AccountUser | null; eligible?: boolean; via?: string }>('/api/account')
      .then((d) => ({ loaded: true, user: d.user, eligible: Boolean(d.eligible), via: d.via ?? null }))
      .catch(() => ({ loaded: true, user: null, eligible: false, via: null }));
    state.value = await loading;
    noted = true;
    noteSignedIn(state.value.user?.username ?? null);
    return state.value;
  };
  if (import.meta.client && !channel && typeof BroadcastChannel === 'function') {
    channel = new BroadcastChannel(CHANNEL);
    channel.addEventListener('message', () => { refresh(); });
  }
  if (import.meta.client && !state.value.loaded && !loading) refresh();
  // Found while the page was rendered (plugins/account.server.ts): tell the
  // editor, as refresh() does.
  else if (import.meta.client && state.value.loaded && !noted) {
    noted = true;
    noteSignedIn(state.value.user?.username ?? null);
  }
  /** Resolves once the account is known. */
  const ready = async () => (state.value.loaded ? state.value : loading ? (state.value = await loading) : refresh());
  return { account: state, refresh, ready };
}

/** Whether a user has a role (reviewer < admin). */
export function hasRole(user: AccountUser | null | undefined, role: 'reviewer' | 'admin') {
  const rank = { user: 0, reviewer: 1, admin: 2 } as const;
  return Boolean(user && rank[user.role] >= rank[role]);
}

/** The sign-in page, coming back here afterwards. */
export function useSignInUrl() {
  const route = useRoute();
  return computed(() => `/signin?next=${encodeURIComponent(route.fullPath)}`);
}

/** A local path from ?next= to go back to (never another site). */
export function nextPath(fallback = '/') {
  const next = String(useRoute().query.next || '');
  return /^\/(?![/\\])\S*$/.test(next) ? next : fallback;
}

// ---------------------------------------------------------------------------
// Toasts (browser only: a plain store, so toast() works from any handler,
// after any await)

export interface Toast {
  id: number;
  message: string;
  kind: '' | 'good' | 'bad';
  out: boolean;
}

let toastId = 0;
const toasts = ref<Toast[]>([]);

/** The toasts showing now (Toasts.vue shows them). */
export const useToasts = () => toasts;

/** A short message at the bottom of the window. kind: '' | 'good' | 'bad'. */
export function toast(message: string, kind: Toast['kind'] = '') {
  if (!import.meta.client) return;
  const id = ++toastId;
  toasts.value.push({ id, message, kind, out: false });
  setTimeout(() => {
    const t = toasts.value.find((x) => x.id === id);
    if (t) t.out = true;
    setTimeout(() => { toasts.value = toasts.value.filter((x) => x.id !== id); }, 400);
  }, 3400);
}
