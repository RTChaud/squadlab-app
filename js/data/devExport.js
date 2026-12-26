// Copy for ChatGPT from the Development Centre: the active tab's players, in
// the order shown, with the comparison dates actually used for each player and
// the values the tab is based on. Pure: no DOM, no store.

import { formatGameDate } from './snapshot.js';
import { formatPositions } from './positions.js';
import { columnDef } from './listView.js';
import { fmtScore, rolesFor } from './roles.js';
import { mdCell } from './listExport.js';
import {
  attrChange, groupChange, roleChange, famChange, famMilestones, ATTRIBUTE_AGGREGATES, ATTR_LABEL, ALERT_CATEGORIES, mixedDirection,
} from './devCentre.js';

const d = (iso) => (iso ? formatGameDate(iso) : 'Unknown');
const sgn = (n, f = String) => (n === null || n === undefined ? 'Unavailable' : n > 0 ? `+${f(n)}` : n < 0 ? `-${f(Math.abs(n))}` : f(0));
const v = (x) => (x === null || x === undefined ? 'Unavailable' : String(x));
const TAB_LABEL = { overview: 'Overview', attributes: 'Attributes', roles: 'Roles', positions: 'Positions', alerts: 'Alerts' };

export const DEV_INSTRUCTIONS = [
  'Analyse the actual historical development shown below, using only the supplied data for player-specific claims.',
  'PA is a ceiling, not a guarantee of development; remaining potential (PA − CA) is not a forecast.',
  'Players can have different observation periods (see each player’s dates): take each period’s length into account and do not compare changes over different durations as if they were equal.',
  '“Unavailable” means the value isn’t recorded for that date — never treat it as zero.',
  'Interpret attribute changes in the context of the player’s position and tactical responsibilities.',
  'Keep In Possession and Out of Possession role scores separate; never add or average them.',
  'A lack of improvement does not establish its cause (playing time, training, injuries and so on are not in this data).',
  'If a follow-up question is provided, answer it first and let it take priority over the default development analysis.',
].join(' ');

function table(head, rows) {
  return [`| ${head.map(mdCell).join(' | ')} |`, `| ${head.map(() => '---').join(' | ')} |`, ...rows.map((r) => `| ${r.map((c) => mdCell(c) || 'Unavailable').join(' | ')} |`)].join('\n');
}
const slots = (row) => columnDef('xi').exportValue(row);
const period = (cmp) => (cmp.base ? `${d(cmp.base.date)} → ${d(cmp.endDate)}${cmp.base.full ? '' : ' (shorter: first record after From)'}` : `${d(cmp.endDate)} only (no earlier record in the period)`);
const personality = (cmp) => ['professionalism', 'ambition', 'determination'].map((k) => `${ATTR_LABEL[k]} ${v(cmp.end.attrs?.[k])}`).join(', ');

/**
 * @param data { tab, items (as shown, in order), from, to, club, search, filters: [text], sort, cat,
 *               attr, rolePos, ip, oop, roleFam, posCode, changesOnly, alertCat }
 * @returns { text, players }
 */
