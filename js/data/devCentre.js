// Development Centre: one historical comparison engine for its five tabs.
//
// Source: the career's metrics — one compact record per stored snapshot and
// player (players.js buildMetrics: CA, PA, age, squad, club membership, every
// football / hidden / personality attribute and, from v5, positional
// familiarity). Indexed once by in-game date and player key; nothing is
// copied from or written back to the snapshots.
//
// Identity: the career-scoped player key (FM unique_id; players.js). Names,
// squads, clubs and list positions are never used to match. A player listed
// twice in one snapshot counts once (first record).
//
// Comparison for a player between From and To (both stored snapshots, From < To):
//   end      = his record at To (the population is decided at To)
//   baseline = his record at From; if he isn't in that snapshot, his earliest
//              record after From and before To ("shorter period"); none → no
//              development (insufficient), never a zero.
// Nothing after To is ever read. Pure functions: no storage, no DOM.

import { monthsBefore, seasonOf } from './development.js';
import { roleScore } from './roles.js';
import { ATTRIBUTE_GROUPS, HIDDEN_ATTRS, PERSONALITY_ATTRS, attributeDirection } from './attributes.js';
import { PITCH_FAM_CODES } from './players.js';

// ---- Configuration ----------------------------------------------------------------------------

/** Alert thresholds (Alerts tab). Change here only. */
export const ALERTS = {
  stagnating: { maxAge: 21, minRemaining: 30, months: 6 },   // no positive CA change over ≥ 6 months
  regressing: {},                                            // CA change < 0 over the selected period
  breakthrough: { minGain: 10, months: 6 },                  // CA gain ≥ 10 over 6 months
  approaching: { minRemaining: 0, maxRemaining: 5 },         // PA − CA within 0–5
  personality: { keys: ['professionalism', 'ambition', 'determination'] },
  positionAcquired: { level: 16 },                           // from < 16 to ≥ 16
  naturalAcquired: { level: 20 },                            // from < 20 to 20
  positionLost: { level: 16 },                               // from ≥ 16 to < 16
};
export const ALERT_CATEGORIES = [
  { id: 'stagnating', label: 'Stagnating', basis: 'six' },
  { id: 'regressing', label: 'Regressing', basis: 'period' },
  { id: 'breakthrough', label: 'Breakthrough', basis: 'six' },
  { id: 'approaching', label: 'Approaching potential', basis: 'current' },
  { id: 'personality', label: 'Personality decline', basis: 'period' },
  { id: 'positionAcquired', label: 'Position acquired', basis: 'period' },
  { id: 'naturalAcquired', label: 'Natural position acquired', basis: 'period' },
  { id: 'positionLost', label: 'Position lost', basis: 'period' },
];

export const PERIODS = [
  { id: '1m', label: 'Last month', months: 1 },
  { id: '3m', label: 'Last 3 months', months: 3 },
  { id: '6m', label: 'Last 6 months', months: 6 },
  { id: '12m', label: 'Last 12 months', months: 12 },
  { id: 'season', label: 'Since start of season' },
  { id: 'first', label: 'Since first snapshot' },
  { id: 'custom', label: 'Custom' },
];

/** Pitch positions, front to back (Positions and Roles tabs). */
export const DEV_POSITIONS = ['gk', 'dr', 'dc', 'dl', 'wbr', 'wbl', 'dm', 'mr', 'mc', 'ml', 'amr', 'amc', 'aml', 'stc'];

