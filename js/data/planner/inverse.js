// Coaching Planner: reverse calculator — from a target rating to the minimum
// attributes to search for in FM27.
//
// For a category, a target (stars or exact score /100) and an expected number
// of duties: the lowest raw score whose effective score reaches the target,
// then every combination of coaching attributes (1–20, within the user's
// bounds) with the smallest mental total (Determination + Authority +
// Motivating) that is enough. Profiles are sets of individual minimum filters;
// each one shown is checked with the forward engine. A hired coach uses
// Tactical Knowledge for Set Pieces (the human-manager exception doesn't apply).

import { categoryFormula, calculateRawCoachScore, effectiveForCount, convertCoachScoreToStars, MENTAL_ATTRS } from '../coachRatings.js';

export const TARGET_STARS = [3, 3.5, 4, 4.5, 5];
/** Lowest score with at least these stars. */
export const scoreForStars = (s) => (s <= 0 ? 0 : s <= 0.5 ? 1 : Math.round((s - 0.5) * 20));
/** Default target: the next half star above the current rating (at least 3, at most 5). */
export const nextTarget = (stars) => Math.min(5, Math.max(3, (Number.isFinite(stars) ? stars : 2.5) + 0.5));

/** Lowest raw score reaching `target` with n duties; null when even 100 isn't enough. */
export function requiredRaw(target, n) {
  for (let r = 0; r <= 100; r++) if (effectiveForCount(r, n) >= target) return r;
  return null;
}

/** Relevant attributes of a category for a hire: [{ key, weight, coaching }]. */
export function relevantAttrs(cat) {
  return [...categoryFormula(cat, { human: false }).map((x) => ({ key: x.key, weight: x.weight, coaching: true })), ...MENTAL_ATTRS.map((k) => ({ key: k, weight: 0, coaching: false }))];
}

const clampB = (b) => ({ min: Math.max(1, Math.min(20, b?.min ?? 1)), max: Math.max(1, Math.min(20, b?.max ?? 20)) });
const forward = (cat, attrs, n) => { const raw = calculateRawCoachScore(cat, attrs, { human: false }); return { raw, eff: raw === null ? null : effectiveForCount(raw, n) }; };

/** Balanced split of a mental total within bounds (the lowest value raised first; Determination, then Authority, then Motivating on ties). */
export function splitMental(total, bounds) {
  const b = MENTAL_ATTRS.map((k) => clampB(bounds[k]));
  const v = b.map((x) => x.min);
  let left = total - v.reduce((s, x) => s + x, 0);
  if (left < 0) return null;
  while (left > 0) {
    let i = -1;
    v.forEach((x, j) => { if (x < b[j].max && (i < 0 || x < v[i])) i = j; });
    if (i < 0) return null;
    v[i]++; left--;
  }
  return Object.fromEntries(MENTAL_ATTRS.map((k, j) => [k, v[j]]));
}

/** Smallest mental total reaching `need` points (floor(40·M/60) ≥ need). */
const mentalFor = (need) => (need <= 0 ? 0 : Math.ceil((need * 60) / 40));

/**
 * Solve a search. q: { cat, target (score 1–100), n (duties), bounds: { attr: {min, max} } }
 * → { required, possible, reason, maxScore, maxStars, atLeast: {attr: v|null}, profiles: [...], flexible: [...], relax: [...] }
 */
