// Recruitment engine — shared by every Recruitment tab and its exports.
//
// Candidates: players of the selected imported shortlists (latest snapshot),
// once each by persistent player id, without the managed club's own players.
// Benchmarks: the First XI, Backup XI and Future XI holder of each of the 11
// Lineups slots, scored with that slot's saved In Possession and Out of
// Possession roles (or a temporary override). Candidate and incumbent are
// always scored with the same position and the same roles, by the shared
// roleScore (no multipliers, no estimates, phases never combined).
//
// Differences are candidate − incumbent on unrounded values. Anything missing
// on either side gives null (unavailable): never zero, never a match.
// Pure: no DOM, no store.

import { SLOTS, SLOT_BY_ID } from './lineups.js';
import { rolesFor, roleScore, familiarityAt, resolveSavedRole } from './roles.js';
import { clausesOf, clauseValue, addMonths, CLAUSE_TYPES } from './contract.js';
import { intOrNull } from './attributes.js';

export const BENCHES = [
  { id: 'first', lineupId: 'first-xi', label: 'First XI', short: 'First', tier: 1 },
  { id: 'backup', lineupId: 'backup-xi', label: 'Backup XI', short: 'Backup', tier: 2 },
  { id: 'future', lineupId: 'future-xi', label: 'Future XI', short: 'Future', tier: 3 },
];
export const BENCH_BY_ID = Object.fromEntries(BENCHES.map((b) => [b.id, b]));
export const REC_SLOTS = SLOTS.map((s) => s.id);

// ---- Settings: recruitment filters and opportunity thresholds --------------------------------

export const DEFAULT_MIN_FAM = 16;
export const QUICK_FILTERS = [
  { id: 'both', label: 'Better in both phases' },
  { id: 'ip', label: 'Better in possession' },
  { id: 'oop', label: 'Better out of possession' },
  { id: 'equal', label: 'At least equal in both phases' },
  { id: 'ca', label: 'Higher CA' },
  { id: 'pa', label: 'Higher PA' },
  { id: 'paFuture', label: 'Higher PA than Future XI' },
  { id: 'younger', label: 'Younger than incumbent' },
  { id: 'salary', label: 'Lower monthly salary' },
  { id: 'expiring', label: 'Expiring contract' },
  { id: 'clause', label: 'Release clause available' },
];
const QUICK_IDS = new Set(QUICK_FILTERS.map((q) => q.id));
// Benchmark-relative quick filters (ignored where the benchmark slot is vacant).
const RELATIVE_QUICK = new Set(['both', 'ip', 'oop', 'equal', 'ca', 'pa', 'younger', 'salary']);

export const emptyRecFilters = () => ({
  minFam: DEFAULT_MIN_FAM,
  remMin: null, remMax: null,
  minIp: null, minOop: null,
  minIpDiff: null, minOopDiff: null, minCaDiff: null, minPaDiff: null,
  quick: [],
});

const num = (v, lo, hi) => (typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi ? v : null);
const int = (v, lo, hi) => (Number.isInteger(v) && v >= lo && v <= hi ? v : null);

export function sanitizeRecFilters(raw) {
  const r = raw && typeof raw === 'object' ? raw : {};
  return {
    minFam: int(r.minFam, 1, 20) ?? DEFAULT_MIN_FAM,
    remMin: int(r.remMin, -200, 200), remMax: int(r.remMax, -200, 200),
    minIp: num(r.minIp, 0, 20), minOop: num(r.minOop, 0, 20),
    minIpDiff: num(r.minIpDiff, -20, 20), minOopDiff: num(r.minOopDiff, -20, 20),
    minCaDiff: int(r.minCaDiff, -200, 200), minPaDiff: int(r.minPaDiff, -200, 200),
    quick: [...new Set(Array.isArray(r.quick) ? r.quick.filter((q) => QUICK_IDS.has(q)) : [])],
  };
}