// Attribute selector: the app's own groups and keys (attributes.js), plus aggregates.
const keysOf = (list) => list.map((a) => a.key);
const GROUP_KEYS = Object.fromEntries(ATTRIBUTE_GROUPS.map((g) => [g.key, keysOf(g.attrs)]));
export const ATTRIBUTE_CATEGORIES = [
  ...ATTRIBUTE_GROUPS.map((g) => ({ id: g.key, label: g.label, attrs: g.attrs })),
  { id: 'hidden', label: 'Hidden Attributes', attrs: HIDDEN_ATTRS },
  { id: 'personality', label: 'Personality', attrs: PERSONALITY_ATTRS },
];
export const ATTRIBUTE_AGGREGATES = [
  { id: 'g:technical', label: 'All Technical Attributes', keys: GROUP_KEYS.technical },
  { id: 'g:mental', label: 'All Mental Attributes', keys: GROUP_KEYS.mental },
  { id: 'g:physical', label: 'All Physical Attributes', keys: GROUP_KEYS.physical },
  { id: 'g:goalkeeping', label: 'All Goalkeeping Attributes', keys: GROUP_KEYS.goalkeeping },
  { id: 'g:hidden', label: 'All Hidden Attributes', keys: keysOf(HIDDEN_ATTRS) },
  { id: 'g:personality', label: 'All Personality Attributes', keys: keysOf(PERSONALITY_ATTRS) },
  { id: 'g:outfield', label: 'All Outfield Attributes', keys: [...GROUP_KEYS.technical, ...GROUP_KEYS.mental, ...GROUP_KEYS.physical] },
  { id: 'g:goalkeeper', label: 'All Goalkeeper Attributes', keys: [...GROUP_KEYS.goalkeeping, ...GROUP_KEYS.mental, ...GROUP_KEYS.physical] },
];
export const ATTR_LABEL = Object.fromEntries(ATTRIBUTE_CATEGORIES.flatMap((c) => c.attrs.map((a) => [a.key, a.label])));
/** An aggregate mixes directions when any of its attributes isn't "higher is better". */
export const mixedDirection = (keys) => keys.some((k) => attributeDirection(k) !== 'positive');

// ---- Index ---------------------------------------------------------------------------------

const isInt = Number.isInteger;
const val = (v) => (isInt(v) ? v : null);

let cached = { list: null, index: null };
/**
 * { dates: [ascending], at: Map(date → Map(key → record)) } from the career's
 * metrics; built once per metrics list (a new import gives a new list).
 */
export function indexMetrics(list) {
  if (cached.list === list && cached.index) return cached.index;
  const sorted = [...(list || [])].sort((a, b) => a.gameDate.localeCompare(b.gameDate));
  const at = new Map();
  for (const m of sorted) {
    const byKey = new Map();
    for (const r of m.players || []) if (r.key && !byKey.has(r.key)) byKey.set(r.key, r);
    at.set(m.gameDate, byKey);
  }
  const index = { dates: sorted.map((m) => m.gameDate), at };
  cached = { list, index };
  return index;
}

// ---- Period -------------------------------------------------------------------------------

/** 1 July of the in-game season that contains `iso`. */
export const seasonStart = (iso) => `${seasonOf(iso).id}-07-01`;

/**
 * From date for a shortcut, using `to` as the reference: the latest snapshot on
 * or before the target date; failing that the earliest snapshot after it (and
 * before `to`). Returns { from, target, exact } or { from: null } when there is
 * no earlier snapshot at all.
 */
export function periodFrom(dates, to, periodId) {
  const before = dates.filter((d) => d < to);
  if (!before.length) return { from: null, target: null, exact: false };
  const p = PERIODS.find((x) => x.id === periodId);
  const target = periodId === 'first' ? before[0]
    : periodId === 'season' ? seasonStart(to)
      : p?.months ? monthsBefore(to, p.months) : null;
  if (!target) return { from: null, target: null, exact: false };
  const onOrBefore = before.filter((d) => d <= target);
  if (onOrBefore.length) { const from = onOrBefore[onOrBefore.length - 1]; return { from, target, exact: from === target }; }
  return { from: before[0], target, exact: false };
}

// ---- One player -----------------------------------------------------------------------------

/**
 * Comparison of one player between `from` and `to` (stored dates, from < to).
 * Returns null when he has no record at `to`.
 * { key, end, endDate, base: { date, rec, full } | null, caStart, caEnd, caChange, pa, remaining, status }
 * status: 'improved' | 'unchanged' | 'declined' | 'insufficient'
 */
