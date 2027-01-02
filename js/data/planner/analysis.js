// Coaching Planner: departure impact, replacement targets, staff importance
// and recruitment priorities. Everything compares optimised allocations under
// the same settings; `run(P)` is an async optimiser (the worker in the app,
// optimise() directly in tests). Nothing here touches imported data.

import { buildPool, evaluate, CAT_IDS, hireJobFor, JOB_LABEL, catLabel } from './pool.js';
import { buildProblem, inclusionOf, effectiveMins } from './problem.js';
import { compareKeys } from './optimiser.js';
import { solveSearch, scoreForStars, TARGET_STARS } from './inverse.js';

const primary = (key) => (key ? key.slice(0, CAT_IDS.length) : null);

/** Summary of one optimisation: { status, proven, alloc, ev, key } (ev null when nothing was found). */
async function solve(run, pool, state, settings, opts = {}) {
  const P = buildProblem(pool, state, settings, opts);
  const res = await run(P);
  return { status: res.status, proven: res.status === 'optimal' || res.status === 'infeasible', alloc: res.alloc, key: res.key || null, ev: res.alloc ? evaluate(pool, res.alloc) : null, P };
}

/** Differences between two evaluated allocations. */
export function compareOutcomes(a, b) {
  if (!a?.ev || !b?.ev) return null;
  const cats = CAT_IDS.map((cat) => ({ cat, from: a.ev.byCat[cat], to: b.ev.byCat[cat] }))
    .map((x) => ({ cat: x.cat, fromStars: x.from.stars, toStars: x.to.stars, fromScore: x.from.score, toScore: x.to.score, fromLead: x.from.lead, toLead: x.to.lead, fromCount: x.from.count, toCount: x.to.count }));
  return {
    totalStars: b.ev.summary.total - a.ev.summary.total, minStars: b.ev.summary.min - a.ev.summary.min, avgStars: b.ev.summary.avg - a.ev.summary.avg,
    score: b.ev.summary.scoreTotal - a.ev.summary.scoreTotal,
    affected: cats.filter((x) => x.fromScore !== x.toScore), cats,
  };
}

/** A hypothetical hire for a category at a target: Balanced minimum filters, rated on that category only. */
export function hypotheticalHire(cat, target, n = 1) {
  const sol = solveSearch({ cat, target, n });
  const prof = sol.profiles.find((p) => p.id === 'balanced') || sol.profiles[0];
  if (!prof) return null;
  const jobId = hireJobFor(cat);
  return { id: `hypo:${cat}:${target}`, name: `Target — ${jobId === 'COACH' ? `Coach (${catLabel(cat)})` : JOB_LABEL[jobId]}`, jobId, attrs: { ...prof.values }, cats: [cat], target, profile: prof };
}

/** Locks and frozen states of a departing coach are dropped for the scenario (reported). */
function withoutCoach(state, id) {
  const assignLocks = { ...(state.assignLocks || {}) };
  const dropped = { locks: assignLocks[id] || [], frozen: (state.frozen || []).includes(id) };
  delete assignLocks[id];
  const alloc = { ...state.alloc }; delete alloc[id];
  return { state: { ...state, alloc, assignLocks, frozen: (state.frozen || []).filter((x) => x !== id) }, dropped };
}

/**
 * Departure impact: optimise with everyone, then without the coach (same settings).
 * → { base, dep, diff, dropped, coverageLost, inconclusive }
 */
export async function departureImpact(run, ctx, id) {
  const { rows, manualFor, state, settings } = ctx;
  const pool = buildPool(rows, { manualFor, hypos: state.hypos, departed: state.departed });
  const base = ctx.base || await solve(run, pool, state, settings);
  const w = withoutCoach(state, id);
  const dep = await solve(run, pool, w.state, settings, { drop: [id] });
  const diff = compareOutcomes(base, dep);
  return {
    base, dep, diff, dropped: w.dropped,
    coverageLost: !dep.ev && (dep.status === 'infeasible'),
    inconclusive: !dep.ev || !base.ev || ((!base.proven || !dep.proven) && compareKeys(dep.key || [], base.key || []) > 0),
  };
}

/**
 * Replacement targets after a departure: for the categories that lose most (or
 * the weakest), the lowest target whose hire keeps the optimised quality
 * (maintain) and the lowest that beats it (improve). Up to three, best first.
 */
