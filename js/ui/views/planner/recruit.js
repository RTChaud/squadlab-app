// Coaching Planner → Recruitment: priorities, Find a Coach (minimum FM27 search
// filters for a target rating), Replace a Coach (departure impact and
// replacement targets) and Staff Importance. Heavy analyses run on request,
// in the worker, cancellable.

import { h } from '../../dom.js';
import { stepper } from '../../components/filterSheet.js';
import { openSheet } from '../../components/sheet.js';
import { copyToClipboard } from '../../components/listExportSheet.js';
import { toast } from '../../components/feedback.js';
import { formatGameDate } from '../../../data/snapshot.js';
import { formatMoneyDisplay } from '../../../data/money.js';
import { STAFF_ATTR_BY_KEY } from '../../../data/staff.js';
import { convertCoachScoreToStars } from '../../../data/coachRatings.js';
import { catLabel, CAT_IDS, evaluate, hireJobFor, JOB_LABEL } from '../../../data/planner/pool.js';
import { solveSearch, scoreForStars, nextTarget, TARGET_STARS, filterBrief, requiredRaw } from '../../../data/planner/inverse.js';
import { departureImpact, replacementOptions, staffImportance, recruitmentPriorities, IMPORTANCE_CLASSES } from '../../../data/planner/analysis.js';
import { buildProblem } from '../../../data/planner/problem.js';
import { diagnose } from '../../../data/planner/optimiser.js';
import { runOptimise, cancelAll } from '../../../data/planner/runner.js';
import { fmtStars, chip, numDelta } from './ui.js';
import { optSignature } from './opt.js';

const label = (k) => STAFF_ATTR_BY_KEY[k]?.label || k;
const short = (k) => ({ tactical_knowledge: 'TKn', set_pieces: 'SP', goalkeeping: 'GK', determination: 'Det', authority: 'Aut', motivating: 'Mot' }[k] || label(k).slice(0, 3));
const starsText = (s) => `${Number.isInteger(s) ? s : s.toFixed(1)} star${s === 1 ? '' : 's'}`;
const run = (P) => runOptimise(P, { timeLimitMs: 4000 });
const analysisCtx = (ctx) => ({ rows: ctx.rows, manualFor: ctx.manualFor, state: ctx.working, settings: ctx.working.settings });

export function RecruitmentTab(ctx) {
  const R = ctx.session.recruit;
  const sub = ['find', 'replace', 'importance'].includes(ctx.prefs.sub) ? ctx.prefs.sub : 'find';
  const subs = h('div', { class: 'seg seg-fill pl-subtabs', role: 'tablist', 'aria-label': 'Recruitment' }, [['find', 'Find a Coach'], ['replace', 'Replace a Coach'], ['importance', 'Staff Importance']].map(([id, text]) => h('button', {
    type: 'button', role: 'tab', class: `seg-btn${sub === id ? ' on' : ''}`, 'aria-selected': String(sub === id), dataset: { sub: id }, onclick: () => { ctx.prefs.sub = id; ctx.savePrefs(); ctx.redraw(); } }, text)));
  const content = sub === 'replace' ? ReplaceCoach(ctx, R) : sub === 'importance' ? Importance(ctx, R) : FindCoach(ctx, R);
  return h('div', { class: 'stack pl-recruit' }, Priorities(ctx, R), subs, content);
}

const busyRow = (id, text) => h('div', { class: 'pl-run-status' }, h('p', { class: 'pl-progress', id, role: 'status' }, text), h('button', { type: 'button', class: 'btn btn-secondary pl-btn', onclick: () => { cancelAll(); } }, 'Cancel'));
const staleNote = (ctx, x) => (x && x.sig !== optSignature(ctx.working) ? h('p', { class: 'muted small' }, 'The simulation or settings changed since — run it again.') : null);

// ---- Priorities ---------------------------------------------------------------------------------

