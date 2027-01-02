// Coaching Planner (#/club/coaching-planner): plan First Team coaching
// assignments for FM27. Three tabs share one working simulation:
//   Simulation   — edit a copy of the imported allocation, live ratings
//   Optimisation — the best feasible allocation under chosen settings
//   Recruitment  — priorities, Find a Coach, Replace a Coach, Staff Importance
// The imported snapshot is never changed; the simulation and saved plans live
// in the "coachPlanner:<career>" setting. Ratings are estimates (coachRatings.js).

import { h } from '../../dom.js';
import { getStaff, getCareer, getModel, getPrefSync, setPref, getCoachAttrs, getPlanner, savePlanner } from '../../../store.js';
import { formatGameDate } from '../../../data/snapshot.js';
import { buildPool, importedAllocation, evaluate, toggleDuty, leadChanges, catLabel, CAT_IDS, projectedIfAdded } from '../../../data/planner/pool.js';
import { freshWorking, planStatus, rebase, sanitizePlan, PLAN_NAME_MAX } from '../../../data/planner/plans.js';
import { ratingPrefs, setRatingPrefs, seg2 } from '../../components/coachRating.js';
import { openSheet, confirmSheet } from '../../components/sheet.js';
import { toast } from '../../components/feedback.js';
import { fmtStars, chip, delta, lockIcon, frozenBadge, openChecklist, openCoachSheet } from './ui.js';
import { OptimisationTab } from './opt.js';
import { RecruitmentTab } from './recruit.js';
import { cancelAll } from '../../../data/planner/runner.js';

const PREF = 'coachPlanner';
const readPrefs = () => {
  const p = getPrefSync(PREF, null) || {};
  return { tab: ['simulation', 'optimisation', 'recruitment'].includes(p.tab) ? p.tab : 'simulation', open: Array.isArray(p.open) ? p.open : [], hideKeep: p.hideKeep === true, hideDone: p.hideDone === true, sub: p.sub || 'find' };
};

// One controller per visit; the undo stack and analysis results last for the session.
const session = { undo: [], careerId: null, opt: null, recruit: {} };

