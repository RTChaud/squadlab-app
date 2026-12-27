// Copy for ChatGPT from Staff: the filtered staff list (exactly the rows and
// columns shown), one staff profile, and My Club's staff overview. Built from
// the same rows the screens show. Pure and local: nothing is sent anywhere.

import { formatGameDate } from './snapshot.js';
import { formatMoneyDisplay } from './money.js';
import { mdCell } from './listExport.js';
import {
  DEPT_BY_ID, TEAM_BY_ID, STAFF_ATTR_GROUPS, STAFF_PERSONALITY, TACTICAL_PREFS, OTHER_PREFS, CONTRACT_STATUS, contractStatus,
  jobRatingsOf, knowledgeOf, assignmentsOf, categoryInfo, STAFF_ATTR_BY_KEY,
} from './staff.js';

const d = (iso) => (iso ? formatGameDate(iso) : 'Unavailable');
const v = (x) => (x === null || x === undefined || x === '' ? 'Unavailable' : String(x));
const money = (x) => (x === null || x === undefined ? 'Unavailable' : formatMoneyDisplay(x));
const n1 = (x) => (x === null || x === undefined ? 'Unavailable' : (Math.round(x * 10) / 10).toFixed(1));
const table = (head, rows) => [`| ${head.map(mdCell).join(' | ')} |`, `| ${head.map(() => '---').join(' | ')} |`, ...rows.map((r) => `| ${r.map((c) => mdCell(c) || 'Unavailable').join(' | ')} |`)].join('\n');
const followUp = (q) => `MY FOLLOW-UP QUESTION\n${String(q || '').trim()}`;

export const STAFF_PRINCIPLES = [
  'If a follow-up question is provided, answer it first; it takes priority over the default analysis.',
  'Use only the supplied data for staff-specific claims.',
  'CA and PA use Football Manager’s 1–200 scale; PA is a ceiling, not a guarantee of development.',
  'Do not infer suitability for a job from CA alone: judge it on the relevant staff attributes.',
  'Staff attributes and personality are on the 1–20 scale (already converted from the game’s internal scale).',
  'Tactical preferences are preferences, not quality: a higher value is not better.',
  'Preferred-job ratings and scouting knowledge are experimental extractor fields (build-dependent); treat them with caution.',
  '“Unavailable” means the value isn’t recorded — never treat it as zero.',
  'Salaries are the current contracts’ wages (monthly = weekly × 52 ÷ 12).',
].join(' ');

const head = (title, data) => [
  `This is a SquadLab export from my Football Manager save (${title}).`,
  STAFF_PRINCIPLES,
  `CONTEXT\nManaged club: ${data.club || 'Unknown'}\nSnapshot date: ${d(data.gameDate)}`,
].join('\n\n');

/** Filtered staff list: the rows and columns shown, in the order shown. */
export function buildStaffListPrompt(data, question = '') {
  const cols = data.columns.some((c) => c.id === 'name') ? data.columns : [data.columns.find((c) => c.id === 'name'), ...data.columns].filter(Boolean);
  const parts = [head('Staff list', data)];
  parts.push(`SELECTION\nTeam: ${data.team}\nSearch: ${data.search ? `“${data.search}”` : 'None'}\nFilters: ${data.filters.length ? data.filters.join('; ') : 'None'}\nSort: ${data.sort.label || 'Default'}, ${data.sort.dir === 'asc' ? 'ascending' : 'descending'} (unavailable values last)\nStaff shown: ${data.rows.length} of ${data.total}`);
  parts.push(`STAFF\n${table(cols.map((c) => c.label), data.rows.map((r) => cols.map((c) => v(c.text(r)))))}`);
  parts.push('REQUEST\nGive a concise assessment of these staff members based on the supplied columns: strengths, weaknesses and anything that stands out. Say what missing information would change the picture.');
  parts.push(followUp(question));
  return parts.join('\n\n');
}

const attrLines = (r) => STAFF_ATTR_GROUPS.map((g) => `${g.label}: ${g.attrs.map((a) => `${a.label} ${v(r.attrs[a.key])}`).join(', ')}`).join('\n');
const persLine = (r) => STAFF_PERSONALITY.map((a) => `${a.label} ${v(r.pers[a.key])}`).join(', ');

