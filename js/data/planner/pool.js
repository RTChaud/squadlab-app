// Coaching Planner: the pool of First Team coaches and allocation evaluation.
//
// An allocation is a plain object { coachId: [categoryId, …] } (categories in
// COACH_CATEGORIES order, no duplicates). It never touches imported records:
// the imported allocation is read from activeAssignments() (First Team only),
// and simulated ones live in the planner state.
//
// Everything is derived from the one rating engine (coachRatings.js).

import { COACH_CATEGORIES, COACH_CATEGORY_BY_ID, eligibleCategories, calculateRawCoachScore, convertCoachScoreToStars, effectiveForCount, mergeCoachAttrs, missingFor, COACH_ATTRS } from '../coachRatings.js';
import { isCoach, activeAssignments } from '../staff.js';

export const CAT_IDS = COACH_CATEGORIES.map((c) => c.id);
const CAT_ORDER = new Map(CAT_IDS.map((c, i) => [c, i]));
export const sortCats = (cats) => [...new Set(cats)].filter((c) => CAT_ORDER.has(c)).sort((a, b) => CAT_ORDER.get(a) - CAT_ORDER.get(b));

/** Jobs a hypothetical hire can have (a specialist, or a general Coach). */
export const HIRE_JOB_FOR = { GOALKEEPING: 'GOALKEEPING_COACH', FITNESS: 'FITNESS_COACH', SET_PIECES: 'SET_PIECE_COACH' };
export const hireJobFor = (cat) => HIRE_JOB_FOR[cat] || 'COACH';
export const JOB_LABEL = { COACH: 'Coach', GOALKEEPING_COACH: 'Goalkeeping Coach', FITNESS_COACH: 'Fitness Coach', SET_PIECE_COACH: 'Set Piece Coach' };

/**
 * A pool coach: { id, name, sortName, jobId, jobTitle, human, hypo, attrs, source, raw: {cat: score|null},
 *   eligible: [cat], scorable: [cat], incomplete, importedCats: [cat], r (staff row, null for hypotheticals) }
 */
function makeCoach({ id, name, sortName, jobId, jobTitle, human, hypo, attrs, source, importedCats, r, onlyCats }) {
  const raw = {};
  for (const c of CAT_IDS) raw[c] = calculateRawCoachScore(c, attrs, { human });
  const eligibleSet = eligibleCategories(jobId);
  for (const c of importedCats) eligibleSet.add(c);
  let eligible = sortCats([...eligibleSet]);
  if (onlyCats) eligible = eligible.filter((c) => onlyCats.includes(c));
  const scorable = eligible.filter((c) => raw[c] !== null);
  const missing = {};
  for (const c of eligible) if (raw[c] === null) missing[c] = missingFor(c, attrs, { human });
  return { id, name, sortName: sortName || name, jobId, jobTitle, human: !!human, hypo: !!hypo, attrs, source, raw, eligible, scorable, missing, incomplete: scorable.length < eligible.length, importedCats, r };
}

/**
 * The planner pool from staff rows: every coach (coaching job, or an active
 * First Team assignment), whatever team he's contracted to, plus hypothetical
 * hires. manualFor(sid) → manual attributes (the human manager).
 */
export function buildPool(rows, { manualFor = () => ({}), hypos = [], departed = [] } = {}) {
  const gone = new Set(departed);
  const coaches = rows.filter(isCoach).filter((r) => !gone.has(r.sid)).map((r) => {
    const { attrs, source } = mergeCoachAttrs(r.attrs, manualFor(r.sid));
    const importedCats = sortCats(activeAssignments(r).flatMap((x) => x.categories));
    return makeCoach({ id: r.sid, name: r.name.main, sortName: r.sortName, jobId: r.job?.id, jobTitle: r.jobTitle, human: r.human, hypo: false, attrs, source, importedCats, r });
  });
  for (const x of hypos) {
    const { attrs, source } = mergeCoachAttrs(x.attrs, {});
    // A hypothetical hire is only rated where its attributes say something: no invented values.
    coaches.push(makeCoach({ id: x.id, name: x.name, sortName: x.name, jobId: x.jobId, jobTitle: JOB_LABEL[x.jobId] || 'Coach', human: false, hypo: true, attrs, source, importedCats: [], r: null, onlyCats: x.cats || null }));
  }
  coaches.sort((a, b) => a.sortName.localeCompare(b.sortName, 'en-GB', { sensitivity: 'base' }) || a.id.localeCompare(b.id));
  return { coaches, byId: new Map(coaches.map((c) => [c.id, c])) };
}

/** The imported First Team allocation of a pool. */
export function importedAllocation(pool) {
  const out = {};
  for (const c of pool.coaches) if (c.importedCats.length) out[c.id] = [...c.importedCats];
  return out;
}

