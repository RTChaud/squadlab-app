// Coaching Planner: the working simulation and saved plans (per career).
//
// Stored in the "coachPlanner:<career>" setting (so it is in backups):
//   { v: 1, working: Plan, plans: [Plan] }
// Plan: { id, name, clubId, snapshotDate, poolIds, names (coach names, for departures), alloc, assignLocks, frozen, settings, hypos, departed, checklist, createdAt, updatedAt }
// Only allocations and choices are stored — attributes always come from the
// snapshot (refreshed on rebase). Simulations never touch imported data.

import { sortCats, CAT_IDS, cleanAllocation, allocationDiff } from './pool.js';
import { sanitizeSettings } from './problem.js';
import { COACH_ATTRS } from '../coachRatings.js';

const str = (v) => (typeof v === 'string' && v ? v : null);
const ids = (v) => (Array.isArray(v) ? [...new Set(v.filter((x) => typeof x === 'string' && x))] : []);
const alloc = (v) => {
  const out = {};
  for (const [id, cats] of Object.entries(v && typeof v === 'object' ? v : {})) { const c = sortCats(Array.isArray(cats) ? cats : []); if (c.length) out[id] = c; }
  return out;
};
const hypos = (v) => (Array.isArray(v) ? v : []).filter((x) => x && typeof x.id === 'string' && x.id.startsWith('hypo:')).map((x) => ({
  id: x.id, name: str(x.name) || 'Target', jobId: str(x.jobId) || 'COACH', cats: sortCats(Array.isArray(x.cats) ? x.cats : []),
  attrs: Object.fromEntries(COACH_ATTRS.filter((k) => Number.isInteger(x.attrs?.[k]) && x.attrs[k] >= 1 && x.attrs[k] <= 20).map((k) => [k, x.attrs[k]])),
}));

export function sanitizePlan(raw) {
  const p = raw && typeof raw === 'object' ? raw : {};
  return {
    id: str(p.id), name: str(p.name), clubId: p.clubId ?? null, snapshotDate: str(p.snapshotDate), poolIds: ids(p.poolIds),
    names: Object.fromEntries(Object.entries(p.names && typeof p.names === 'object' ? p.names : {}).filter(([k, v]) => typeof k === 'string' && typeof v === 'string').slice(0, 500)),
    alloc: alloc(p.alloc), assignLocks: alloc(p.assignLocks), frozen: ids(p.frozen), settings: sanitizeSettings(p.settings),
    hypos: hypos(p.hypos), departed: ids(p.departed),
    checklist: Object.fromEntries(Object.entries(p.checklist && typeof p.checklist === 'object' ? p.checklist : {}).filter(([k, v]) => typeof k === 'string' && typeof v === 'string')),
    createdAt: str(p.createdAt), updatedAt: str(p.updatedAt),
  };
}

export function sanitizePlanner(raw) {
  const r = raw && typeof raw === 'object' ? raw : {};
  return { v: 1, working: r.working ? sanitizePlan(r.working) : null, plans: (Array.isArray(r.plans) ? r.plans : []).map(sanitizePlan).filter((p) => p.id && p.name) };
}

/** A fresh working simulation from the imported allocation. */
export function freshWorking({ clubId, snapshotDate, poolIds, imported, settings, names }) {
  return sanitizePlan({ clubId, snapshotDate, poolIds, names, alloc: imported, settings: settings || {}, updatedAt: new Date().toISOString() });
}

/** How a plan relates to the current pool and snapshot: { stale, departures, arrivals, invalid }. */
export function planStatus(plan, pool, snapshotDate) {
  const now = new Set(pool.coaches.filter((c) => !c.hypo).map((c) => c.id));
  const known = new Set(plan.poolIds);
  const departures = [...new Set([...plan.poolIds, ...Object.keys(plan.alloc).filter((id) => !id.startsWith('hypo:'))])].filter((id) => !now.has(id));
  const arrivals = plan.poolIds.length ? [...now].filter((id) => !known.has(id)) : [];
  const { dropped } = cleanAllocation(pool, plan.alloc);
  return { stale: !!plan.snapshotDate && plan.snapshotDate !== snapshotDate, departures, arrivals, invalid: dropped };
}

/** Rebase a plan onto the latest snapshot: drop duties of departed coaches and invalid ones. → { plan, dropped } */
export function rebase(plan, pool, snapshotDate) {
  const { alloc: clean, dropped } = cleanAllocation(pool, plan.alloc);
  const live = new Set(pool.coaches.map((c) => c.id));
  const assignLocks = Object.fromEntries(Object.entries(plan.assignLocks).filter(([id]) => live.has(id)).map(([id, cats]) => [id, cats.filter((c) => (clean[id] || []).includes(c))]).filter(([, c]) => c.length));
  return {
    plan: sanitizePlan({ ...plan, alloc: clean, assignLocks, frozen: plan.frozen.filter((id) => live.has(id)), snapshotDate, poolIds: pool.coaches.filter((c) => !c.hypo).map((c) => c.id), updatedAt: new Date().toISOString() }),
    dropped,
  };
}

/** Checklist from the imported allocation to a target: [{ id, add, remove, keep, sig, done }]. */
export function checklist(imported, target, done = {}) {
  return allocationDiff(imported, target).map((x) => {
    const sig = `+${x.add.join(',')}|-${x.remove.join(',')}`;
    const changed = x.add.length + x.remove.length > 0;
    return { ...x, changed, sig, done: changed && done[x.id] === sig };
  });
}

export const PLAN_NAME_MAX = 60;
export { CAT_IDS };