export function comparePlayer(index, key, from, to) {
  const end = index.at.get(to)?.get(key);
  if (!end) return null;
  let base = null;
  if (from && from < to) {
    const atFrom = index.at.get(from)?.get(key);
    if (atFrom) base = { date: from, rec: atFrom, full: true };
    else {
      for (const d of index.dates) {
        if (d <= from) continue;
        if (d >= to) break;
        const r = index.at.get(d).get(key);
        if (r) { base = { date: d, rec: r, full: false }; break; }
      }
    }
  }
  const caEnd = val(end.ca), caStart = base ? val(base.rec.ca) : null;
  const caChange = caEnd !== null && caStart !== null ? caEnd - caStart : null;
  const pa = val(end.pa);
  const remaining = pa !== null && caEnd !== null ? pa - caEnd : null;
  const status = caChange === null ? 'insufficient' : caChange > 0 ? 'improved' : caChange < 0 ? 'declined' : 'unchanged';
  return { key, end, endDate: to, base, caStart, caEnd, caChange, pa, remaining, status };
}

/** Attribute (or personality value) change: only when both values are recorded. */
export function attrChange(cmp, key) {
  const end = val(cmp.end.attrs?.[key]);
  const start = cmp.base ? val(cmp.base.rec.attrs?.[key]) : null;
  return { start, end, change: start !== null && end !== null ? end - start : null };
}

/** Group of attributes: only attributes recorded at both dates count. */
export function groupChange(cmp, keys) {
  const parts = keys.map((k) => ({ key: k, ...attrChange(cmp, k) }));
  const comparable = parts.filter((x) => x.change !== null);
  if (!comparable.length) return { parts, n: 0, gained: null, lost: null, net: null, avg: null };
  const gained = comparable.reduce((s, x) => s + (x.change > 0 ? x.change : 0), 0);
  const lost = comparable.reduce((s, x) => s + (x.change < 0 ? x.change : 0), 0);
  const net = gained + lost;
  return { parts, n: comparable.length, gained, lost, net, avg: net / comparable.length };
}

/** Familiarity change at a position (recorded values only). */
export function famChange(cmp, code) {
  const end = val(cmp.end.pos?.[code]);
  const start = cmp.base ? val(cmp.base.rec.pos?.[code]) : null;
  return { start, end, change: start !== null && end !== null ? end - start : null };
}

/** Milestones of a familiarity change (Positions tab). */
export function famMilestones({ start, end }) {
  if (start === null || end === null) return [];
  const out = [];
  if (start < 15 && end >= 15 && end < 16) out.push('Reached 15');
  if (start < 16 && end >= 16 && end < 20) out.push('Reached 16');
  if (start < 20 && end === 20) out.push('Natural');
  if (start === 20 && end < 20) out.push('Lost natural');
  if (start >= 16 && end < 16) out.push('Below 16');
  return out;
}

/** A metrics record shaped like a player for the shared role score (same blocks, same values). */
const asPlayer = (rec) => ({ attributes: rec.attrs || {}, personality: rec.attrs || {} });

/** Role score at both dates with the same role, from each date's own values; change from unrounded scores. */
export function roleChange(cmp, role) {
  const end = roleScore(role, asPlayer(cmp.end)).value;
  const start = cmp.base ? roleScore(role, asPlayer(cmp.base.rec)).value : null;
  return { start, end, change: start !== null && end !== null ? end - start : null };
}

// ---- Alerts ----------------------------------------------------------------------------------

/** His latest record at least `months` before `to` (none → null). */
function recordMonthsBefore(index, key, to, months) {
  const cutoff = monthsBefore(to, months);
  let found = null;
  for (const d of index.dates) {
    if (d > cutoff) break;
    const r = index.at.get(d).get(key);
    if (r) found = { date: d, rec: r };
  }
  return found;
}

/**
 * Alerts for one player (any number). Each:
 * { category, basis: 'period' | 'six' | 'current', metric, start, end, change, from, to, text }
 * Six-month alerts need a record of his at least six months before `to`.
 */
