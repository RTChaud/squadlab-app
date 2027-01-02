// Coaching Planner optimiser: the best feasible First Team allocation.
//
// Objectives, in strict priority order (compared lexicographically, higher is better):
//   1. the nine lead star ratings sorted weakest first (raise the weakest, then the next…)
//   2. total lead score out of 900 (total stars is implied by 1)
//   3. fewest extra duties (Σ max(0, duties − 1)) — spread support sensibly
//   4. fewest changes from the imported allocation
//   5. deterministic search order for anything still tied
// Constraints: each category has at least `mins[cat]` distinct coaches; each
// coach at most `cap` duties; only allowed (eligible, scored) categories;
// locked duties kept; a frozen coach keeps exactly his frozen set.
//
// Method: each coach's feasible duty sets (subsets of his allowed categories up
// to the cap, with locks) are listed with their effective scores worked out in
// advance. A local search gives a first feasible allocation (or the starting
// one, when feasible — it is never replaced by anything worse); then a
// depth-first branch and bound over the coaches (strongest first) proves it
// optimal or improves it. Bounds: each category's lead can't beat the best
// raw score still available; coverage must still be reachable. When the search
// finishes, the result is proven; when the time limit stops it, it is the best
// found. Pure and deterministic: runs in a worker, in the page or in Node.

import { effectiveForCount, convertCoachScoreToStars } from '../coachRatings.js';

const popcount = (m) => { let c = 0; while (m) { m &= m - 1; c++; } return c; };

/** Compare two keys lexicographically: > 0 when a is better. */
export function compareKeys(a, b) {
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const d = (a[i] ?? -Infinity) - (b[i] ?? -Infinity);
    if (d) return d;
  }
  return 0;
}

const starsOf = (score) => (score < 0 ? -1 : convertCoachScoreToStars(score));

/**
 * Set up a problem for search.
 * P: { cats: [catId], coaches: [{ id, raw: {cat: int|null}, allowed: [cat], locked: [cat], frozen: [cat]|null, cap }],
 *      mins: {cat: int}, baseline: {id: [cat]}, start: {id: [cat]}|null }
 */
export function prepare(P) {
  const K = P.cats.length;
  const bit = new Map(P.cats.map((c, i) => [c, 1 << i]));
  const maskOf = (cats) => (cats || []).reduce((m, c) => m | (bit.get(c) || 0), 0);
  const mins = P.cats.map((c) => Math.max(0, P.mins?.[c] | 0));
  const coaches = [...P.coaches].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)).map((c) => {
    const raw = P.cats.map((k) => (Number.isFinite(c.raw?.[k]) ? c.raw[k] : -1));
    const allowed = maskOf(c.allowed);
    const locked = maskOf(c.locked);
    const frozen = c.frozen ? maskOf(c.frozen) : null;
    const base = maskOf(P.baseline?.[c.id]);
    const cap = Math.max(0, c.cap | 0);
    const masks = [];
    if (frozen !== null) masks.push(frozen);
    else if ((locked & ~allowed) === 0 && popcount(locked) <= cap) {
      for (let m = allowed; ; m = (m - 1) & allowed) {
        if ((m & locked) === locked && popcount(m) <= cap) masks.push(m);
        if (m === 0) break;
      }
    }
    const options = masks.map((m) => {
      const n = popcount(m);
      const eff = raw.map((r, k) => ((m >> k) & 1 ? (r >= 0 ? effectiveForCount(r, n) : -1) : null));
      return { mask: m, n, eff, multi: Math.max(0, n - 1), changes: popcount(m ^ base) };
    }).sort((a, b) => a.n - b.n || a.mask - b.mask);
    const best = raw.map((r, k) => (options.some((o) => (o.mask >> k) & 1) ? Math.max(-1, ...options.filter((o) => (o.mask >> k) & 1).map((o) => o.eff[k])) : -1));
    return { id: c.id, raw, options, best, base, maxN: Math.max(0, ...options.map((o) => o.n)) };
  });
  return { K, cats: P.cats, mins, coaches, maskOf };
}