export function CoachPlannerView() {
  const st = getStaff();
  const model = getModel();
  const career = getCareer();
  const body = h('div', { class: 'stack pl-page' });
  if (!st.available) return { title: 'Coaching Planner', back: '#/club', body: h('div', { class: 'empty' }, h('p', { class: 'empty-title' }, 'No staff data in this snapshot')) };
  const careerId = career?.careerId || null;
  if (session.careerId !== careerId) { session.undo = []; session.opt = null; session.recruit = {}; session.careerId = careerId; }
  const clubId = model?.club?.uid ?? model?.raw?.club?.uid ?? null;
  const prefs = readPrefs();
  const savePrefs = () => setPref(PREF, prefs);
  const manualFor = (sid) => getCoachAttrs(sid);

  let planner = getPlanner();
  const basePool = () => buildPool(st.rows, { manualFor });
  const imported = importedAllocation(basePool());
  if (!planner.working || (planner.working.clubId !== null && clubId !== null && planner.working.clubId !== clubId)) {
    planner = { ...planner, working: freshWorking({ clubId, snapshotDate: st.gameDate, poolIds: basePool().coaches.map((c) => c.id), names: Object.fromEntries(basePool().coaches.map((c) => [c.id, c.name])), imported }) };
    savePlanner(planner);
  }

  let liveMsg = null;
  let poolMemo = { w: null, pool: null };
  const ctx = {
    st, rows: st.rows, careerId, clubId, session, manualFor,
    get working() { return planner.working; },
    get plans() { return planner.plans.filter((p) => p.clubId === null || clubId === null || p.clubId === clubId); },
    unit: () => ratingPrefs().unit,
    pool() {
      if (poolMemo.w !== planner.working) poolMemo = { w: planner.working, pool: buildPool(st.rows, { manualFor, hypos: planner.working.hypos, departed: planner.working.departed }) };
      return poolMemo.pool;
    },
    projected: (coach, cat) => projectedIfAdded(ctx.pool(), planner.working.alloc, coach.id, cat),
    imported: () => imported,
    evalImported: () => evaluate(basePool(), imported),
    evalSim: () => evaluate(ctx.pool(), planner.working.alloc),
    prefs, savePrefs,
    redraw: () => draw(),
    commit(next, { message = null, undoable = true } = {}) {
      if (undoable) { session.undo.push(planner.working); if (session.undo.length > 100) session.undo.shift(); }
      const names = { ...(next.names || {}), ...Object.fromEntries(st.rows.map((r) => [r.sid, r.name.main]).filter(([id]) => (next.alloc || {})[id] || (next.poolIds || []).includes(id))) };
      planner = { ...planner, working: sanitizePlan({ ...next, names, updatedAt: new Date().toISOString() }) };
      liveMsg = message;
      savePlanner(planner);
      draw();
    },
    toggle(id, cat, on) {
      const pool = ctx.pool();
      const before = evaluate(pool, planner.working.alloc);
      const alloc = toggleDuty(planner.working.alloc, id, cat, on);
      const after = evaluate(pool, alloc);
      const name = pool.byId.get(id)?.name || 'Coach';
      const others = leadChanges(before, after).filter((x) => x.cat !== cat);
      const msg = others.length ? `${on ? 'Adding' : 'Removing'} ${name} ${on ? 'to' : 'from'} ${catLabel(cat)}: ${others.map((x) => `${catLabel(x.cat)} ${x.toScore ?? 'N/A'} (${x.toScore > x.fromScore ? '+' : '−'}${Math.abs((x.toScore ?? 0) - (x.fromScore ?? 0))})`).join(', ')}.` : null;
      ctx.commit({ ...planner.working, alloc }, { message: msg });
    },
    setLock(id, cat, on) {
      const cur = planner.working.assignLocks[id] || [];
      const next = { ...planner.working.assignLocks, [id]: on ? [...cur, cat] : cur.filter((c) => c !== cat) };
      ctx.commit({ ...planner.working, assignLocks: next });
    },
    setFrozen(id, on) { ctx.commit({ ...planner.working, frozen: on ? [...planner.working.frozen, id] : planner.working.frozen.filter((x) => x !== id) }); },
    setExcluded(id, on) { const s = planner.working.settings; ctx.commit({ ...planner.working, settings: { ...s, excluded: on ? [...s.excluded, id] : s.excluded.filter((x) => x !== id) } }); },
    setSettings(patch) { ctx.commit({ ...planner.working, settings: { ...planner.working.settings, ...patch } }); },
    undo() { const prev = session.undo.pop(); if (!prev) return; planner = { ...planner, working: prev }; liveMsg = null; savePlanner(planner); draw(); },
    async reset() {
      const w = planner.working;
      const extra = [w.frozen.length ? `${w.frozen.length} frozen coach${w.frozen.length === 1 ? '' : 'es'}` : null, Object.values(w.assignLocks).flat().length ? `${Object.values(w.assignLocks).flat().length} locked dut${Object.values(w.assignLocks).flat().length === 1 ? 'y' : 'ies'}` : null, w.hypos.length ? `${w.hypos.length} hypothetical coach${w.hypos.length === 1 ? '' : 'es'}` : null, w.departed.length ? `${w.departed.length} simulated departure${w.departed.length === 1 ? '' : 's'}` : null].filter(Boolean);
      const okr = await confirmSheet({ title: 'Reset the simulation?', message: `It goes back to the imported allocation of ${formatGameDate(st.gameDate)}.${extra.length ? ` Locks and freezes are cleared too (${extra.join(', ')}); your optimisation settings are kept.` : ' Your optimisation settings are kept.'} You can undo this.`, confirmLabel: 'Reset' });
      if (okr) ctx.commit({ ...w, alloc: imported, assignLocks: {}, frozen: [], hypos: [], departed: [] }, { message: 'Reset to the imported allocation.' });
    },
    async clearAll() {
      const w = planner.working;
      const okc = await confirmSheet({ title: 'Clear all duties?', message: 'Every duty is removed except locked ones and those of frozen coaches. You can undo this.', confirmLabel: 'Clear All', danger: true });
      if (!okc) return;
      const alloc = {};
      for (const [id, cats] of Object.entries(w.alloc)) { const keep = w.frozen.includes(id) ? cats : cats.filter((c) => (w.assignLocks[id] || []).includes(c)); if (keep.length) alloc[id] = keep; }
      ctx.commit({ ...w, alloc }, { message: 'All unlocked duties cleared.' });
    },
    savePlanSheet(fromAlloc = null) {
      const w = planner.working;
      const current = w.id ? planner.plans.find((p) => p.id === w.id) : null;
      const input = h('input', { type: 'text', class: 'finput', id: 'pl-plan-name', maxlength: PLAN_NAME_MAX, value: fromAlloc ? '' : (current?.name || ''), 'aria-label': 'Plan name', autocomplete: 'off' });
      const err = h('p', { class: 'cr-err', hidden: true });
      const save = async (close, overwrite) => {
        const name = input.value.trim();
        if (!name) { err.textContent = 'Give the plan a name.'; err.hidden = false; return; }
        const clash = planner.plans.find((p) => p.name.toLowerCase() === name.toLowerCase() && p.id !== (overwrite ? current?.id : null));
        if (clash && !(await confirmSheet({ title: `Replace “${clash.name}”?`, message: 'A plan with this name exists. It will be overwritten.', confirmLabel: 'Replace', danger: true }))) return;
        const now = new Date().toISOString();
        const id = overwrite && current ? current.id : clash ? clash.id : `plan-${Date.now().toString(36)}`;
        const plan = sanitizePlan({ ...w, ...(fromAlloc ? { alloc: fromAlloc } : {}), id, name, createdAt: (overwrite && current?.createdAt) || clash?.createdAt || now, updatedAt: now, poolIds: ctx.pool().coaches.filter((c) => !c.hypo).map((c) => c.id), snapshotDate: w.snapshotDate || st.gameDate });
        planner = { ...planner, plans: [...planner.plans.filter((p) => p.id !== id), plan], working: fromAlloc ? planner.working : { ...planner.working, id, name } };
        await savePlanner(planner);
        close(); toast(`Saved “${name}”`); draw();
      };
      openSheet({ title: 'Save plan', content: [h('label', { class: 'field-label', for: 'pl-plan-name' }, 'Name'), input, err], actions: [
        current && !fromAlloc ? { label: `Update “${current.name}”`, onClick: (close) => save(close, true) } : null,
        { label: current && !fromAlloc ? 'Save as new plan' : 'Save', kind: current && !fromAlloc ? 'secondary' : 'primary', onClick: (close) => save(close, false) },
        { label: 'Cancel', kind: 'secondary', onClick: (close) => close() },
      ].filter(Boolean) });
    },
    openPlans() {
      const list = h('ul', { class: 'pl-plans' });
      let sheet = null;
      const drawList = () => list.replaceChildren(...(ctx.plans.length ? ctx.plans.sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || '')).map((p) => h('li', { class: 'pl-plan', dataset: { id: p.id } },
        h('div', { class: 'pl-plan-main' }, h('span', { class: 'pl-plan-name' }, p.name), h('span', { class: 'muted small' }, `Based on ${p.snapshotDate ? formatGameDate(p.snapshotDate) : '—'}${p.hypos.length ? ` · ${p.hypos.length} hypothetical` : ''}`)),
        h('button', { type: 'button', class: 'chip-clear pl-plan-load', onclick: async () => {
          if (session.undo.length && !(await confirmSheet({ title: `Load “${p.name}”?`, message: 'It replaces the current simulation. You can undo this.', confirmLabel: 'Load' }))) return;
          sheet?.close(); ctx.commit({ ...p }, { message: `Loaded “${p.name}”.` });
        } }, 'Load'),
        h('button', { type: 'button', class: 'chip-clear pl-plan-del', 'aria-label': `Delete ${p.name}`, onclick: async () => {
          if (!(await confirmSheet({ title: `Delete “${p.name}”?`, message: 'The saved plan is removed. The current simulation is not affected.', confirmLabel: 'Delete', danger: true }))) return;
          planner = { ...planner, plans: planner.plans.filter((x) => x.id !== p.id), working: planner.working.id === p.id ? { ...planner.working, id: null, name: null } : planner.working };
          await savePlanner(planner); drawList(); draw();
        } }, 'Delete'))) : [h('p', { class: 'muted small' }, 'No saved plans yet.')]));
      drawList();
      sheet = openSheet({ title: 'Saved plans', content: list, actions: [{ label: 'Close', kind: 'secondary', onClick: (close) => close() }] });
    },
    checklist(target = planner.working.alloc, opts = {}) {
      openChecklist({ imported, target, pool: ctx.pool(), done: opts.readonly ? {} : { ...planner.working.checklist }, prefs, setPrefs: (p) => { Object.assign(prefs, p); savePrefs(); },
        onDone: opts.readonly ? null : (done) => { planner = { ...planner, working: { ...planner.working, checklist: done } }; savePlanner(planner); }, title: opts.title });
    },
    rebase() {
      const r = rebase(planner.working, ctx.pool(), st.gameDate);
      ctx.commit(r.plan, { message: r.dropped.length ? `Rebased on ${formatGameDate(st.gameDate)}: ${r.dropped.length} duty${r.dropped.length === 1 ? '' : 'ies'} dropped (coach left or no longer eligible).` : `Rebased on ${formatGameDate(st.gameDate)}.` });
    },
    goTab(tab, sub) { prefs.tab = tab; if (sub) prefs.sub = sub; savePrefs(); draw(); window.scrollTo(0, 0); },
  };

  const tabs = () => h('div', { class: 'seg seg-fill cl-tabs pl-tabs', role: 'tablist', 'aria-label': 'Coaching Planner' }, [['simulation', 'Simulation'], ['optimisation', 'Optimisation'], ['recruitment', 'Recruitment']].map(([id, label]) => h('button', {
    type: 'button', role: 'tab', class: `seg-btn${prefs.tab === id ? ' on' : ''}`, 'aria-selected': String(prefs.tab === id), dataset: { tab: id },
    onclick: () => { prefs.tab = id; savePrefs(); draw(); } }, label)));

  const banner = () => {
    const w = planner.working;
    const stt = planStatus(w, ctx.pool(), st.gameDate);
    const name = (id) => st.rows.find((r) => r.sid === id)?.name.main || w.names[id] || 'a coach';
    const warn = stt.stale || stt.departures.length || stt.invalid.length;
    return h('div', { class: 'card pl-banner' },
      h('p', { class: 'pl-banner-main' }, h('span', { class: 'pl-banner-name', id: 'pl-plan-label' }, w.name ? `Plan: ${w.name}` : 'Working simulation'),
        h('span', { class: 'muted small' }, ` · snapshot ${formatGameDate(w.snapshotDate || st.gameDate)}`)),
      warn ? h('div', { class: 'pl-warn', id: 'pl-stale' },
        stt.stale ? h('p', {}, `A newer snapshot (${formatGameDate(st.gameDate)}) is available.`) : null,
        stt.departures.length ? h('p', {}, `Left the club: ${stt.departures.map(name).join(', ')}.`) : null,
        stt.arrivals.length ? h('p', {}, `New coaches: ${stt.arrivals.map(name).join(', ')}.`) : null,
        stt.invalid.length ? h('p', {}, `${stt.invalid.length} dut${stt.invalid.length === 1 ? 'y is' : 'ies are'} no longer valid.`) : null,
        h('button', { type: 'button', class: 'btn btn-secondary pl-btn', id: 'pl-rebase', onclick: () => ctx.rebase() }, 'Rebase on latest snapshot')) : null,
      w.hypos.length || w.departed.length ? h('p', { class: 'pl-hypo-note' }, [w.departed.length ? `Simulated departure: ${w.departed.map(name).join(', ')}` : null, w.hypos.length ? `Hypothetical: ${w.hypos.map((x) => x.name).join(', ')}` : null].filter(Boolean).join(' · ')) : null);
  };

  function draw() {
    const unitSeg = seg2('pl-unit', 'Show as', [['stars', 'Stars'], ['score', 'Score /100']], ratingPrefs().unit, (v) => { setRatingPrefs({ unit: v }); draw(); });
    const content = prefs.tab === 'optimisation' ? OptimisationTab(ctx) : prefs.tab === 'recruitment' ? RecruitmentTab(ctx) : SimulationTab(ctx, liveMsg);
    body.replaceChildren(tabs(), banner(), h('div', { class: 'pl-unit-row' }, unitSeg), content);
  }
  draw();
  window.addEventListener('hashchange', () => cancelAll(), { once: true });
  return { title: 'Coaching Planner', back: '#/club', body };
}

