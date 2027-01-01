// Lineup membership per snapshot date (per career) — the lineups as they stood
// while each snapshot was the newest one, so the dashboard can show how strong
// each lineup really was at the time.
//
// Stored as one settings record ("lineupHistory:<careerId>"), so it is part of
// app backups like the lineups themselves; older backups simply don't have it.
// Shape: { v: 1, dates: { 'YYYY-MM-DD': { <lineupId>: { GK: playerKey|null, … } } } }
//
// Only the newest snapshot's entry is ever written (when lineups change, and
// when a newer snapshot arrives). An entry stops changing once a newer snapshot
// is imported, so later lineup edits never rewrite earlier dates. Dates before
// this feature existed (or imported retrospectively) have no entry: they are
// never filled in with today's lineups.

import { SLOT_IDS } from './lineups.js';

export const emptyLineupHistory = () => ({ v: 1, dates: {} });

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function sanitizeLineupHistory(raw) {
  const out = emptyLineupHistory();
  const dates = raw && typeof raw === 'object' && raw.dates && typeof raw.dates === 'object' ? raw.dates : {};
  for (const [date, lineups] of Object.entries(dates)) {
    if (!DATE_RE.test(date) || !lineups || typeof lineups !== 'object') continue;
    const entry = {};
    for (const [id, slots] of Object.entries(lineups)) {
      if (typeof id !== 'string' || !slots || typeof slots !== 'object') continue;
      entry[id] = Object.fromEntries(SLOT_IDS.map((s) => [s, typeof slots[s] === 'string' ? slots[s] : null]));
    }
    if (Object.keys(entry).length) out.dates[date] = entry;
  }
  return out;
}

/** The lineups' slots, or null when no lineup has anyone assigned (nothing worth recording). */
export function lineupSlotsNow(lineupsState) {
  const entry = {};
  let any = false;
  for (const l of lineupsState?.lineups || []) {
    entry[l.id] = Object.fromEntries(SLOT_IDS.map((s) => [s, l.slots?.[s] ?? null]));
    if (SLOT_IDS.some((s) => entry[l.id][s])) any = true;
  }
  return any ? entry : null;
}

/** History with the newest date's entry set to the current lineups (same object when nothing changes). */
export function withNewestEntry(history, newestDate, lineupsState) {
  if (!newestDate) return history;
  const entry = lineupSlotsNow(lineupsState);
  if (!entry) {
    // Every lineup emptied while this snapshot is the newest: it has no lineups any more.
    if (!history.dates[newestDate]) return history;
    const { [newestDate]: _gone, ...rest } = history.dates;
    return { ...history, dates: rest };
  }
  if (JSON.stringify(history.dates[newestDate] || null) === JSON.stringify(entry)) return history;
  return { ...history, dates: { ...history.dates, [newestDate]: entry } };
}