/** Full key of a complete choice (option index per coach), plus coverage shortfall. */
export function keyOf(S, choice) {
  const leads = new Array(S.K).fill(-1), counts = new Array(S.K).fill(0);
  let multi = 0, changes = 0;
  S.coaches.forEach((c, i) => {
    const o = c.options[choice[i]];
    multi += o.multi; changes += o.changes;
    for (let k = 0; k < S.K; k++) if ((o.mask >> k) & 1) { counts[k]++; if (o.eff[k] > leads[k]) leads[k] = o.eff[k]; }
  });
  let short = 0;
  for (let k = 0; k < S.K; k++) short += Math.max(0, S.mins[k] - counts[k]);
  const stars = leads.map(starsOf).sort((a, b) => a - b);
  const score = leads.reduce((s, v) => s + Math.max(0, v), 0);
  return { key: [...stars, score, -multi, -changes], short, leads, counts };
}

/** Problems a search can't overcome, found before searching: [{ kind, cat?, id?, need?, have?, message }]. */
export function diagnose(P, names = {}) {
  const S = prepare(P);
  const issues = [];
  const label = (k) => names.cat?.(S.cats[k]) || S.cats[k];
  const who = (id) => names.coach?.(id) || id;
  S.coaches.forEach((c, i) => { if (!c.options.length) issues.push({ kind: 'locks', id: c.id, message: `${who(c.id)} has more locked duties than the maximum, or a locked duty he can't take.` }); void i; });
  for (let k = 0; k < S.K; k++) {
    const have = S.coaches.filter((c) => c.options.some((o) => (o.mask >> k) & 1)).length;
    if (have < S.mins[k]) issues.push({ kind: 'eligible', cat: S.cats[k], need: S.mins[k], have, message: `${label(k)} needs ${S.mins[k]} coaches but only ${have} included coach${have === 1 ? ' is' : 'es are'} eligible. Lower its minimum or include more staff.` });
  }
  const capTotal = S.coaches.reduce((s, c) => s + c.maxN, 0), need = S.mins.reduce((s, v) => s + v, 0);
  if (capTotal < need) issues.push({ kind: 'capacity', need, have: capTotal, message: `The minimums need ${need} duties but the included coaches can take at most ${capTotal}. Raise the maximum per coach, include more staff or lower minimums.` });
  return issues;
}

/**
 * Optimise. opts: { timeLimitMs (default 8000), onProgress({ nodes, ms, best }), shouldStop() }
 * → { status: 'optimal' | 'best' | 'infeasible' | 'unknown', alloc, key, leads, counts, nodes, ms, fromStart }
 *   'optimal' = proven best; 'best' = best found before the time limit; 'infeasible' = proven none;
 *   'unknown' = none found before the time limit (not proven infeasible).
 */
export function optimise(P, opts = {}) {
  const t0 = Date.now();
  const limit = opts.timeLimitMs ?? 8000;
  const S = prepare(P);
  const N = S.coaches.length, K = S.K;
  if (S.coaches.some((c) => !c.options.length)) return { status: 'infeasible', alloc: null, nodes: 0, ms: 0, reason: 'locks' };
  // Counting arguments that already prove there is no solution.
  for (let k = 0; k < K; k++) if (S.coaches.filter((c) => c.options.some((o) => (o.mask >> k) & 1)).length < S.mins[k]) return { status: 'infeasible', alloc: null, nodes: 0, ms: 0, reason: 'eligible' };
  if (S.coaches.reduce((s2, c) => s2 + c.maxN, 0) < S.mins.reduce((s2, v) => s2 + v, 0)) return { status: 'infeasible', alloc: null, nodes: 0, ms: 0, reason: 'capacity' };
  const toAlloc = (choice) => {
    const out = {};
    S.coaches.forEach((c, i) => { const m = c.options[choice[i]].mask; if (m) out[c.id] = S.cats.filter((_, k) => (m >> k) & 1); });
    return out;
  };

  // Incumbent: the starting allocation when it is feasible under these constraints.
  let inc = null, incChoice = null, fromStart = false;
  if (P.start) {
    const choice = S.coaches.map((c) => c.options.findIndex((o) => o.mask === S.maskOf(P.start[c.id])));
    if (choice.every((x) => x >= 0)) { const e = keyOf(S, choice); if (e.short === 0) { inc = e; incChoice = choice; fromStart = true; } }
  }

  // Local search (best single-coach change, repeated): coverage first, then the key.
  const ext = (e) => [-e.short, ...e.key];
  let cur = S.coaches.map((c) => (P.start ? Math.max(0, c.options.findIndex((o) => o.mask === S.maskOf(P.start[c.id]))) : 0));
  let curE = keyOf(S, cur);
  for (let pass = 0; pass < 60 && Date.now() - t0 < limit / 3; pass++) {
    let bestGain = null, bestI = -1, bestO = -1;
    for (let i = 0; i < N; i++) {
      const keep = cur[i];
      for (let o = 0; o < S.coaches[i].options.length; o++) {
        if (o === keep) continue;
        cur[i] = o;
        const e = keyOf(S, cur);
        if (compareKeys(ext(e), ext(curE)) > 0 && (!bestGain || compareKeys(ext(e), ext(bestGain)) > 0)) { bestGain = e; bestI = i; bestO = o; }
      }
      cur[i] = keep;
    }
    if (!bestGain) break;
    cur[bestI] = bestO; curE = bestGain;
  }
  if (curE.short === 0 && (!inc || compareKeys(curE.key, inc.key) > 0)) { inc = curE; incChoice = [...cur]; fromStart = false; }

  // Branch and bound over who leads each category (see leadSearch).
  const res = leadSearch(S, inc, { t0, limit, opts });
  if (res.inc) { inc = res.inc; incChoice = null; fromStart = false; }
  const ms = Date.now() - t0;
  if (!inc) return { status: res.stopped ? 'unknown' : res.fallback ? 'unknown' : 'infeasible', alloc: null, nodes: res.nodes, ms };
  const alloc = incChoice ? toAlloc(incChoice) : res.alloc;
  return { status: res.stopped || res.fallback ? 'best' : 'optimal', alloc, key: inc.key, leads: inc.leads, counts: inc.counts, nodes: res.nodes, ms, fromStart };
}

