// My Club → Staff: an automatic overview of the backroom team in the newest
// snapshot — summary, staff by job, quality by job, key personnel, wages,
// contract expiries, coaching coverage and scouting knowledge. Read-only;
// every figure comes from the snapshot's staff (unknown values are left out
// of averages and totals, and say so). No scores are invented.

import { h } from '../dom.js';
import { getStaff, getCareer, getBaseModel, getPrefSync, setPref } from '../../store.js';
import { formatGameDate } from '../../data/snapshot.js';
import { formatMoneyDisplay } from '../../data/money.js';
import { attrBand } from '../../data/attributes.js';
import { resolveNation, resolveNationByDb } from '../../data/nations.js';
import {
  DEPARTMENTS, DEPT_BY_ID, STAFF_TEAMS, TEAM_BY_ID, STAFF_ATTR_BY_KEY, staffSummary, jobBreakdown, jobQuality, keyPersonnel,
  staffWages, staffExpiries, coachingCoverage, knowledgeByCountry, normalizeSearch,
} from '../../data/staff.js';
import { buildStaffOverviewPrompt } from '../../data/staffExport.js';
import { openTextExportSheet } from '../components/listExportSheet.js';
import { deptChip } from './staffColumns.js';
import { noStaffBox } from './staff.js';

const PREF = 'clubStaff';
const HERE = '/club';
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const n1 = (v) => (isNum(v) ? (Math.round(v * 10) / 10).toFixed(1) : '—');
const money = (v) => (isNum(v) ? formatMoneyDisplay(v) : '—');
const plural = (n, w, ws = `${w}s`) => `${n} ${n === 1 ? w : ws}`;
const staffHref = (r) => `#/staff/${encodeURIComponent(r.sid)}?from=${encodeURIComponent(HERE)}`;
const who = (r) => h('a', { class: 'cl-player', href: staffHref(r) }, r.name.main);
const block = (key, title, ...body) => h('section', { class: 'card cl-block st-block', 'data-section': key, 'aria-label': title }, h('h2', { class: 'cl-h' }, title), ...body);
const note = (text) => h('p', { class: 'cl-cover' }, text);
const collator = new Intl.Collator('en-GB', { sensitivity: 'base', numeric: true });

function readPrefs() {
  const p = getPrefSync(PREF, null) || {};
  const team = (v) => (v === 'all' || STAFF_TEAMS.some((t) => t.id === v) ? v : 'all');
  return {
    team: team(p.team), qTeam: team(p.qTeam), qDept: p.qDept === 'all' || DEPARTMENTS.some((d) => d.id === p.qDept) ? p.qDept : 'all',
    expiry: [3, 6, 12].includes(p.expiry) ? p.expiry : 12, covTeam: typeof p.covTeam === 'string' ? p.covTeam : null,
    knScope: p.knScope === 'recruitment' ? 'recruitment' : 'all', sorts: p.sorts && typeof p.sorts === 'object' ? p.sorts : {},
  };
}

/**
 * A compact sortable table: cols [{ id, label, num, dir, value(row), cell(row) }].
 * Unavailable values sort last both ways; ties keep the default order.
 */