/**
 * One staff member's complete profile.
 * data: { club, gameDate, r, nationName, nationOf(k), teamLabel(teamKey), history: [{gameDate, ...}] }
 */
export function buildStaffProfilePrompt(data, question = '') {
  const r = data.r;
  const s = r.s;
  const parts = [head('Individual staff profile', data)];
  parts.push(`EMPLOYMENT\nName: ${r.name.main}${r.name.full ? ` (${r.name.full})` : ''}\nCurrent job: ${r.jobTitle}\nSecondary job: ${r.second ? r.second.title : 'None'}\nDepartment: ${DEPT_BY_ID[r.dept].label}\nTeam (contract): ${TEAM_BY_ID[r.team].label}\nNationality: ${v(data.nationName)}\nAge: ${v(r.age)}${r.birthDate ? ` (born ${d(r.birthDate)})` : ''}\nCA: ${v(r.ca)} · PA: ${v(r.pa)} · Remaining potential: ${v(r.rem)}`);
  parts.push(`CONTRACT\nStatus: ${CONTRACT_STATUS.find((x) => x.id === contractStatus(r)).label}\nStart: ${d(r.start)}\nExpiry: ${d(r.end)}\nMonthly salary: ${money(r.monthly)}\nAnnual salary: ${money(r.annual)}`);
  parts.push(`STAFF ATTRIBUTES (1–20)\n${attrLines(r)}`);
  parts.push(`PERSONALITY (1–20)\n${persLine(r)}`);
  const jr = jobRatingsOf(r);
  parts.push(`PREFERRED JOBS (experimental; FM’s job-preference ratings, not effectiveness scores)\n${jr.length ? jr.map((x) => `${x.job.title} ${x.value}`).join(', ') : 'None recorded'}`);
  const pref = s.preferences || {};
  parts.push(`TACTICAL PREFERENCES (preferences, not quality)\n${TACTICAL_PREFS.filter((p) => Number.isInteger(pref[p.key])).map((p) => `${p.label} ${pref[p.key]}`).join(', ') || 'None recorded'}\nOther preferences: ${OTHER_PREFS.filter((p) => Number.isInteger(pref[p.key])).map((p) => `${p.label} ${pref[p.key]}`).join(', ') || 'None recorded'}`);
  const kn = knowledgeOf(r);
  parts.push(`SCOUTING KNOWLEDGE (experimental; individual knowledge, 0–100 as recorded)\n${kn.length ? kn.map((k) => `${data.nationOf(k)} ${k.value}`).join(', ') : 'None recorded'}`);
  const as = assignmentsOf(r, data.meta);
  parts.push(`COACHING ASSIGNMENTS (training categories as assigned in the save)\n${as.length ? as.map((x) => `${data.teamLabel(x.team)}: ${x.categories.map((c) => categoryInfo(c).label).join(', ')}`).join('\n') : 'None recorded'}`);
  const hist = (data.history || []).filter((x) => x.present);
  parts.push(`HISTORY (snapshots with staff data)\n${hist.length > 1 ? table(['Date', 'Job', 'Team', 'CA', 'PA', 'Monthly salary', 'Contract expiry'], hist.map((x) => [d(x.gameDate), x.jobTitle, TEAM_BY_ID[x.team]?.label || x.team, v(x.ca), v(x.pa), money(x.monthly), d(x.end)])) : 'Only one snapshot with staff data so far.'}`);
  parts.push('REQUEST\nAssess this staff member: suitability for the current job, strengths, weaknesses, and potential alternative responsibilities at the club. Say what missing information could change the verdict.');
  parts.push(followUp(question));
  return parts.join('\n\n');
}

/**
 * My Club staff overview.
 * data: { club, gameDate, team, summary, jobs (jobQuality), breakdown (jobBreakdown), key, wages, expiries, coverage, teamLabel, knowledgeCountries }
 */