function Priorities(ctx, R) {
  const p = R.priorities, unit = ctx.unit();
  const go = async () => {
    R.priorities = { running: true, step: 0 }; ctx.redraw();
    const out = await recruitmentPriorities(run, analysisCtx(ctx), { onStep: (i, n) => { const el = document.getElementById('pl-prio-progress'); if (el) el.textContent = `Trying hires… ${i} of ${n}`; } });
    R.priorities = { result: out, sig: optSignature(ctx.working) }; ctx.redraw();
  };
  const body = p?.running ? [busyRow('pl-prio-progress', 'Optimising the current staff…')]
    : p?.result ? [staleNote(ctx, p), p.result.list.length ? h('ol', { class: 'pl-prio', id: 'pl-prio' }, p.result.list.map((x) => h('li', { class: 'pl-prio-item', dataset: { cat: x.cat } },
      h('p', { class: 'pl-prio-h' }, catLabel(x.cat), ' ', chip(x.nowScore, unit, { muted: true }), ' → ', h('span', { class: 'pl-strong' }, fmtStars(x.target))),
      h('p', { class: 'muted small' }, `${x.gain.totalStars > 0 ? '+' : ''}${x.gain.totalStars} total stars, weakest ${fmtStars(x.result.ev.summary.min)} · ${x.hire.name.replace('Target — ', '')}`),
      h('p', { class: 'pl-filters-inline' }, Object.entries(x.hire.attrs).map(([k, v]) => `${short(k)} ≥ ${v}`).join(' · ')),
      x.freed.length ? h('p', { class: 'muted small' }, `Could free: ${x.freed.map((id) => ctx.pool().byId.get(id)?.name || '—').join(', ')}`) : null,
      h('button', { type: 'button', class: 'chip-clear', onclick: () => { R.find = { cat: x.cat, mode: 'stars', stars: x.target, n: 1, bounds: {} }; ctx.prefs.sub = 'find'; ctx.savePrefs(); ctx.redraw(); } }, 'View Required Filters')))) : h('p', { class: 'muted small', id: 'pl-prio-none' }, 'No hire improves the optimised staff under these settings.')]
      : [h('p', { class: 'muted small' }, 'The hires that would improve your best possible allocation the most.')];
  return h('div', { class: 'card pl-card', id: 'pl-priorities' }, h('div', { class: 'pl-card-h' }, h('h2', { class: 'cl-h' }, 'Recruitment priorities'),
    p?.running ? null : h('button', { type: 'button', class: 'btn btn-secondary pl-btn', id: 'pl-prio-run', onclick: go }, p?.result ? 'Refresh' : 'Find priorities')), ...body);
}

// ---- Find a Coach -------------------------------------------------------------------------------

