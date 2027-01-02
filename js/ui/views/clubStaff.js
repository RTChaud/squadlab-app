// My Club → Staff: an automatic overview of the backroom team in the newest
// snapshot — summary, staff by job, quality by job, key personnel, wages,
// contract expiries and scouting knowledge (a world map). Read-only; every
// figure comes from the snapshot's staff (unknown values are left out of
// averages and totals). Coaching coverage is still worked out (it goes into
// Copy for ChatGPT) but not shown yet.

import { h } from '../dom.js';
import { getStaff, getCareer, getBaseModel, getPrefSync, setPref, getCoachAttrs } from '../../store.js';
import { formatGameDate } from '../../data/snapshot.js';
import { formatMoneyDisplay } from '../../data/money.js';
import { attrBand } from '../../data/attributes.js';
import { resolveNation, resolveNationByDb, nationChoices } from '../../data/nations.js';
import { FIFA_RANKING } from '../../data/fifaRanking.js';
import {
  DEPARTMENTS, DEPT_BY_ID, STAFF_TEAMS, TEAM_BY_ID, staffSummary, jobBreakdown, jobQuality, keyPersonnel,
  staffWages, staffExpiries, coachingCoverage, knowledgeByCountry, STAFF_ATTR_BY_KEY, isCoach, rateCoach, assignmentScopeKey, scoutingKnowledge,
} from '../../data/staff.js';
import { knowledgeMap, collapsibleCountries } from '../components/knowledgeMap.js';
import { ratingChip, ratingPrefs, setRatingPrefs, seg2 } from '../components/coachRating.js';
import { calculateLeadCoachRatings, COACH_CATEGORIES } from '../../data/coachRatings.js';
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
const collator = new Intl.Collator('en-GB', { sensitivity: 'base', numeric: true });

// The ten best-ranked FIFA nations whose scouting knowledge is under 100%.
function rankedGaps(kn, careerId) {
  const have = new Map();
  for (const c of kn) have.set(c.nation.name, Math.max(have.get(c.nation.name) || 0, Math.min(100, c.value)));
  const flags = new Map(nationChoices(careerId).map((n) => [n.name, n.flag]));
  for (const c of kn) if (c.nation.flag) flags.set(c.nation.name, c.nation.flag);
  return FIFA_RANKING.map((name, i) => ({ name, rank: i + 1, value: have.get(name) || 0, flag: flags.get(name) || null }))
    .filter((c) => c.value < 100).slice(0, 10);
}

