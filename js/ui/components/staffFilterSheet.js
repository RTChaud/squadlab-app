// Filters for the Staff table, in the same form as the players' Filters sheet:
// an overview grid of eight groups (Preferred jobs greyed out), each opening its panel ("Back to filters"),
// one draft for everything, and a pinned Apply button with the live match
// count. Different groups combine with AND; options inside one group match
// any of them. Numbers use the Filters steppers (− value +); empty = no limit,
// 0 is a value. Unknown values never match a limit.

import { h } from '../dom.js';
import { openSheet } from './sheet.js';
import { pictogram } from './pictograms.js';
import { tchip, stepper, moneyInput } from './filterSheet.js';
import { parseMoney, formatMoneyInput } from '../../data/money.js';
import {
  DEPARTMENTS, STAFF_TEAMS, STAFF_RANGES, STAFF_EXPIRY, CONTRACT_STATUS, STAFF_ATTR_GROUPS, STAFF_PERSONALITY,
  STAFF_ATTR_BY_KEY, STAFF_PERS_BY_KEY, sanitizeStaffFilters, emptyStaffFilters, normalizeSearch,
} from '../../data/staff.js';

const toggleIn = (arr, v) => (arr.includes(v) ? arr.filter((x) => x !== v) : [...arr, v]);
const strOf = (v) => (v === null || v === undefined ? '' : String(v));
const intOrNull = (t) => { const s = String(t).trim().replace('−', '-'); return s === '' || !/^-?\d+$/.test(s) ? null : Number(s); };
const ATTR_START = 10;
const RANGE_START = { age: [30, 50], ca: [100, 150], pa: [100, 150], rem: [0, 20] };

/**
 * @param o  filters, count(filters) → number, onApply(filters),
 *   options: { teams: [{id,label}], jobs: [{id,title}], secondJobs: [{id,title}], nations: [{name, flag}] }
 *   available(key, filters): optional — the options of jobs / secondJobs / nations that the
 *     staff matching every other filter have (ticked ones always stay listed)
 */