// ---- Simulation tab -----------------------------------------------------------------------------

function SimulationTab(ctx, liveMsg) {
  const w = ctx.working, unit = ctx.unit();
  const pool = ctx.pool();
  const evI = ctx.evalImported(), evS = ctx.evalSim();
  const open = new Set(ctx.prefs.open);
  const btn = (id, label, onClick, o = {}) => h('button', { type: 'button', class: `btn ${o.primary ? 'btn-primary' : 'btn-secondary'} pl-btn`, id, disabled: !!o.disabled, onclick: onClick }, label);
  const controls = h('div', { class: 'pl-controls' },
    btn('pl-undo', 'Undo', () => ctx.undo(), { disabled: !ctx.session.undo.length }),
    btn('pl-reset', 'Reset', () => ctx.reset()),
    btn('pl-clear', 'Clear All', () => ctx.clearAll()),
    btn('pl-optimise', 'Optimise', () => ctx.goTab('optimisation'), { primary: true }),
    btn('pl-save', 'Save Plan', () => ctx.savePlanSheet()),
    btn('pl-plans', 'Plans', () => ctx.openPlans()),
    btn('pl-changes', 'View Changes', () => ctx.checklist()));
  const sum = (ev) => ev.summary;
  const summary = h('div', { class: 'card pl-summary', id: 'pl-summary' },
    h('div', { class: 'pl-sum-grid' },
      h('span', {}), h('span', { class: 'pl-sum-h' }, 'Imported'), h('span', { class: 'pl-sum-h' }, 'Simulation'),
      h('span', { class: 'pl-sum-k' }, 'Total stars'), h('span', {}, `${sum(evI).total}/45`), h('span', { dataset: { k: 'total' } }, `${sum(evS).total}/45 `, numDeltaStars(sum(evS).total - sum(evI).total)),
      h('span', { class: 'pl-sum-k' }, 'Weakest'), h('span', {}, fmtStars(sum(evI).min)), h('span', { dataset: { k: 'min' } }, fmtStars(sum(evS).min)),
      h('span', { class: 'pl-sum-k' }, 'Lead score'), h('span', {}, `${sum(evI).scoreTotal}/900`), h('span', { dataset: { k: 'score' } }, `${sum(evS).scoreTotal}/900`)));
  const rows = h('ul', { class: 'pl-cats', id: 'pl-cats' }, CAT_IDS.map((cat) => {
    const a = evI.byCat[cat], b = evS.byCat[cat];
    const isOpen = open.has(cat);
    const head = h('button', { type: 'button', class: 'pl-cat-head', 'aria-expanded': String(isOpen), onclick: () => {
      if (isOpen) open.delete(cat); else open.add(cat);
      ctx.prefs.open = [...open]; ctx.savePrefs(); ctx.redraw();
    } },
    h('span', { class: 'st-cov-plus', 'aria-hidden': 'true' }),
    h('span', { class: 'pl-cat-label' }, catLabel(cat)),
    h('span', { class: 'pl-cat-vals' }, chip(a.score, unit, { muted: true, cls: 'pl-imp' }), h('span', { class: 'pl-arrow', 'aria-hidden': 'true' }, '→'), chip(b.score, unit, { cls: 'pl-sim' }), delta(a.score, b.score, unit),
      h('span', { class: 'pl-count', 'aria-label': `${b.count} coaches` }, String(b.count))));
    return h('li', { class: 'pl-cat', dataset: { cat } }, head, isOpen ? CategoryPanel(ctx, pool, evS, cat) : null);
  }));
  return h('div', { class: 'stack pl-sim' }, controls, summary, liveMsg ? h('p', { class: 'pl-live', id: 'pl-live', role: 'status' }, liveMsg) : null, h('div', { class: 'card pl-card' }, rows));
}