/** Key of an allocation given as one duty mask per coach. */
function keyOfMasks(S, masks) {
  const leads = new Array(S.K).fill(-1), counts = new Array(S.K).fill(0);
  let multi = 0, changes = 0;
  S.coaches.forEach((c, i) => {
    const m = masks[i], n = popcount(m);
    multi += Math.max(0, n - 1); changes += popcount(m ^ c.base);
    for (let k = 0; k < S.K; k++) if ((m >> k) & 1) {
      counts[k]++;
      const e = c.raw[k] >= 0 ? effectiveForCount(c.raw[k], n) : -1;
      if (e > leads[k]) leads[k] = e;
    }
  });
  let short = 0;
  for (let k = 0; k < S.K; k++) short += Math.max(0, S.mins[k] - counts[k]);
  const stars = leads.map(starsOf).sort((a, b) => a - b);
  return { key: [...stars, leads.reduce((s, v) => s + Math.max(0, v), 0), -multi, -changes], short, leads, counts };
}

/**
 * Min-cost flow for coverage: each category still needs `demand[k]` distinct
 * coaches; coach i can add up to capLeft[i] duties from allowed[i] (bits).
 * Required coverage first; then, among equal choices, the fewest extra duties
 * (a coach's second duty onwards costs BIG) and the fewest changes from the
 * imported allocation (an imported duty −1, a new one +1). A coach with no
 * other duty also keeps an imported one when that is free — one fewer edit.
 * Returns extra masks per coach, or null when coverage can't be met.
 */
