// Copy for ChatGPT on Squad, Shortlists and Tags: one prompt built from exactly
// what the player table shows — the same filtered and sorted rows, the same
// displayed columns (manual, role-derived and change columns, in order) and the
// same change context. Values and definitions come from the shared column
// definitions (listView.js: exportLabel / exportCell / exportDefinitions), so a
// new column exports without changes here or in the three screens.
// Pure and local: no DOM, no store, no network.

import { columnDef, exportLabel, exportCell, exportDefinitions, ATTR_CHOICE } from './listView.js';
import { formatGameDate } from './snapshot.js';
import { formatPositions } from './positions.js';

export const SECTION_LABEL = { squad: 'Squad', shortlists: 'Shortlists', tags: 'Tags', lineups: 'Lineups', clubs: 'Competitions club' };
const SELECTION_LABEL = { squad: 'Squad', shortlists: 'Shortlist', tags: 'Tag', lineups: 'Lineup', clubs: 'Club' };
const PHASE_LABEL = { in_possession: 'In Possession', out_of_possession: 'Out of Possession' };
const date = (iso) => (iso ? formatGameDate(iso) : 'Unknown');

export const LIST_INSTRUCTIONS = 'Use only the supplied data for player-specific claims. Assess only what the supplied columns support, and identify missing information that materially affects the answer. Do not infer tactical fit from CA/PA alone. PA is a ceiling, not a promise of development. Keep In Possession and Out of Possession scores separate. If a follow-up question is provided, answer it directly; otherwise give a concise comparison of this list based on the available columns.';

// On a lineup, XI is the player's slot in that lineup (not his default-lineup places).
const LINEUP_SLOT_DEF = 'Lineup slot: the player’s position in this lineup, a 4-2-3-1 with slots GK, RB, RCB, LCB, LB, RDM, LDM, RW, CAM, LW and ST.';
const colLabel = (c, data) => (data.section === 'lineups' && c.id === 'xi' ? 'Lineup slot' : exportLabel(c));
const colDefs = (c, data) => (data.section === 'lineups' && c.id === 'xi' ? [{ group: 'column', text: LINEUP_SLOT_DEF }] : exportDefinitions(c));

/** Markdown table cell: no pipes, backslashes or line breaks can break the row. */
export function mdCell(v) {
  return String(v ?? '')
    .replace(/\\/g, '\\\\')
    .replace(/\|/g, '\\|')
    .replace(/[\r\n\t\u2028\u2029]+/g, ' ')
    .replace(/ {2,}/g, ' ')
    .trim();
}

/** The exported columns: the displayed ones in order; a Player column first if Name isn't shown. */
export function exportColumns(data) {
  const cols = data.columns.map(columnDef).filter(Boolean);
  return cols.some((c) => c.id === 'name') ? cols : [columnDef('name'), ...cols];
}

/** "N players · M columns" figures for the export sheet. */
export const exportSummary = (data) => ({ players: data.rows.length, columns: exportColumns(data).length });

function sortText(sort) {
  if (sort.key === 'lineup') return 'Lineup order: GK, RB, RCB, LCB, LB, RDM, LDM, RW, CAM, LW, ST';
  if (sort.key === 'nat') return `Nationality (primary), ${sort.dir === 'asc' ? 'A–Z' : 'Z–A'}`;
  const col = sort.key === 'xi' ? { label: 'Squad slot', num: true } : columnDef(sort.key);
  const label = sort.key === 'xi' ? 'Squad slot' : exportLabel(col);
  const textual = !col.num && sort.key !== 'pos';
  const how = sort.key === 'xi'
    ? (sort.dir === 'asc' ? 'ascending (First XI first, then Backup XI, then Future XI; slot order within each)' : 'descending (Future XI first)')
    : sort.key === 'pos'
      ? (sort.dir === 'asc' ? 'ascending (from goalkeeper forwards)' : 'descending (from striker backwards)')
      : textual ? (sort.dir === 'asc' ? 'A–Z' : 'Z–A') : (sort.dir === 'asc' ? 'ascending (lowest first)' : 'descending (highest first)');
  return `${label}, ${how}; players without a value last; ties by name`;
}

function changeBasis(data) {
  return data.baseline === 'first'
    ? `each player’s first recorded snapshot`
    : `the ${date(data.baseline)} snapshot`;
}

function roleSection(data, cols) {
  const rc = data.roleCols;
  const roles = rc ? Object.entries(PHASE_LABEL).filter(([ph]) => rc.roles?.[ph]) : [];
  if (!roles.length) return null;
  const roleIds = cols.filter((c) => data.auto?.has(c.id));
  const out = ['ROLE ATTRIBUTE COLUMNS'];
  out.push(`View → Role attributes is set to ${formatPositions([rc.position.toUpperCase()]) || rc.position}. Each role’s key attributes are the inputs SquadLab would use to score that role at that position and phase; they are not a description of the role’s duties.`);
  for (const [ph, label] of roles) {
    const r = rc.roles[ph];
    const keys = r.attrs.filter((a) => a.mapped).map((a) => ATTR_CHOICE[a.key]?.label || a.label);
    out.push(`${label}: ${r.name} — key attributes: ${keys.join(', ')}`);
  }
  out.push(roleIds.length
    ? `Columns marked (role) were added for these roles and show raw attribute values (1–20). Key attributes already shown as chosen columns aren’t repeated.`
    : 'Every key attribute of these roles is already shown as a chosen column.');
  out.push('This export contains no SquadLab role scores. A SquadLab role score is the equal-weight average of a role’s key attributes on the 1–20 scale, calculated separately for In Possession and Out of Possession; the two are never added together.');
  return out.join('\n');
}