export function buildStaffOverviewPrompt(data, question = '') {
  const s = data.summary;
  const parts = [head('My Club staff overview', data)];
  parts.push(`SELECTION\nTeam: ${data.team}`);
  parts.push(`SUMMARY\nTotal staff: ${s.total}\n${Object.entries(s.byDept).filter(([, n]) => n).map(([k, n]) => `${DEPT_BY_ID[k].label}: ${n}`).join('\n')}\nAverage age: ${n1(s.avgAge)} · Average CA: ${n1(s.avgCa)} (known for ${s.caKnown} of ${s.total}) · Average PA: ${n1(s.avgPa)}\nTotal monthly wages: ${money(s.monthly)} · Annual: ${money(s.annual)} (salary known for ${s.wageKnown} of ${s.total})`);
  parts.push(`KEY PERSONNEL\n${data.key.length ? table(['Post', 'Name', 'Team', 'Age', 'CA', 'PA'], data.key.map((k) => [k.post, k.r.name.main, TEAM_BY_ID[k.r.team].label, v(k.r.age), v(k.r.ca), v(k.r.pa)])) : 'None recorded'}`);
  parts.push(`STAFF BY JOB\n${table(['Department', 'Job', 'First Team', 'Reserves', 'Youth', 'Other', 'Total', 'Avg age', 'Avg CA', 'Avg PA', 'Highest CA', 'Lowest CA', 'Avg monthly salary', 'Total monthly salary'],
    data.jobs.map((j) => {
      const b = data.breakdown.find((x) => x.job.id === j.job.id);
      return [DEPT_BY_ID[j.job.dept].label, j.job.title, b.teams.first, b.teams.reserve, b.teams.youth, b.teams.other, j.count, n1(j.avgAge), n1(j.avgCa), n1(j.avgPa), v(j.maxCa), v(j.minCa), money(j.avgSalary), money(j.totalSalary)];
    }))}`);
  const attrCols = ['attacking', 'defending', 'fitness', 'goalkeeping', 'possession', 'tactical', 'technical', 'set_pieces', 'working_with_youngsters', 'judging_player_ability', 'judging_player_potential', 'physiotherapy', 'sports_science'];
  parts.push(`STAFF AND KEY ATTRIBUTES (1–20)\n${table(['Name', 'Job', 'Team', 'Age', 'CA', 'PA', ...attrCols.map((k) => STAFF_ATTR_BY_KEY[k].label)],
    data.rows.map((r) => [r.name.main, r.jobTitle, TEAM_BY_ID[r.team].label, v(r.age), v(r.ca), v(r.pa), ...attrCols.map((k) => v(r.attrs[k]))]))}`);
  const w = data.wages;
  parts.push(`WAGES\nKnown monthly total: ${money(w.monthly)} (salary known for ${w.known} of ${w.count})\nBy department: ${w.byDept.map((g) => `${g.label} ${money(g.monthly)}${g.share !== null ? ` (${Math.round(g.share * 100)}%)` : ''}`).join(', ')}\nBy team: ${w.byTeam.map((g) => `${g.label} ${money(g.monthly)}`).join(', ')}`);
  parts.push(`CONTRACT EXPIRIES\n${data.expiries.windows.map((x) => `Within ${x.months} months: ${x.rows.length ? x.rows.map((r) => `${r.name.main} (${r.jobTitle}, ${d(r.end)})`).join('; ') : 'none'}`).join('\n')}\nExpiry unknown: ${data.expiries.unknown.length}`);
  parts.push(`COACHING COVERAGE (assignments as recorded in the save; no ratings implied)\n${data.coverage.map((t) => `${data.teamLabel(t)}${t.available === true ? '' : ' (assignment data not confirmed)'}: ${t.categories.map((c) => `${c.cat.label} ${c.coaches.length ? c.coaches.map((r) => r.name.main).join(', ') : c.empty ? 'NONE' : '—'}${c.unidentified.length ? ` + ${c.unidentified.length} unidentified` : ''}`).join('; ')}`).join('\n')}`);
  parts.push(`SCOUTING KNOWLEDGE (experimental; individual staff knowledge aggregated for reporting, never summed)\nCountries with recorded positive knowledge: ${data.knowledgeCountries}`);
  parts.push('REQUEST\nAssess the strengths and weaknesses of my backroom staff and suggest recruitment priorities (which roles to strengthen, add or replace), weighing quality, coverage, age, contracts and cost. Say what missing information could change the recommendations.');
  parts.push(followUp(question));
  return parts.join('\n\n');
}
