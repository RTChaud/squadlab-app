// Manager's Dashboard — calculations only (no DOM). Everything is computed
// locally from the career's per-snapshot metrics (players.js buildMetrics: key,
// ca, pa, age, squad, name per snapshot), the selected snapshot, the lineups
// and the lineup history (lineupHistory.js).
//
// Rules shared by every widget:
// - Snapshots are ordered by in-game date, never import order; a widget only
//   looks at snapshots on or before the selected date (nothing from its future).
// - Players are matched by their persistent key ("<careerId>:<id>").
// - Missing or invalid values are left out of averages, never counted as 0.
// - Squad membership is the squad recorded in each snapshot (never inferred).

import { SLOT_IDS } from './lineups.js';

/** Alert thresholds, in one place so they are easy to tune. */
export const ALERT_THRESHOLDS = {
  depthGapCA: 20,        // First XI CA − Backup XI CA at a position
  ageingOutfield: 30,    // First XI outfield players this age or older
  ageingGoalkeeper: 33,  // First XI goalkeeper this age or older
  emergingMaxAge: 21,    // Reserves / Youth players this age or younger…
  emergingMinCA: 140,    // …with at least this CA
  declineCA: 3,          // CA lost over declineMonths
  declineMonths: 6,
  shortlistGainCA: 3,    // CA gained by a shortlisted player (not at the club) since the previous snapshot
};

/** A lineup's average at a date is shown only when at least this share of its players have a value then. */
export const DEV_MIN_COVERAGE = 0.5;

export const SQUAD_POPULATIONS = [
  { id: 'first', label: 'First Team', squads: ['first'] },
  { id: 'reserve', label: 'Reserves', squads: ['reserve'] },
  { id: 'youth', label: 'Youth', squads: ['youth'] },
  { id: 'club', label: 'Entire Club', squads: ['first', 'reserve', 'youth'] },
];
export const DEV_LINEUPS = ['first-xi', 'backup-xi', 'future-xi'];

// ---- Values ----------------------------------------------------------------------------------

export const validCA = (v) => (Number.isInteger(v) && v >= 0 && v <= 200 ? v : null);
/** FM stores unresolved potential as a negative range code: that is not a PA. */
export const validPA = (v) => (Number.isInteger(v) && v > 0 && v <= 200 ? v : null);
export const validAge = (v) => (Number.isInteger(v) && v >= 0 && v < 100 ? v : null);
export const METRIC_VALUE = { ca: (r) => validCA(r.ca), pa: (r) => validPA(r.pa), age: (r) => validAge(r.age) };

/** Mean of the valid values (full precision) and how many there were; null when none. */
export function meanOf(rows, value) {
  let sum = 0, n = 0;
  for (const r of rows) { const v = value(r); if (v !== null) { sum += v; n += 1; } }
  return n ? { value: sum / n, n } : { value: null, n: 0 };
}

// ---- Dates -----------------------------------------------------------------------------------

/** 'YYYY-MM-DD' moved by whole months (day clamped to the month's length). */
export function addMonths(date, months) {
  const [y, m, d] = date.split('-').map(Number);
  const total = y * 12 + (m - 1) + months;
  const ny = Math.floor(total / 12), nm = total - ny * 12;
  const last = new Date(Date.UTC(ny, nm + 1, 0)).getUTCDate();
  return `${String(ny).padStart(4, '0')}-${String(nm + 1).padStart(2, '0')}-${String(Math.min(d, last)).padStart(2, '0')}`;
}

// ---- History index -----------------------------------------------------------------------------

const indexes = new WeakMap();

/**
 * Chronological index over a career's metrics, built once per metrics list (the
 * store replaces the list whenever snapshots are added, replaced or removed, so
 * the index and its memo are dropped with it).
 */