export async function replacementOptions(run, ctx, id, impact, { onStep } = {}) {
  const { rows, manualFor, state, settings } = ctx;
  const gone = ctx.poolCoach;
  const w = withoutCoach(state, id);
  const base = impact.base;
  const lost = impact.diff ? impact.diff.cats.filter((x) => (x.toScore ?? -1) < (x.fromScore ?? -1)).sort((a, b) => ((a.toStars ?? 0) - (a.fromStars ?? 0)) - ((b.toStars ?? 0) - (b.fromStars ?? 0)) || CAT_IDS.indexOf(a.cat) - CAT_IDS.indexOf(b.cat)).map((x) => x.cat) : [];
  const weakest = impact.dep?.ev ? [...impact.dep.ev.cats].sort((a, b) => (a.stars ?? 0) - (b.stars ?? 0) || CAT_IDS.indexOf(a.cat) - CAT_IDS.indexOf(b.cat)).map((c) => c.cat) : CAT_IDS;
  const cats = [...new Set([...lost, ...weakest])].slice(0, 4);
  const found = [];
  let step = 0;
  for (const cat of cats) {
    const depStars = impact.dep?.ev?.byCat[cat].stars ?? 0;
    for (const t of TARGET_STARS.filter((x) => x > depStars)) {
      const hire = hypotheticalHire(cat, scoreForStars(t), 1);
      if (!hire) continue;
      onStep?.(++step);
      const pool = buildPool(rows, { manualFor, hypos: [...(state.hypos || []), hire], departed: [...(state.departed || []), id] });
      const r = await solve(run, pool, w.state, settings);
      if (!r.ev) continue;
      const cmp = compareKeys(primary(r.key), primary(base.key));
      if (cmp >= 0) {
        found.push({ cat, stars: t, hire, result: r, mode: cmp > 0 ? 'improve' : 'maintain', gain: compareOutcomes(base, r), likeForLike: hire.jobId === gone?.jobId });
        if (cmp > 0) break;
      }
    }
  }
  found.sort((a, b) => compareKeys(b.result.key, a.result.key) || a.stars - b.stars || CAT_IDS.indexOf(a.cat) - CAT_IDS.indexOf(b.cat));
  const maintain = found.filter((x) => x.mode === 'maintain').sort((a, b) => a.stars - b.stars)[0] || null;
  const improve = found.filter((x) => x.mode === 'improve')[0] || null;
  return { options: found.slice(0, 3), maintain, improve };
}

/** Staff importance class, from a departure impact. */
export function classify(coach, impact, pool, settings) {
  if (!coach.scorable.length) return { id: 'data', label: 'Insufficient Data', why: 'Missing coaching attributes.' };
  if (coach.incomplete) return { id: 'data', label: 'Insufficient Data', why: `Attributes missing for ${Object.keys(coach.missing).map(catLabel).join(', ')}.` };
  if (impact.inconclusive) return { id: 'data', label: 'Insufficient Data', why: 'The comparison was inconclusive (a search stopped before finishing).' };
  if (impact.coverageLost) return { id: 'essential', label: 'Essential', why: 'Without him the minimum coverage can’t be met.' };
  const included = pool.coaches.filter((c) => inclusionOf(c, settings).included);
  const only = CAT_IDS.filter((cat) => coach.scorable.includes(cat) && included.filter((c) => c.scorable.includes(cat)).length === 1);
  if (only.length) return { id: 'essential', label: 'Essential', why: `The only eligible coach for ${only.map(catLabel).join(', ')}.` };
  const d = impact.diff;
  if (d.totalStars <= -1 || d.minStars < 0) return { id: 'essential', label: 'Essential', why: d.minStars < 0 ? 'The weakest category gets worse without him.' : `${-d.totalStars} star${d.totalStars === -1 ? '' : 's'} lost in total.` };
  if (d.totalStars < 0) return { id: 'important', label: 'Important', why: 'Half a star lost in total.' };
  const mins = effectiveMins(pool, settings);
  const margin = CAT_IDS.filter((cat) => coach.scorable.includes(cat) && included.filter((c) => c.scorable.includes(cat)).length - 1 === mins[cat] && mins[cat] > 0);
  if (d.score < 0 || margin.length) return { id: 'supporting', label: 'Supporting', why: d.score < 0 ? `No stars lost, ${-d.score} points of lead score lost.` : `No loss, but no spare coach left for ${margin.map(catLabel).join(', ')}.` };
  return { id: 'replaceable', label: 'Replaceable', why: 'No loss in the optimised allocation; every minimum still met.' };
}