function FindCoach(ctx, R) {
  const unit = ctx.unit();
  const ev = ctx.evalSim();
  const pool = ctx.pool();
  if (!R.find) {
    const weakest = [...ev.cats].sort((a, b) => (a.stars ?? 0) - (b.stars ?? 0) || CAT_IDS.indexOf(a.cat) - CAT_IDS.indexOf(b.cat))[0];
    R.find = { cat: weakest.cat, mode: 'stars', stars: nextTarget(weakest.stars), score: null, n: 1, bounds: {} };
  }
  const F = R.find;
  const target = F.mode === 'score' ? Math.max(1, Math.min(100, F.score || scoreForStars(F.stars))) : scoreForStars(F.stars);
  const sol = solveSearch({ cat: F.cat, target, n: F.n, bounds: F.bounds });
  const base = solveSearch({ cat: F.cat, target, n: F.n });
  const set = (patch) => { Object.assign(F, patch); ctx.redraw(); };
  const cur = ev.byCat[F.cat];
  const jobId = hireJobFor(F.cat), jobLabel = JOB_LABEL[jobId];

  const inputs = h('div', { class: 'card pl-card pl-find-in' },
    h('label', { class: 'field-label', for: 'pl-find-cat' }, 'Training category'),
    h('select', { class: 'select', id: 'pl-find-cat', onchange: (e) => { const c = e.target.value; set({ cat: c, stars: nextTarget(ev.byCat[c].stars), bounds: {} }); } }, CAT_IDS.map((c) => h('option', { value: c, selected: c === F.cat }, catLabel(c)))),
    h('div', { class: 'pl-find-row' },
      h('div', {}, h('label', { class: 'field-label', for: 'pl-find-target' }, 'Target'),
        h('select', { class: 'select', id: 'pl-find-target', onchange: (e) => { const v = e.target.value; if (v === 'score') set({ mode: 'score', score: target }); else set({ mode: 'stars', stars: Number(v) }); } },
          [0.5, 1, 1.5, 2, 2.5, ...TARGET_STARS].map((s) => h('option', { value: String(s), selected: F.mode === 'stars' && F.stars === s }, starsText(s))), h('option', { value: 'score', selected: F.mode === 'score' }, 'Exact score'))),
      F.mode === 'score' ? h('div', {}, h('label', { class: 'field-label', for: 'pl-find-score' }, 'Score'), stepper({ id: 'pl-find-score', value: String(target), min: 1, max: 100, start: target, label: 'Minimum score', onInput: (v) => { const n = Number(v); if (Number.isInteger(n) && n >= 1 && n <= 100) { F.score = n; clearTimeout(F.t); F.t = setTimeout(() => ctx.redraw(), 450); } } })) : null,
      h('div', {}, h('label', { class: 'field-label', for: 'pl-find-n' }, 'Duties'), stepper({ id: 'pl-find-n', value: String(F.n), min: 1, max: 9, start: F.n, label: 'Expected duties', onInput: (v) => { const n = Number(v); if (Number.isInteger(n) && n >= 1 && n <= 9) { F.n = n; clearTimeout(F.t); F.t = setTimeout(() => ctx.redraw(), 450); } } }))));

  // Where the category stands.
  const eligible = pool.coaches.filter((c) => c.eligible.includes(F.cat) && c.raw[F.cat] !== null && !c.hypo);
  const bestEmployed = [...eligible].sort((a, b) => b.raw[F.cat] - a.raw[F.cat])[0];
  const opt = ctx.session.opt?.res?.alloc ? evaluate(pool, ctx.session.opt.res.alloc).byCat[F.cat] : null;
  const line = (k, ...v) => h('div', { class: 'pl-kv' }, h('span', { class: 'pl-kv-k' }, k), h('span', { class: 'pl-kv-v' }, ...v));
  const name = (id) => pool.byId.get(id)?.name || '—';
  const capable = eligible.filter((c) => c.raw[F.cat] >= target).sort((a, b) => b.raw[F.cat] - a.raw[F.cat]);
  const status = h('div', { class: 'card pl-card', id: 'pl-find-now' },
    line('Current lead', cur.lead ? `${name(cur.lead)} ` : 'Unassigned ', chip(cur.score, unit)),
    line('Best employed (alone on it)', bestEmployed ? `${bestEmployed.name} ` : '—', bestEmployed ? chip(bestEmployed.raw[F.cat], unit, { muted: true, label: 'Pot.' }) : ''),
    line('After re-allocation', opt ? `${name(opt.lead)} ` : 'Run Optimisation ', opt ? chip(opt.score, unit) : ''),
    line('Target', `${target}/100 (${fmtStars(convertCoachScoreToStars(target))}) with ${F.n} dut${F.n === 1 ? 'y' : 'ies'}`),
    line('Raw score needed', sol.required === null ? 'Not reachable' : `${sol.required}/100`),
    line('Gap to the current lead', cur.score === null ? '—' : numDelta(target - cur.score)),
    capable.length ? h('div', { class: 'pl-note pl-capable', id: 'pl-capable' }, h('p', {}, 'Already at the club, if this were their only duty:'),
      h('ul', {}, capable.map((c) => h('li', {}, `${c.name} `, chip(c.raw[F.cat], unit, { label: 'Pot.' }), (ctx.working.alloc[c.id] || []).filter((x) => x !== F.cat).length ? h('span', { class: 'muted small' }, ` — now also on ${(ctx.working.alloc[c.id] || []).filter((x) => x !== F.cat).map(catLabel).join(', ')}, which would lose him`) : null))),
      h('p', { class: 'muted small' }, 'That is each coach’s individual potential; whether the club can afford it overall is what Optimisation works out.')) : null);

  if (base.required === null || !base.possible) {
    return h('div', { class: 'stack' }, inputs, status, h('div', { class: 'card pl-warn', id: 'pl-find-impossible' }, h('p', { class: 'pl-warn-h' }, 'Not reachable'), h('p', {}, base.reason || sol.reason)));
  }

  // Recommended profiles.
  const keys = base.attrs.map((a) => a.key);
  const profTable = (list, id) => h('div', { class: 'pl-table-wrap' }, h('table', { class: 'pl-table', id },
    h('thead', {}, h('tr', {}, h('th', {}, 'Profile'), ...keys.map((k) => h('th', { title: label(k) }, short(k))), h('th', {}, 'Score'))),
    h('tbody', {}, list.map((p) => h('tr', { dataset: { profile: p.id } }, h('td', { class: 'pl-prof-name' }, p.label), ...keys.map((k) => h('td', {}, String(p.values[k]))), h('td', {}, `${p.effective} `, h('span', { class: 'muted' }, fmtStars(p.stars))))))));
  const profiles = h('div', { class: 'card pl-card' }, h('h2', { class: 'cl-h' }, 'FM27 search filters'), h('p', { class: 'muted small' }, `Minimums to enter as staff search filters (${jobLabel}, ${F.n} dut${F.n === 1 ? 'y' : 'ies'}). Each set is enough on its own.`), profTable(base.profiles, 'pl-profiles'));

  // Flexible mental totals.
  const flex = h('div', { class: 'card pl-card' }, h('h2', { class: 'cl-h' }, 'Flexible mental requirement'),
    h('p', { class: 'muted small' }, 'Determination + Authority + Motivating combined: stronger attributes compensate for weaker ones, so any split reaching the total works — unlike the individual filters above.'),
    h('ul', { class: 'pl-flex', id: 'pl-flex' }, base.flexible.map((r) => h('li', { class: r.mentalTotal === null ? 'impossible' : '' },
      h('span', {}, Object.entries(r.coach).map(([k, v]) => `${label(k)} ${v}`).join(' · ')),
      h('span', { class: 'pl-strong' }, r.mentalTotal === null ? 'Impossible' : `total ≥ ${r.mentalTotal}`)))));

  // Filter builder.
  const B = F.bounds;
  const bRow = (a) => {
    const b = { min: B[a.key]?.min ?? 1, max: B[a.key]?.max ?? 20 };
    const setB = (patch) => { F.bounds = { ...B, [a.key]: { ...b, ...patch } }; clearTimeout(F.t); F.t = setTimeout(() => ctx.redraw(), 450); };
    const need = sol.atLeast[a.key];
    return h('li', { class: 'pl-fb-row', dataset: { attr: a.key } },
      h('span', { class: 'pl-fb-k' }, label(a.key), h('span', { class: `pl-fb-need${need === null ? ' bad' : ''}` }, need === null ? 'can’t reach' : `needs ≥ ${need}`)),
      h('div', { class: 'pl-fb-steps' },
        stepper({ id: `pl-fb-min-${a.key}`, value: String(b.min), min: 1, max: 20, start: b.min, label: `${label(a.key)} minimum`, onInput: (v) => { const n = Number(v); if (Number.isInteger(n) && n >= 1 && n <= 20) setB({ min: n, max: Math.max(n, b.max) }); } }),
        stepper({ id: `pl-fb-max-${a.key}`, value: String(b.max), min: 1, max: 20, start: b.max, label: `${label(a.key)} maximum`, onInput: (v) => { const n = Number(v); if (Number.isInteger(n) && n >= 1 && n <= 20) setB({ max: n, min: Math.min(n, b.min) }); } })));
  };
  const chosen = (sol.possible && sol.profiles.find((p) => p.id === 'balanced')) || base.profiles.find((p) => p.id === 'balanced') || base.profiles[0];
  const builder = h('div', { class: 'card pl-card', id: 'pl-builder' }, h('div', { class: 'pl-card-h' }, h('h2', { class: 'cl-h' }, 'Filter builder'),
    h('button', { type: 'button', class: 'chip-clear', id: 'pl-fb-reset', onclick: () => set({ bounds: {} }) }, 'Reset Filters')),
    h('p', { class: 'muted small' }, 'Set a minimum and maximum for any attribute (equal values lock it). The rest recalculates.'),
    h('div', { class: 'pl-fb-head' }, h('span', {}), h('span', {}, 'Min'), h('span', {}, 'Max')),
    h('ul', { class: 'pl-fb' }, base.attrs.map(bRow)),
    sol.possible ? h('p', { class: 'pl-fb-result', id: 'pl-fb-result' }, 'Sufficient: ', Object.entries(sol.profiles[0].values).map(([k, v]) => `${short(k)} ≥ ${v}`).join(' · '), ` → ${sol.profiles[0].effective}/100`)
      : h('div', { class: 'pl-warn', id: 'pl-fb-infeasible' }, h('p', {}, sol.reason), sol.relax.length ? h('p', {}, `To make it possible: ${sol.relax.map((r) => `allow ${label(r.key)} up to ${r.to}`).join(', or ')}.`) : h('p', {}, 'Raise the target’s limits or lower the target.')));

  const copy = h('button', { type: 'button', class: 'btn btn-primary btn-block', id: 'pl-copy-filters', onclick: async () => {
    const flexRow = base.flexible.find((r) => Object.entries(r.coach).every(([k, v]) => chosen.values[k] === v) && r.mentalTotal !== null);
    const text = filterBrief({ jobLabel, catLabel: catLabel(F.cat), starsLabel: F.mode === 'score' ? `${target}/100` : starsText(F.stars), n: F.n, profile: chosen, attrLabel: label, flex: flexRow });
    const okc = await copyToClipboard(text); toast(okc ? 'Filters copied' : 'Couldn’t copy', okc ? 'ok' : 'error');
  } }, 'Copy Filters');
  return h('div', { class: 'stack' }, inputs, status, profiles, flex, builder, copy);
}