export function alertsFor(index, cmp, cfg = ALERTS) {
  const out = [];
  const to = cmp.endDate;
  const age = val(cmp.end.age);
  const push = (a) => out.push({ ...a, to: a.to ?? to });

  // Six-month alerts (fixed observation window).
  const six = recordMonthsBefore(index, cmp.key, to, cfg.stagnating.months);
  if (six && cmp.caEnd !== null && val(six.rec.ca) !== null) {
    const startCa = val(six.rec.ca), change = cmp.caEnd - startCa;
    if (age !== null && age <= cfg.stagnating.maxAge && cmp.remaining !== null && cmp.remaining >= cfg.stagnating.minRemaining && change <= 0) {
      push({ category: 'stagnating', basis: 'six', metric: 'CA', start: startCa, end: cmp.caEnd, change, from: six.date,
        text: `CA ${change === 0 ? 'unchanged' : `down ${-change}`} over at least six months. ${cmp.remaining} points of potential remaining.` });
    }
  }
  const sixB = cfg.breakthrough.months === cfg.stagnating.months ? six : recordMonthsBefore(index, cmp.key, to, cfg.breakthrough.months);
  if (sixB && cmp.caEnd !== null && val(sixB.rec.ca) !== null) {
    const change = cmp.caEnd - val(sixB.rec.ca);
    if (change >= cfg.breakthrough.minGain) {
      push({ category: 'breakthrough', basis: 'six', metric: 'CA', start: val(sixB.rec.ca), end: cmp.caEnd, change, from: sixB.date,
        text: `CA up ${change} over at least six months.` });
    }
  }
  // Selected period.
  if (cmp.caChange !== null && cmp.caChange < 0) {
    push({ category: 'regressing', basis: 'period', metric: 'CA', start: cmp.caStart, end: cmp.caEnd, change: cmp.caChange, from: cmp.base.date,
      text: `CA down ${-cmp.caChange} over the comparison period.` });
  }
  if (cmp.remaining !== null && cmp.remaining >= cfg.approaching.minRemaining && cmp.remaining <= cfg.approaching.maxRemaining) {
    push({ category: 'approaching', basis: 'current', metric: 'PA − CA', start: null, end: cmp.remaining, change: null, from: null,
      text: cmp.remaining === 0 ? `CA ${cmp.caEnd} has reached PA ${cmp.pa}.` : `CA ${cmp.caEnd} is within ${cmp.remaining} point${cmp.remaining === 1 ? '' : 's'} of PA ${cmp.pa}.` });
  }
  if (cmp.base) {
    for (const k of cfg.personality.keys) {
      const c = attrChange(cmp, k);
      if (c.change !== null && c.change < 0) {
        push({ category: 'personality', basis: 'period', metric: ATTR_LABEL[k] || k, start: c.start, end: c.end, change: c.change, from: cmp.base.date,
          text: `${ATTR_LABEL[k] || k} down ${-c.change} (${c.start} → ${c.end}).` });
      }
    }
    for (const code of PITCH_FAM_CODES) {
      const f = famChange(cmp, code);
      if (f.change === null) continue;
      const lvl = cfg.positionAcquired.level;
      if (f.start < lvl && f.end >= lvl) push({ category: 'positionAcquired', basis: 'period', metric: code, start: f.start, end: f.end, change: f.change, from: cmp.base.date, text: `Familiarity ${f.start} → ${f.end} at {pos}.` });
      if (f.start < cfg.naturalAcquired.level && f.end === cfg.naturalAcquired.level) push({ category: 'naturalAcquired', basis: 'period', metric: code, start: f.start, end: f.end, change: f.change, from: cmp.base.date, text: `Now natural at {pos} (${f.start} → 20).` });
      if (f.start >= cfg.positionLost.level && f.end < cfg.positionLost.level) push({ category: 'positionLost', basis: 'period', metric: code, start: f.start, end: f.end, change: f.change, from: cmp.base.date, text: `Familiarity ${f.start} → ${f.end} at {pos}.` });
    }
  }
  return out;
}

// ---- Sorting --------------------------------------------------------------------------------

/**
 * Sort items by a value (numbers numerically, text by collation), missing values
 * last in either direction, ties by `tie` (a stable name order).
 */
export function sortBy(items, value, dir, tie) {
  const d = dir === 'asc' ? 1 : -1;
  const collator = new Intl.Collator('en-GB', { sensitivity: 'base', numeric: true });
  return items.map((it) => ({ it, v: value(it) })).sort((a, b) => {
    const an = a.v === null || a.v === undefined, bn = b.v === null || b.v === undefined;
    if (an !== bn) return an ? 1 : -1;
    if (!an) {
      const c = typeof a.v === 'number' && typeof b.v === 'number' ? a.v - b.v : collator.compare(String(a.v), String(b.v));
      if (c) return c * d;
    }
    return tie(a.it, b.it);
  }).map((x) => x.it);
}
