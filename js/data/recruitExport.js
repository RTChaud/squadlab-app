// Copy for ChatGPT from Recruitment: Overview, Filtered Targets and Individual
// Assessment. Built from the same evaluations the screen shows (shared engine
// in recruitment.js). Pure: no DOM, no store; nothing is sent anywhere.

import { formatGameDate } from './snapshot.js';
import { formatPositions } from './positions.js';
import { fmtScore } from './roles.js';
import { formatMoneyDisplay } from './money.js';
import { mdCell } from './listExport.js';
import { BENCHES, BENCH_BY_ID, salaryOf, valueOf, remainingOf, contractEndOf, versatilityOf, knownClauses } from './recruitment.js';

const d = (iso) => (iso ? formatGameDate(iso) : 'Unavailable');
const v = (x) => (x === null || x === undefined ? 'Unavailable' : String(x));
const sc = (x) => (x === null || x === undefined ? 'Unavailable' : fmtScore(x));
const money = (x) => (x === null || x === undefined ? 'Unavailable' : formatMoneyDisplay(x));
const sgn = (n, f = String) => (n === null || n === undefined ? 'Unavailable' : n > 0 ? `+${f(n)}` : n < 0 ? `-${f(Math.abs(n))}` : f(0));
const sgnScore = (n) => sgn(n, (x) => (Math.round(x * 100) / 100).toFixed(2));
const sgnMoney = (n) => sgn(n, (x) => formatMoneyDisplay(x));
const roleText = (r) => (r ? `${r.name} (key attributes: ${r.attrs.map((a) => a.label).join(', ')})` : 'Not set (role score unavailable)');

function table(head, rows) {
  return [`| ${head.map(mdCell).join(' | ')} |`, `| ${head.map(() => '---').join(' | ')} |`, ...rows.map((r) => `| ${r.map((c) => mdCell(c) || 'Unavailable').join(' | ')} |`)].join('\n');
}

export const REC_PRINCIPLES = [
  'Use only the supplied data for player-specific claims.',
  'PA is a ceiling, not a guarantee of development.',
  'CA alone does not determine tactical suitability: judge suitability on the role scores and their key attributes for the stated position.',
  'Keep In Possession (IP) and Out of Possession (OOP) role scores separate; never add, average or combine them.',
  'A SquadLab role score is the equal-weight average of the role’s key attributes on the 1–20 scale, with no familiarity, CA or PA adjustment; it is not a forecast.',
  'Transfer values are indicative valuations, not guaranteed acquisition prices; a current salary is not necessarily what the player would demand to join my club.',
  '“Unavailable” means the value isn’t recorded — never treat it as zero, and never treat an unknown transfer value as a free transfer.',
  'Do not assume the lowest release clause is accessible: each clause applies only under its stated condition.',
  'Differences are always the candidate minus the incumbent.',
  'If a follow-up question is provided, answer it first; it takes priority over the default analysis.',
].join(' ');

function header(title, data) {
  return [
    `This is a SquadLab Recruitment export from my Football Manager save (${title}).`,
    REC_PRINCIPLES,
  ].join('\n\n');
}
function context(data, extra = []) {
  return ['CONTEXT', `Managed club: ${data.club || 'Unknown'}`, `Snapshot date: ${d(data.gameDate)}`, 'Formation: 4-2-3-1 (Lineups slots GK, RB, RCB, LCB, LB, RDM, LDM, RW, CAM, LW, ST)',
    `Candidate source: ${data.lists}`, 'My own players (First Team, Reserves, Youth, owned players out on loan) are excluded from the candidates.',
    `Minimum positional familiarity for candidates: ${data.minFam} (1–20, inclusive)`,
    `Filters: ${data.filters.length ? data.filters.join('; ') : 'None'}`, ...extra].join('\n');
}
const holderCells = (hd) => (hd ? (hd.row ? [hd.row.name.main, v(hd.row.age), v(hd.row.ca), v(hd.row.pa), sc(hd.ip), sc(hd.oop)] : ['Unresolved player', 'Unavailable', 'Unavailable', 'Unavailable', 'Unavailable', 'Unavailable']) : ['Vacant', '', '', '', '', '']);

