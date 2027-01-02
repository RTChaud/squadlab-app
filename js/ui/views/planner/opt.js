// Coaching Planner → Optimisation: settings, the search (in a worker, with
// progress and Cancel), and the proposed allocation compared with the imported one.

import { h } from '../../dom.js';
import { stepper } from '../../components/filterSheet.js';
import { evaluate, catLabel, CAT_IDS, allocationDiff, allocKey } from '../../../data/planner/pool.js';
import { buildProblem, effectiveMins, inclusionOf } from '../../../data/planner/problem.js';
import { diagnose } from '../../../data/planner/optimiser.js';
import { runOptimise, cancelAll } from '../../../data/planner/runner.js';
import { fmtStars, chip, delta, numDelta, switchBtn } from './ui.js';

const STATUS = {
  optimal: 'Proven best allocation for these settings.',
  best: 'Best allocation found within the time limit (not proven best).',
  infeasible: 'No allocation meets these settings (proven).',
  unknown: 'No allocation found within the time limit (not proven impossible).',
  cancelled: 'Stopped.',
};

/** Everything the result depends on, to tell when it is out of date. */
export const optSignature = (w) => JSON.stringify([allocKey(w.alloc), w.assignLocks, w.frozen, w.settings, w.hypos.map((x) => x.id), w.departed]);