export function buildDevPrompt(data, question = '') {
  const parts = [`This is a SquadLab Development Centre export from my Football Manager save (${TAB_LABEL[data.tab]} tab): exactly the players on screen, in the same order.\n\n${DEV_INSTRUCTIONS}`];
  const ctx = ['CONTEXT', `Managed club: ${data.club || 'Unknown'}`, `Selected comparison: ${d(data.from)} → ${d(data.to)} (stored snapshots; nothing after ${d(data.to)} is used)`,
    `Tab: ${TAB_LABEL[data.tab]}`, `Search: ${data.search ? `“${data.search}”` : 'None'}`, `Filters (values at ${d(data.to)}): ${data.filters.length ? data.filters.join('; ') : 'None'}`];
  if (data.sort) ctx.push(`Sort: ${data.sort.key}, ${data.sort.dir === 'asc' ? 'ascending' : 'descending'}; unavailable values last; ties by name`);
  const items = data.items || [];
  const players = new Set(items.map((x) => x.key ?? x.row?.key)).size;
  ctx.push(`Players: ${players}`);
  parts.push(ctx.join('\n'));
  parts.push('DEFINITIONS\nCA (current ability) and PA (potential ability) use Football Manager’s 1–200 scale. Attributes and positional familiarity use 1–20. A change is the value at the end minus the value at the start of that player’s own comparison period. Remaining potential = PA − CA at the end. Lineup slots are places in my First XI, Backup XI and Future XI (a 4-2-3-1).');

  if (data.tab === 'overview') {
    parts.push(`PLAYERS\n${table(['Player', 'Age', 'Squad', 'Lineup slots', 'Comparison', 'Start CA', 'End CA', 'CA change', 'PA', 'Remaining potential', 'Personality (end)'],
      items.map((r) => [r.name.main, v(r.age), r.squadLabel, slots(r), period(r.cmp), v(r.cmp.caStart), v(r.cmp.caEnd), sgn(r.cmp.caChange), v(r.cmp.pa), v(r.cmp.remaining), personality(r.cmp)]))}`);
  } else if (data.tab === 'attributes') {
    const agg = ATTRIBUTE_AGGREGATES.find((g) => g.id === data.attr);
    if (!agg) {
      const name = ATTR_LABEL[data.attr] || data.attr;
      parts.push(`SELECTED ATTRIBUTE: ${name}`);
      parts.push(`PLAYERS\n${table(['Player', 'Age', 'Squad', 'Lineup slots', 'CA', 'PA', 'Comparison', `${name} start`, `${name} end`, 'Change'],
        items.map((r) => { const c = attrChange(r.cmp, data.attr); return [r.name.main, v(r.age), r.squadLabel, slots(r), v(r.cmp.caEnd), v(r.cmp.pa), period(r.cmp), v(c.start), v(c.end), sgn(c.change)]; }))}`);
    } else {
      parts.push(`SELECTED GROUP: ${agg.label} (${agg.keys.map((k) => ATTR_LABEL[k] || k).join(', ')}). Only attributes recorded at both dates count.${mixedDirection(agg.keys) ? ' This group mixes attributes where a higher value is not better (or is neutral), so its totals are not an improvement score.' : ''}`);
      parts.push(`PLAYERS\n${table(['Player', 'Age', 'Squad', 'Lineup slots', 'CA', 'PA', 'Comparison', 'Gained', 'Lost', 'Net', 'Average', 'Comparable', 'Changed attributes'],
        items.map((r) => {
          const g = groupChange(r.cmp, agg.keys);
          const changed = g.parts.filter((x) => x.change).map((x) => `${ATTR_LABEL[x.key] || x.key} ${x.start}→${x.end}`).join('; ') || 'None';
          return [r.name.main, v(r.age), r.squadLabel, slots(r), v(r.cmp.caEnd), v(r.cmp.pa), period(r.cmp), g.gained === null ? 'Unavailable' : `+${g.gained}`, v(g.lost), sgn(g.net), sgn(g.avg, (x) => x.toFixed(2)), String(g.n), changed];
        }))}`);
    }
  } else if (data.tab === 'roles') {
    const list = (ph) => (data.rolePos && data.cat && !data.cat.error ? rolesFor(data.cat, data.rolePos, ph) : []);
    const ip = list('in_possession').find((x) => x.id === data.ip) || null;
    const oop = list('out_of_possession').find((x) => x.id === data.oop) || null;
    const keyText = (r) => r.attrs.map((a) => a.label).join(', ');
    parts.push(`POSITION AND ROLES\nPosition: ${data.rolePos ? formatPositions([data.rolePos]) : 'none'} (players with familiarity ≥ ${data.roleFam} there at ${d(data.to)})\n`
      + `In Possession: ${ip ? `${ip.name} — key attributes: ${keyText(ip)}` : 'none'}\nOut of Possession: ${oop ? `${oop.name} — key attributes: ${keyText(oop)}` : 'none'}\n`
      + 'A SquadLab role score is the equal-weight average of the role’s key attributes (1–20), calculated at each date from that date’s own values; unavailable when a key attribute is missing. Changes use unrounded scores.');
    const head = ['Player', 'Age', 'Squad', 'Lineup slots', 'CA', 'PA', 'Comparison'];
    if (ip) head.push('IP start', 'IP end', 'IP change');
    if (oop) head.push('OOP start', 'OOP end', 'OOP change');
    parts.push(`PLAYERS\n${table(head, items.map((r) => {
      const out = [r.name.main, v(r.age), r.squadLabel, slots(r), v(r.cmp.caEnd), v(r.cmp.pa), period(r.cmp)];
      for (const role of [ip, oop]) if (role) { const c = roleChange(r.cmp, role); out.push(c.start === null ? 'Unavailable' : fmtScore(c.start), c.end === null ? 'Unavailable' : fmtScore(c.end), c.change === null ? 'Unavailable' : sgn(c.change, (x) => x.toFixed(2))); }
      return out;
    }))}`);
  } else if (data.tab === 'positions') {
    parts.push(`POSITIONS\n${data.posCode === 'all' ? 'All positions: one row per player and position where familiarity changed.' : `${formatPositions([data.posCode])}${data.changesOnly ? ' (changes only)' : ''}.`} Familiarity values are the recorded 1–20 numbers at each date.`);
    parts.push(`ROWS\n${table(['Player', 'Age', 'Squad', 'Position', 'Comparison', 'Start familiarity', 'End familiarity', 'Change', 'Versatility (end)', 'Milestones'],
      items.map((r) => { const f = r.fam || famChange(r.cmp, r.posCode); return [r.name.main, v(r.age), r.squadLabel, formatPositions([r.posCode]), period(r.cmp), v(f.start), v(f.end), sgn(f.change), v(r.cmp.end.attrs?.versatility), (r.milestones || famMilestones(f)).join(', ') || 'None']; }))}`);
  } else if (data.tab === 'alerts') {
    parts.push('ALERTS\nDeterministic checks on the data, for my attention only; they say nothing about causes. Six-month checks compare the latest record at least six months before the end date with the end; period checks use each player’s comparison period.');
    const label = Object.fromEntries(ALERT_CATEGORIES.map((c) => [c.id, c.label]));
    parts.push(table(['Alert', 'Player', 'Age', 'CA', 'PA', 'Metric', 'Start', 'End', 'Change', 'Dates', 'Why'],
      items.map((a) => [label[a.category], a.row.name.main, v(a.row.age), v(a.row.cmp.caEnd), v(a.row.cmp.pa),
        a.category.startsWith('position') || a.category === 'naturalAcquired' ? `Familiarity at ${formatPositions([a.metric])}` : a.metric,
        v(a.start), v(a.end), sgn(a.change), a.from ? `${d(a.from)} → ${d(a.to)}` : `At ${d(a.to)}`, a.text.replace('{pos}', formatPositions([a.metric]))])));
  }
  parts.push(`MY FOLLOW-UP QUESTION\n${String(question || '').trim()}`);
  return { text: parts.join('\n\n'), players };
}
