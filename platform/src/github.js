// A game's code repository. The YSWS database needs a public repository
// with a README and a history of commits (GitHub preferred; GitLab,
// Codeberg and Bitbucket allowed). For GitHub, the site checks through
// GitHub's REST API that the repository is there and public, that it has a
// README, and how many commits it has; reviewers see the number next to
// the hours. Other hosts aren't checked here: reviewers open them.
//
// Without GITHUB_TOKEN, GitHub allows 60 requests an hour from one address,
// so results are kept for a while. Requests give up after a few seconds;
// when GitHub can't answer, shipping goes ahead and reviewers see that the
// repository wasn't checked.

const TIMEOUT = 4000;
const KEEP_MS = 10 * 60_000;
const KEEP_FAILED_MS = 60_000;
const cache = new Map();

export const REPO_HOSTS = { 'github.com': 'GitHub', 'gitlab.com': 'GitLab', 'codeberg.org': 'Codeberg', 'bitbucket.org': 'Bitbucket' };

/** {host, owner, name} for a GitHub repository link, or null. */
export function githubRepo(url) {
  try {
    const u = new URL(url);
    if (u.hostname.toLowerCase() !== 'github.com') return null;
    const [owner, name] = u.pathname.split('/').filter(Boolean);
    if (!owner || !name) return null;
    return { owner, name: name.replace(/\.git$/i, '') };
  } catch {
    return null;
  }
}

async function ask(config, path) {
  const headers = { Accept: 'application/vnd.github+json', 'User-Agent': 'cupid-ysws', 'X-GitHub-Api-Version': '2022-11-28' };
  if (config.github.token) headers.Authorization = `Bearer ${config.github.token}`;
  return fetch(`${config.github.apiUrl}${path}`, { headers, signal: AbortSignal.timeout(TIMEOUT) });
}

// GitHub says how many pages there are in the Link header; with one commit per page, that's the count.
function lastPage(link) {
  const m = /<[^>]*[?&]page=(\d+)[^>]*>;\s*rel="last"/.exec(link || '');
  return m ? Number(m[1]) : null;
}

/**
 * What GitHub says about a repository link:
 * {checked: true, exists, readme, commits} when it answered, or
 * {checked: false, reason} when the link isn't on GitHub or GitHub didn't
 * answer. A private repository looks missing (GitHub answers 404).
 */
export async function checkRepo(config, url) {
  const repo = githubRepo(url);
  if (!repo) return { checked: false, reason: 'not-github' };
  const key = `${repo.owner}/${repo.name}`.toLowerCase();
  const kept = cache.get(key);
  if (kept && kept.until > Date.now()) return kept.result;
  let result;
  try {
    const base = `/repos/${encodeURIComponent(repo.owner)}/${encodeURIComponent(repo.name)}`;
    const info = await ask(config, base);
    if (info.status === 404) {
      result = { checked: true, exists: false, readme: false, commits: 0 };
    } else if (!info.ok) {
      throw new Error(`GitHub answered ${info.status}`);
    } else {
      const data = await info.json();
      if (data.private) {
        result = { checked: true, exists: false, readme: false, commits: 0 };
      } else {
        const [readme, commits] = await Promise.all([ask(config, `${base}/readme`), ask(config, `${base}/commits?per_page=1`)]);
        if (!readme.ok && readme.status !== 404) throw new Error(`GitHub answered ${readme.status}`);
        await readme.body?.cancel().catch(() => {});
        let count = 0;
        if (commits.ok) count = lastPage(commits.headers.get('link')) ?? (await commits.json()).length;
        else if (commits.status !== 409) throw new Error(`GitHub answered ${commits.status}`); // 409: the repository is empty
        result = { checked: true, exists: true, readme: readme.ok, commits: count, url: data.html_url || null };
      }
    }
    cache.set(key, { result, until: Date.now() + KEEP_MS });
  } catch (e) {
    console.error(`GitHub: checking ${key} failed: ${e.name === 'TimeoutError' ? 'timed out' : e.message}`);
    result = { checked: false, reason: 'unreachable' };
    cache.set(key, { result, until: Date.now() + KEEP_FAILED_MS });
  }
  if (cache.size > 2000) cache.clear();
  return result;
}

/** Drops any cached check for a repository URL (after Cupid pushes to it). */
export function forgetRepo(url) {
  const repo = githubRepo(url);
  if (repo) cache.delete(`${repo.owner}/${repo.name}`.toLowerCase());
}

/** Whether a repository has few commits for the hours shipped (fewer than 3, or more than 5 hours a commit). */
export const fewCommits = (commits, hours) => commits != null && (commits < 3 || hours / Math.max(commits, 1) > 5);