/** Active recruitment filters (minimum familiarity counts when not 16; each quick filter counts). */
export function recFilterCount(rf) {
  return [rf.minFam !== DEFAULT_MIN_FAM, rf.remMin !== null || rf.remMax !== null, rf.minIp !== null, rf.minOop !== null,
    rf.minIpDiff !== null, rf.minOopDiff !== null, rf.minCaDiff !== null, rf.minPaDiff !== null].filter(Boolean).length + rf.quick.length;
}

export const DEFAULT_THRESHOLDS = {
  futureMaxAge: 21,
  prospectMaxAge: 18, prospectMinPa: 170, prospectMinRem: 30,
  contractMonths: 12,
  affordableMax: 20_000_000,
};
export function sanitizeThresholds(raw) {
  const r = raw && typeof raw === 'object' ? raw : {};
  const d = DEFAULT_THRESHOLDS;
  return {
    futureMaxAge: int(r.futureMaxAge, 14, 50) ?? d.futureMaxAge,
    prospectMaxAge: int(r.prospectMaxAge, 14, 50) ?? d.prospectMaxAge,
    prospectMinPa: int(r.prospectMinPa, 1, 200) ?? d.prospectMinPa,
    prospectMinRem: int(r.prospectMinRem, 0, 200) ?? d.prospectMinRem,
    contractMonths: int(r.contractMonths, 1, 60) ?? d.contractMonths,
    affordableMax: num(r.affordableMax, 0, 1e13) ?? d.affordableMax,
  };
}

export const OPP_CATEGORIES = [
  { id: 'first', label: 'First XI upgrades', short: 'First XI' },
  { id: 'backup', label: 'Backup XI upgrades', short: 'Backup XI' },
  { id: 'future', label: 'Future XI upgrades', short: 'Future XI' },
  { id: 'both', label: 'Immediate and long-term upgrades', short: 'Now + later' },
  { id: 'prospect', label: 'High-potential prospects', short: 'Prospect' },
  { id: 'contract', label: 'Contract opportunities', short: 'Contract' },
  { id: 'affordable', label: 'Affordable upgrades', short: 'Affordable' },
  { id: 'vacant', label: 'Vacant positions', short: 'Vacant' },
];
export const OPP_BY_ID = Object.fromEntries(OPP_CATEGORIES.map((c) => [c.id, c]));

// ---- Player values ---------------------------------------------------------------------------

export const salaryOf = (row) => row?.ct?.contract?.monthly ?? null;
export const valueOf = (row) => row?.ct?.transfer?.valueAmount ?? null;
export const remainingOf = (row) => (row && row.ca !== null && row.pa !== null ? row.pa - row.ca : null);
export const versatilityOf = (row) => intOrNull(row?.p?.attributes?.versatility);
export const contractEndOf = (row) => row?.ct?.contract?.end ?? null;
/** Every decoded release clause with a known fee (any type). */
export const knownClauses = (row) => CLAUSE_TYPES.flatMap((t) => clausesOf(row.p, t.id).filter((cl) => clauseValue(cl) !== null).map((cl) => ({ type: t, clause: cl })));

/** Contract ends within `months` of the row's snapshot date (known dates only, both ends inclusive). */
export function expiresWithin(row, months) {
  const from = row.ctDate, end = contractEndOf(row);
  return !!from && !!end && end >= from && end <= addMonths(from, months);
}

/** Goalkeeper by trade: a natural GK, or (without natural positions) GK familiarity ≥ 16. */
export function isGoalkeeper(row) {
  if (row.naturalCodes?.size) return row.naturalCodes.has('gk');
  const v = familiarityAt(row.p, 'gk');
  return v !== null && v >= DEFAULT_MIN_FAM;
}

const diff = (a, b) => (a === null || a === undefined || b === null || b === undefined ? null : a - b);

// ---- Engine ----------------------------------------------------------------------------------

/**
 * Role scores cached per role and player key. Create one per snapshot (the
 * player records behind the keys change with the snapshot).
 */