export function openStaffFilterSheet(o) {
  const f0 = sanitizeStaffFilters(o.filters);
  const d = {
    teams: [...f0.teams], depts: [...f0.depts], jobs: [...f0.jobs], secondJobs: [...f0.secondJobs], nations: [...f0.nations],
    statuses: [...f0.statuses], expiry: f0.expiry,
    ranges: Object.fromEntries(Object.keys(STAFF_RANGES).map((k) => [k, [strOf(f0[k][0]), strOf(f0[k][1])]])),
    salary: f0.salary.map(formatMoneyInput),
    attrs: f0.attrs.map((c) => ({ ...c, min: strOf(c.min), max: strOf(c.max) })),
  };
  let view = 'overview';
  let natQuery = '';
  const body = h('div', { class: 'filter-form' });
  let sheet;
  /** A list's options narrowed to what the other filters leave (in the full list's order). */
  const avail = (key) => {
    const full = o.options[key];
    if (!o.available) return full;
    const keep = new Set(o.available(key, draft()));
    const idOf = (x) => (key === 'nations' ? x.name : x.id);
    return full.filter((x) => keep.has(idOf(x)) || d[key].includes(idOf(x)));
  };
  const section = (title, ...children) => h('fieldset', { class: 'fsec' }, title ? h('legend', { class: 'fsec-title' }, title) : null, ...children);

  function draft() {
    const money = (v) => { const n = parseMoney(v); return Number.isNaN(n) ? null : n; };
    const out = { ...emptyStaffFilters(), teams: d.teams, depts: d.depts, jobs: d.jobs, secondJobs: d.secondJobs, nations: d.nations, statuses: d.statuses, expiry: d.expiry };
    for (const k of Object.keys(STAFF_RANGES)) out[k] = d.ranges[k].map(intOrNull);
    out.salary = d.salary.map(money);
    out.attrs = d.attrs.map((c) => ({ key: c.key, kind: c.kind, min: intOrNull(c.min), max: intOrNull(c.max) }));
    return sanitizeStaffFilters(out);
  }

  const rangeRow = (k) => {
    const r = STAFF_RANGES[k];
    const input = (i, which) => stepper({
      value: d.ranges[k][i], min: r.min, max: r.max, start: RANGE_START[k]?.[i] ?? 0, signed: r.min < 0,
      placeholder: i ? 'Max' : 'Min', label: `${r.label} ${which}`, id: `sf-${k}-${i ? 'max' : 'min'}`,
      onInput: (v) => { d.ranges[k][i] = v; refreshApply(); },
    });
    return h('div', { class: 'frange', dataset: { range: k } }, h('span', { class: 'frange-label' }, r.label === 'Remaining potential' ? 'Rem.' : r.label),
      input(0, 'minimum'), h('span', { class: 'muted' }, '–'), input(1, 'maximum'));
  };

  const chips = (key, list, label = (x) => x.label, idOf = (x) => x.id, extra = () => ({})) => h('div', { class: 'tchips' },
    list.map((x) => tchip(label(x), d[key].includes(idOf(x)), () => { d[key] = toggleIn(d[key], idOf(x)); render(); }, extra(x))));

  /** A searchable tick list (A–Z). */
  function checklist(key, options, { search = false, flags = false } = {}) {
    const list = h('div', { class: 'fnat-list', role: 'group' });
    const rows = options.map((n) => {
      const row = h('label', { class: 'fnat-row', dataset: { item: n.id } },
        h('input', { type: 'checkbox', class: 'fnat-box', checked: d[key].includes(n.id), value: n.id,
          onchange: (e) => { d[key] = e.target.checked ? [...new Set([...d[key], n.id])] : d[key].filter((x) => x !== n.id); refreshApply(); } }),
        flags ? h('span', { class: 'fnat-flag', 'aria-hidden': 'true' }, n.flag || '') : null,
        h('span', { class: 'fnat-name' }, n.label));
      return { n, row };
    });
    const apply = () => { const q = normalizeSearch(natQuery).trim(); for (const { n, row } of rows) row.hidden = !!q && !normalizeSearch(n.label).includes(q) && !d[key].includes(n.id); };
    list.append(...rows.map((x) => x.row));
    apply();
    const input = search ? h('input', { type: 'search', class: 'finput fnat-search', placeholder: 'Search countries', 'aria-label': 'Search countries', value: natQuery,
      autocomplete: 'off', oninput: (e) => { natQuery = e.target.value; apply(); } }) : null;
    return [input, options.length ? list : h('p', { class: 'fhint' }, 'None.')];
  }

  function attrsPanel() {
    const opts = [...STAFF_ATTR_GROUPS.map((g) => ({ label: g.label, items: g.attrs.map((x) => ({ value: `attr:${x.key}`, label: x.label })) })),
      { label: 'Personality', items: STAFF_PERSONALITY.map((x) => ({ value: `pers:${x.key}`, label: x.label })) }];
    const labelOf = (c) => (c.kind === 'pers' ? `${STAFF_PERS_BY_KEY[c.key].label} (personality)` : STAFF_ATTR_BY_KEY[c.key].label);
    const rows = d.attrs.map((c, i) => h('div', { class: 'fcond st-cond', dataset: { cond: `${c.kind}:${c.key}` } },
      h('div', { class: 'st-cond-head' }, h('span', { class: 'frole-attr' }, labelOf(c)),
        h('button', { type: 'button', class: 'chip-x', 'aria-label': `Remove ${labelOf(c)}`, onclick: () => { d.attrs.splice(i, 1); render(); } }, '×')),
      h('div', { class: 'frange st-cond-range' },
        stepper({ value: c.min, min: 1, max: 20, start: ATTR_START, placeholder: 'Min', label: `${labelOf(c)} minimum`, onInput: (v) => { c.min = v; refreshApply(); } }),
        h('span', { class: 'muted' }, '–'),
        stepper({ value: c.max, min: 1, max: 20, start: ATTR_START, placeholder: 'Max', label: `${labelOf(c)} maximum`, onInput: (v) => { c.max = v; refreshApply(); } }))));
    const add = h('select', { class: 'select select-sm', id: 'sf-add-attr', 'aria-label': 'Add an attribute condition',
      onchange: (e) => {
        const [kind, key] = e.target.value.split(':');
        if (key && !d.attrs.some((c) => c.kind === kind && c.key === key)) d.attrs.push({ key, kind, min: String(ATTR_START), max: '' });
        render();
      } },
    h('option', { value: '' }, '+ Add attribute'),
    opts.map((g) => h('optgroup', { label: g.label }, g.items.map((x) => h('option', { value: x.value }, x.label)))));
    return section(null, rows.length ? h('div', { class: 'fconds' }, rows) : null, add);
  }

  function contractPanel() {
    const expiry = h('select', { class: 'select select-sm', id: 'sf-expiry', 'aria-label': 'Contract expiry', onchange: (e) => { d.expiry = e.target.value ? Number(e.target.value) : null; refreshApply(); } },
      h('option', { value: '', selected: !d.expiry }, 'Any'), STAFF_EXPIRY.map((m) => h('option', { value: m, selected: d.expiry === m }, `Within ${m} months`)));
    return [
      section(null, h('div', { class: 'frow fct-row' }, h('label', { class: 'fct-label', for: 'sf-expiry' }, 'Contract expiry'), expiry),
        h('div', { class: 'fmrange' }, h('span', { class: 'fct-label' }, 'Monthly salary'),
          h('div', { class: 'fmrange-inputs' },
            moneyInput({ value: d.salary[0], placeholder: 'Min', label: 'Monthly salary minimum', onInput: (v) => { d.salary[0] = v; refreshApply(); } }),
            h('span', { class: 'muted' }, '–'),
            moneyInput({ value: d.salary[1], placeholder: 'Max', label: 'Monthly salary maximum', onInput: (v) => { d.salary[1] = v; refreshApply(); } })))),
      section('Contract status', chips('statuses', CONTRACT_STATUS)),
    ];
  }

  const shortList = (names, n = 2) => (names.length > n ? `${names.slice(0, n).join(', ')} +${names.length - n}` : names.join(', '));
  const nameOf = (list, id, key = 'label') => list.find((x) => x.id === id)?.[key] || id;
  const rangeText = (label, [lo, hi]) => (lo !== null && hi !== null ? `${label} ${lo}–${hi}` : lo !== null ? `${label} ≥ ${lo}` : hi !== null ? `${label} ≤ ${hi}` : null);
  // Same order as the players' Filters (Position & roles, Player profile, Nationality, Club,
  // Tags, Lineups, Contract, Attributes); Preferred jobs is shown greyed out (not used).
  const PANELS = [
    { id: 'job', label: 'Job', icon: 'training', summary: (f) => [f.jobs.length ? shortList(f.jobs.map((j) => nameOf(o.options.jobs, j))) : null, f.secondJobs.length ? `2nd: ${shortList(f.secondJobs.map((j) => nameOf(o.options.secondJobs, j)))}` : null].filter(Boolean).join(' · ') || null,
      body: () => [section('Current job', ...checklist('jobs', avail('jobs'))), section('Secondary job', ...checklist('secondJobs', avail('secondJobs')))] },
    { id: 'profile', label: 'Staff profile', icon: 'ability', summary: (f) => Object.keys(STAFF_RANGES).map((k) => rangeText(STAFF_RANGES[k].label, f[k])).filter(Boolean).join(' · ') || null,
      body: () => section(null, ...Object.keys(STAFF_RANGES).map(rangeRow)) },
    { id: 'nations', label: 'Nationality', icon: 'nations', summary: (f) => (f.nations.length ? shortList(f.nations) : null),
      body: () => section(null, ...checklist('nations', avail('nations').map((n) => ({ id: n.name, label: n.name, flag: n.flag })), { search: true, flags: true })) },
    { id: 'team', label: 'Team', icon: 'clubs', summary: (f) => (f.teams.length ? shortList(f.teams.map((t) => nameOf(STAFF_TEAMS, t))) : null),
      body: () => section(null, chips('teams', o.options.teams)) },
    { id: 'prefjobs', label: 'Preferred jobs', icon: 'analysis', disabled: true, summary: () => null },
    { id: 'dept', label: 'Department', icon: 'lineups', summary: (f) => (f.depts.length ? shortList(f.depts.map((t) => nameOf(DEPARTMENTS, t))) : null),
      body: () => section(null, chips('depts', DEPARTMENTS, (x) => x.label, (x) => x.id, (x) => ({ cls: `st-dept-chip`, aria: `Department ${x.label}` }))) },
    { id: 'contract', label: 'Contract', icon: 'contract', summary: (f) => [f.expiry ? `Expires ≤ ${f.expiry}m` : null, rangeText('Salary', f.salary.map((v) => (v === null ? null : `£${Math.round(v).toLocaleString('en-GB')}`))),
      f.statuses.length ? shortList(f.statuses.map((x) => nameOf(CONTRACT_STATUS, x))) : null].filter(Boolean).join(' · ') || null,
      body: () => contractPanel() },
    { id: 'attrs', label: 'Attributes', icon: 'attrs', summary: (f) => (f.attrs.length ? shortList(f.attrs.map((c) => rangeText((c.kind === 'pers' ? STAFF_PERS_BY_KEY : STAFF_ATTR_BY_KEY)[c.key].label, [c.min, c.max]))) : null),
      body: () => attrsPanel() },
  ];

  function overview() {
    const f = draft();
    const parts = [];
    const tiles = PANELS.map((p) => {
      const text = p.summary(f);
      if (text) parts.push(...text.split(' · '));
      if (p.disabled) {
        return h('button', { type: 'button', class: 'fov-tile off', role: 'listitem', dataset: { panel: p.id }, disabled: true, 'aria-disabled': 'true', 'aria-label': `${p.label}: not available` },
          pictogram(p.icon, 'fov-icon'), h('span', { class: 'fov-label' }, p.label));
      }
      return h('button', { type: 'button', class: `fov-tile${text ? ' on' : ''}`, role: 'listitem', dataset: { panel: p.id }, 'aria-label': `${p.label}: ${text || 'any'}`,
        onclick: () => { view = p.id; render(); if (sheet) sheet.el.scrollTop = 0; } },
      Object.assign(pictogram(p.icon, 'fov-icon'), { className: `fov-icon${text ? ' on' : ''}` }), h('span', { class: 'fov-label' }, p.label));
    });
    return [h('div', { class: 'fov', role: 'list' }, tiles),
      parts.length ? h('div', { class: 'fov-active' }, h('div', { class: 'fov-active-title' }, 'Active filters'),
        h('div', { class: 'fov-active-list' }, parts.flatMap((x, i) => (i ? [h('span', { class: 'fov-sep', 'aria-hidden': 'true' }, ' · '), h('span', { class: 'fov-part' }, x)] : [h('span', { class: 'fov-part' }, x)])))) : null];
  }

  function render() {
    const pnl = PANELS.find((p) => p.id === view);
    const head = pnl
      ? h('div', { class: 'fhead' }, h('button', { type: 'button', class: 'fback', onclick: () => { view = 'overview'; render(); } }, h('span', { class: 'fback-chev', 'aria-hidden': 'true' }), 'Back to filters'), h('h2', { class: 'fhead-title' }, pnl.label))
      : h('div', { class: 'fhead' }, h('div', { class: 'fhead-row' }, h('h2', { class: 'fhead-title' }, 'Filters'),
        h('button', { type: 'button', class: 'chip-clear fclear-all', onclick: () => {
          Object.assign(d, { teams: [], depts: [], jobs: [], secondJobs: [], nations: [], statuses: [], expiry: null, salary: ['', ''], attrs: [],
            ranges: Object.fromEntries(Object.keys(STAFF_RANGES).map((k) => [k, ['', '']])) });
          render();
        } }, 'Clear all')));
    body.replaceChildren(head, ...[].concat(pnl ? pnl.body() : overview()).filter(Boolean));
    body.dataset.view = view;
    refreshApply();
  }

  const label = () => {
    const n = o.count(draft());
    return ['Apply filters', h('span', { class: 'apply-count' }, h('span', { class: 'apply-dot' }, '\u00a0·\u00a0'), `${n} match${n === 1 ? '' : 'es'}`)];
  };
  function refreshApply() { sheet?.setActions([{ label: label(), onClick: (close) => { o.onApply(draft()); close(); } }]); }

  sheet = openSheet({ title: null, content: body, actions: [{ label: 'Apply filters', onClick: (close) => { o.onApply(draft()); close(); } }], label: 'Filters' });
  sheet.el.classList.add('sheet-tall', 'sheet-filters', 'staff-filters');
  render();
  return sheet;
}
