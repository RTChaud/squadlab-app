// Coaching Planner: small shared pieces — rating and delta display, switches,
// the Steam Deck checklist sheet and the coach sheet.

import { h } from '../../dom.js';
import { openSheet, confirmSheet } from '../../components/sheet.js';
import { ratingChip } from '../../components/coachRating.js';
import { copyToClipboard } from '../../components/listExportSheet.js';
import { toast } from '../../components/feedback.js';
import { convertCoachScoreToStars } from '../../../data/coachRatings.js';
import { catLabel, sortCats, projectedIfAdded } from '../../../data/planner/pool.js';
import { checklist } from '../../../data/planner/plans.js';

export const fmtStars = (s) => (s === null || s === undefined ? 'N/A' : `${Number.isInteger(s) ? s : s.toFixed(1)}★`);
export const chip = (score, unit, o = {}) => ratingChip({ score: score ?? null, stars: score === null || score === undefined ? null : convertCoachScoreToStars(score), unit, ...o });

/** Signed change, green/red/neutral, with a sign so colour isn't needed. */
export function delta(from, to, unit) {
  if ((from === null || from === undefined) && (to === null || to === undefined)) return h('span', { class: 'pl-delta same' }, '—');
  const a = unit === 'score' ? (from ?? 0) : convertCoachScoreToStars(from ?? 0), b = unit === 'score' ? (to ?? 0) : convertCoachScoreToStars(to ?? 0);
  const d = b - a;
  const txt = d === 0 ? '±0' : `${d > 0 ? '+' : '−'}${Math.abs(d)}${unit === 'score' ? '' : '★'}`;
  return h('span', { class: `pl-delta ${d > 0 ? 'up' : d < 0 ? 'down' : 'same'}`, 'aria-label': d === 0 ? 'no change' : `${d > 0 ? 'up' : 'down'} ${Math.abs(d)}` }, txt);
}
export const numDelta = (d, digits = 1) => h('span', { class: `pl-delta ${d > 0 ? 'up' : d < 0 ? 'down' : 'same'}` }, d === 0 ? '±0' : `${d > 0 ? '+' : '−'}${Number.isInteger(d) ? Math.abs(d) : Math.abs(d).toFixed(digits)}`);

export function switchBtn({ on, label, onChange, disabled, id }) {
  return h('button', { type: 'button', role: 'switch', class: `dash-switch${on ? ' on' : ''}`, 'aria-checked': String(on), 'aria-label': label, disabled: !!disabled, id: id || null,
    onclick: () => onChange(!on) }, h('span', { class: 'dash-switch-knob' }));
}

const LOCK = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="11" width="14" height="9" rx="2" fill="currentColor"/><path d="M8 11V8a4 4 0 018 0v3" fill="none" stroke="currentColor" stroke-width="2"/></svg>';
const UNLOCK = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="11" width="14" height="9" rx="2" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M8 11V8a4 4 0 017.5-2" fill="none" stroke="currentColor" stroke-width="1.8"/></svg>';
const SNOW = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2v20M3.3 7l17.4 10M3.3 17L20.7 7M9 4l3 2 3-2M9 20l3-2 3 2" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>';
export const lockIcon = (on) => h('span', { class: 'pl-ico', html: on ? LOCK : UNLOCK });
export const frozenBadge = () => h('span', { class: 'pl-badge frozen', title: 'Frozen: his whole allocation is fixed' }, h('span', { class: 'pl-ico', html: SNOW }), 'Frozen');