function sortTable(id, cols, rows, sort, onSort, { rowAttrs = () => ({}), caption = null } = {}) {
  const col = cols.find((c) => c.id === sort?.key);
  let list = rows;
  if (col) {
    list = rows.map((r, i) => ({ r, i, v: col.value(r) })).sort((a, b) => {
      const an = !isNum(a.v) && (a.v === null || a.v === undefined), bn = !isNum(b.v) && (b.v === null || b.v === undefined);
      if (an !== bn) return an ? 1 : -1;
      if (!an) {
        const c = isNum(a.v) && isNum(b.v) ? a.v - b.v : collator.compare(String(a.v), String(b.v));
        if (c) return sort.dir === 'asc' ? c : -c;
      }
      return a.i - b.i;
    }).map((x) => x.r);
  }
  return h('div', { class: 'st-table-wrap' }, h('table', { class: 'st-table', id },
    caption ? h('caption', { class: 'sr-only' }, caption) : null,
    h('thead', {}, h('tr', {}, cols.map((c) => h('th', { class: c.num ? 'num' : '', 'aria-sort': col?.id === c.id ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none' },
      h('button', { type: 'button', class: 'st-th', dataset: { col: c.id }, onclick: () => onSort(c.id === sort?.key ? { key: c.id, dir: sort.dir === 'asc' ? 'desc' : 'asc' } : { key: c.id, dir: c.dir || 'desc' }) },
        c.label, col?.id === c.id ? h('span', { class: 'sort-arrow' }, sort.dir === 'asc' ? '▲' : '▼') : null))))),
    h('tbody', {}, list.map((r) => h('tr', rowAttrs(r), cols.map((c) => h('td', { class: c.num ? 'num' : '' }, c.cell ? c.cell(r) : (c.value(r) ?? '—'))))))));
}

export function StaffOverview({ setExport }) {
  const st = getStaff();
  const model = getBaseModel();
  const careerId = getCareer()?.careerId || null;
  const host = h('div', { class: 'stack st-club' });
  if (!st.available) { setExport(null); host.append(noStaffBox(st.gameDate)); return host; }
  const prefs = readPrefs();
  const save = () => setPref(PREF, prefs);
  const all = st.rows;
  const inTeam = (team) => (team === 'all' ? all : all.filter((r) => r.team === team));
  const teamChoices = [{ id: 'all', label: 'All teams' }, ...STAFF_TEAMS.filter((t) => all.some((r) => r.team === t.id))];
  const teamSelect = (id, value, onChange, label = 'Team') => h('select', { class: 'select select-sm', id, 'aria-label': label, onchange: (e) => onChange(e.target.value) },
    teamChoices.map((t) => h('option', { value: t.id, selected: t.id === value }, `${t.label} (${inTeam(t.id).length})`)));
  const sortOf = (k, def) => prefs.sorts[k] || def;
  const setSort = (k) => (s) => { prefs.sorts = { ...prefs.sorts, [k]: s }; save(); draw(); };
  const nationOf = (x) => resolveNation(x.nationId, careerId) || resolveNationByDb(x.dbId);

  function draw() {
    const rows = inTeam(prefs.team);
    const s = staffSummary(rows);
    const teamName = teamChoices.find((t) => t.id === prefs.team).label;

    // A. Summary
    const card = (label, value, sub = null, key = '') => h('div', { class: 'cl-stat st-card', dataset: { card: key } }, h('span', { class: 'cl-stat-label' }, label), h('span', { class: 'cl-stat-value' }, value), sub ? h('span', { class: 'st-card-sub' }, sub) : null);
    const summary = block('summary', 'Staff summary',
      h('div', { class: 'st-team-row' }, h('label', { class: 'field-label', for: 'cs-team' }, 'Team'), teamSelect('cs-team', prefs.team, (v) => { prefs.team = v; save(); draw(); })),
      h('div', { class: 'st-cards' },
        card('Total staff', String(s.total), null, 'total'),
        ...DEPARTMENTS.filter((d) => d.id !== 'other' || s.byDept.other).map((d) => card(`${d.label}`, String(s.byDept[d.id]), null, d.id)),
        card('Average age', n1(s.avgAge), null, 'age'),
        card('Average CA', n1(s.avgCa), s.caKnown < s.total ? `${s.caKnown} of ${s.total} known` : null, 'ca'),
        card('Average PA', n1(s.avgPa), s.paKnown < s.total ? `${s.paKnown} of ${s.total} known` : null, 'pa'),
        card('Monthly wages', money(s.monthly), s.wageKnown < s.total ? `${s.wageKnown} of ${s.total} salaries known` : null, 'monthly'),
        card('Annual wages', money(s.annual), s.wageKnown < s.total ? 'Known salaries only' : null, 'annual')));

    // B. Staff by job (all teams as columns; each person counted once, by his current job)
    const bd = jobBreakdown(all);
    const hasOther = bd.some((j) => j.teams.other);
    const bSort = sortOf('jobs', null);
    const bCols = [
      { id: 'job', label: 'Job', dir: 'asc', value: (j) => j.job.plural, cell: (j) => h('a', { class: 'st-joblink', href: `#/staff?job=${encodeURIComponent(j.job.id)}`, dataset: { job: j.job.id } }, h('span', { class: 'st-job-dot', style: `--dept:${DEPT_BY_ID[j.job.dept].color}`, 'aria-hidden': 'true' }), j.job.plural) },
      { id: 'first', label: 'First', num: true, value: (j) => j.teams.first },
      { id: 'reserve', label: 'Res.', num: true, value: (j) => j.teams.reserve },
      { id: 'youth', label: 'Youth', num: true, value: (j) => j.teams.youth },
      ...(hasOther ? [{ id: 'other', label: 'Other', num: true, value: (j) => j.teams.other }] : []),
      { id: 'total', label: 'Total', num: true, value: (j) => j.total, cell: (j) => h('b', {}, String(j.total)) },
    ];
    const tot = (k) => bd.reduce((n, j) => n + (k === 'total' ? j.total : j.teams[k]), 0);
    const byJob = block('jobs', 'Staff by job',
      sortTable('cs-jobs', bCols, bd, bSort, setSort('jobs'), { rowAttrs: (j) => ({ dataset: { job: j.job.id, dept: j.job.dept } }) }),
      h('p', { class: 'st-total-line', id: 'cs-jobs-total' }, `Total ${tot('total')}: First Team ${tot('first')} · Reserves ${tot('reserve')} · Youth ${tot('youth')}${hasOther ? ` · Other ${tot('other')}` : ''}`,
        tot('total') === all.length ? '' : ` (${all.length} staff)`),
      h('div', { class: 'st-legend' }, DEPARTMENTS.filter((d) => bd.some((j) => j.job.dept === d.id)).map((d) => deptChip(d.id))));

    // C. Quality by job (own team and department filters)
    const qRows = jobQuality(inTeam(prefs.qTeam).filter((r) => prefs.qDept === 'all' || r.dept === prefs.qDept));
    const qCols = [
      { id: 'job', label: 'Job', dir: 'asc', value: (j) => j.job.plural, cell: (j) => h('span', { class: 'st-jobcell' }, h('span', { class: 'st-job-dot', style: `--dept:${DEPT_BY_ID[j.job.dept].color}`, 'aria-hidden': 'true' }), j.job.plural) },
      { id: 'n', label: 'Staff', num: true, value: (j) => j.count },
      { id: 'age', label: 'Avg age', num: true, value: (j) => j.avgAge, cell: (j) => n1(j.avgAge) },
      { id: 'ca', label: 'Avg CA', num: true, value: (j) => j.avgCa, cell: (j) => n1(j.avgCa) },
      { id: 'pa', label: 'Avg PA', num: true, value: (j) => j.avgPa, cell: (j) => n1(j.avgPa) },
      { id: 'max', label: 'High CA', num: true, value: (j) => j.maxCa, cell: (j) => j.maxCa ?? '—' },
      { id: 'min', label: 'Low CA', num: true, value: (j) => j.minCa, cell: (j) => j.minCa ?? '—' },
      { id: 'avgSal', label: 'Avg salary/m', num: true, value: (j) => j.avgSalary, cell: (j) => money(j.avgSalary) },
      { id: 'totSal', label: 'Total salary/m', num: true, value: (j) => j.totalSalary, cell: (j) => [money(j.totalSalary), j.wageKnown < j.count && j.wageKnown ? h('span', { class: 'st-flag-inc', title: `${j.wageKnown} of ${j.count} salaries known` }, '*') : null] },
    ];
    const quality = block('quality', 'Staff quality by job',
      h('div', { class: 'st-filter-row' },
        teamSelect('cs-q-team', prefs.qTeam, (v) => { prefs.qTeam = v; save(); draw(); }),
        h('select', { class: 'select select-sm', id: 'cs-q-dept', 'aria-label': 'Department', onchange: (e) => { prefs.qDept = e.target.value; save(); draw(); } },
          h('option', { value: 'all', selected: prefs.qDept === 'all' }, 'All departments'), DEPARTMENTS.map((d) => h('option', { value: d.id, selected: prefs.qDept === d.id }, d.label)))),
      qRows.length ? sortTable('cs-quality', qCols, qRows, sortOf('quality', null), setSort('quality'), { rowAttrs: (j) => ({ dataset: { job: j.job.id } }) }) : h('p', { class: 'muted small' }, 'No staff.'),
      qRows.some((j) => j.wageKnown < j.count) ? note('* Some salaries unknown: totals and averages use the known ones.') : null);

    // D. Key personnel
    const kp = keyPersonnel(rows);
    const key = block('key', 'Key personnel', kp.length ? sortTable('cs-key', [
      { id: 'post', label: 'Post', dir: 'asc', value: () => null, cell: (k) => k.post },
      { id: 'name', label: 'Name', dir: 'asc', value: (k) => k.r.sortName, cell: (k) => who(k.r) },
      { id: 'team', label: 'Team', dir: 'asc', value: (k) => TEAM_BY_ID[k.r.team].short, cell: (k) => TEAM_BY_ID[k.r.team].short },
      { id: 'age', label: 'Age', num: true, dir: 'asc', value: (k) => k.r.age },
      { id: 'ca', label: 'CA', num: true, value: (k) => k.r.ca },
      { id: 'pa', label: 'PA', num: true, value: (k) => k.r.pa },
    ], kp, sortOf('key', null), setSort('key'), { rowAttrs: (k) => ({ dataset: { post: k.post } }) }) : h('p', { class: 'muted small' }, 'None of the key posts is filled in this selection.'));

    // E. Wages
    const w = staffWages(rows);
    const barRow = (g, color) => h('li', { class: 'st-bar-row', dataset: { group: g.id } },
      h('span', { class: 'st-bar-k' }, g.label, h('span', { class: 'muted' }, ` · ${g.count}`)),
      h('span', { class: 'st-bar-track', 'aria-hidden': 'true' }, h('span', { class: 'st-bar-fill', style: `width:${(g.share ?? 0) * 100}%;${color ? `background:${color}` : ''}` })),
      h('span', { class: 'st-bar-v' }, `${money(g.monthly)}${g.share !== null ? ` · ${Math.round(g.share * 100)}%` : ''}`));
    const wages = block('wages', 'Staff wages',
      h('div', { class: 'st-cards n2' }, card('Monthly', money(w.monthly), null, 'w-monthly'), card('Annual', money(w.annual), null, 'w-annual')),
      w.known < w.count ? note(`Salary known for ${w.known} of ${w.count} staff; the figures cover those only.`) : null,
      h('p', { class: 'cl-group-title' }, 'By department · share of known wages'),
      h('ul', { class: 'st-bars', id: 'cs-wage-dept' }, w.byDept.map((g) => barRow(g, g.color))),
      h('p', { class: 'cl-group-title' }, 'By team'),
      h('ul', { class: 'st-bars', id: 'cs-wage-team' }, w.byTeam.map((g) => barRow(g))),
      h('p', { class: 'cl-group-title' }, 'Highest paid'),
      w.top.length ? h('ol', { class: 'cl-list cl-top', id: 'cs-top-paid' }, w.top.map((r) => h('li', {}, h('a', { class: 'cl-row', href: staffHref(r) },
        h('span', { class: 'cl-row-main' }, r.name.main, h('span', { class: 'cl-row-sub' }, r.jobTitle)), h('span', { class: 'cl-row-val' }, money(r.monthly)))))) : h('p', { class: 'muted small' }, 'No salaries recorded.'));

    // F. Contract expiries
    const ex = staffExpiries(rows, st.gameDate);
    const win = ex.windows.find((x) => x.months === prefs.expiry);
    const expiry = block('expiry', 'Contract expiries',
      h('div', { class: 'seg seg-fill', role: 'radiogroup', 'aria-label': 'Within' }, ex.windows.map((x) => h('button', {
        type: 'button', role: 'radio', class: `seg-btn${x.months === prefs.expiry ? ' on' : ''}`, 'aria-checked': String(x.months === prefs.expiry), dataset: { months: x.months },
        onclick: () => { prefs.expiry = x.months; save(); draw(); } }, `${x.months} months (${x.rows.length})`))),
      h('p', { class: 'cl-dates' }, `${formatGameDate(st.gameDate)} → ${formatGameDate(win.limit)}`),
      win.rows.length ? sortTable('cs-expiry', [
        { id: 'name', label: 'Name', dir: 'asc', value: (r) => r.sortName, cell: (r) => who(r) },
        { id: 'job', label: 'Job', dir: 'asc', value: (r) => r.jobTitle, cell: (r) => r.job.short },
        { id: 'team', label: 'Team', dir: 'asc', value: (r) => TEAM_BY_ID[r.team].short, cell: (r) => TEAM_BY_ID[r.team].short },
        { id: 'age', label: 'Age', num: true, dir: 'asc', value: (r) => r.age },
        { id: 'ca', label: 'CA', num: true, value: (r) => r.ca },
        { id: 'pa', label: 'PA', num: true, value: (r) => r.pa },
        { id: 'sal', label: 'Salary/m', num: true, value: (r) => r.monthly, cell: (r) => money(r.monthly) },
        { id: 'end', label: 'Expiry', num: true, dir: 'asc', value: (r) => r.end, cell: (r) => formatGameDate(r.end) },
      ], win.rows, sortOf('expiry', null), setSort('expiry'), { rowAttrs: (r) => ({ dataset: { sid: r.sid } }) }) : h('p', { class: 'muted small' }, 'No contracts end in this period.'),
      ex.unknown.length ? note(`${plural(ex.unknown.length, 'staff member')} without a known expiry date ${ex.unknown.length === 1 ? 'is' : 'are'} not included.`) : null,
      ex.expired.length ? note(`${plural(ex.expired.length, 'contract')} already past ${ex.expired.length === 1 ? 'its' : 'their'} expiry date.`) : null);

    // G. Coaching coverage (actual assignments; no ratings)
    const cov = coachingCoverage(all, st.meta);
    const teamLabel = (t) => (t.team === 'other' ? `Other team${t.teamId ? ` (${t.teamId})` : ''}` : TEAM_BY_ID[t.team].label);
    const covKey = (t) => `${t.teamId}|${t.slot}`;
    const sel = cov.find((t) => covKey(t) === prefs.covTeam) || cov[0];
    const coverage = block('coaching', 'Coaching coverage', cov.length ? [
      h('select', { class: 'select select-sm', id: 'cs-cov-team', 'aria-label': 'Team', onchange: (e) => { prefs.covTeam = e.target.value; save(); draw(); } },
        cov.map((t) => h('option', { value: covKey(t), selected: t === sel }, teamLabel(t)))),
      sel.available !== true ? note('Assignment data for this team isn’t confirmed in the export, so empty categories aren’t flagged.') : null,
      h('ul', { class: 'st-cov', id: 'cs-cov' }, sel.categories.map((c) => h('li', { class: `st-cov-cat${c.empty ? ' empty' : ''}`, dataset: { cat: c.cat.id, n: c.coaches.length, u: c.unidentified.length } },
        h('details', {},
          h('summary', { class: 'st-cov-sum' },
            h('span', { class: 'st-cov-label' }, c.cat.label),
            h('span', { class: 'st-cov-names' }, [c.coaches.length ? c.coaches.map((r) => r.name.last || r.name.main).join(', ') : c.empty ? 'No coach assigned' : c.unidentified.length ? '' : '—', c.unidentified.length ? `${c.coaches.length ? ' + ' : ''}${c.unidentified.length} unidentified` : ''].join('')),
            h('span', { class: 'st-cov-n' }, String(c.coaches.length + c.unidentified.length))),
          h('ul', { class: 'st-cov-list' },
            c.coaches.map((r) => h('li', {}, who(r), h('span', { class: 'st-cov-attrs' }, c.cat.attrs.map((k) => {
              const v = r.attrs[k];
              return h('span', { class: 'st-cov-attr' }, `${STAFF_ATTR_BY_KEY[k].label} `, v === null ? '—' : h('span', { class: `attr-val ${attrBand(v) || 'none'}` }, String(v)));
            })))),
            c.unidentified.map((u) => h('li', { class: 'st-unident' }, 'Unidentified assignment', h('span', { class: 'muted' }, ` (kept by the extractor${u.selector !== null ? `, selector ${u.selector}` : ''})`)))))))),
      note('Assignments as recorded in the save. Counts include unidentified assignments; no training ratings or workload are calculated.'),
    ] : h('p', { class: 'muted small' }, 'No coaching assignment data in this snapshot.'));

    // H. Scouting knowledge (individual values, aggregated for reporting — never summed)
    const knRowsAll = knowledgeByCountry(prefs.knScope === 'recruitment' ? rows.filter((r) => r.dept === 'recruitment') : rows)
      .map((c) => ({ ...c, nation: nationOf(c) }));
    let knQuery = '';
    let knAll = false;
    const KN_MAX = 15;
    const knTable = h('div', {});
    const drawKn = () => {
      const q = normalizeSearch(knQuery).trim();
      const matched = q ? knRowsAll.filter((c) => normalizeSearch(c.nation?.name || '').includes(q)) : knRowsAll;
      const sk = sortOf('kn', { key: 'best', dir: 'desc' });
      const list = matched;
      knTable.replaceChildren(list.length ? sortTable('cs-knowledge', [
        { id: 'country', label: 'Country', dir: 'asc', value: (c) => c.nation?.name ?? null, cell: (c) => (c.nation ? [c.nation.flag ? h('span', { class: 'flag', 'aria-hidden': 'true' }, c.nation.flag) : null, ` ${c.nation.name}`] : `Unknown country (ID ${c.nationId ?? c.dbId})`) },
        { id: 'best', label: 'Highest', num: true, value: (c) => c.best },
        { id: 'who', label: 'Held by', dir: 'asc', value: (c) => c.holders[0].sortName, cell: (c) => [who(c.holders[0]), c.holders.length > 1 ? h('span', { class: 'muted' }, ` +${c.holders.length - 1}`) : null] },
        { id: 'count', label: 'Staff', num: true, value: (c) => c.count },
      ], list, sk, (s2) => { prefs.sorts = { ...prefs.sorts, kn: s2 }; save(); drawKn(); }) : h('p', { class: 'muted small' }, 'No countries match.'));
      // Long lists: the first 15 rows in the current order, then Show all.
      const trs = [...knTable.querySelectorAll('tbody tr')];
      if (!knAll && !q && trs.length > KN_MAX) {
        trs.slice(KN_MAX).forEach((tr) => { tr.hidden = true; });
        knTable.append(h('button', { type: 'button', class: 'chip-clear', id: 'cs-kn-all', onclick: () => { knAll = true; drawKn(); } }, `Show all ${trs.length}`));
      }
    };
    drawKn();
    const knowledge = block('knowledge', 'Scouting knowledge',
      h('p', { class: 'cl-cover' }, 'Individual staff knowledge aggregated for reporting (experimental): the highest single value per country, never added together.'),
      h('div', { class: 'seg seg-fill', role: 'radiogroup', 'aria-label': 'Staff' }, [['all', 'All staff'], ['recruitment', 'Recruitment staff']].map(([id, label]) => h('button', {
        type: 'button', role: 'radio', class: `seg-btn${prefs.knScope === id ? ' on' : ''}`, 'aria-checked': String(prefs.knScope === id), dataset: { scope: id },
        onclick: () => { prefs.knScope = id; save(); draw(); } }, label))),
      h('p', { class: 'cl-count', id: 'cs-kn-count' }, h('b', {}, String(knRowsAll.length)), ` ${knRowsAll.length === 1 ? 'country' : 'countries'} with recorded positive knowledge`),
      h('div', { class: 'bsearch' }, h('input', { type: 'search', class: 'bsearch-input', id: 'cs-kn-search', placeholder: 'Search countries', 'aria-label': 'Search countries', oninput: (e) => { knQuery = e.target.value; drawKn(); } })),
      knTable);

    host.replaceChildren(summary, byJob, quality, key, wages, expiry, coverage, knowledge);

    setExport(() => openTextExportSheet({
      count: `${plural(rows.length, 'staff member')} · ${teamName}`, countData: String(rows.length),
      build: (q) => buildStaffOverviewPrompt({
        club: model?.club?.name, gameDate: st.gameDate, team: teamName, summary: s, rows, jobs: jobQuality(rows), breakdown: jobBreakdown(rows), key: kp,
        wages: w, expiries: ex, coverage: cov, teamLabel, knowledgeCountries: knowledgeByCountry(rows).length,
      }, q),
      fileName: `SquadLab-Staff-Overview-${st.gameDate}.txt`,
    }));
  }
  draw();
  return host;
}