// ---- Replace a Coach ----------------------------------------------------------------------------

function ReplaceCoach(ctx, R) {
  const unit = ctx.unit();
  const pool = ctx.pool();
  const coaches = pool.coaches.filter((c) => !c.hypo && c.r);
  if (!coaches.length) return h('p', { class: 'muted small' }, 'No coaches.');
  R.replace = R.replace || {};
  const X = R.replace;
  if (!X.id || !pool.byId.get(X.id)) X.id = (coaches.find((c) => (ctx.working.alloc[c.id] || []).length) || coaches[0]).id;
  const c = pool.byId.get(X.id);
  const ev = ctx.evalSim();
  const duties = ctx.working.alloc[c.id] || [];
  const best = [...c.scorable].sort((a, b) => c.raw[b] - c.raw[a]).slice(0, 3);
  const pick = h('select', { class: 'select', id: 'pl-rep-coach', onchange: (e) => { R.replace = { id: e.target.value }; ctx.redraw(); } }, coaches.map((x) => h('option', { value: x.id, selected: x.id === c.id }, x.name)));
  const info = h('div', { class: 'card pl-card', id: 'pl-rep-info' },
    h('div', { class: 'pl-kv' }, h('span', { class: 'pl-kv-k' }, 'Job'), h('span', { class: 'pl-kv-v' }, c.jobTitle)),
    h('div', { class: 'pl-kv' }, h('span', { class: 'pl-kv-k' }, 'Duties'), h('span', { class: 'pl-kv-v' }, duties.length ? duties.map((cat) => h('span', { class: 'pl-duty-chip' }, `${catLabel(cat)} `, chip(ev.perCoach[c.id]?.eff[cat], unit))) : 'None')),
    h('div', { class: 'pl-kv' }, h('span', { class: 'pl-kv-k' }, 'Strongest'), h('span', { class: 'pl-kv-v' }, best.length ? best.map((cat) => h('span', { class: 'pl-duty-chip' }, `${catLabel(cat)} `, chip(c.raw[cat], unit, { muted: true, label: 'Pot.' }))) : 'Not rated')),
    h('div', { class: 'pl-kv' }, h('span', { class: 'pl-kv-k' }, 'Contract'), h('span', { class: 'pl-kv-v' }, c.r.end ? `Until ${formatGameDate(c.r.end)}` : '—')),
    h('div', { class: 'pl-kv' }, h('span', { class: 'pl-kv-k' }, 'Wage'), h('span', { class: 'pl-kv-v' }, c.r.monthly !== null ? `${formatMoneyDisplay(c.r.monthly)}/month` : '—')));
  const go = async () => {
    R.replace = { id: c.id, running: true }; ctx.redraw();
    const actx = { ...analysisCtx(ctx), poolCoach: c };
    const impact = await departureImpact(run, actx, c.id);
    const el = () => document.getElementById('pl-rep-progress');
    if (el()) el().textContent = 'Looking for replacement targets…';
    const reps = impact.base.ev ? await replacementOptions(run, actx, c.id, impact, { onStep: (i) => { if (el()) el().textContent = `Looking for replacement targets… ${i}`; } }) : { options: [] };
    R.replace = { id: c.id, impact, reps, sig: optSignature(ctx.working) }; ctx.redraw();
  };
  const out = [h('label', { class: 'field-label', for: 'pl-rep-coach' }, 'Coach'), pick, info];
  if (X.running) out.push(busyRow('pl-rep-progress', `Optimising with and without ${c.name}…`));
  else out.push(h('button', { type: 'button', class: 'btn btn-primary btn-block', id: 'pl-rep-run', disabled: !c.scorable.length, onclick: go }, 'Analyse Replacement'));
  if (!c.scorable.length) out.push(h('p', { class: 'muted small' }, 'Not rated: missing coaching attributes.'));
  if (X.impact) out.push(ReplaceResults(ctx, X, c, unit));
  return h('div', { class: 'stack' }, ...out);
}

