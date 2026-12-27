// Staff table columns: one registry shared by the Staff table, its column
// picker, sorting and the Copy for ChatGPT export. Each column gives a sort
// value (null = unavailable, sorted last both ways), a plain-text value for
// exports and a table cell.

import { h, DASH } from '../dom.js';
import { formatGameDate } from '../../data/snapshot.js';
import { formatMoneyDisplay } from '../../data/money.js';
import { attrBand } from '../../data/attributes.js';
import { resolveNation } from '../../data/nations.js';
import {
  STAFF_ATTR_GROUPS, STAFF_PERSONALITY, DEPT_BY_ID, TEAM_BY_ID, CONTRACT_STATUS, contractStatus, personalityDirection,
} from '../../data/staff.js';

const dash = () => h('span', { class: 'dash', 'aria-label': 'unavailable' }, DASH);
const numCell = (v, cls = '') => h('div', { class: `tc num ${cls}` }, v === null || v === undefined ? dash() : String(v));
const textCell = (v, cls = '') => h('div', { class: `tc text clip ${cls}` }, v ? v : dash());
const money = (v) => (v === null || v === undefined ? null : formatMoneyDisplay(v));
const attrCell = (v, direction = 'positive') => h('div', { class: 'tc num' }, v === null ? dash()
  : h('span', { class: `tval attr-val ${attrBand(v, direction) || 'none'}` }, String(v)));

/** A department chip in its colour. */
export const deptChip = (deptId, short = false) => {
  const d = DEPT_BY_ID[deptId] || DEPT_BY_ID.other;
  return h('span', { class: 'st-dept', style: `--dept:${d.color}`, dataset: { dept: d.id } }, h('span', { class: 'st-dept-dot', 'aria-hidden': 'true' }), short ? d.label.slice(0, 5) : d.label);
};

/** Abbreviated attribute headings (full names are on the heading's title and in the picker). */
const ABBR = {
  attacking: 'Att', defending: 'Def', fitness: 'Fit', goalkeeping: 'GK', possession: 'Pos', tactical: 'Tac', technical: 'Tec', set_pieces: 'SP',
  adaptability: 'Ada', authority: 'Aut', determination: 'Det', motivating: 'Mot', people_management: 'Man', tactical_knowledge: 'TKn',
  working_with_youngsters: 'Yth', negotiating: 'Neg', judging_player_ability: 'JPA', judging_player_potential: 'JPP', judging_staff_ability: 'JSA',
  analysing_data: 'Dat', physiotherapy: 'Phy', sports_science: 'Sci',
  ambition: 'Amb', controversy: 'Con', loyalty: 'Loy', pressure: 'Pre', professionalism: 'Pro', sportsmanship: 'Spo', temperament: 'Tem',
};