function coverFlow(S, demand, cand) {
  const BIG = 1000, HUGE = 1e7;
  const K = S.K, M = cand.length;
  const V = M + K + 2, src = 0, sink = V - 1;
  const to = [], cap = [], cost = [], head = new Array(V).fill(-1), next = [];
  const add = (u, v, c, w) => { to.push(v); cap.push(c); cost.push(w); next.push(head[u]); head[u] = to.length - 1; to.push(u); cap.push(0); cost.push(-w); next.push(head[v]); head[v] = to.length - 1; };
  cand.forEach((x, i) => {
    for (let t = 1; t <= x.capLeft; t++) add(src, 1 + i, 1, x.used + t >= 2 ? BIG : 0);
    for (let k = 0; k < K; k++) if ((x.allowed >> k) & 1) add(1 + i, 1 + M + k, 1, (S.coaches[x.ci].base >> k) & 1 ? -1 : 1);
  });
  const reqArc = [];
  let need = 0;
  for (let k = 0; k < K; k++) {
    if (demand[k] > 0) { add(1 + M + k, sink, demand[k], -HUGE); reqArc.push(to.length - 2); need += demand[k]; }
    add(1 + M + k, sink, M, 0);
  }
  for (;;) {
    const dist = new Array(V).fill(Infinity), inq = new Array(V).fill(false), prev = new Array(V).fill(-1);
    dist[src] = 0; const q = [src]; inq[src] = true;
    while (q.length) {
      const u = q.shift(); inq[u] = false;
      for (let e = head[u]; e !== -1; e = next[e]) if (cap[e] > 0 && dist[u] + cost[e] < dist[to[e]]) { dist[to[e]] = dist[u] + cost[e]; prev[to[e]] = e; if (!inq[to[e]]) { inq[to[e]] = true; q.push(to[e]); } }
    }
    if (dist[sink] === Infinity || dist[sink] >= 0) break;
    for (let v = sink; v !== src; v = to[prev[v] ^ 1]) { cap[prev[v]] -= 1; cap[prev[v] ^ 1] += 1; }
  }
  const met = reqArc.reduce((s2, e) => s2 + cap[e ^ 1], 0);
  if (met < need) return null;
  const extra = new Array(M).fill(0);
  cand.forEach((x, i) => {
    for (let e = head[1 + i]; e !== -1; e = next[e]) { const v = to[e]; if (v > M && v <= M + K && (e & 1) === 0 && cap[e] === 0) extra[i] |= 1 << (v - 1 - M); }
  });
  return extra;
}

/**
 * Branch and bound on leads: for each category (hardest first), which coach
 * leads it. A lead's score uses his number of duties (led + locked/frozen),
 * so the bound includes the multiple-duty penalty. Coverage at a leaf comes
 * from coaches who lead nothing, through a min-cost flow (fewest extra duties,
 * then fewest changes); leaders never take extra support duties there, which
 * only raises their scores. If a leaf's coverage needs leaders' help, it is
 * still completed (leaders last) but the result can't be called proven.
 */