export function OptimisationTab(ctx) {
  const w = ctx.working, s = w.settings, unit = ctx.unit();
  const pool = ctx.pool();
  const mins = effectiveMins(pool, s);
  const impEv = ctx.evalImported();
  const opt = ctx.session.opt;
  const open = ctx.prefs.settingsOpen !== false;

  // Settings (collapsible). Steppers apply after a short pause, so holding + doesn't redraw mid-press.
  let pending = null;
  const later = (fn) => { clearTimeout(pending); pending = setTimeout(fn, 450); };
  const num = (id, label, value, min, max, onSet) => h('div', { class: 'pl-set-row' }, h('label', { class: 'pl-set-k', for: id }, label),
    stepper({ id, value: String(value), min, max, start: value, label, onInput: (v) => { const n = Number(v); if (Number.isInteger(n) && n >= min && n <= max && n !== value) later(() => onSet(n)); } }));
  const staff = pool.coaches.map((c) => {
    const inc = inclusionOf(c, s);
    const frozen = w.frozen.includes(c.id);
    return h('li', { class: 'pl-staff', dataset: { id: c.id } },
      h('div', { class: 'pl-staff-main' }, h('span', { class: 'pl-staff-name' }, c.name, c.hypo ? h('span', { class: 'pl-badge hypo' }, 'Hypothetical') : null),
        h('span', { class: 'muted small' }, [c.jobTitle, inc.included ? null : inc.reason].filter(Boolean).join(' · '))),
      h('div', { class: 'pl-staff-sw' },
        h('span', { class: 'pl-sw-l' }, 'In'), switchBtn({ on: inc.included, label: `Include ${c.name}`, disabled: !c.scorable.length, onChange: (v) => ctx.setExcluded(c.id, !v) }),
        h('span', { class: 'pl-sw-l' }, 'Freeze'), switchBtn({ on: frozen, label: `Freeze ${c.name}`, onChange: (v) => ctx.setFrozen(c.id, v) })));
  });
  const settings = h('div', { class: 'card pl-card pl-settings' },
    h('button', { type: 'button', class: 'pl-cat-head pl-set-toggle', id: 'pl-settings-toggle', 'aria-expanded': String(open), onclick: () => { ctx.prefs.settingsOpen = !open; ctx.savePrefs(); ctx.redraw(); } },
      h('span', { class: 'st-cov-plus', 'aria-hidden': 'true' }), h('span', { class: 'pl-cat-label' }, 'Settings'),
      h('span', { class: 'muted small' }, `${s.keepCoverage ? 'current coverage' : `min ${s.minDefault}`} · max ${s.cap} per coach`)),
    open ? h('div', { class: 'pl-set-body' },
      num('pl-min', 'Coaches per category (min)', s.minDefault, 0, 9, (n) => ctx.setSettings({ minDefault: n })),
      num('pl-cap', 'Duties per coach (max)', s.cap, 1, 9, (n) => ctx.setSettings({ cap: n })),
      h('div', { class: 'pl-opt-row' }, h('span', {}, 'Maintain current coaching coverage'), switchBtn({ on: s.keepCoverage, label: 'Maintain current coaching coverage', id: 'pl-keep', onChange: (v) => ctx.setSettings({ keepCoverage: v }) })),
      h('p', { class: 'pl-sub-h' }, 'Minimum per category'),
      h('ul', { class: 'pl-mins' }, CAT_IDS.map((cat) => h('li', { class: 'pl-set-row', dataset: { cat } }, h('span', { class: 'pl-set-k' }, catLabel(cat), s.catMin[cat] !== undefined && !s.keepCoverage ? h('button', { type: 'button', class: 'chip-clear pl-min-reset', onclick: () => { const cm = { ...s.catMin }; delete cm[cat]; ctx.setSettings({ catMin: cm }); } }, 'Default') : null),
        s.keepCoverage ? h('span', { class: 'pl-min-val', dataset: { min: mins[cat] } }, String(mins[cat]))
          : stepper({ id: `pl-min-${cat}`, value: String(mins[cat]), min: 0, max: 9, start: mins[cat], label: `Minimum for ${catLabel(cat)}`, onInput: (v) => { const n = Number(v); if (Number.isInteger(n) && n >= 0 && n <= 9 && n !== mins[cat]) later(() => ctx.setSettings({ catMin: { ...s.catMin, [cat]: n } })); } })))),
      h('p', { class: 'pl-sub-h' }, 'Staff'),
      h('ul', { class: 'pl-staff-list' }, staff)) : null);

  // Problems found before searching.
  const P = buildProblem(pool, w, s);
  const issues = diagnose(P, { cat: catLabel, coach: (id) => pool.byId.get(id)?.name || id });
  const diag = issues.length ? h('div', { class: 'card pl-warn', id: 'pl-diag', role: 'alert' }, h('p', { class: 'pl-warn-h' }, 'These settings can’t be met'), ...issues.map((x) => h('p', {}, x.message))) : null;

  // Run.
  const progress = h('p', { class: 'pl-progress', id: 'pl-progress', role: 'status', hidden: true });
  const cancel = h('button', { type: 'button', class: 'btn btn-secondary pl-btn', id: 'pl-cancel', hidden: true, onclick: () => cancelAll() }, 'Cancel');
  const runBtn = h('button', { type: 'button', class: 'btn btn-primary btn-block', id: 'pl-run', disabled: issues.length > 0, onclick: async () => {
    runBtn.disabled = true; cancel.hidden = false; progress.hidden = false; progress.textContent = 'Searching…';
    const t0 = Date.now();
    const res = await runOptimise(P, { timeLimitMs: s.timeLimitMs, onProgress: (m) => { progress.textContent = `Searching… ${m.nodes.toLocaleString('en-GB')} positions · ${(m.ms / 1000).toFixed(1)} s`; } });
    ctx.session.opt = { res, sig: optSignature(w), ms: Date.now() - t0 };
    ctx.redraw();
  } }, opt ? 'Optimise again' : 'Optimise');
  const runCard = h('div', { class: 'pl-run' }, runBtn, h('div', { class: 'pl-run-status' }, progress, cancel));

  return h('div', { class: 'stack pl-opt' }, settings, diag, runCard, opt ? Results(ctx, opt, impEv, pool, mins, unit) : null);
}