export function createScorer() {
  const cache = new Map();
  return {
    score(role, row) {
      if (!role || !row) return null;
      const k = `${role.id}|${row.key}`;
      if (!cache.has(k)) cache.set(k, roleScore(role, row.p).value);
      return cache.get(k);
    },
    get size() { return cache.size; },
  };
}

/**
 * The roles of a slot: the saved Lineups roles, or a temporary override
 * ({ in_possession, out_of_possession } role ids; undefined = saved).
 */
export function slotRoles(cat, slot, saved, override = {}) {
  const fam = SLOT_BY_ID[slot].fam;
  const pick = (phase) => {
    if (!cat || cat.error) return null;
    const o = override?.[phase];
    if (o !== undefined) return o === null ? null : rolesFor(cat, fam, phase).find((r) => r.id === o) || null;
    return resolveSavedRole(cat, fam, phase, saved?.[slot]?.[phase]).role || null;
  };
  return { ip: pick('in_possession'), oop: pick('out_of_possession') };
}

/** Holder rows of one slot: { first, backup, future } → row | null (vacant or unresolvable). */
export function slotHolders(slot, lineups, rowOfKey) {
  const out = {};
  for (const b of BENCHES) {
    const l = lineups.find((x) => x.id === b.lineupId);
    const key = l?.slots?.[slot] || null;
    out[b.id] = key ? { key, row: rowOfKey(key) || null } : null;
  }
  return out;
}

/**
 * One slot's context: position, roles, holders and the holders' scores.
 * `holder(benchId)` → { row, ip, oop } | null (vacant).
 */
export function slotContext({ slot, cat, savedRoles, override, lineups, rowOfKey, scorer }) {
  const fam = SLOT_BY_ID[slot].fam;
  const roles = slotRoles(cat, slot, savedRoles, override);
  const holders = slotHolders(slot, lineups, rowOfKey);
  const scored = {};
  for (const b of BENCHES) {
    const hd = holders[b.id];
    const row = hd?.row || null;
    scored[b.id] = hd ? { key: hd.key, row, ip: row ? scorer.score(roles.ip, row) : null, oop: row ? scorer.score(roles.oop, row) : null } : null;
  }
  return { slot, fam, roles, holders: scored, holder: (b) => scored[b] || null };
}

/**
 * A candidate against one benchmark of a slot. `d` holds candidate − incumbent
 * (null where either value is missing, or the slot is vacant).
 */
export function evaluate(row, ctx, benchId, scorer) {
  const ip = scorer.score(ctx.roles.ip, row), oop = scorer.score(ctx.roles.oop, row);
  const hd = ctx.holder(benchId);
  const b = hd?.row || null;
  const fut = ctx.holder('future')?.row || null;
  return {
    row, slot: ctx.slot, bench: benchId,
    fam: familiarityAt(row.p, ctx.fam),
    ip, oop,
    vacant: !hd,
    holder: hd,
    d: {
      ca: b ? diff(row.ca, b.ca) : null,
      pa: b ? diff(row.pa, b.pa) : null,
      ip: hd ? diff(ip, hd.ip) : null,
      oop: hd ? diff(oop, hd.oop) : null,
      age: b ? diff(row.age, b.age) : null,
      salary: b ? diff(salaryOf(row), salaryOf(b)) : null,
    },
    paFuture: fut ? diff(row.pa, fut.pa) : null,
  };
}

/** Strictly better in both phases (both roles set and both differences known). */
export const bothUpgrade = (ev) => ev.d.ip !== null && ev.d.oop !== null && ev.d.ip > 0 && ev.d.oop > 0;

const atLeast = (v, min) => min === null || (v !== null && v >= min - 1e-9);

/**
 * The recruitment filters on one evaluation. Familiarity: `fam` 'min' (Targets,
 * Overview, Opportunities: ≥ minimum) or 'max' (Retraining: ≤ maxFam, with the
 * Versatility minimum). Benchmark-relative filters don't apply at a vacant slot.
 */