function leadSearch(S, incIn, { t0, limit, opts }) {
  const K = S.K, N = S.coaches.length;
  let inc = incIn, best = null, nodes = 0, stopped = false, fallback = false, lastReport = t0;
  const C = S.coaches.map((c, i) => {
    const allowed = c.options.reduce((m, o) => m | o.mask, 0);
    const frozen = c.options.length === 1 && c.options[0].mask !== 0 && !c.options.some((o) => o.mask === 0) ? c.options[0].mask : null;
    const forced = c.options.reduce((m, o) => m & o.mask, allowed);
    return { i, allowed, frozen, forced, cap: c.maxN };
  });
  const canLead = (j, k) => (C[j].frozen !== null ? (C[j].frozen >> k) & 1 : (C[j].allowed >> k) & 1) && S.coaches[j].raw[k] >= 0;
  const nWith = (j, T) => (C[j].frozen !== null ? popcount(C[j].frozen) : popcount(T | C[j].forced));
  const order = [...Array(K).keys()].sort((a, b) => {
    const ca = C.filter((x) => canLead(x.i, a)), cb = C.filter((x) => canLead(x.i, b));
    const ma = Math.max(-1, ...ca.map((x) => S.coaches[x.i].raw[a])), mb = Math.max(-1, ...cb.map((x) => S.coaches[x.i].raw[b]));
    return ma - mb || ca.length - cb.length || a - b;
  });
  const T = new Array(N).fill(0);
  const leadOf = new Array(K).fill(-1);
  const baseChangesForced = C.reduce((s, x) => s + popcount((x.frozen ?? x.forced) & ~S.coaches[x.i].base), 0);

  const valueOf = (k) => { const j = leadOf[k]; return j < 0 ? -1 : effectiveForCount(S.coaches[j].raw[k], nWith(j, T[j])); };
  const boundKey = (d) => {
    const v = new Array(K);
    for (let k = 0; k < K; k++) v[k] = -1;
    for (let x = 0; x < d; x++) v[order[x]] = valueOf(order[x]);
    for (let x = d; x < K; x++) {
      const k = order[x];
      let b = -1;
      for (let j = 0; j < N; j++) {
        if (!canLead(j, k)) continue;
        const Tn = T[j] | (1 << k), n = nWith(j, Tn);
        if (C[j].frozen === null && n > C[j].cap) continue;
        const e = effectiveForCount(S.coaches[j].raw[k], n);
        if (e > b) b = e;
      }
      v[k] = b;
    }
    let multi = 0, changes = baseChangesForced;
    for (let j = 0; j < N; j++) { multi += Math.max(0, nWith(j, T[j]) - 1); changes += popcount(T[j] & ~C[j].forced & ~(C[j].frozen ?? 0) & ~S.coaches[j].base); }
    return [...v.map(starsOf).sort((a, b) => a - b), v.reduce((s, x) => s + Math.max(0, x), 0), -multi, -changes];
  };

  const leaf = () => {
    // Duties so far: leaders' led + forced; everyone's forced/frozen.
    const masks = C.map((x, j) => (x.frozen !== null ? x.frozen : (T[j] | x.forced)));
    const counts = new Array(K).fill(0);
    masks.forEach((m) => { for (let k = 0; k < K; k++) if ((m >> k) & 1) counts[k]++; });
    const demand = counts.map((c, k) => S.mins[k] - c);
    {
      const free = C.filter((x, j) => x.frozen === null && T[j] === 0 && x.cap - popcount(x.forced) > 0)
        .map((x) => ({ ci: x.i, used: popcount(x.forced), capLeft: x.cap - popcount(x.forced), allowed: x.allowed & ~x.forced }));
      let extra = coverFlow(S, demand, free);
      let cand = free;
      if (!extra && demand.some((x) => x > 0)) {
        // Leaders have to help: allowed, but the result is no longer proven best.
        cand = C.filter((x) => x.frozen === null && x.cap - popcount(masks[x.i]) > 0)
          .map((x) => ({ ci: x.i, used: popcount(masks[x.i]), capLeft: x.cap - popcount(masks[x.i]), allowed: x.allowed & ~masks[x.i] }));
        extra = coverFlow(S, demand, cand);
        if (!extra) return;
        fallback = true;
      }
      cand.forEach((x, i) => { masks[x.ci] |= extra[i]; });
    }
    const e = keyOfMasks(S, masks);
    if (e.short === 0 && (!inc || compareKeys(e.key, inc.key) > 0)) {
      inc = e; best = masks.slice();
    }
  };

  const dfs = (d) => {
    if (stopped) return;
    if ((++nodes & 255) === 0) {
      const now = Date.now();
      if (now - t0 > limit || opts.shouldStop?.()) { stopped = true; return; }
      if (opts.onProgress && now - lastReport > 200) { lastReport = now; opts.onProgress({ nodes, ms: now - t0, best: inc?.key || null }); }
    }
    if (inc && compareKeys(boundKey(d), inc.key) <= 0) return;
    if (d === K) { leaf(); return; }
    const k = order[d];
    const cands = [];
    for (let j = 0; j < N; j++) {
      if (!canLead(j, k)) continue;
      const Tn = T[j] | (1 << k), n = nWith(j, Tn);
      if (C[j].frozen === null && n > C[j].cap) continue;
      cands.push([j, effectiveForCount(S.coaches[j].raw[k], n)]);
    }
    cands.sort((a, b) => b[1] - a[1] || (S.coaches[a[0]].id < S.coaches[b[0]].id ? -1 : 1));
    for (const [j] of cands) {
      const keep = T[j];
      T[j] |= 1 << k; leadOf[k] = j;
      dfs(d + 1);
      T[j] = keep; leadOf[k] = -1;
      if (stopped) return;
    }
    // No designated lead (coverage coaches, if any, still lead it at the leaf): sometimes the only feasible way.
    dfs(d + 1);
  };
  dfs(0);
  const alloc = best ? Object.fromEntries(best.map((m, j) => [S.coaches[j].id, S.cats.filter((_, k) => (m >> k) & 1)]).filter(([, cats]) => cats.length)) : null;
  return { inc: best ? inc : null, alloc, nodes, stopped, fallback };
}

/** Exhaustive search for tests: same key, every combination. */
export function bruteForce(P) {
  const S = prepare(P);
  if (S.coaches.some((c) => !c.options.length)) return null;
  let best = null, bestChoice = null;
  const choice = new Array(S.coaches.length).fill(0);
  const rec = (i) => {
    if (i === S.coaches.length) { const e = keyOf(S, choice); if (e.short === 0 && (!best || compareKeys(e.key, best.key) > 0)) { best = e; bestChoice = [...choice]; } return; }
    for (let o = 0; o < S.coaches[i].options.length; o++) { choice[i] = o; rec(i + 1); }
  };
  rec(0);
  return best && { key: best.key, choice: bestChoice };
}