function definitionsSection(data, cols) {
  const seen = new Set();
  const groups = { column: [], scale: [], money: [], attribute: [] };
  for (const c of cols) for (const d of colDefs(c, data)) {
    if (seen.has(d.text)) continue;
    seen.add(d.text);
    groups[d.group].push(d.text);
  }
  const changeCols = cols.filter((c) => c.dev);
  const out = ['DEFINITIONS'];
  out.push(...groups.column, ...groups.scale, ...groups.money);
  if (data.filters.some((f) => /familiarity/i.test(f)) && !seen.has('Positional familiarity runs from 1 to 20.')) out.push('Positional familiarity runs from 1 to 20.');
  if (changeCols.length) {
    out.push(`Change columns (${changeCols.map(exportLabel).join(', ')}): the value in the ${date(data.gameDate)} snapshot minus the value in ${changeBasis(data)}. “+” means it went up, “-” down, “0” no change. Each cell shows the change, then earlier → current value and the comparison date. “Unavailable” means there is no comparable earlier value (it is not zero).`);
  }
  if (groups.attribute.length) out.push('', 'Attributes:', ...groups.attribute.map((t) => `- ${t}`));
  out.push('“Unknown” and “Unavailable” mean the value isn’t recorded; never treat them as zero.');
  return out.join('\n');
}

function tableSection(data, cols) {
  const head = cols.map((c) => mdCell(`${colLabel(c, data)}${data.auto?.has(c.id) ? ' (role)' : ''}`));
  const lines = [`| ${head.join(' | ')} |`, `| ${cols.map(() => '---').join(' | ')} |`];
  for (const row of data.rows) lines.push(`| ${cols.map((c) => mdCell(exportCell(row, c, data.dev)) || 'Unavailable').join(' | ')} |`);
  return `PLAYERS\n${lines.join('\n')}`;
}

/**
 * @param data {
 *   section: 'squad' | 'shortlists' | 'tags', selection: name of the selected squad / shortlist / tag,
 *   club, gameDate (selected snapshot), search, filters: [text], sort: { key, dir },
 *   rows (filtered + sorted, as in the table), total (players in the selection),
 *   columns: [id] (displayed, in order), auto: Set(role-derived column ids),
 *   dev (change context), baseline, roleCols: { position, roles: { in_possession, out_of_possession } } | null
 * }
 * @param question  the optional follow-up question
 * @returns {string} the complete prompt (never truncated)
 */
export function buildListPrompt(data, question = '') {
  const cols = exportColumns(data);
  const parts = [];
  parts.push(`This is a filtered SquadLab player-list export from my Football Manager save: exactly the players and columns I have on screen, in the same order.\n\n${LIST_INSTRUCTIONS}`);

  const ctx = ['CONTEXT'];
  ctx.push(`Managed club: ${data.club || 'Unknown'}`);
  ctx.push(`In-game date of the selected snapshot: ${date(data.gameDate)}`);
  ctx.push(`Source screen: ${SECTION_LABEL[data.section] || data.section}`);
  ctx.push(`${SELECTION_LABEL[data.section] || 'Selection'}: ${data.selection || 'Unknown'}`);
  ctx.push(`Search: ${data.search ? `“${data.search}”` : 'None'}`);
  ctx.push(`Filters: ${data.filters.length ? data.filters.join('; ') : 'None'}`);
  ctx.push(`Sort: ${sortText(data.sort)}`);
  if (cols.some((c) => c.dev)) ctx.push(`Changes compared with: ${changeBasis(data)}`);
  ctx.push(`Players exported: ${data.rows.length}${data.total !== data.rows.length ? ` (of ${data.total} in this ${(SELECTION_LABEL[data.section] || 'selection').toLowerCase()})` : ''}`);
  if (data.rows.some((r) => r.note)) ctx.push('Players marked “not in the latest snapshot” show their last recorded data, from the date given.');
  parts.push(ctx.join('\n'));

  parts.push(definitionsSection(data, cols));
  const roles = roleSection(data, cols);
  if (roles) parts.push(roles);
  parts.push(tableSection(data, cols));
  parts.push(`MY FOLLOW-UP QUESTION\n${String(question || '').trim()}`);
  return parts.join('\n\n');
}

/** File name for the .txt download, e.g. SquadLab-Tags-Priority-2027-01-01.txt */
export function exportFileName(data) {
  const clean = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^A-Za-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
  return ['SquadLab', clean(SECTION_LABEL[data.section]), clean(data.selection), data.gameDate || ''].filter(Boolean).join('-') + '.txt';
}