export function solveSearch(q) {
  const n = Math.max(1, q.n | 0), target = Math.max(1, Math.min(100, q.target | 0));
  const attrs = relevantAttrs(q.cat);
  const bounds = Object.fromEntries(attrs.map((a) => [a.key, clampB(q.bounds?.[a.key])]));
  const hi = Object.fromEntries(attrs.map((a) => [a.key, bounds[a.key].max]));
  const top = forward(q.cat, hi, n);
  const out = { cat: q.cat, target, n, required: requiredRaw(target, n), attrs, bounds, maxScore: top.eff, maxStars: convertCoachScoreToStars(top.eff), profiles: [], flexible: [], atLeast: {}, relax: [] };
  const absMax = effectiveForCount(100, n);
  if (out.required === null) {
    return { ...out, possible: false, reason: `Even 20 in every attribute gives ${absMax}/100 (${convertCoachScoreToStars(absMax)} stars) with ${n} ${n === 1 ? 'duty' : 'duties'}.`, absMax };
  }
  const req = out.required;
  const coach = attrs.filter((a) => a.coaching), ment = MENTAL_ATTRS;
  const mLo = ment.reduce((s, k) => s + bounds[k].min, 0), mHi = ment.reduce((s, k) => s + bounds[k].max, 0);

  // Every coaching combination within bounds → the smallest sufficient mental total.
  const combos = [];
  const walk = (i, cur) => {
    if (i === coach.length) {
      const C = coach.reduce((s, a) => s + a.weight * cur[a.key], 0);
      const need = mentalFor(req - C);
      const M = Math.max(need, mLo);
      if (M <= mHi) combos.push({ coach: { ...cur }, C, M, need });
      return;
    }
    const a = coach[i];
    for (let v = bounds[a.key].max; v >= bounds[a.key].min; v--) walk(i + 1, { ...cur, [a.key]: v });
  };
  walk(0, {});

  // Necessary minimum of each attribute (everything else at its maximum).
  for (const a of attrs) {
    let min = null;
    for (let v = bounds[a.key].min; v <= bounds[a.key].max; v++) { const f = forward(q.cat, { ...hi, [a.key]: v }, n); if (f.eff >= target) { min = v; break; } }
    out.atLeast[a.key] = min;
  }

  if (!combos.length) {
    // What could be relaxed: raising one attribute's maximum.
    for (const a of attrs) {
      if (bounds[a.key].max >= 20) continue;
      for (let v = bounds[a.key].max + 1; v <= 20; v++) { const f = forward(q.cat, { ...hi, [a.key]: v }, n); if (f.eff >= target) { out.relax.push({ key: a.key, to: v }); break; } }
    }
    return { ...out, possible: false, reason: `With these limits the best is ${top.eff}/100 (${convertCoachScoreToStars(top.eff)} stars).` };
  }

  // Candidate profiles: each combination with a balanced mental split; keep the non-dominated ones.
  const keys = attrs.map((a) => a.key);
  let cands = combos.map((c) => {
    const m = splitMental(c.M, bounds);
    return m && { ...c, values: { ...c.coach, ...m } };
  }).filter(Boolean);
  const dominated = (p, qv) => keys.every((k) => qv.values[k] <= p.values[k]) && keys.some((k) => qv.values[k] < p.values[k]);
  cands = cands.filter((p) => !cands.some((o) => o !== p && dominated(p, o)));
  const maxOf = (p) => Math.max(...keys.map((k) => p.values[k])), minOf = (p) => Math.min(...keys.map((k) => p.values[k]));
  const sumOf = (p) => keys.reduce((s, k) => s + p.values[k], 0);
  const mentalMax = (p) => Math.max(...ment.map((k) => p.values[k]));
  const coachMax = (p) => Math.max(...coach.map((a) => p.values[a.key]));
  const lexi = (a, b) => { for (const k of keys) if (a.values[k] !== b.values[k]) return b.values[k] - a.values[k]; return 0; };
  const pick = (cmp) => [...cands].sort((a, b) => cmp(a, b) || lexi(a, b))[0];
  const chosen = [
    ['balanced', 'Balanced', pick((a, b) => maxOf(a) - maxOf(b) || (maxOf(a) - minOf(a)) - (maxOf(b) - minOf(b)) || sumOf(a) - sumOf(b))],
    ['specialist', 'Coaching Specialist', pick((a, b) => b.C - a.C || mentalMax(a) - mentalMax(b) || sumOf(a) - sumOf(b))],
    ['mental', 'Strong Mental Attributes', pick((a, b) => a.C - b.C || coachMax(a) - coachMax(b) || mentalMax(a) - mentalMax(b))],
  ];
  const seen = new Set();
  for (const [id, label, p] of chosen) {
    if (!p) continue;
    const sig = JSON.stringify(p.values);
    if (seen.has(sig)) continue;
    const f = forward(q.cat, p.values, n);
    if (f.eff === null || f.eff < target) continue; // never show a profile the engine doesn't confirm
    seen.add(sig);
    out.profiles.push({ id, label, values: p.values, coaching: p.C, mentalTotal: p.M, raw: f.raw, effective: f.eff, stars: convertCoachScoreToStars(f.eff), n });
  }

  // Flexible mental totals per coaching requirement (stronger attributes compensate for weaker ones).
  const rows = [];
  if (coach.length === 1) {
    const a = coach[0];
    for (let v = bounds[a.key].max; v >= bounds[a.key].min; v--) {
      const C = a.weight * v, need = mentalFor(req - C), M = Math.max(need, mLo);
      rows.push({ coach: { [a.key]: v }, C, mentalTotal: M <= mHi ? M : null });
      if (M > mHi) break;
    }
  } else {
    const [a, b] = coach;
    const seenC = new Set();
    const pairs = combos.map((c) => c.coach).concat([]).sort((x, y) => (a.weight * y[a.key] + b.weight * y[b.key]) - (a.weight * x[a.key] + b.weight * x[b.key]) || Math.abs(x[a.key] - x[b.key]) - Math.abs(y[a.key] - y[b.key]));
    for (const p of pairs) {
      const C = a.weight * p[a.key] + b.weight * p[b.key];
      if (seenC.has(C) || Math.abs(p[a.key] - p[b.key]) > 1) continue;
      seenC.add(C);
      const need = mentalFor(req - C), M = Math.max(need, mLo);
      rows.push({ coach: p, C, mentalTotal: M });
      if (rows.length >= 8) break;
    }
    // …and the first pair on that line that no longer works.
    const last = rows[rows.length - 1];
    if (last && rows.length < 8) {
      const va = last.coach[a.key], vb = last.coach[b.key];
      const nextP = va > vb ? { [a.key]: va - 1, [b.key]: vb } : { [a.key]: va, [b.key]: vb - 1 };
      if (nextP[a.key] >= bounds[a.key].min && nextP[b.key] >= bounds[b.key].min) rows.push({ coach: nextP, C: a.weight * nextP[a.key] + b.weight * nextP[b.key], mentalTotal: null });
    }
  }
  out.flexible = rows;
  return { ...out, possible: true };
}

/** Plain-text search brief to copy. */
export function filterBrief({ jobLabel, catLabel, starsLabel, n, profile, attrLabel, flex }) {
  const lines = [jobLabel.toUpperCase(), ...(jobLabel === 'Coach' ? [`Training: ${catLabel}`] : []), `Target ${starsLabel}, ${n} ${n === 1 ? 'assignment' : 'assignments'}`];
  for (const [k, v] of Object.entries(profile.values)) lines.push(`${attrLabel(k)} ≥ ${v}`);
  if (flex) lines.push(`Alternative mental total ≥ ${flex.mentalTotal} with ${Object.entries(flex.coach).map(([k, v]) => `${attrLabel(k)} ${v}`).join(', ')}`);
  lines.push(`Expected score ${profile.effective}/100`);
  return lines.join('\n');
}