/** Recruitment Overview: every slot, its three holders, roles, scores and counts. */
export function buildOverviewPrompt(data, question = '') {
  const parts = [header('Recruitment Overview', data)];
  parts.push(context(data, [`Counts are against the ${BENCH_BY_ID[data.bench].label} holder of each slot.`]));
  parts.push('DEFINITIONS\nCA and PA use Football Manager’s 1–200 scale. Eligible candidates: shortlisted players meeting the minimum familiarity at the slot’s position and all active filters. Both-phase upgrades: eligible candidates with a strictly higher IP score AND a strictly higher OOP score than the incumbent (improving one phase doesn’t count); unavailable when either role or score is unavailable. Higher-PA candidates: eligible candidates with a higher PA than the incumbent. Many upgrades on the shortlist do not by themselves make a position weak.');
  parts.push(`SLOTS\n${table(['Slot', 'Position', 'IP role', 'OOP role',
    ...BENCHES.flatMap((b) => [`${b.label}`, `${b.short} age`, `${b.short} CA`, `${b.short} PA`, `${b.short} IP`, `${b.short} OOP`]),
    'Eligible candidates', 'Both-phase upgrades', 'Higher-PA candidates'],
  data.rows.map((s) => [s.slot, formatPositions([s.ctx.fam]), s.ctx.roles.ip?.name || 'Not set', s.ctx.roles.oop?.name || 'Not set',
    ...BENCHES.flatMap((b) => holderCells(s.ctx.holder(b.id))),
    String(s.eligible), s.vacant ? 'Vacant slot' : v(s.upgrades), v(s.higherPa)]))}`);
  parts.push('REQUEST\nAssess my recruitment priorities across the 11 slots: where a signing would most improve the First XI now (in both phases), where depth (Backup XI) or succession (Future XI) is the bigger need, and which slots need no action. Weigh the quality of the incumbents, not just the number of shortlisted upgrades. Say what missing information could change the priorities.');
  parts.push(`MY FOLLOW-UP QUESTION\n${String(question || '').trim()}`);
  return { text: parts.join('\n\n'), players: data.rows.length };
}

/** Filtered Targets: one slot, its holders and roles, the candidates in the order shown (top N). */
export function buildTargetsPrompt(data, question = '') {
  const items = data.limit ? data.items.slice(0, data.limit) : data.items;
  const ctx = data.ctx;
  const parts = [header('Filtered Recruitment Targets', data)];
  parts.push(context(data, [`Search: ${data.search ? `“${data.search}”` : 'None'}`, `Sort: ${data.sortText}; unavailable values last`,
    `Candidates exported: ${items.length} of ${data.items.length} filtered${data.limit ? ` (top ${data.limit})` : ''}`]));
  parts.push(`SLOT\nTactical slot: ${ctx.slot} — position ${formatPositions([ctx.fam])}\nIn Possession role: ${roleText(ctx.roles.ip)}${data.overridden.ip ? ' — temporary choice, not the saved Lineups role' : ''}\nOut of Possession role: ${roleText(ctx.roles.oop)}${data.overridden.oop ? ' — temporary choice, not the saved Lineups role' : ''}\nBenchmark for the differences: ${BENCH_BY_ID[data.bench].label}`);
  parts.push(`CURRENT HOLDERS\n${table(['Lineup', 'Player', 'Age', 'CA', 'PA', 'IP', 'OOP'], BENCHES.map((b) => [b.label + (b.id === data.bench ? ' (benchmark)' : ''), ...holderCells(ctx.holder(b.id))]))}`);
  parts.push(`CANDIDATES\n${table(['#', 'Player', 'Club', 'Age', 'Familiarity', 'CA', 'ΔCA', 'PA', 'ΔPA', 'Remaining potential', 'IP', 'ΔIP', 'OOP', 'ΔOOP', 'Transfer value (indicative)', 'Monthly salary', 'ΔSalary', 'Contract expiry', 'Release clauses'],
    items.map((ev, i) => [String(i + 1), ev.row.name.main, ev.row.club || 'Unavailable', v(ev.row.age), v(ev.fam), v(ev.row.ca), sgn(ev.d.ca), v(ev.row.pa), sgn(ev.d.pa), v(remainingOf(ev.row)),
      sc(ev.ip), sgnScore(ev.d.ip), sc(ev.oop), sgnScore(ev.d.oop), money(valueOf(ev.row)), money(salaryOf(ev.row)), sgnMoney(ev.d.salary), d(contractEndOf(ev.row)),
      knownClauses(ev.row).map((c) => `${c.type.label} ${formatMoneyDisplay(c.clause.value)}${c.type.id === 'relegation' ? ` (${c.clause.status || 'unknown'})` : ''}`).join('; ') || 'None recorded']))}`);
  parts.push(`REQUEST\nRank the best options for ${ctx.slot} against my ${BENCH_BY_ID[data.bench].label} benchmark and the other holders: immediate improvement in each phase, long-term potential, value for money, and risks. Point out candidates who improve only one phase. Say what missing information could change the ranking.`);
  parts.push(`MY FOLLOW-UP QUESTION\n${String(question || '').trim()}`);
  return { text: parts.join('\n\n'), players: items.length };
}

