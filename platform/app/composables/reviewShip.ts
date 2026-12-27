// A ship under review (pages/review/[id].vue), from GET /api/review/ships/:id:
// what its parts (ReviewOverview, ReviewDevlogs, ReviewHistory) work out from it.
import type { Ref } from 'vue';

export const SHIP_HOLDS: Record<string, [string, string]> = { duplicate: ['Duplicate', 'bad'], fraud: ['Fraud report', 'bad'], admin: ['Sent to an admin', 'orange'] };
export const HACKATIME_TRUST: Record<string, [string, string]> = { blue: ['Blue', 'blue'], green: ['Green', 'green'], yellow: ['Yellow: look closely', 'yellow'], red: ['Banned by Hackatime', 'bad'] };
export const reviewDay = (t: number) => (t ? new Date(t).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' }) : '');

export function useShipView(data: Ref<any>) {
  const trust = computed(() => HACKATIME_TRUST[data.value?.owner?.hackatimeTrust]);

  /** The notes after the code link: checked or not, found, README, commits. */
  const codeNotes = computed(() => {
    const code = data.value?.code;
    if (!code) return [];
    const notes: [string, string][] = [];
    if (!code.checked) notes.push([code.host === 'GitHub' ? 'not checked' : `on ${code.host}`, 'yellow']);
    else {
      if (code.exists === false) notes.push(['GitHub can’t find it', 'bad']);
      if (code.readme === false) notes.push(['no README', 'bad']);
      if (code.commits != null) notes.push([`${code.commits} commit${code.commits === 1 ? '' : 's'}${code.fewCommits ? ` for ${hoursText(data.value.ship.hours)}` : ''}`, code.fewCommits ? 'orange' : 'green']);
    }
    return notes;
  });

  // An update: the game has an approved ship from before this one, and this
  // ship counts only the time since then, never the game's whole total.
  const approvedEarlier = computed(() => {
    const d = data.value;
    if (!d) return [];
    return d.history.filter((s: any) => s.status === 'approved' && s.createdAt < d.ship.createdAt).sort((a: any, b: any) => b.createdAt - a.createdAt);
  });
  const lastApproved = computed(() => approvedEarlier.value[0] || null);
  const approvedBefore = computed(() => approvedEarlier.value.reduce((t: number, s: any) => t + (s.approvedHours || 0), 0));

  const hours = computed(() => {
    const d = data.value;
    if (!d) return null;
    const { ship } = d;
    const live = d.hours;
    return {
      live,
      rows: Object.entries(ship.breakdown || {}).map(([name, hrs]: [string, any]) => ({
        name,
        all: hoursText(hrs),
        now: live?.breakdown?.[name] != null ? hoursText(live.breakdown[name]) : '–',
      })),
      since: lastApproved.value && ship.since
        ? `Counted from ${reviewDay(ship.since)}, when the last approved ship was shipped, to ${reviewDay(ship.createdAt)}. The game has ${hoursText(ship.trackedHours)} in all, with the earlier ships.`
        : ship.since ? `Counted from ${reviewDay(ship.since)} to ${reviewDay(ship.createdAt)}.` : `All the time tracked until ${reviewDay(ship.createdAt)}.`,
    };
  });

  /**
   * Where a devlog falls: in this ship, after it, or in an earlier ship. A
   * devlog keeps the game's total when it was posted, so in an update its
   * hours so far are that total minus the total at the last approved ship.
   */
  function devlogTag(d: any): [string, string] {
    const ship = data.value.ship;
    const last = lastApproved.value;
    if (d.createdAt > ship.createdAt) return ['After this ship', ''];
    if (last && d.createdAt <= last.createdAt) return ['Earlier ship', ''];
    // Hackatime couldn't say, when it was posted or now.
    if (d.hours == null) return ['No time from Hackatime', 'yellow'];
    // The Hackatime time since the devlog before it (devlogs come newest first).
    const prev = data.value.devlogs.find((p: any) => p.createdAt < d.createdAt);
    if (!prev) return [`${hoursText(d.hours)} (first devlog)`, 'blue'];
    // Hackatime couldn't say for the one before: only the game's total is known.
    if (prev.hours == null) return [`${hoursText(d.hours)} in all by then`, 'blue'];
    return [`${hoursText(Math.max(0, d.hours - prev.hours))} since the last devlog`, 'blue'];
  }

  // The duplicate check (src/duplicates.js): what it found, and where it looked.
  const duplicates = computed(() => {
    const d = data.value?.ship.duplicates;
    if (!d) return null;
    const sources = [data.value.duplicateSources?.unified && 'the unified YSWS database', data.value.duplicateSources?.cupid && 'Cupid’s Airtable'].filter(Boolean).join(' and ');
    const cleared = new Set(d.cleared || []);
    const matches = (d.matches || []).map((m: any) => ({
      ...m,
      where: m.source === 'cupid' ? 'Another Cupid game' : (m.programs.join(', ') || 'Another program'),
      approved: m.approvedAt && Date.parse(m.approvedAt) > 0 ? reviewDay(Date.parse(m.approvedAt)) : '',
      cleared: cleared.has(`${m.source}:${m.id}`),
    }));
    const chip: [string, string] = d.status === 'match' ? [`Found ${matches.length === 1 ? 'once' : `${matches.length} times`}`, 'bad']
      : d.status === 'error' ? ['Couldn’t check', 'yellow']
        : d.status === 'ok' ? ['None found', 'green']
          : d.status === 'off' ? ['Not checked', 'yellow'] : ['Checking…', 'blue'];
    return { ...d, matches, chip, sources };
  });

  // The maker's other approved projects in the unified YSWS database, in every program.
  const pastProjects = computed(() => {
    const p = data.value?.pastProjects;
    if (!p) return null;
    const chip: [string, string] = p.status === 'ok' ? [p.count ? `${p.count}${p.truncated ? '+' : ''} approved` : 'None', 'blue']
      : p.status === 'error' ? ['Couldn’t check', 'yellow']
        : p.status === 'unknown' ? ['No email from Hack Club', 'yellow'] : ['Not checked', 'yellow'];
    const programs = (p.programs || []).map((x: any) => (x.count > 1 ? `${x.name} ×${x.count}` : x.name)).join(', ');
    const since = p.since && Date.parse(p.since) > 0 ? reviewDay(Date.parse(p.since)) : '';
    return { ...p, chip, programs, since };
  });

  const fromMaker = computed(() => data.value && (data.value.ship.note || Object.keys(data.value.ship.survey || {}).length));
  const earlier = computed(() => (data.value ? [...data.value.history, ...data.value.otherShips] : []));

  // The technical features that earlier ships of this game were reviewed with, newest first, each text once.
  const pastFeatures = computed(() => {
    const seen = new Set<string>();
    return (data.value?.history || []).filter((s: any) => {
      const text = s.features?.trim();
      if (!text || seen.has(text)) return false;
      seen.add(text);
      return true;
    });
  });

  // The justification notes that earlier ships of this game were decided with, newest first.
  const pastNotes = computed(() => (data.value?.history || []).filter((s: any) => s.auditNote?.trim()));

  return { pastFeatures, pastNotes, trust, codeNotes, approvedEarlier, lastApproved, approvedBefore, hours, devlogTag, duplicates, pastProjects, fromMaker, earlier };
}
