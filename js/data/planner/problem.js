// Coaching Planner: settings, and turning the planner state into an optimiser problem.

import { CAT_IDS, importedAllocation, evaluate } from './pool.js';

export const DEFAULT_SETTINGS = { minDefault: 2, cap: 3, catMin: {}, keepCoverage: false, excluded: [], timeLimitMs: 8000 };

const int = (v, lo, hi, d) => (Number.isInteger(v) && v >= lo && v <= hi ? v : d);
export function sanitizeSettings(raw) {
  const s = raw && typeof raw === 'object' ? raw : {};
  const catMin = {};
  for (const c of CAT_IDS) if (Number.isInteger(s.catMin?.[c]) && s.catMin[c] >= 0 && s.catMin[c] <= 9) catMin[c] = s.catMin[c];
  return {
    minDefault: int(s.minDefault, 0, 9, DEFAULT_SETTINGS.minDefault),
    cap: int(s.cap, 1, 9, DEFAULT_SETTINGS.cap),
    catMin,
    keepCoverage: s.keepCoverage === true,
    excluded: Array.isArray(s.excluded) ? [...new Set(s.excluded.filter((x) => typeof x === 'string'))] : [],
    timeLimitMs: int(s.timeLimitMs, 1000, 60000, DEFAULT_SETTINGS.timeLimitMs),
  };
}

/** Minimum coaches per category in force: { cat: int }. */
export function effectiveMins(pool, settings) {
  const imp = evaluate(pool, importedAllocation(pool));
  return Object.fromEntries(CAT_IDS.map((c) => [c, settings.keepCoverage ? imp.byCat[c].count : (settings.catMin[c] ?? settings.minDefault)]));
}

/** Is a coach in the optimisation? (Scored somewhere and not excluded.) Reason when not. */
export function inclusionOf(coach, settings) {
  if (!coach.scorable.length) return { included: false, reason: coach.human ? 'No coaching attributes' : 'Missing attributes' };
  if (settings.excluded.includes(coach.id)) return { included: false, reason: 'Excluded' };
  return { included: true, reason: null };
}

/**
 * The optimiser problem. state: { alloc, assignLocks: {id: [cat]}, frozen: [id] }; opts: { drop: [id] (coaches left out entirely), start }.
 * A frozen coach keeps exactly his current duties; a locked duty must stay; an excluded coach gets none.
 */
export function buildProblem(pool, state, settings, opts = {}) {
  const drop = new Set(opts.drop || []);
  const frozen = new Set(state.frozen || []);
  const coaches = pool.coaches.filter((c) => !drop.has(c.id)).map((c) => {
    const inc = inclusionOf(c, settings).included;
    return {
      id: c.id, raw: c.raw, cap: settings.cap,
      allowed: inc ? c.scorable : [],
      locked: (state.assignLocks?.[c.id] || []),
      frozen: frozen.has(c.id) ? (state.alloc[c.id] || []) : null,
    };
  });
  const baseline = importedAllocation(pool);
  const start = opts.start === undefined ? state.alloc : opts.start;
  const startKept = start ? Object.fromEntries(Object.entries(start).filter(([id]) => !drop.has(id))) : null;
  return { cats: CAT_IDS, coaches, mins: effectiveMins(pool, settings), baseline, start: startKept };
}