function ReplaceResults(ctx, X, c, unit) {
  const { impact, reps } = X;
  const pool = ctx.pool();
  const name = (id) => pool.byId.get(id)?.name || '—';
  const parts = [staleNote(ctx, X)];
  const proven = impact.base.proven && impact.dep.proven;
  parts.push(h('p', { class: 'muted small' }, proven ? 'Both allocations are proven best for the current settings.' : 'At least one search stopped at its time limit: figures are the best found.'));
  if (impact.dropped.locks.length || impact.dropped.frozen) parts.push(h('p', { class: 'pl-note' }, `Ignored for this scenario: ${[impact.dropped.locks.length ? `his locked duties (${impact.dropped.locks.map(catLabel).join(', ')})` : null, impact.dropped.frozen ? 'his frozen allocation' : null].filter(Boolean).join(' and ')}.`));
  if (impact.inconclusive) parts.push(h('p', { class: 'pl-warn' }, 'Inconclusive: the searches didn’t finish, so the comparison may not be reliable.'));
  if (!impact.dep.ev) {
    const issues = diagnose(buildProblem(pool, { ...ctx.working, alloc: {} }, ctx.working.settings, { drop: [c.id] }), { cat: catLabel });
    parts.push(h('div', { class: 'pl-warn', id: 'pl-rep-coverage' }, h('p', { class: 'pl-warn-h' }, `Without ${c.name} the minimum coverage can’t be met`), ...issues.map((x) => h('p', {}, x.message))));
    return h('div', { class: 'card pl-card pl-rep-res', id: 'pl-rep-res' }, ...parts);
  }
  const d = impact.diff, a = impact.base.ev.summary, b = impact.dep.ev.summary;
  const row = (k, va, vb, dd) => h('div', { class: 'pl-m-row' }, h('span', { class: 'pl-m-k' }, k), h('span', {}, va), h('span', {}, vb, ' ', dd));
  parts.push(h('div', { class: 'pl-metrics', id: 'pl-rep-metrics' },
    h('div', { class: 'pl-m-row pl-m-head' }, h('span', {}), h('span', {}, 'With him'), h('span', {}, 'Without')),
    row('Total stars', `${a.total}/45`, `${b.total}/45`, numDelta(d.totalStars)),
    row('Weakest', fmtStars(a.min), fmtStars(b.min), numDelta(d.minStars)),
    row('Average', a.avg.toFixed(2), b.avg.toFixed(2), numDelta(+d.avgStars.toFixed(2), 2)),
    row('Lead score', `${a.scoreTotal}/900`, `${b.scoreTotal}/900`, numDelta(d.score))));
  parts.push(d.affected.length ? h('ul', { class: 'pl-affected', id: 'pl-rep-affected' }, d.affected.map((x) => h('li', {}, h('span', {}, catLabel(x.cat)), h('span', {}, `${name(x.fromLead)} `, chip(x.fromScore, unit, { muted: true }), ' → ', `${name(x.toLead)} `, chip(x.toScore, unit)))))
    : h('p', { class: 'muted small' }, 'No category changes.'));
  parts.push(h('p', { class: 'pl-sub-h' }, 'Replacement targets'));
  if (!reps.options.length) parts.push(h('p', { class: 'muted small', id: 'pl-rep-none' }, d.totalStars >= 0 && d.score >= 0 ? 'Nothing lost: no replacement needed to keep the current quality, and no single hire found that improves it.' : 'No single hire found that brings the quality back.'));
  for (const o of reps.options) {
    parts.push(h('div', { class: 'pl-rep-opt', dataset: { cat: o.cat, stars: o.stars } },
      h('p', { class: 'pl-prio-h' }, `${JOB_LABEL[o.hire.jobId]} — ${catLabel(o.cat)} · ${fmtStars(o.stars)}`, h('span', { class: `pl-badge ${o.mode}` }, o.mode === 'improve' ? 'Improve quality' : 'Maintain quality')),
      h('p', { class: 'muted small' }, o.likeForLike ? 'Like-for-like job.' : `A different job from ${c.name}’s: conditional on a suitable opening.`),
      h('p', { class: 'pl-filters-inline' }, Object.entries(o.hire.attrs).map(([k, v]) => `${short(k)} ≥ ${v}`).join(' · '), ` · mental total ≥ ${o.hire.profile.mentalTotal}`),
      h('p', { class: 'muted small' }, `Projected ${o.hire.profile.effective}/100 (${fmtStars(o.hire.profile.stars)}) with 1 duty · club-wide ${o.gain.totalStars >= 0 ? '+' : ''}${o.gain.totalStars} stars, ${o.gain.score >= 0 ? '+' : ''}${o.gain.score} lead score vs keeping ${c.name}`),
      h('div', { class: 'pl-controls' },
        h('button', { type: 'button', class: 'btn btn-secondary pl-btn', onclick: () => { ctx.session.recruit.find = { cat: o.cat, mode: 'stars', stars: o.stars, n: 1, bounds: {} }; ctx.prefs.sub = 'find'; ctx.savePrefs(); ctx.redraw(); } }, 'View filters'),
        h('button', { type: 'button', class: 'btn btn-primary pl-btn pl-sim-rep', onclick: () => {
          const w = ctx.working;
          const hire = { ...o.hire, id: `hypo:${o.cat}:${Date.now().toString(36)}` };
          const alloc = { ...o.result.alloc };
          if (alloc[o.hire.id]) { alloc[hire.id] = alloc[o.hire.id]; delete alloc[o.hire.id]; }
          X.simulated = { base: impact.base, replaced: o.result, cat: o.cat, coach: c.name };
          ctx.commit({ ...w, departed: [...new Set([...w.departed, c.id])], hypos: [...w.hypos, hire], alloc, assignLocks: Object.fromEntries(Object.entries(w.assignLocks).filter(([id]) => id !== c.id)), frozen: w.frozen.filter((x) => x !== c.id) }, { message: `Simulated: ${c.name} replaced by ${hire.name}. Undo to go back.` });
        } }, 'Simulate Replacement'))));
  }
  if (X.simulated) {
    const imp = ctx.evalImported().summary, s1 = X.simulated.base.ev.summary, s2 = X.simulated.replaced.ev.summary;
    parts.push(h('div', { class: 'pl-metrics', id: 'pl-rep-scenarios' },
      h('div', { class: 'pl-m-row pl-m-head four' }, h('span', {}), h('span', {}, 'Imported'), h('span', {}, 'Optimised'), h('span', {}, 'Replaced')),
      ...[['Total stars', (s) => `${s.total}`], ['Weakest', (s) => fmtStars(s.min)], ['Lead score', (s) => `${s.scoreTotal}`]].map(([k, f]) => h('div', { class: 'pl-m-row four' }, h('span', { class: 'pl-m-k' }, k), h('span', {}, f(imp)), h('span', {}, f(s1)), h('span', {}, f(s2))))));
  }
  return h('div', { class: 'card pl-card pl-rep-res', id: 'pl-rep-res' }, ...parts);
}