export function passesRec(ev, rf, { th = DEFAULT_THRESHOLDS, fam = 'min', maxFam = 15, minVers = null } = {}) {
  if (fam === 'min') { if (ev.fam === null || ev.fam < rf.minFam) return false; }
  else {
    if (ev.fam === null || ev.fam > maxFam) return false;
    if (minVers !== null) { const v = versatilityOf(ev.row); if (v === null || v < minVers) return false; }
  }
  const rem = remainingOf(ev.row);
  if ((rf.remMin !== null || rf.remMax !== null) && (rem === null || (rf.remMin !== null && rem < rf.remMin) || (rf.remMax !== null && rem > rf.remMax))) return false;
  if (!atLeast(ev.ip, rf.minIp) || !atLeast(ev.oop, rf.minOop)) return false;
  const rel = !ev.vacant;
  if (rel) {
    if (!atLeast(ev.d.ip, rf.minIpDiff) || !atLeast(ev.d.oop, rf.minOopDiff)) return false;
    if (!atLeast(ev.d.ca, rf.minCaDiff) || !atLeast(ev.d.pa, rf.minPaDiff)) return false;
  }
  for (const q of rf.quick) {
    if (!rel && RELATIVE_QUICK.has(q)) continue;
    if (!quickMatch(q, ev, th)) return false;
  }
  return true;
}

function quickMatch(q, ev, th) {
  const d = ev.d;
  switch (q) {
    case 'both': return bothUpgrade(ev);
    case 'ip': return d.ip !== null && d.ip > 0;
    case 'oop': return d.oop !== null && d.oop > 0;
    case 'equal': return d.ip !== null && d.oop !== null && d.ip >= 0 && d.oop >= 0;
    case 'ca': return d.ca !== null && d.ca > 0;
    case 'pa': return d.pa !== null && d.pa > 0;
    case 'paFuture': return ev.paFuture !== null && ev.paFuture > 0;
    case 'younger': return d.age !== null && d.age < 0;
    case 'salary': return d.salary !== null && d.salary < 0;
    case 'expiring': return expiresWithin(ev.row, th.contractMonths);
    case 'clause': return knownClauses(ev.row).some((c) => !(c.type.id === 'relegation' && c.clause.status === 'inactive'));
    default: return true;
  }
}

// ---- Overview --------------------------------------------------------------------------------

/**
 * Per slot against one lineup: holder, his scores, eligible candidates (all
 * filters), both-phase upgrades (null when a role or a holder score is
 * unavailable, or the slot is vacant) and higher-PA candidates.
 */
export function overviewSummary({ contexts, cands, benchId, scorer, rf, th }) {
  return contexts.map((ctx) => {
    const hd = ctx.holder(benchId);
    const evs = cands.map((r) => evaluate(r, ctx, benchId, scorer)).filter((ev) => passesRec(ev, rf, { th }));
    const rolesOk = !!ctx.roles.ip && !!ctx.roles.oop;
    const scoresOk = hd && hd.ip !== null && hd.oop !== null;
    return {
      slot: ctx.slot, ctx, holder: hd, vacant: !hd,
      eligible: evs.length,
      upgrades: !hd || !rolesOk || !scoresOk ? null : evs.filter(bothUpgrade).length,
      higherPa: !hd || hd.row?.pa == null ? null : evs.filter((ev) => ev.d.pa !== null && ev.d.pa > 0).length,
      evs,
    };
  });
}

// ---- Opportunities ---------------------------------------------------------------------------

/**
 * Player × slot × benchmark rows with their categories (one row per
 * combination; several categories on one combination are consolidated).
 */