export function historyIndex(metrics) {
  let idx = indexes.get(metrics);
  if (idx) return idx;
  const sorted = [...metrics].sort((a, b) => a.gameDate.localeCompare(b.gameDate));
  const dates = sorted.map((m) => m.gameDate);
  const byDate = new Map(sorted.map((m) => [m.gameDate, m]));
  const keyMaps = new Map();
  idx = {
    dates,
    has: (d) => byDate.has(d),
    /** key → metrics row for one date (built on first use). */
    rows(date) {
      let map = keyMaps.get(date);
      if (!map) {
        map = new Map();
        for (const p of byDate.get(date)?.players || []) if (p.key && !map.has(p.key)) map.set(p.key, p);
        keyMaps.set(date, map);
      }
      return map;
    },
    /** Latest snapshot date on or before `target` (or null). */
    atOrBefore(target) {
      let lo = 0, hi = dates.length - 1, best = null;
      while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        if (dates[mid] <= target) { best = dates[mid]; lo = mid + 1; } else hi = mid - 1;
      }
      return best;
    },
    /** The snapshot just before `date` (or null). */
    previous(date) { const i = dates.indexOf(date); return i > 0 ? dates[i - 1] : null; },
    memo: new Map(),
  };
  indexes.set(metrics, idx);
  return idx;
}

function memo(idx, key, fn) {
  if (idx.memo.has(key)) return idx.memo.get(key);
  const v = fn();
  if (idx.memo.size > 400) idx.memo.clear();
  idx.memo.set(key, v);
  return v;
}

// ---- Populations -------------------------------------------------------------------------------

/** Rows of the players recorded in the given squads at a date (each player once). */
export function squadRows(idx, date, squads) {
  const set = new Set(squads);
  const out = [];
  for (const r of idx.rows(date).values()) if (set.has(r.squad)) out.push(r);
  return out;
}

/** Distinct player keys of a lineup's slots (empty slots ignored; a player in two slots counts once). */
export function lineupKeys(slots) {
  return [...new Set(SLOT_IDS.map((s) => slots?.[s]).filter((k) => typeof k === 'string' && k))];
}

/** Rows (at a date) of the given keys that are in that snapshot. */
export function rowsFor(idx, date, keys) {
  const rows = idx.rows(date);
  return keys.map((k) => rows.get(k)).filter(Boolean);
}

/**
 * How a lineup is read at two dates: 'historical' (the membership recorded for
 * each date) when both dates have a record for it, otherwise 'current' (today's
 * membership, with the players' values at each date). Never mixed.
 */
export function lineupMode(history, lineupId, dates) {
  return dates.filter(Boolean).every((d) => history[d]?.[lineupId]) ? 'historical' : 'current';
}

export const lineupSlotsAt = (history, current, lineupId, date, mode) =>
  (mode === 'historical' ? history[date]?.[lineupId] : current[lineupId]) || null;

function stats(rows) {
  return { size: rows.length, age: meanOf(rows, METRIC_VALUE.age).value, ca: meanOf(rows, METRIC_VALUE.ca).value, pa: meanOf(rows, METRIC_VALUE.pa).value };
}

/**
 * Squad Overview for one population at `date`, against the previous snapshot.
 * pop: a SQUAD_POPULATIONS id, or a lineup id. current: { lineupId: slots }.
 * → { cur: {size, age, ca, pa}, prev: same | null, prevDate, mode: 'squad' | 'historical' | 'current' }
 */
export function overview(idx, { date, pop, history, current }) {
  const prevDate = idx.previous(date);
  const squad = SQUAD_POPULATIONS.find((p) => p.id === pop);
  if (squad) {
    return { cur: stats(squadRows(idx, date, squad.squads)), prev: prevDate ? stats(squadRows(idx, prevDate, squad.squads)) : null, prevDate, mode: 'squad' };
  }
  const mode = lineupMode(history, pop, [date, prevDate]);
  const at = (d) => stats(rowsFor(idx, d, lineupKeys(lineupSlotsAt(history, current, pop, d, mode))));
  return { cur: at(date), prev: prevDate ? at(prevDate) : null, prevDate, mode };
}

// ---- Squad Development ---------------------------------------------------------------------------

export const RANGES = { '6m': 6, '1y': 12, '3y': 36, all: null };

/**
 * One series per lineup: the lineup's average metric at each snapshot in the
 * range ending at `endDate`. Points without enough players with a value are
 * null (a gap, not a guess). Each point: { date, value, n, of }.
 */
