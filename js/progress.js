// Progress lives only in this browser (localStorage). Future You levels up because you show up,
// not because you score high: days you dance count the most.

// Each level is named after what it adds to Future You. Level 1 is where you start and where your
// first day lands; every level after it changes how Future You looks.
export const LEVELS = [
  { level: 1, days: 0, title: 'Spark', unlock: 'Sparks on the beat' },
  { level: 2, days: 2, title: 'Light Trails', unlock: 'Light trails from your hands' },
  { level: 3, days: 3, title: 'Bright Edge', unlock: 'A brighter outline' },
  { level: 4, days: 4, title: 'Aura', unlock: 'A warm aura' },
  { level: 5, days: 6, title: 'Footlights', unlock: 'Trails from your feet' },
  { level: 6, days: 8, title: 'Glow Floor', unlock: 'Floor glows on the beat' },
  { level: 7, days: 11, title: 'Halo', unlock: 'A halo of light' },
  { level: 8, days: 15, title: 'Stardust', unlock: 'Sparks on every beat' },
  { level: 9, days: 21, title: 'Gold', unlock: 'Golden glow' },
  { level: 10, days: 30, title: 'Full Shine', unlock: 'Everything, fully lit' },
];

export const KEY = 'futureyou.v1';

export function emptyState() {
  return { days: [], sessions: 0, minutes: 0, best: 0, history: [] };
}

export function dayKey(date) {
  const d = new Date(date);
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${d.getFullYear()}-${m}-${day}`;
}

export function levelFor(activeDays) {
  let cur = LEVELS[0];
  for (const l of LEVELS) if (activeDays >= l.days) cur = l;
  return cur;
}

export function nextLevel(activeDays) {
  return LEVELS.find((l) => l.days > activeDays) || null;
}

/** Current streak in days, counting back from today (or yesterday, so a streak survives until bedtime). */
export function streak(days, today = new Date()) {
  const set = new Set(days);
  const d = new Date(today);
  if (!set.has(dayKey(d))) d.setDate(d.getDate() - 1);
  let n = 0;
  while (set.has(dayKey(d))) { n++; d.setDate(d.getDate() - 1); }
  return n;
}

/** Record a finished session. Returns { state, before, after, leveledUp }. Pure. */
export function recordSession(state, { date = new Date(), minutes = 0, score = 0, routine = '' } = {}) {
  const s = structuredClone(state || emptyState());
  const before = levelFor(s.days.length);
  // a session only counts toward a day if you actually moved for a bit
  const counts = minutes >= 0.75;
  const k = dayKey(date);
  if (counts && !s.days.includes(k)) s.days.push(k);
  s.days.sort();
  s.sessions += 1;
  s.minutes = Math.round((s.minutes + minutes) * 10) / 10;
  s.best = Math.max(s.best, score);
  s.history.push({ d: k, r: routine, m: Math.round(minutes * 10) / 10, s: score });
  if (s.history.length > 200) s.history = s.history.slice(-200);
  const after = levelFor(s.days.length);
  return { state: s, before, after, leveledUp: after.level > before.level, counted: counts };
}

export function load(storage = globalThis.localStorage) {
  try {
    const raw = storage?.getItem(KEY);
    if (!raw) return emptyState();
    const s = JSON.parse(raw);
    return { ...emptyState(), ...s };
  } catch {
    return emptyState();
  }
}

export function save(state, storage = globalThis.localStorage) {
  try { storage?.setItem(KEY, JSON.stringify(state)); } catch { /* private mode: keep going */ }
}