/** The Steam Deck checklist: changes from the imported allocation, grouped by coach. */
export function openChecklist({ title = 'Changes to make in FM27', imported, target, pool, done = {}, onDone = null, prefs, setPrefs }) {
  let hideKeep = prefs.hideKeep === true, hideDone = prefs.hideDone === true;
  const body = h('div', { class: 'pl-check' });
  const name = (id) => pool.byId.get(id)?.name || 'Unknown coach';
  const draw = () => {
    const list = checklist(imported, target, done);
    const changed = list.filter((x) => x.changed);
    const count = changed.filter((x) => x.done).length;
    const shown = list.filter((x) => (!hideKeep || x.changed) && (!hideDone || !x.done))
      .sort((x, y) => Number(y.changed) - Number(x.changed) || name(x.id).localeCompare(name(y.id), 'en-GB', { sensitivity: 'base' }));
    body.replaceChildren(
      h('p', { class: 'pl-check-progress', id: 'pl-check-progress' }, changed.length ? `${count} of ${changed.length} coaches updated` : 'No changes from the imported allocation.'),
      h('div', { class: 'pl-check-opts' },
        h('label', { class: 'pl-opt' }, switchBtn({ on: hideKeep, label: 'Hide duties kept', id: 'pl-hide-keep', onChange: (v) => { hideKeep = v; setPrefs({ hideKeep: v }); draw(); } }), h('span', {}, 'Hide kept duties')),
        onDone ? h('label', { class: 'pl-opt' }, switchBtn({ on: hideDone, label: 'Hide completed coaches', id: 'pl-hide-done', onChange: (v) => { hideDone = v; setPrefs({ hideDone: v }); draw(); } }), h('span', {}, 'Hide completed')) : null),
      h('ul', { class: 'pl-check-list' }, shown.map((x) => h('li', { class: `pl-check-coach${x.done ? ' done' : ''}`, dataset: { id: x.id } },
        h('div', { class: 'pl-check-head' },
          onDone && x.changed ? h('input', { type: 'checkbox', class: 'pl-cb', checked: x.done, 'aria-label': `${name(x.id)} updated in FM27`,
            onchange: (e) => { if (e.target.checked) done[x.id] = x.sig; else delete done[x.id]; onDone({ ...done }); draw(); } }) : null,
          h('span', { class: 'pl-check-name' }, name(x.id), pool.byId.get(x.id)?.hypo ? h('span', { class: 'pl-badge hypo' }, 'Hypothetical') : null)),
        h('ul', { class: 'pl-check-lines' },
          x.remove.map((c) => h('li', { class: 'rem' }, h('span', { class: 'pl-sign' }, '−'), `Remove ${catLabel(c)}`)),
          x.add.map((c) => h('li', { class: 'add' }, h('span', { class: 'pl-sign' }, '+'), `Add ${catLabel(c)}`)),
          hideKeep ? null : x.keep.map((c) => h('li', { class: 'keep' }, h('span', { class: 'pl-sign' }, ''), `Keep ${catLabel(c)}`)))))));
  };
  draw();
  const text = () => checklist(imported, target, done).filter((x) => x.changed || !hideKeep).sort((x, y) => Number(y.changed) - Number(x.changed) || name(x.id).localeCompare(name(y.id), 'en-GB', { sensitivity: 'base' })).map((x) => [name(x.id), ...x.remove.map((c) => `− Remove ${catLabel(c)}`), ...x.add.map((c) => `+ Add ${catLabel(c)}`), ...(hideKeep ? [] : x.keep.map((c) => `  Keep ${catLabel(c)}`))].join('\n')).join('\n\n');
  openSheet({ title, content: body, actions: [
    { label: 'Copy Checklist', onClick: async () => { const okc = await copyToClipboard(text() || 'No changes.'); toast(okc ? 'Checklist copied' : 'Couldn’t copy', okc ? 'ok' : 'error'); } },
    { label: 'Close', kind: 'secondary', onClick: (close) => close() },
  ] });
}

/** A coach in the simulation: all his duties, freeze, exclusion, profile link. */
export function openCoachSheet({ coach, ctx }) {
  const body = h('div', { class: 'pl-coach' });
  let sheet = null;
  const draw = () => {
    const w = ctx.working;
    const duties = w.alloc[coach.id] || [];
    const ev = ctx.evalSim();
    const frozen = w.frozen.includes(coach.id);
    const excluded = w.settings.excluded.includes(coach.id);
    const locks = w.assignLocks[coach.id] || [];
    body.replaceChildren(
      h('p', { class: 'pl-coach-meta' }, [coach.jobTitle, coach.hypo ? 'Hypothetical' : null].filter(Boolean).join(' · ')),
      h('ul', { class: 'pl-coach-duties' }, coach.eligible.map((cat) => {
        const on = duties.includes(cat);
        const score = on ? ev.perCoach[coach.id]?.eff[cat] : projectedIfAdded(ctx.pool(), w.alloc, coach.id, cat);
        return h('li', {},
          h('label', { class: 'pl-duty' }, h('input', { type: 'checkbox', class: 'pl-cb', checked: on, disabled: frozen || (on && locks.includes(cat)), 'aria-label': catLabel(cat),
            onchange: (e) => { ctx.toggle(coach.id, cat, e.target.checked); draw(); } }), h('span', {}, catLabel(cat))),
          chip(score, ctx.unit(), { muted: !on, label: on ? null : 'If added' }), chip(coach.raw[cat], ctx.unit(), { muted: true, label: 'Pot.' }));
      })),
      h('div', { class: 'pl-opt-row' }, h('span', {}, 'Freeze his allocation'), switchBtn({ on: frozen, label: 'Freeze his allocation', id: 'pl-freeze', onChange: (v) => { ctx.setFrozen(coach.id, v); draw(); } })),
      coach.scorable.length ? h('div', { class: 'pl-opt-row' }, h('span', {}, 'Include in optimisation'), switchBtn({ on: !excluded, label: 'Include in optimisation', id: 'pl-include', onChange: (v) => { ctx.setExcluded(coach.id, !v); draw(); } })) : h('p', { class: 'muted small' }, 'Not rated: missing coaching attributes.'),
      coach.r ? h('a', { class: 'btn btn-secondary btn-block', href: `#/staff/${encodeURIComponent(coach.id)}?from=/club/coaching-planner`, onclick: () => sheet?.close() }, 'Open profile') : null);
  };
  draw();
  sheet = openSheet({ title: coach.name, content: body, actions: [{ label: 'Close', kind: 'secondary', onClick: (close) => close() }] });
}

export { confirmSheet, sortCats };