/**
 * Individual Assessment: the candidate's full profile (the Comparison export's
 * player block) with role fits at the slot, against the three holders.
 * data.blocks: { candidate, holders: { first|backup|future: block | null } } (playerBlock output)
 */
export function buildAssessmentPrompt(data, question = '') {
  const ctx = data.ctx;
  const ev = data.ev;
  const parts = [header('Individual Recruitment Assessment', data)];
  parts.push(context(data));
  parts.push(`SLOT\nTactical slot: ${ctx.slot} — position ${formatPositions([ctx.fam])}\nIn Possession role: ${roleText(ctx.roles.ip)}\nOut of Possession role: ${roleText(ctx.roles.oop)}\nSelected benchmark: ${BENCH_BY_ID[data.bench].label}\nCandidate familiarity at ${formatPositions([ctx.fam])}: ${v(ev.fam)}${data.retraining ? ' — assessed as a retraining option: an attractive attribute profile does not mean he can perform there now, and no retraining time is implied' : ''}`);
  parts.push(`ROLE SCORE COMPARISON (candidate − incumbent)\n${table(['Benchmark', 'Incumbent', 'Incumbent IP', 'Incumbent OOP', 'Candidate IP', 'Candidate OOP', 'ΔIP', 'ΔOOP', 'ΔCA', 'ΔPA', 'ΔAge', 'ΔMonthly salary'],
    data.evs.map((e) => {
      const hd = ctx.holder(e.bench);
      return [BENCH_BY_ID[e.bench].label, hd ? (hd.row?.name.main || 'Unresolved player') : 'Vacant', sc(hd?.ip), sc(hd?.oop), sc(e.ip), sc(e.oop),
        sgnScore(e.d.ip), sgnScore(e.d.oop), sgn(e.d.ca), sgn(e.d.pa), sgn(e.d.age), sgnMoney(e.d.salary)];
    }))}`);
  const finance = [
    `Transfer value (indicative valuation): ${money(valueOf(ev.row))}`,
    `Monthly salary (current contract): ${money(salaryOf(ev.row))}`,
    `Contract expiry: ${d(contractEndOf(ev.row))}`,
    `Versatility: ${v(versatilityOf(ev.row))}`,
  ];
  parts.push(`CANDIDATE SUMMARY\n${finance.join('\n')}`);
  parts.push(`CANDIDATE PROFILE (JSON; missing values are omitted or null, never zero)\n${JSON.stringify(data.blocks.candidate, null, 1)}`);
  for (const b of BENCHES) {
    const blk = data.blocks.holders[b.id];
    parts.push(`${b.label.toUpperCase()} HOLDER AT ${ctx.slot}${blk ? ` (JSON)\n${JSON.stringify(blk, null, 1)}` : '\nVacant'}`);
  }
  parts.push('REQUEST\nAssess this candidate for the slot: (1) immediate improvement over each incumbent, phase by phase; (2) long-term potential; (3) suitability for both possession phases with these roles; (4) advantages and weaknesses against the incumbents; (5) financial justification (valuation, salary, contract, release clauses and their conditions); (6) development risks (age, personality, hidden attributes, injury proneness); (7) existing internal alternatives among my holders; (8) potential retraining to other positions; (9) missing information that could change the verdict.');
  parts.push(`MY FOLLOW-UP QUESTION\n${String(question || '').trim()}`);
  return { text: parts.join('\n\n'), players: 1 };
}