function Results(ctx, opt, impEv, pool, mins, unit) {
  const { res } = opt;
  const stale = opt.sig !== optSignature(ctx.working);
  const head = h('div', { class: `pl-status ${res.status}`, id: 'pl-status' }, h('p', {}, STATUS[res.status] || res.status),
    h('p', { class: 'muted small' }, `${(res.nodes || 0).toLocaleString('en-GB')} positions in ${((res.ms || 0) / 1000).toFixed(1)} s${stale ? ' · settings or simulation changed since — optimise again' : ''}`));
  if (!res.alloc) return h('div', { class: 'card pl-card pl-result' }, head);
  const ev = evaluate(pool, res.alloc);
  const shortfall = (e) => CAT_IDS.reduce((t, c) => t + Math.max(0, mins[c] - e.byCat[c].count), 0);
  const edits = allocationDiff(ctx.imported(), res.alloc).reduce((t, x) => t + x.add.length + x.remove.length, 0);
  const a = impEv.summary, b = ev.summary;
  const metric = (k, va, vb, d) => h('div', { class: 'pl-m-row', dataset: { k } }, h('span', { class: 'pl-m-k' }, k), h('span', {}, va), h('span', {}, vb, ' ', d));
  const metrics = h('div', { class: 'pl-metrics', id: 'pl-metrics' },
    h('div', { class: 'pl-m-row pl-m-head' }, h('span', {}), h('span', {}, 'Imported'), h('span', {}, 'Proposed')),
    metric('Average', a.avg.toFixed(2), b.avg.toFixed(2), numDelta(+(b.avg - a.avg).toFixed(2), 2)),
    metric('Weakest', fmtStars(a.min), fmtStars(b.min), numDelta(b.min - a.min)),
    metric('Total stars', `${a.total}/45`, `${b.total}/45`, numDelta(b.total - a.total)),
    metric('At least 4★', String(a.c4), String(b.c4), numDelta(b.c4 - a.c4)),
    metric('At least 4.5★', String(a.c45), String(b.c45), numDelta(b.c45 - a.c45)),
    metric('5★', String(a.c5), String(b.c5), numDelta(b.c5 - a.c5)),
    metric('Lead score', `${a.scoreTotal}/900`, `${b.scoreTotal}/900`, numDelta(b.scoreTotal - a.scoreTotal)),
    metric('Edits', '—', String(edits), h('span', {})),
    metric('Coverage shortfall', String(shortfall(impEv)), String(shortfall(ev)), h('span', {})));
  const name = (id) => (id ? pool.byId.get(id)?.name || '—' : '—');
  const cats = h('ul', { class: 'pl-cmp', id: 'pl-cmp' }, CAT_IDS.map((cat) => {
    const x = impEv.byCat[cat], y = ev.byCat[cat];
    return h('li', { class: 'pl-cmp-row', dataset: { cat } },
      h('p', { class: 'pl-cmp-cat' }, catLabel(cat), delta(x.score, y.score, unit)),
      h('div', { class: 'pl-cmp-side' }, h('span', { class: 'pl-cmp-name' }, name(x.lead)), chip(x.score, unit, { muted: true })),
      h('div', { class: 'pl-cmp-side' }, h('span', { class: 'pl-cmp-name' }, name(y.lead)), chip(y.score, unit)));
  }));
  const act = (id, label, fn, primary) => h('button', { type: 'button', class: `btn ${primary ? 'btn-primary' : 'btn-secondary'} pl-btn`, id, onclick: fn }, label);
  return h('div', { class: 'card pl-card pl-result' }, head, metrics, h('p', { class: 'pl-sub-h' }, 'Leads: imported → proposed'), cats,
    h('div', { class: 'pl-controls' },
      act('pl-apply', 'Apply to Simulation', () => { ctx.session.opt = null; ctx.commit({ ...ctx.working, alloc: res.alloc }, { message: 'Optimised allocation applied.' }); ctx.goTab('simulation'); }, true),
      act('pl-opt-changes', 'View Changes', () => ctx.checklist(res.alloc, { readonly: true, title: 'Proposed changes in FM27' })),
      act('pl-opt-save', 'Save Plan', () => ctx.savePlanSheet(res.alloc)),
      act('pl-discard', 'Discard', () => { ctx.session.opt = null; ctx.redraw(); })));
}