export function opportunities({ contexts, cands, scorer, rf, th }) {
  const rows = new Map();
  const add = (ev, cat) => {
    const k = `${ev.row.key}|${ev.slot}|${ev.bench}`;
    if (!rows.has(k)) rows.set(k, { id: k, ev, cats: [] });
    const r = rows.get(k);
    if (!r.cats.includes(cat)) r.cats.push(cat);
  };
  for (const ctx of contexts) {
    for (const row of cands) {
      const evs = Object.fromEntries(BENCHES.map((b) => [b.id, evaluate(row, ctx, b.id, scorer)]));
      const first = evs.first;
      if (first.fam === null || first.fam < rf.minFam) continue; // familiarity first, for every category
      const ok = (ev) => passesRec(ev, rf, { th });
      if (!first.vacant && ok(first)) {
        if (bothUpgrade(first)) {
          add(first, 'first');
          if (first.d.pa !== null && first.d.pa > 0) add(first, 'both');
          const v = valueOf(row);
          if (v !== null && v < th.affordableMax) add(first, 'affordable');
        }
      }
      if (!evs.backup.vacant && ok(evs.backup) && bothUpgrade(evs.backup)) add(evs.backup, 'backup');
      const fut = evs.future;
      if (!fut.vacant && ok(fut) && row.age !== null && row.age <= th.futureMaxAge && fut.d.pa !== null && fut.d.pa > 0) add(fut, 'future');
      if (ok(first)) {
        const rem = remainingOf(row);
        if (row.age !== null && row.age <= th.prospectMaxAge && row.pa !== null && row.pa >= th.prospectMinPa && rem !== null && rem >= th.prospectMinRem) add(first, 'prospect');
        if (expiresWithin(row, th.contractMonths)) add(first, 'contract');
      }
      for (const b of BENCHES) if (evs[b.id].vacant && ok(evs[b.id])) add(evs[b.id], 'vacant');
    }
  }
  return [...rows.values()];
}

// ---- Retraining ------------------------------------------------------------------------------

/** Candidates at most `maxFam` familiar at the slot, assessed on their attributes for its roles. */
export function retraining({ ctx, benchId, cands, scorer, rf, th, maxFam, minVers, crossGk = false }) {
  const gkSlot = ctx.slot === 'GK';
  return cands
    .filter((r) => crossGk || isGoalkeeper(r) === gkSlot)
    .map((r) => evaluate(r, ctx, benchId, scorer))
    .filter((ev) => passesRec(ev, rf, { th, fam: 'max', maxFam, minVers }));
}

// ---- Sorting ---------------------------------------------------------------------------------

const collator = new Intl.Collator('en-GB', { sensitivity: 'base', numeric: true });
const isNil = (v) => v === null || v === undefined || (typeof v === 'number' && !Number.isFinite(v));

/** Compare two values; unavailable always last whatever the direction. */
export function cmpValues(a, b, dir) {
  const an = isNil(a), bn = isNil(b);
  if (an !== bn) return an ? 1 : -1;
  if (an) return 0;
  const c = typeof a === 'number' && typeof b === 'number' ? a - b : collator.compare(String(a), String(b));
  return dir === 'asc' ? c : -c;
}

/**
 * Sort by a chain of { value(item), dir } keys (unavailable last at each step),
 * ending with the name ascending.
 */
export function sortChain(items, keys, nameOf) {
  return items.map((it) => ({ it, vs: keys.map((k) => k.value(it)), n: nameOf(it) })).sort((a, b) => {
    for (let i = 0; i < keys.length; i++) {
      const c = cmpValues(a.vs[i], b.vs[i], keys[i].dir);
      if (c) return c;
    }
    return collator.compare(a.n, b.n);
  }).map((x) => x.it);
}

/**
 * The default candidate order: IP difference ↓, OOP difference ↓, transfer
 * value ↑, name ↑. Without an IP role it starts at OOP; with neither role, CA ↓.
 * At a vacant slot the scores themselves stand in for the differences.
 */
export function defaultKeys(ctx, vacant) {
  const keys = [];
  if (ctx.roles.ip) keys.push({ value: (ev) => (vacant ? ev.ip : ev.d.ip), dir: 'desc' });
  if (ctx.roles.oop) keys.push({ value: (ev) => (vacant ? ev.oop : ev.d.oop), dir: 'desc' });
  if (!keys.length) keys.push({ value: (ev) => ev.row.ca, dir: 'desc' });
  keys.push({ value: (ev) => valueOf(ev.row), dir: 'asc' });
  return keys;
}