export function developmentSeries(idx, { endDate, range, metric, mode, history, current, ids, token }) {
  return memo(idx, `dev|${endDate}|${range}|${metric}|${mode}|${ids.join(',')}|${token}`, () => {
    const months = RANGES[range];
    const start = months === null ? null : addMonths(endDate, -months);
    const dates = idx.dates.filter((d) => d <= endDate && (start === null || d >= start));
    const value = METRIC_VALUE[metric];
    return ids.map((id) => {
      const nowKeys = lineupKeys(current[id]);
      const points = dates.map((date) => {
        const keys = mode === 'historical' ? (history[date]?.[id] ? lineupKeys(history[date][id]) : null) : nowKeys;
        if (!keys || !keys.length) return { date, value: null, n: 0, of: keys ? keys.length : 0 };
        const m = meanOf(rowsFor(idx, date, keys), value);
        const enough = m.n >= Math.max(1, Math.ceil(keys.length * DEV_MIN_COVERAGE));
        return { date, value: enough ? m.value : null, n: m.n, of: keys.length };
      });
      const valid = points.filter((p) => p.value !== null);
      const last = valid[valid.length - 1] || null;
      const first = valid[0] || null;
      return { id, points, last, change: valid.length >= 2 ? last.value - first.value : null };
    });
  });
}

/** Dates (on or before `endDate`) with recorded lineups. */
export const historicalDates = (idx, history, endDate) => idx.dates.filter((d) => d <= endDate && history[d]);

// ---- Squad Alerts ------------------------------------------------------------------------------

const SEVERITY_RANK = { red: 0, orange: 1, green: 2, blue: 3 };
const s = (n, one, many) => (n === 1 ? one : many);

/**
 * Alerts at `date` (lineups recorded for that date, else today's lineups).
 * → { setup: bool, lineupMode, alerts: [{ id, severity, count, text, items, lineup? }] }
 * Items carry everything the detail view shows; no alert comes from missing data.
 */