/** Clean an allocation against a pool: known coaches, known categories, eligible only. Returns { alloc, dropped: [{id, cat}] }. */
export function cleanAllocation(pool, alloc) {
  const out = {}, dropped = [];
  for (const [id, cats] of Object.entries(alloc || {})) {
    const c = pool.byId.get(id);
    if (!c) { for (const cat of cats || []) dropped.push({ id, cat, reason: 'gone' }); continue; }
    const ok = sortCats(cats || []).filter((cat) => { const e = c.eligible.includes(cat); if (!e) dropped.push({ id, cat, reason: 'ineligible' }); return e; });
    if (ok.length) out[id] = ok;
  }
  return { alloc: out, dropped };
}

export const dutiesOf = (alloc, id) => alloc[id] || [];
export const allocKey = (alloc) => Object.keys(alloc).sort().map((id) => `${id}:${alloc[id].join(',')}`).join('|');

/**
 * Evaluate an allocation: per coach { n, eff: {cat: score|null} }, per category { cat, coaches: [{id, score}] best first,
 * lead, score, stars, count, incomplete }, summary { stars (by category), sorted, total, min, avg, scoreTotal, c4, c45, c5, assigned, multi }.
 */
export function evaluate(pool, alloc) {
  const perCoach = {};
  for (const [id, cats] of Object.entries(alloc)) {
    const c = pool.byId.get(id);
    if (!c || !cats.length) continue;
    const n = cats.length;
    const eff = {};
    for (const cat of cats) eff[cat] = c.raw[cat] === null ? null : effectiveForCount(c.raw[cat], n);
    perCoach[id] = { n, eff };
  }
  const cats = CAT_IDS.map((cat) => {
    const list = Object.entries(perCoach).filter(([, p]) => cat in p.eff).map(([id, p]) => ({ id, score: p.eff[cat] }))
      .sort((a, b) => (b.score ?? -1) - (a.score ?? -1) || a.id.localeCompare(b.id));
    const lead = list.find((x) => x.score !== null) || null;
    return { cat, coaches: list, lead: lead?.id ?? null, score: lead?.score ?? null, stars: lead ? convertCoachScoreToStars(lead.score) : null, count: list.length, incomplete: list.some((x) => x.score === null) };
  });
  const stars = cats.map((c) => c.stars ?? 0);
  const sorted = [...stars].sort((a, b) => a - b);
  const total = stars.reduce((s, v) => s + v, 0);
  return {
    perCoach, cats, byCat: Object.fromEntries(cats.map((c) => [c.cat, c])),
    summary: {
      stars, sorted, total, min: sorted[0], avg: total / CAT_IDS.length,
      scoreTotal: cats.reduce((s, c) => s + (c.score ?? 0), 0),
      c4: stars.filter((v) => v >= 4).length, c45: stars.filter((v) => v >= 4.5).length, c5: stars.filter((v) => v >= 5).length,
      assigned: Object.values(perCoach).reduce((s, p) => s + p.n, 0), multi: Object.values(perCoach).reduce((s, p) => s + Math.max(0, p.n - 1), 0),
    },
  };
}

/** Effective score a coach would have on `cat` if it were added to his duties (keeping the others). */
export function projectedIfAdded(pool, alloc, id, cat) {
  const c = pool.byId.get(id);
  if (!c || c.raw[cat] === null) return null;
  const n = dutiesOf(alloc, id).filter((x) => x !== cat).length + 1;
  return effectiveForCount(c.raw[cat], n);
}

/** Toggle one duty. Returns a new allocation. */
export function toggleDuty(alloc, id, cat, on) {
  const cur = dutiesOf(alloc, id);
  const next = on ? sortCats([...cur, cat]) : cur.filter((x) => x !== cat);
  const out = { ...alloc };
  if (next.length) out[id] = next; else delete out[id];
  return out;
}

/** Per-category changes between two evaluations, for the live message: [{ cat, from, to, fromScore, toScore }] where the lead score changed. */
export function leadChanges(before, after) {
  return CAT_IDS.map((cat) => ({ cat, from: before.byCat[cat].stars, to: after.byCat[cat].stars, fromScore: before.byCat[cat].score, toScore: after.byCat[cat].score }))
    .filter((x) => x.fromScore !== x.toScore);
}

/** Changes between two allocations by coach: [{ id, add: [cat], remove: [cat], keep: [cat] }] (coaches with any duty in either). */
export function allocationDiff(from, to) {
  const ids = [...new Set([...Object.keys(from), ...Object.keys(to)])];
  return ids.map((id) => {
    const a = new Set(from[id] || []), b = new Set(to[id] || []);
    return { id, add: sortCats([...b].filter((c) => !a.has(c))), remove: sortCats([...a].filter((c) => !b.has(c))), keep: sortCats([...b].filter((c) => a.has(c))) };
  }).filter((x) => x.add.length || x.remove.length || x.keep.length);
}

export const catLabel = (cat) => COACH_CATEGORY_BY_ID[cat]?.label || cat;
export { COACH_ATTRS };