const numDeltaStars = (d) => h('span', { class: `pl-delta ${d > 0 ? 'up' : d < 0 ? 'down' : 'same'}` }, d === 0 ? '±0' : `${d > 0 ? '+' : '−'}${Math.abs(d)}`);

/** Expanded category: assigned coaches, then eligible ones to add (searchable). */
function CategoryPanel(ctx, pool, ev, cat) {
  const w = ctx.working, unit = ctx.unit();
  const c = ev.byCat[cat];
  const search = ctx.session.search?.[cat] || '';
  const row = (coach, on) => {
    const frozen = w.frozen.includes(coach.id), locked = (w.assignLocks[coach.id] || []).includes(cat);
    const n = (w.alloc[coach.id] || []).length;
    const eff = on ? ev.perCoach[coach.id]?.eff[cat] ?? null : null;
    const proj = on ? null : (coach.raw[cat] === null ? null : ctx.projected(coach, cat));
    const pot = coach.raw[cat];
    return h('li', { class: `pl-coach-row${on ? ' on' : ''}`, dataset: { id: coach.id } },
      h('input', { type: 'checkbox', class: 'pl-cb', checked: on, disabled: frozen || (on && locked), 'aria-label': `${coach.name} on ${catLabel(cat)}`,
        onchange: (e) => ctx.toggle(coach.id, cat, e.target.checked) }),
      h('div', { class: 'pl-coach-main' },
        h('button', { type: 'button', class: 'pl-coach-name', onclick: () => openCoachSheet({ coach, ctx }) }, coach.name),
        h('span', { class: 'pl-coach-sub' },
          c.lead === coach.id ? h('span', { class: 'pl-badge lead' }, 'Lead') : null,
          coach.hypo ? h('span', { class: 'pl-badge hypo' }, 'Hypothetical') : null,
          frozen ? frozenBadge() : null,
          h('span', { class: 'muted' }, `${n} dut${n === 1 ? 'y' : 'ies'}`),
          chip(pot, unit, { muted: true, label: 'Pot.', cls: 'pl-pot' }))),
      h('div', { class: 'pl-coach-vals' },
        on ? chip(eff, unit) : chip(proj, unit, { muted: true, label: 'If added' }),
        on ? h('button', { type: 'button', class: `pl-lock${locked ? ' on' : ''}`, 'aria-pressed': String(locked), 'aria-label': `${locked ? 'Unlock' : 'Lock'} ${coach.name} on ${catLabel(cat)}`, disabled: frozen,
          onclick: () => ctx.setLock(coach.id, cat, !locked) }, lockIcon(locked)) : h('span', { class: 'pl-lock-gap' })));
  };
  const assigned = c.coaches.map((x) => pool.byId.get(x.id)).filter(Boolean);
  const q = search.trim().toLowerCase();
  const input = h('input', { type: 'search', class: 'finput pl-search', placeholder: '', 'aria-label': `Search coaches for ${catLabel(cat)}`, value: search, id: `pl-search-${cat}`,
    oninput: (e) => { ctx.session.search = { ...(ctx.session.search || {}), [cat]: e.target.value }; list.replaceChildren(...availRows(e.target.value)); } });
  const availRows = (qq) => pool.coaches.filter((x) => x.eligible.includes(cat) && !(w.alloc[x.id] || []).includes(cat) && (!qq.trim() || x.name.toLowerCase().includes(qq.trim().toLowerCase())))
    .sort((a, b) => (ctx.projected(b, cat) ?? -1) - (ctx.projected(a, cat) ?? -1) || (b.raw[cat] ?? -1) - (a.raw[cat] ?? -1) || a.sortName.localeCompare(b.sortName)).map((x) => row(x, false));
  const list = h('ul', { class: 'pl-coach-list avail' }, availRows(q));
  return h('div', { class: 'pl-cat-panel' },
    c.incomplete ? h('p', { class: 'pl-note' }, 'Some assigned coaches have missing attributes: this rating may be incomplete.') : null,
    assigned.length ? h('ul', { class: 'pl-coach-list assigned' }, assigned.map((x) => row(x, true))) : h('p', { class: 'muted small pl-none' }, 'Nobody assigned.'),
    h('p', { class: 'pl-sub-h' }, 'Add a coach'), input, list);
}