export function squadAlerts(idx, { date, history, current, shortlistKeys, T = ALERT_THRESHOLDS }) {
  const rows = idx.rows(date);
  const recorded = history[date];
  const lineupMode = recorded && (recorded['first-xi'] || recorded['backup-xi'] || recorded['future-xi']) ? 'historical' : 'current';
  const src = lineupMode === 'historical' ? recorded : current;
  const slots = (id) => src[id] || {};
  const first = slots('first-xi'), backup = slots('backup-xi'), future = slots('future-xi');
  const configured = [first, backup, future].some((l) => SLOT_IDS.some((id) => l[id]));
  const alerts = [];
  const add = (a) => { if (a.count > 0) alerts.push(a); };
  const p = (k) => (k ? rows.get(k) || null : null);
  const ca = (r) => (r ? validCA(r.ca) : null);

  if (configured) {
    const missingStarter = SLOT_IDS.filter((id) => !first[id]).map((id) => ({ slot: id }));
    add({ id: 'missing-starter', severity: 'red', count: missingStarter.length, items: missingStarter, lineup: 'first-xi',
      text: `${missingStarter.length} ${s(missingStarter.length, 'position', 'positions')} missing a starter` });

    const missingBackup = SLOT_IDS.filter((id) => !backup[id] || backup[id] === first[id])
      .map((id) => ({ slot: id, same: !!backup[id], player: backup[id] ? p(backup[id]) : null }));
    add({ id: 'missing-backup', severity: 'red', count: missingBackup.length, items: missingBackup, lineup: 'backup-xi',
      text: `${missingBackup.length} ${s(missingBackup.length, 'position', 'positions')} without a dedicated backup` });

    const gaps = [], overtaken = [], ready = [];
    for (const id of SLOT_IDS) {
      const f = first[id], b = backup[id], fu = future[id];
      const fr = p(f), br = p(b), fur = p(fu);
      if (f && b && f !== b && ca(fr) !== null && ca(br) !== null) {
        const diff = ca(fr) - ca(br);
        if (diff >= T.depthGapCA) gaps.push({ slot: id, a: fr, b: br, diff });
        if (ca(br) > ca(fr)) overtaken.push({ slot: id, a: fr, b: br, diff: ca(br) - ca(fr) });
      }
      if (fu && b && fu !== b && ca(fur) !== null && ca(br) !== null && ca(fur) >= ca(br)) ready.push({ slot: id, a: fur, b: br, diff: ca(fur) - ca(br) });
    }
    gaps.sort((x, y) => y.diff - x.diff);
    overtaken.sort((x, y) => y.diff - x.diff);
    ready.sort((x, y) => y.diff - x.diff);
    add({ id: 'depth-gap', severity: 'orange', count: gaps.length, items: gaps,
      text: `${gaps.length} ${s(gaps.length, 'position', 'positions')} with a significant depth gap` });
    add({ id: 'backup-overtaking', severity: 'green', count: overtaken.length, items: overtaken,
      text: `${overtaken.length} ${s(overtaken.length, 'backup has', 'backups have')} overtaken ${s(overtaken.length, 'his starter', 'their starters')}` });

    const ageing = [];
    const seen = new Set();
    for (const id of SLOT_IDS) {
      const r = p(first[id]);
      if (!r || seen.has(r.key)) continue;
      const age = validAge(r.age);
      if (age !== null && age >= (id === 'GK' ? T.ageingGoalkeeper : T.ageingOutfield)) { seen.add(r.key); ageing.push({ slot: id, a: r, age }); }
    }
    ageing.sort((x, y) => y.age - x.age);
    add({ id: 'ageing', severity: 'orange', count: ageing.length, items: ageing,
      text: `${ageing.length} ${s(ageing.length, 'starter', 'starters')} in the later stages of ${s(ageing.length, 'his career', 'their careers')}` });

    add({ id: 'future-ready', severity: 'green', count: ready.length, items: ready,
      text: `${ready.length} ${s(ready.length, 'prospect has', 'prospects have')} reached backup level` });
  }

  const emerging = squadRows(idx, date, ['reserve', 'youth'])
    .filter((r) => validAge(r.age) !== null && r.age <= T.emergingMaxAge && ca(r) !== null && ca(r) >= T.emergingMinCA)
    .sort((x, y) => y.ca - x.ca || x.age - y.age)
    .map((r) => ({ a: r }));
  add({ id: 'emerging', severity: 'green', count: emerging.length, items: emerging,
    text: `${emerging.length} young ${s(emerging.length, 'player', 'players')} ready for first-team consideration` });

  const ref = idx.atOrBefore(addMonths(date, -T.declineMonths));
  if (ref && ref < date) {
    const then = idx.rows(ref);
    const decline = squadRows(idx, date, ['first', 'reserve', 'youth'])
      .map((r) => { const o = then.get(r.key); return o && ca(r) !== null && ca(o) !== null ? { a: r, diff: ca(r) - ca(o), from: ca(o) } : null; })
      .filter((x) => x && x.diff <= -T.declineCA)
      .sort((x, y) => x.diff - y.diff);
    add({ id: 'decline', severity: 'orange', count: decline.length, items: decline, ref,
      text: `${decline.length} ${s(decline.length, 'player', 'players')} showing significant decline` });
  }

  const prev = idx.previous(date);
  if (prev && shortlistKeys?.length) {
    const then = idx.rows(prev);
    const gains = [...new Set(shortlistKeys)]
      // Players already at the club (own, including those out on loan) aren't scouting targets.
      .map((k) => { const r = rows.get(k), o = then.get(k); return r && !r.own && o && ca(r) !== null && ca(o) !== null ? { a: r, diff: ca(r) - ca(o), from: ca(o) } : null; })
      .filter((x) => x && x.diff >= T.shortlistGainCA)
      .sort((x, y) => y.diff - x.diff || y.a.ca - x.a.ca);
    add({ id: 'shortlist-gain', severity: 'blue', count: gains.length, items: gains, ref: prev,
      text: `${gains.length} shortlisted ${s(gains.length, 'player has', 'players have')} improved significantly` });
  }

  const order = ['missing-starter', 'missing-backup', 'depth-gap', 'ageing', 'decline', 'backup-overtaking', 'emerging', 'future-ready', 'shortlist-gain'];
  alerts.sort((a, b) => SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity] || order.indexOf(a.id) - order.indexOf(b.id));
  return { setup: !configured, lineupMode, alerts };
}

/** A short fingerprint of a key list (for memo keys). */
export function hashKeys(keys) {
  let h = 0;
  for (const k of keys) for (let i = 0; i < k.length; i += 1) h = (h * 31 + k.charCodeAt(i)) | 0;
  return `${keys.length}:${h}`;
}

// ---- Top Movers --------------------------------------------------------------------------------

export const MOVER_PERIODS = [
  { id: 'last', label: 'Last Snapshot' }, { id: '3m', label: '3 Months', months: 3 },
  { id: '6m', label: '6 Months', months: 6 }, { id: '1y', label: '1 Year', months: 12 }, { id: 'all', label: 'All Time' },
];