export function staffColumns(careerId) {
  const nat = (r) => resolveNation(r.nationId, careerId);
  const cols = [
    { id: 'name', head: 'Name', label: 'Name', group: 'General', dir: 'asc', value: (r) => r.sortName, text: (r) => r.name.main },
    { id: 'job', head: 'Job', label: 'Job', group: 'General', width: 5.6, dir: 'asc', value: (r) => r.jobTitle, text: (r) => r.jobTitle,
      render: (r) => h('div', { class: 'tc text st-job', title: r.jobTitle }, h('span', { class: 'st-job-dot', style: `--dept:${(DEPT_BY_ID[r.dept] || DEPT_BY_ID.other).color}`, 'aria-hidden': 'true' }), h('span', { class: 'clip' }, r.job.short)) },
    { id: 'second', head: '2nd job', label: 'Secondary job', group: 'General', width: 5.2, dir: 'asc', value: (r) => r.second?.title ?? null, text: (r) => r.second?.title ?? 'None',
      render: (r) => textCell(r.second?.short) },
    { id: 'dept', head: 'Dept', label: 'Department', group: 'General', width: 6.4, dir: 'asc', value: (r) => DEPT_BY_ID[r.dept].label, text: (r) => DEPT_BY_ID[r.dept].label,
      render: (r) => h('div', { class: 'tc text' }, deptChip(r.dept)) },
    { id: 'team', head: 'Team', label: 'Team', group: 'General', width: 4.6, dir: 'asc', value: (r) => ['first', 'reserve', 'youth', 'other', 'none'].indexOf(r.team), text: (r) => TEAM_BY_ID[r.team].label,
      render: (r) => textCell(TEAM_BY_ID[r.team].short) },
    { id: 'sage', head: 'Age', label: 'Age', group: 'General', width: 2.1, num: true, dir: 'asc', value: (r) => r.age, text: (r) => r.age, render: (r) => numCell(r.age) },
    { id: 'snat', head: 'Nat', label: 'Nationality', group: 'General', width: 2.4, dir: 'asc', value: (r) => nat(r)?.name ?? null, text: (r) => nat(r)?.name ?? null,
      render: (r) => { const n = nat(r); return h('div', { class: 'tc', title: n?.name || '' }, n ? (n.flag ? h('span', { class: 'flag', 'aria-label': n.name }, n.flag) : h('span', { class: 'clip' }, n.name)) : dash()); } },
    { id: 'sca', head: 'CA', label: 'CA', group: 'General', width: 2.4, num: true, dir: 'desc', value: (r) => r.ca, text: (r) => r.ca, render: (r) => numCell(r.ca, 'st-ca') },
    { id: 'spa', head: 'PA', label: 'PA', group: 'General', width: 2.4, num: true, dir: 'desc', value: (r) => r.pa, text: (r) => r.pa, render: (r) => numCell(r.pa, 'pa') },
    { id: 'rem', head: 'Rem.', label: 'Remaining potential (PA − CA)', group: 'General', width: 2.6, num: true, dir: 'desc', value: (r) => r.rem, text: (r) => r.rem, render: (r) => numCell(r.rem, 'muted-num') },
    { id: 'start', head: 'Start', label: 'Contract start', group: 'General', width: 5.4, num: true, dir: 'asc', value: (r) => r.start, text: (r) => (r.start ? formatGameDate(r.start) : null),
      render: (r) => numCell(r.start ? formatGameDate(r.start) : null, 'ct-date') },
    { id: 'end', head: 'Expiry', label: 'Contract expiry', group: 'General', width: 5.4, num: true, dir: 'asc', value: (r) => r.end, text: (r) => (r.end ? formatGameDate(r.end) : null),
      render: (r) => numCell(r.end ? formatGameDate(r.end) : null, 'ct-date') },
    { id: 'status', head: 'Contract', label: 'Contract status', group: 'General', width: 5.6, dir: 'asc', value: (r) => CONTRACT_STATUS.findIndex((x) => x.id === contractStatus(r)), text: (r) => CONTRACT_STATUS.find((x) => x.id === contractStatus(r)).label,
      render: (r) => textCell(CONTRACT_STATUS.find((x) => x.id === contractStatus(r)).label, `st-status s-${contractStatus(r)}`) },
    { id: 'salary', head: 'Salary/m', label: 'Monthly salary', group: 'General', width: 6.6, num: true, dir: 'desc', value: (r) => r.monthly, text: (r) => money(r.monthly), render: (r) => numCell(money(r.monthly), 'ct-cell') },
    { id: 'annual', head: 'Salary/y', label: 'Annual salary', group: 'General', width: 7, num: true, dir: 'desc', value: (r) => r.annual, text: (r) => money(r.annual), render: (r) => numCell(money(r.annual), 'ct-cell') },
    ...STAFF_ATTR_GROUPS.flatMap((g) => g.attrs.map((x) => ({
      id: `a:${x.key}`, head: ABBR[x.key] || x.label.slice(0, 3), label: x.label, group: g.label, width: 2.3, num: true, dir: 'desc',
      value: (r) => r.attrs[x.key], text: (r) => r.attrs[x.key], render: (r) => attrCell(r.attrs[x.key]),
    }))),
    ...STAFF_PERSONALITY.map((x) => ({
      id: `p:${x.key}`, head: ABBR[x.key] || x.label.slice(0, 3), label: `${x.label} (personality)`, group: 'Personality', width: 2.3, num: true, dir: 'desc',
      value: (r) => r.pers[x.key], text: (r) => r.pers[x.key], render: (r) => attrCell(r.pers[x.key], personalityDirection(x.key)),
    })),
  ];
  return cols;
}

export const DEFAULT_STAFF_COLUMNS = ['name', 'job', 'sage', 'sca', 'spa'];
export const DEFAULT_STAFF_SORT = { key: 'sca', dir: 'desc' };