// ---- Staff Importance ----------------------------------------------------------------------------

function Importance(ctx, R) {
  const I = R.importance;
  const explain = () => openSheet({ title: 'Staff importance', content: [
    h('p', { class: 'sheet-text' }, 'For each coach, the best allocation is worked out again without him (same settings, everyone else back between runs) and compared with the best allocation with everyone. It covers First Team coaching assignments only — an assistant manager, say, may matter for other duties.'),
    h('ul', { class: 'pl-classes' }, IMPORTANCE_CLASSES.map((x) => h('li', {}, h('span', { class: `pl-imp ${x.id}` }, x.label), h('span', {}, x.text)))),
  ], actions: [{ label: 'Close', kind: 'secondary', onClick: (close) => close() }] });
  const go = async () => {
    R.stopImp = false;
    R.importance = { running: true }; ctx.redraw();
    const out = await staffImportance(run, analysisCtx(ctx), { onStep: (i, n, coach) => { const el = document.getElementById('pl-imp-progress'); if (el) el.textContent = `Analysing ${i} of ${n} — ${coach.name}`; }, shouldStop: () => R.stopImp });
    R.importance = { result: out, sig: optSignature(ctx.working) }; ctx.redraw();
  };
  const head = h('div', { class: 'pl-card-h' }, h('h2', { class: 'cl-h' }, 'Staff importance'), h('button', { type: 'button', class: 'chip-clear', id: 'pl-imp-explain', onclick: explain }, 'How it works'));
  if (I?.running) return h('div', { class: 'card pl-card' }, head, h('div', { class: 'pl-run-status' }, h('p', { class: 'pl-progress', id: 'pl-imp-progress', role: 'status' }, 'Optimising with everyone…'),
    h('button', { type: 'button', class: 'btn btn-secondary pl-btn', onclick: () => { R.stopImp = true; cancelAll(); } }, 'Cancel')));
  const unit = ctx.unit();
  const list = I?.result ? h('ul', { class: 'pl-imp-list', id: 'pl-imp-list' }, I.result.rows.map((x) => {
    const d = x.impact?.diff;
    return h('li', { class: 'pl-imp-row', dataset: { id: x.coach.id, cls: x.cls.id } },
      h('div', { class: 'pl-imp-top' }, h('span', { class: 'pl-imp-name' }, x.coach.name), h('span', { class: `pl-imp ${x.cls.id}` }, x.cls.label)),
      d ? h('p', { class: 'pl-imp-nums' }, 'Stars ', numDelta(d.totalStars), ' · weakest ', numDelta(d.minStars), ' · score ', numDelta(d.score)) : null,
      d?.affected.length ? h('p', { class: 'muted small' }, d.affected.map((a) => `${catLabel(a.cat)} ${a.fromScore ?? '—'}→${a.toScore ?? '—'}`).join(' · ')) : null,
      h('p', { class: 'muted small' }, x.cls.why),
      h('button', { type: 'button', class: 'chip-clear', onclick: () => { R.replace = { id: x.coach.id }; ctx.prefs.sub = 'replace'; ctx.savePrefs(); ctx.redraw(); } }, 'Analyse Replacement'));
  })) : null;
  void unit;
  return h('div', { class: 'card pl-card', id: 'pl-importance' }, head, staleNote(ctx, I),
    I?.result && !I.result.complete ? h('p', { class: 'pl-warn' }, 'Stopped before every coach was analysed.') : null,
    h('p', { class: 'muted small' }, 'Re-optimises once per coach, on request.'),
    h('button', { type: 'button', class: 'btn btn-primary btn-block', id: 'pl-imp-run', onclick: go }, I?.result ? 'Analyse again' : 'Analyse staff importance'), list);
}

void requiredRaw; void TARGET_STARS;