/**
 * CA change of a population between the selected snapshot and an earlier one.
 * pop: a SQUAD_POPULATIONS id, 'loan' (out on loan) or 'shortlists' (shortlistKeys at the end date).
 * → { ref: date | null (null for All Time), rows: [{ a, from, diff, since }] } sorted for `dir`; null when there
 *   is no earlier snapshot to compare with.
 */
export function topMovers(idx, { date, period, pop, dir, shortlistKeys }) {
  const all = memo(idx, `mov|${date}|${period}|${pop}|${pop === 'shortlists' ? hashKeys(shortlistKeys || []) : ''}`, () => {
    const squad = SQUAD_POPULATIONS.find((p) => p.id === pop) || (pop === 'loan' ? { squads: ['loan'] } : null);
    const endRows = squad ? squadRows(idx, date, squad.squads) : rowsFor(idx, date, [...new Set(shortlistKeys || [])]);
    const live = endRows.filter((r) => validCA(r.ca) !== null);
    let ref = null;
    const found = new Map(); // key → { from, since }
    if (period === 'all') {
      const earlier = idx.dates.filter((d) => d < date);
      if (!earlier.length) return null;
      const want = new Set(live.map((r) => r.key));
      for (const d of earlier) {
        if (!want.size) break;
        const rows = idx.rows(d);
        for (const k of [...want]) {
          const o = rows.get(k);
          if (o && validCA(o.ca) !== null) { found.set(k, { from: o.ca, since: d }); want.delete(k); }
        }
      }
    } else {
      const def = MOVER_PERIODS.find((p) => p.id === period);
      ref = def.months ? idx.atOrBefore(addMonths(date, -def.months)) : idx.previous(date);
      if (!ref || ref >= date) return null;
      const rows = idx.rows(ref);
      for (const r of live) { const o = rows.get(r.key); if (o && validCA(o.ca) !== null) found.set(r.key, { from: o.ca, since: ref }); }
    }
    const out = [];
    for (const r of live) {
      const f = found.get(r.key);
      if (f && r.ca !== f.from) out.push({ a: r, from: f.from, since: f.since, diff: r.ca - f.from });
    }
    return { ref, rows: out };
  });
  if (!all) return null;
  const rows = all.rows.filter((x) => (dir === 'down' ? x.diff < 0 : x.diff > 0))
    .sort((x, y) => (dir === 'down' ? x.diff - y.diff : y.diff - x.diff) || y.a.ca - x.a.ca || String(x.a.name).localeCompare(String(y.a.name)));
  return { ref: all.ref, rows };
}

// ---- Wonderkids ----------------------------------------------------------------------------------

export const WONDER_AGES = [{ id: 18, label: 'U18' }, { id: 19, label: 'U19' }, { id: 21, label: 'U21' }, { id: 23, label: 'U23' }];
export const WONDER_SORTS = [{ id: 'pa', label: 'Highest PA' }, { id: 'remaining', label: 'Potential Remaining' }, { id: 'ca', label: 'Highest CA' }];

/**
 * Club players (First Team, Reserves, Youth) aged `maxAge` or younger (inclusive)
 * with a valid CA and PA. remaining = PA − CA, never below 0.
 */
export function wonderkids(idx, { date, maxAge, sort }) {
  const rows = squadRows(idx, date, ['first', 'reserve', 'youth'])
    .filter((r) => validAge(r.age) !== null && r.age <= maxAge && validCA(r.ca) !== null && validPA(r.pa) !== null)
    .map((r) => ({ a: r, ca: r.ca, pa: r.pa, remaining: Math.max(0, r.pa - r.ca) }));
  const by = {
    pa: (x, y) => y.pa - x.pa || y.ca - x.ca,
    remaining: (x, y) => y.remaining - x.remaining || y.pa - x.pa,
    ca: (x, y) => y.ca - x.ca || y.pa - x.pa,
  }[sort] || ((x, y) => y.pa - x.pa || y.ca - x.ca);
  return rows.sort((x, y) => by(x, y) || String(x.a.name).localeCompare(String(y.a.name)));
}

/** Progress bar widths (percent of the 0–200 scale): CA, then the potential still to come. */
export function potentialBar(ca, pa) {
  const c = Math.max(0, Math.min(200, ca));
  const p = Math.max(c, Math.min(200, pa));
  return { ca: (c / 200) * 100, remaining: ((p - c) / 200) * 100 };
}