function readPrefs() {
  const p = getPrefSync(PREF, null) || {};
  const team = (v) => (v === 'all' || STAFF_TEAMS.some((t) => t.id === v) ? v : 'all');
  return {
    team: team(p.team), qTeam: team(p.qTeam), qDept: p.qDept === 'all' || DEPARTMENTS.some((d) => d.id === p.qDept) ? p.qDept : 'all',
    season: p.season === 'next' ? 'next' : 'this', covTeam: typeof p.covTeam === 'string' ? p.covTeam : null,
    knOpen: p.knOpen === true, rankOpen: p.rankOpen === true, sorts: p.sorts && typeof p.sorts === 'object' ? p.sorts : {},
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
        card('Average CA', n1(s.avgCa), null, 'ca'),
        card('Average PA', n1(s.avgPa), null, 'pa'),
        card('Monthly wages', money(s.monthly), null, 'monthly'),
        card('Annual wages', money(s.annual), null, 'annual')));

    // B. Staff by job (all teams as columns; each person counted once, by his current job)
    const bd = jobBreakdown(all);
    const hasOther = bd.some((j) => j.teams.other);
    const bSort = sortOf('jobs', null);
    const bCols = [
      { id: 'job', label: 'Job', dir: 'asc', value: (j) => j.job.title, cell: (j) => h('a', { class: 'st-joblink', href: `#/staff?job=${encodeURIComponent(j.job.id)}`, dataset: { job: j.job.id } }, h('span', { class: 'st-job-dot', style: `--dept:${DEPT_BY_ID[j.job.dept].color}`, 'aria-hidden': 'true' }), j.job.title) },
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
      { id: 'job', label: 'Job', dir: 'asc', value: (j) => j.job.title, cell: (j) => h('span', { class: 'st-jobcell' }, h('span', { class: 'st-job-dot', style: `--dept:${DEPT_BY_ID[j.job.dept].color}`, 'aria-hidden': 'true' }), j.job.title) },
      { id: 'n', label: 'Staff', num: true, value: (j) => j.count },
      { id: 'age', label: 'Avg age', num: true, value: (j) => j.avgAge, cell: (j) => n1(j.avgAge) },
      { id: 'ca', label: 'Avg CA', num: true, value: (j) => j.avgCa, cell: (j) => n1(j.avgCa) },
      { id: 'pa', label: 'Avg PA', num: true, value: (j) => j.avgPa, cell: (j) => n1(j.avgPa) },
      { id: 'max', label: 'High CA', num: true, value: (j) => j.maxCa, cell: (j) => j.maxCa ?? '—' },
      { id: 'min', label: 'Low CA', num: true, value: (j) => j.minCa, cell: (j) => j.minCa ?? '—' },
      { id: 'avgSal', label: 'Avg salary/m', num: true, value: (j) => j.avgSalary, cell: (j) => money(j.avgSalary) },
      { id: 'totSal', label: 'Total salary/m', num: true, value: (j) => j.totalSalary, cell: (j) => money(j.totalSalary) },
    ];
    const quality = block('quality', 'Staff quality by job',
      h('div', { class: 'st-filter-row' },
        teamSelect('cs-q-team', prefs.qTeam, (v) => { prefs.qTeam = v; save(); draw(); }),
        h('select', { class: 'select select-sm', id: 'cs-q-dept', 'aria-label': 'Department', onchange: (e) => { prefs.qDept = e.target.value; save(); draw(); } },
          h('option', { value: 'all', selected: prefs.qDept === 'all' }, 'All departments'), DEPARTMENTS.map((d) => h('option', { value: d.id, selected: prefs.qDept === d.id }, d.label)))),
      qRows.length ? sortTable('cs-quality', qCols, qRows, sortOf('quality', null), setSort('quality'), { rowAttrs: (j) => ({ dataset: { job: j.job.id } }) }) : h('p', { class: 'muted small' }, 'No staff.'));

    // D. Key personnel
    const kp = keyPersonnel(rows);
    const key = block('key', 'Key personnel', kp.length ? sortTable('cs-key', [
      { id: 'post', label: 'Post', dir: 'asc', value: () => null, cell: (k) => k.post },
      { id: 'name', label: 'Name', dir: 'asc', value: (k) => k.r.sortName, cell: (k) => who(k.r) },
      { id: 'age', label: 'Age', num: true, dir: 'asc', value: (k) => k.r.age },
      { id: 'ca', label: 'CA', num: true, value: (k) => k.r.ca },
      { id: 'pa', label: 'PA', num: true, value: (k) => k.r.pa },
    ], kp, sortOf('key', null), setSort('key'), { rowAttrs: (k) => ({ dataset: { post: k.post } }) }) : h('p', { class: 'muted small' }, 'None of the key posts is filled in this selection.'));

    // E. Wages
    const w = staffWages(rows);
    const barRow = (g, color) => h('li', { class: 'st-bar-row', dataset: { group: g.id } },
      h('span', { class: 'st-bar-k' }, g.label),
      h('span', { class: 'st-bar-track', 'aria-hidden': 'true' }, h('span', { class: 'st-bar-fill', style: `width:${(g.share ?? 0) * 100}%;${color ? `background:${color}` : ''}` })),
      h('span', { class: 'st-bar-v' }, money(g.monthly)));
    const wages = block('wages', 'Staff wages',
      h('div', { class: 'st-cards n2' }, card('Monthly', money(w.monthly), null, 'w-monthly'), card('Annual', money(w.annual), null, 'w-annual')),
      h('p', { class: 'cl-group-title' }, 'By department'),
      h('ul', { class: 'st-bars', id: 'cs-wage-dept' }, w.byDept.map((g) => barRow(g, g.color))),
      h('p', { class: 'cl-group-title' }, 'Highest paid'),
      w.top.length ? h('ol', { class: 'cl-list cl-top', id: 'cs-top-paid' }, w.top.map((r) => h('li', {}, h('a', { class: 'cl-row', href: staffHref(r) },
        h('span', { class: 'cl-row-main' }, r.name.main, h('span', { class: 'cl-row-sub' }, r.jobTitle)), h('span', { class: 'cl-row-val' }, money(r.monthly)))))) : h('p', { class: 'muted small' }, 'No salaries recorded.'));

    // F. Contract expiries: contracts run to 30 June, so this season's and next season's.
    const ex = staffExpiries(rows, st.gameDate);
    const gy = Number(st.gameDate.slice(0, 4));
    const thisEnd = st.gameDate <= `${gy}-06-30` ? `${gy}-06-30` : `${gy + 1}-06-30`;
    const nextEnd = `${Number(thisEnd.slice(0, 4)) + 1}-06-30`;
    const seasons = [
      { id: 'this', label: 'This season', end: thisEnd, rows: rows.filter((r) => r.end && r.end >= st.gameDate && r.end <= thisEnd) },
      { id: 'next', label: 'Next season', end: nextEnd, rows: rows.filter((r) => r.end && r.end > thisEnd && r.end <= nextEnd) },
    ].map((x) => ({ ...x, rows: x.rows.sort((a, b) => a.end.localeCompare(b.end) || a.sortName.localeCompare(b.sortName)) }));
    const season = seasons.find((x) => x.id === prefs.season);
    const expiry = block('expiry', 'Contract expiries',
      h('div', { class: 'seg seg-fill', role: 'radiogroup', 'aria-label': 'Season' }, seasons.map((x) => h('button', {
        type: 'button', role: 'radio', class: `seg-btn${x.id === prefs.season ? ' on' : ''}`, 'aria-checked': String(x.id === prefs.season), dataset: { season: x.id },
        onclick: () => { prefs.season = x.id; save(); draw(); } }, `${x.label} (${x.rows.length})`))),
      h('p', { class: 'cl-dates', id: 'cs-exp-date' }, `Ending ${formatGameDate(season.end)}`),
      season.rows.length ? sortTable('cs-expiry', [
        { id: 'name', label: 'Name', dir: 'asc', value: (r) => r.sortName, cell: (r) => who(r) },
        { id: 'job', label: 'Job', dir: 'asc', value: (r) => r.jobTitle, cell: (r) => r.job.short },
        { id: 'team', label: 'Team', dir: 'asc', value: (r) => TEAM_BY_ID[r.team].short, cell: (r) => TEAM_BY_ID[r.team].short },
        { id: 'age', label: 'Age', num: true, dir: 'asc', value: (r) => r.age },
        { id: 'ca', label: 'CA', num: true, value: (r) => r.ca },
        { id: 'pa', label: 'PA', num: true, value: (r) => r.pa },
        { id: 'sal', label: 'Salary/m', num: true, value: (r) => r.monthly, cell: (r) => money(r.monthly) },
      ], season.rows, sortOf('expiry', null), setSort('expiry'), { rowAttrs: (r) => ({ dataset: { sid: r.sid } }) }) : h('p', { class: 'muted small' }, season.id === 'this' ? 'No contracts end this season.' : 'No contracts end next season.'));

    // G. Coaching assignments (First Team only, see activeAssignments): each assigned category and its coaches.
    const cov = coachingCoverage(all, st.meta);
    const teamLabel = (t) => (t.team === 'other' ? `Other team${t.teamId ? ` (${t.teamId})` : ''}` : TEAM_BY_ID[t.team].label);
    const sel = cov[0] || null;
    const attrCell = (r, k) => { const v = r.attrs?.[k] ?? null;
      return h('span', { class: 'st-cov-attr' }, `${STAFF_ATTR_BY_KEY[k].label.slice(0, 3)} `, v === null ? '—' : h('span', { class: `attr-val ${attrBand(v) || 'none'}` }, String(v))); };
    // Ratings (estimates): every coach rated once; the lead per category is the best effective score for the team.
    const rp = ratingPrefs();
    const rated = all.filter(isCoach).map((r) => rateCoach(r, getCoachAttrs(r.sid)));
    const ratedBySid = new Map(rated.map((x) => [x.r.sid, x]));
    const teamKey = sel ? assignmentScopeKey(sel.slot) : null;
    const leads = new Map(calculateLeadCoachRatings(rated.map((x) => ({ ...x, id: x.r.sid })), teamKey).map((l) => [l.cat, l]));
    const coachRow = (r, c) => {
      const x = ratedBySid.get(r.sid);
      const eff = x?.rated.teams[teamKey]?.ratings[c.cat.id], pot = x?.rated.potential[c.cat.id];
      const show = rp.view === 'potential' ? pot : eff;
      const lower = rp.view === 'effective' && eff && pot && eff.score !== null && pot.score !== null && eff.score < pot.score;
      return h('li', { dataset: { sid: r.sid } }, h('span', { class: 'st-cov-who' }, who(r), leads.get(c.cat.id)?.lead?.id === r.sid ? h('span', { class: 'cr-lead' }, 'Lead') : null),
        h('span', { class: 'st-cov-attrs' }, c.cat.attrs.map((k) => attrCell(r, k))),
        h('span', { class: 'cr-pair' }, ratingChip({ score: show?.score ?? null, stars: show?.stars ?? null, unit: rp.unit, label: rp.view === 'potential' ? 'Pot.' : null, muted: rp.view === 'potential' }),
          lower ? ratingChip({ score: pot.score, stars: pot.stars, unit: rp.unit, muted: true, label: 'Pot.', cls: 'cr-sub' }) : null));
    };
    // The best coach not on a category for this team, when his potential beats the current lead.
    const bestFree = (catId, lead) => {
      const on = new Set((sel?.categories.find((c) => c.cat.id === catId)?.coaches || []).map((r) => r.sid));
      const cand = rated.filter((x) => !on.has(x.r.sid) && x.rated.eligible.has(catId) && x.rated.potential[catId].score !== null)
        .sort((a, b) => b.rated.potential[catId].score - a.rated.potential[catId].score)[0];
      return cand && cand.rated.potential[catId].score > (lead?.score ?? -1) ? cand : null;
    };
    const order = new Map(COACH_CATEGORIES.map((c, i) => [c.id, i]));
    const activeCats = (sel?.categories || []).filter((c) => c.coaches.length).sort((x, y) => (order.get(x.cat.id) ?? 99) - (order.get(y.cat.id) ?? 99));
    const coverage = block('coaching', 'Coaching assignments', ...(activeCats.length ? [
      h('div', { class: 'cr-toggles' },
        seg2('cs-cr-view', 'Ratings', [['effective', 'Effective'], ['potential', 'Potential']], rp.view, (v) => { setRatingPrefs({ view: v }); draw(); }),
        seg2('cs-cr-unit', 'Show as', [['stars', 'Stars'], ['score', 'Score']], rp.unit, (v) => { setRatingPrefs({ unit: v }); draw(); })),
      h('ul', { class: 'st-cov', id: 'cs-cov' }, activeCats.map((c) => {
        const n = c.coaches.length;
        const lead = leads.get(c.cat.id);
        const free = bestFree(c.cat.id, lead);
        const coaches = [...c.coaches].sort((a, b) => {
          const sa = ratedBySid.get(a.sid)?.rated.teams[teamKey]?.ratings[c.cat.id]?.score ?? -1, sb = ratedBySid.get(b.sid)?.rated.teams[teamKey]?.ratings[c.cat.id]?.score ?? -1;
          return sb - sa || collator.compare(a.sortName || a.name.main, b.sortName || b.name.main);
        });
        return h('li', { class: 'st-cov-cat', dataset: { cat: c.cat.id, n } },
          h('div', { class: 'st-cov-head' }, h('span', { class: 'st-cov-label' }, c.cat.label),
            lead?.lead ? ratingChip({ score: lead.score, stars: lead.stars, both: true, cls: 'cr-head' }) : null,
            h('span', { class: 'st-cov-n', 'aria-label': `${n} assigned` }, String(n))),
          lead?.incomplete || !lead?.lead ? h('p', { class: 'cr-incomplete' }, 'Incomplete data') : null,
          h('ul', { class: 'st-cov-list' }, coaches.map((r) => coachRow(r, c))),
          free ? h('p', { class: 'cr-free' }, h('span', {}, 'Best not assigned: '), who(free.r), ' ',
            ratingChip({ score: free.rated.potential[c.cat.id].score, stars: free.rated.potential[c.cat.id].stars, unit: rp.unit, muted: true, label: 'Pot.' })) : null);
      })),
    ] : [h('p', { class: 'muted small' }, sel ? 'None.' : 'Not recorded in this snapshot.')]));

    // H. Scouting knowledge: Scouts' and Chief Scouts' knowledge added up per country, capped at 100%.
    const kn = scoutingKnowledge(all).map((c) => ({ ...c, nation: nationOf(c) })).filter((c) => c.nation)
      .sort((a, b) => b.value - a.value || collator.compare(a.nation.name, b.nation.name));
    const knowledge = block('knowledge', 'Scouting knowledge', ...knowledgeMap({
      entries: kn.map((c) => ({ name: c.nation.name, flag: c.nation.flag, value: c.value })), open: prefs.knOpen, id: 'cs-kn',
      onToggle: (o) => { prefs.knOpen = o; save(); },
    }), ...collapsibleCountries({
      id: 'cs-rank', title: 'Scouting gaps', open: prefs.rankOpen, onToggle: (o) => { prefs.rankOpen = o; save(); },
      rows: rankedGaps(kn, careerId),
    }));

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