export const IMPORTANCE_CLASSES = [
  { id: 'essential', label: 'Essential', text: 'Without him the minimum coverage fails, he is the only eligible coach for a category, the weakest category gets worse, or a star or more is lost in total.' },
  { id: 'important', label: 'Important', text: 'Half a star lost in total after re-optimising without him.' },
  { id: 'supporting', label: 'Supporting', text: 'No stars lost, but lead scores drop, or a category is left with no spare eligible coach.' },
  { id: 'replaceable', label: 'Replaceable', text: 'No loss at all after re-optimising; every minimum still met.' },
  { id: 'data', label: 'Insufficient Data', text: 'Coaching attributes are missing, or a search stopped before finishing so the comparison is inconclusive.' },
];

/** Staff importance for every included coach. → { base, rows: [{ coach, impact, cls }] } */
export async function staffImportance(run, ctx, { onStep, shouldStop } = {}) {
  const { rows, manualFor, state, settings } = ctx;
  const pool = buildPool(rows, { manualFor, hypos: state.hypos, departed: state.departed });
  const base = await solve(run, pool, state, settings);
  const out = [];
  const list = pool.coaches.filter((c) => !c.hypo && (inclusionOf(c, settings).included || !c.scorable.length));
  let i = 0;
  for (const coach of list) {
    if (shouldStop?.()) break;
    onStep?.(++i, list.length, coach);
    if (!coach.scorable.length) { out.push({ coach, impact: null, cls: classify(coach, { inconclusive: true }, pool, settings) }); continue; }
    const impact = await departureImpact(run, { ...ctx, base }, coach.id);
    out.push({ coach, impact, cls: classify(coach, impact, pool, settings) });
  }
  const rank = { essential: 0, important: 1, supporting: 2, replaceable: 3, data: 4 };
  out.sort((a, b) => rank[a.cls.id] - rank[b.cls.id] || (a.impact?.diff?.totalStars ?? 0) - (b.impact?.diff?.totalStars ?? 0) || (a.impact?.diff?.score ?? 0) - (b.impact?.diff?.score ?? 0) || a.coach.sortName.localeCompare(b.coach.sortName));
  return { base, rows: out, complete: out.length === list.length };
}

/**
 * Recruitment priorities: up to three hires that improve the optimised
 * existing staff (reallocation alone can't), weakest categories first.
 */
export async function recruitmentPriorities(run, ctx, { onStep } = {}) {
  const { rows, manualFor, state, settings } = ctx;
  const pool = buildPool(rows, { manualFor, hypos: state.hypos, departed: state.departed });
  const base = await solve(run, pool, state, settings);
  if (!base.ev) return { base, list: [] };
  const cands = base.ev.cats.filter((c) => (c.stars ?? 0) < 5).sort((a, b) => (a.stars ?? 0) - (b.stars ?? 0) || CAT_IDS.indexOf(a.cat) - CAT_IDS.indexOf(b.cat));
  const list = [];
  let i = 0;
  for (const c of cands) {
    const t = Math.min(5, Math.max(3, (c.stars ?? 2.5) + 0.5));
    const hire = hypotheticalHire(c.cat, scoreForStars(t), 1);
    if (!hire) continue;
    onStep?.(++i, cands.length);
    const p2 = buildPool(rows, { manualFor, hypos: [...(state.hypos || []), hire], departed: state.departed });
    const r = await solve(run, p2, state, settings);
    if (!r.ev || compareKeys(primary(r.key), primary(base.key)) <= 0) continue;
    const freed = Object.keys(base.alloc || {}).filter((id) => !(r.alloc || {})[id] && !id.startsWith('hypo:'));
    list.push({ cat: c.cat, now: c.stars, nowScore: c.score, target: t, hire, result: r, gain: compareOutcomes(base, r), freed });
  }
  list.sort((a, b) => compareKeys(b.result.key, a.result.key) || CAT_IDS.indexOf(a.cat) - CAT_IDS.indexOf(b.cat));
  return { base, list: list.slice(0, 3) };
}
