// Staff (#/staff): everyone employed by the managed club in the newest
// snapshot, in a Squad-style table — team selector, search, Filters, column
// picker (View), sort and Copy for ChatGPT. Team chips: First Team, Reserves,
// Youth, All (other teams' and unassigned staff are under All). Read-only; tapping a name opens
// the staff profile (#/staff/<id>).
//
// Settings (team, columns, sort, filters) persist as "staff"; search and the
// table's horizontal scroll are kept for the session. #/staff?job=X&team=Y
// (from My Club) opens with that job filter applied.

import { h, icon } from '../dom.js';
import { getStaff, getCareer, getBaseModel, getPrefSync, setPref } from '../../store.js';
import { formatGameDate } from '../../data/snapshot.js';
import { loadNations, resolveNation } from '../../data/nations.js';
import {
  STAFF_TEAMS, TEAM_BY_ID, DEPT_BY_ID, CONTRACT_STATUS, sanitizeStaffFilters, emptyStaffFilters, staffFilterCount,
  matchesStaffFilters, matchesStaffSearch, sortStaff, STAFF_ATTR_BY_KEY, STAFF_PERS_BY_KEY, jobRank,
} from '../../data/staff.js';
import { buildStaffListPrompt } from '../../data/staffExport.js';
import { PlayerTable } from '../components/playerTable.js';
import { openSheet } from '../components/sheet.js';
import { openTextExportSheet } from '../components/listExportSheet.js';
import { openStaffFilterSheet } from '../components/staffFilterSheet.js';
import { staffColumns, DEFAULT_STAFF_COLUMNS, DEFAULT_STAFF_SORT } from './staffColumns.js';
import { linkWithFrom } from '../../router.js';
import { ChipRow, chooseSquad, sharedSquadFor } from '../nav.js';

const TEAM_CHIPS = [{ id: 'first', label: 'First Team' }, { id: 'reserve', label: 'Reserves' }, { id: 'youth', label: 'Youth' }, { id: 'all', label: 'All' }];
const CHIP_IDS = TEAM_CHIPS.map((t) => t.id);

const PREF = 'staff';
const HERE = '/staff';
const session = { search: '', scrollX: 0 };
const plural = (n, w, ws = `${w}s`) => `${n} ${n === 1 ? w : ws}`;

function readSettings(cols) {
  const p = getPrefSync(PREF, null) || {};
  const ids = new Set(cols.map((c) => c.id));
  const columns = Array.isArray(p.columns) ? p.columns.filter((c) => ids.has(c)) : [];
  return {
    // No saved team: All; a team without a chip (Other, Unassigned): First Team.
    team: p.team === undefined || p.team === null ? 'all' : CHIP_IDS.includes(p.team) ? p.team : 'first',
    columns: columns.includes('name') ? columns : DEFAULT_STAFF_COLUMNS,
    sort: p.sort && ids.has(p.sort.key) && (p.sort.dir === 'asc' || p.sort.dir === 'desc') ? p.sort : DEFAULT_STAFF_SORT,
    filters: sanitizeStaffFilters(p.filters),
  };
}

/** Empty state: no staff in this snapshot (never borrowed from another one). */
export function noStaffBox(gameDate) {
  return h('div', { class: 'empty st-empty' },
    h('p', { class: 'empty-title' }, 'Staff data is unavailable for this snapshot'),
    h('p', { class: 'empty-text' }, `The snapshot of ${gameDate ? formatGameDate(gameDate) : 'this date'} was exported without staff. Import an FM export that includes staff (or replace this date with one) to see them here.`));
}

export async function StaffView({ query } = {}) {
  await loadNations();
  const career = getCareer();
  const careerId = career?.careerId || null;
  const st = getStaff();
  const cols = staffColumns(careerId);
  const colById = Object.fromEntries(cols.map((c) => [c.id, c]));
  let s = readSettings(cols);
  const save = (next) => { s = next; setPref(PREF, { team: s.team, columns: s.columns, sort: s.sort, filters: s.filters }); };

  // From My Club: open with a job (and team) filter.
  const qJob = query?.get?.('job');
  if (qJob) {
    const qTeam = query.get('team');
    save({ ...s, team: CHIP_IDS.includes(qTeam) ? qTeam : 'all', filters: { ...emptyStaffFilters(), jobs: [qJob] } });
    session.search = '';
    history.replaceState(null, '', '#/staff');
  }

  // First visit after a squad was chosen in Squad or Development (never Loans):
  // shown, not saved, until a team is picked here.
  const shared = qJob ? null : sharedSquadFor('staff', CHIP_IDS);
  if (shared) s = { ...s, team: shared };

  if (!st.available) return { title: 'Staff', back: '#/', body: h('div', { class: 'stack' }, noStaffBox(st.gameDate)) };

  const all = st.rows;
  const nationName = (id) => resolveNation(id, careerId)?.name || null;
  const teamRows = (team) => (team === 'all' ? all : all.filter((r) => r.team === team));
  const teams = [{ id: 'all', label: 'All Staff' }, ...STAFF_TEAMS.filter((t) => t.slot !== null || all.some((r) => r.team === t.id))];
  const context = h('div', { class: 'chips-host' });

  // Filter options: what the snapshot actually has.
  const uniq = (list, key) => [...new Map(list.map((x) => [x[key], x])).values()];
  const jobOptions = uniq(all.map((r) => r.job), 'id').sort((a, b) => jobRank(a.id) - jobRank(b.id)).map((j) => ({ id: j.id, label: j.title, title: j.title }));
  const secondOptions = uniq(all.filter((r) => r.second).map((r) => r.second), 'id').map((j) => ({ id: j.id, label: j.title, title: j.title }));
  const nationOptions = uniq(all.map((r) => resolveNation(r.nationId, careerId)).filter(Boolean), 'name').sort((a, b) => a.name.localeCompare(b.name, 'en-GB'));
  const teamOptions = STAFF_TEAMS.filter((t) => all.some((r) => r.team === t.id)).map((t) => ({ id: t.id, label: t.label }));

  const body = h('div', { class: 'browser st-list' });
  const exportBtn = h('button', { type: 'button', class: 'icon-btn header-action lx-btn', id: 'staff-export', 'aria-label': 'Copy for ChatGPT', title: 'Copy for ChatGPT', 'aria-haspopup': 'dialog',
    onclick: () => openExport() }, icon('share', 'lx-icon'));
  let shown = { rows: [], columns: [] };

  const filtered = (f = s.filters, team = s.team) => {
    const q = session.search.trim();
    return teamRows(team).filter((r) => (!q || matchesStaffSearch(r, q)) && matchesStaffFilters(r, f, { nationName }));
  };

  function openColumns() {
    let draft = [...s.columns];
    const content = h('div', { class: 'st-cols' });
    const groups = [...new Set(cols.map((c) => c.group))];
    const render = () => content.replaceChildren(
      h('div', { class: 'fnat-head st-cols-head' }, h('p', { class: 'fhint' }, `${plural(draft.length, 'column')} shown. Name always comes first.`),
        h('button', { type: 'button', class: 'chip-clear', id: 'staff-cols-all', disabled: draft.length >= cols.length,
          onclick: () => { draft = [...draft, ...cols.map((c) => c.id).filter((id) => !draft.includes(id))]; render(); } }, 'Add all')),
      ...groups.map((g) => h('fieldset', { class: 'fsec' }, h('legend', { class: 'fsec-title' }, g),
        h('div', { class: 'tchips' }, cols.filter((c) => c.group === g && c.id !== 'name').map((c) => h('button', {
          type: 'button', class: `tchip${draft.includes(c.id) ? ' on' : ''}`, 'aria-pressed': String(draft.includes(c.id)), dataset: { col: c.id },
          onclick: () => { draft = draft.includes(c.id) ? draft.filter((x) => x !== c.id) : [...draft, c.id]; render(); },
        }, c.id.includes(':') ? c.label.replace(' (personality)', '') : c.label))))));
    render();
    openSheet({
      title: 'Columns', content,
      actions: [
        { label: 'Apply', onClick: (close) => { save({ ...s, columns: ['name', ...draft.filter((x) => x !== 'name')] }); close(); draw(); } },
        { label: 'Default columns', kind: 'secondary', onClick: (close) => { save({ ...s, columns: DEFAULT_STAFF_COLUMNS }); close(); draw(); } },
      ],
    }).el.classList.add('sheet-tall');
  }

  function openFilters() {
    openStaffFilterSheet({
      filters: s.filters,
      count: (f) => filtered(f).length,
      onApply: (f) => { save({ ...s, filters: f }); draw(); },
      options: { teams: teamOptions, jobs: jobOptions, secondJobs: secondOptions, nations: nationOptions },
      // Each list shows only what the staff left by the other filters (team chip and search included) have.
      available: (key, f) => {
        const rows = filtered({ ...f, [key]: [] });
        if (key === 'jobs') return rows.map((r) => r.job.id);
        if (key === 'secondJobs') return rows.filter((r) => r.second).map((r) => r.second.id);
        return rows.map((r) => resolveNation(r.nationId, careerId)?.name).filter(Boolean);
      },
    });
  }

  function chipsFor(f) {
    const out = [];
    const rm = (patch) => () => { save({ ...s, filters: sanitizeStaffFilters({ ...s.filters, ...patch }) }); draw(); };
    const list = (k, label, name) => { if (f[k].length) out.push({ text: `${label}: ${f[k].map(name).join(', ')}`, remove: rm({ [k]: [] }) }); };
    list('teams', 'Team', (t) => TEAM_BY_ID[t]?.label || t);
    list('depts', 'Department', (t) => DEPT_BY_ID[t]?.label || t);
    list('jobs', 'Job', (j) => jobOptions.find((x) => x.id === j)?.label || j);
    list('secondJobs', 'Secondary job', (j) => secondOptions.find((x) => x.id === j)?.label || j);
    list('nations', 'Nationality', (n) => n);
    list('statuses', 'Contract', (x) => CONTRACT_STATUS.find((c) => c.id === x)?.label || x);
    const range = (k, label, fmt = String) => { const [lo, hi] = f[k]; if (lo !== null || hi !== null) out.push({ text: lo !== null && hi !== null ? `${label} ${fmt(lo)}–${fmt(hi)}` : lo !== null ? `${label} ≥ ${fmt(lo)}` : `${label} ≤ ${fmt(hi)}`, remove: rm({ [k]: [null, null] }) }); };
    range('age', 'Age'); range('ca', 'CA'); range('pa', 'PA'); range('rem', 'Rem.');
    range('salary', 'Salary', (v) => `£${Math.round(v).toLocaleString('en-GB')}`);
    if (f.expiry) out.push({ text: `Expires ≤ ${f.expiry}m`, remove: rm({ expiry: null }) });
    f.attrs.forEach((c, i) => {
      const label = (c.kind === 'pers' ? STAFF_PERS_BY_KEY : STAFF_ATTR_BY_KEY)[c.key].label;
      out.push({ text: c.min !== null && c.max !== null ? `${label} ${c.min}–${c.max}` : c.min !== null ? `${label} ≥ ${c.min}` : `${label} ≤ ${c.max}`, remove: rm({ attrs: f.attrs.filter((_, j) => j !== i) }) });
    });
    return out;
  }

  function openExport() {
    if (!shown.rows.length) return;
    const data = {
      club: getBaseModel()?.club?.name || null, gameDate: st.gameDate, team: teams.find((t) => t.id === s.team)?.label,
      search: session.search.trim(), filters: chipsFor(s.filters).map((c) => c.text), sort: { label: colById[s.sort.key]?.label, dir: s.sort.dir },
      columns: shown.columns, rows: shown.rows, total: teamRows(s.team).length,
    };
    openTextExportSheet({ count: `${plural(shown.rows.length, 'staff member')} · ${plural(shown.columns.length, 'column')}`, countData: String(shown.rows.length),
      build: (q) => buildStaffListPrompt(data, q), fileName: `SquadLab-Staff-${st.gameDate}.txt` });
  }

  let searchTimer = 0;
  function draw({ keepFocus = false } = {}) {
    const f = s.filters;
    const nF = staffFilterCount(f);
    const rows = filtered();
    const sortCol = colById[s.sort.key] && s.columns.includes(s.sort.key) ? colById[s.sort.key] : colById.sca;
    const sort = sortCol.id === s.sort.key ? s.sort : { key: 'sca', dir: 'desc' };
    const sorted = sortStaff(rows, sortCol.value, sort.dir);
    const visible = s.columns.map((id) => colById[id]).filter(Boolean);
    shown = { rows: sorted, columns: visible };

    context.replaceChildren(ChipRow(TEAM_CHIPS.map((t) => ({ id: t.id, label: t.label, aria: `${t.label} (${teamRows(t.id).length})` })), {
      active: s.team, label: 'Team', fill: true, id: 'staff-chips',
      onSelect: (id) => { chooseSquad('staff', id); save({ ...s, team: id }); session.scrollX = 0; draw(); },
    }));
    const search = h('input', { type: 'search', class: 'bsearch-input', id: 'staff-search', placeholder: 'Search', 'aria-label': 'Search staff', value: session.search,
      autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', enterkeyhint: 'search',
      oninput: (e) => { session.search = e.target.value; clearTimeout(searchTimer); searchTimer = setTimeout(() => draw({ keepFocus: true }), 150); },
      onkeydown: (e) => { if (e.key === 'Enter') e.target.blur(); } });
    const clearBtn = h('button', { type: 'button', class: 'bsearch-clear', 'aria-label': 'Clear search', hidden: !session.search, onclick: () => { session.search = ''; draw(); } }, '×');
    const filtersBtn = h('button', { type: 'button', class: 'tool-btn', id: 'staff-filter-btn', 'aria-haspopup': 'dialog', 'aria-label': nF ? `Filters, ${nF} active` : 'Filters', onclick: openFilters },
      icon('settings'), 'Filters', nF ? h('span', { class: 'count-badge' }, String(nF)) : null);
    const viewBtn = h('button', { type: 'button', class: 'tool-btn', id: 'staff-columns-btn', 'aria-haspopup': 'dialog', 'aria-label': 'Columns', onclick: openColumns },
      icon('columns'), h('span', { class: 'view-btn-name' }, 'View'));
    const chips = chipsFor(f);
    const sortSel = h('select', { class: 'select select-sm', id: 'staff-sort', 'aria-label': 'Sort by',
      onchange: (e) => { const c = colById[e.target.value]; save({ ...s, sort: { key: c.id, dir: c.dir } }); draw(); } },
    visible.map((c) => h('option', { value: c.id, selected: c.id === sort.key }, `Sort: ${c.label}`)));
    const dirBtn = h('button', { type: 'button', class: 'tool-btn', id: 'staff-sort-dir', 'aria-label': sort.dir === 'asc' ? 'Ascending — switch to descending' : 'Descending — switch to ascending',
      onclick: () => { save({ ...s, sort: { ...sort, dir: sort.dir === 'asc' ? 'desc' : 'asc' } }); draw(); } }, sort.dir === 'asc' ? '▲' : '▼');
    const narrowed = !!session.search.trim() || nF > 0;
    const total = teamRows(s.team).length;
    const table = sorted.length ? PlayerTable({
      rows: sorted, columns: visible.map((c) => (c.id === 'name' ? 'name' : c)), sort, from: HERE, label: 'Staff',
      href: (r) => linkWithFrom(`/staff/${encodeURIComponent(r.sid)}`, HERE),
      onSort: (id) => { const c = colById[id]; save({ ...s, sort: sort.key === id ? { key: id, dir: sort.dir === 'asc' ? 'desc' : 'asc' } : { key: id, dir: c.dir } }); draw(); },
      scrollX: session.scrollX, onScrollX: (x) => { session.scrollX = x; },
    }) : null;
    const focus = keepFocus && document.activeElement?.id === 'staff-search' ? document.activeElement.selectionStart : null;
    body.replaceChildren(...[
      h('div', { class: 'btools' }, h('div', { class: 'bsearch' }, icon('search', 'icon bsearch-icon'), search, clearBtn), filtersBtn, viewBtn),
      chips.length ? h('div', { class: 'bchips' }, chips.map((c) => h('span', { class: 'chip fchip' }, h('span', { class: 'fchip-text' }, c.text),
        h('button', { type: 'button', class: 'chip-x', 'aria-label': `Remove filter: ${c.text}`, onclick: c.remove }, '×'))),
      h('button', { type: 'button', class: 'chip-clear', id: 'staff-clear-filters', onclick: () => { save({ ...s, filters: emptyStaffFilters() }); draw(); } }, 'Clear filters')) : null,
      h('div', { class: 'bmeta' }, h('div', { class: 'bcount' }, h('span', { class: 'bcount-n', id: 'staff-count' }, narrowed ? `${sorted.length} of ${plural(total, 'staff member')}` : plural(total, 'staff member'))),
        h('div', { class: 'bsort' }, sortSel, dirBtn)),
      table ? h('div', { class: 'btable' }, table) : h('div', { class: 'empty' }, h('p', { class: 'empty-title' }, 'No staff match'), narrowed ? h('button', { type: 'button', class: 'chip-clear', onclick: () => { session.search = ''; save({ ...s, filters: emptyStaffFilters() }); draw(); } }, 'Clear search and filters') : null)].filter(Boolean));
    if (table) requestAnimationFrame(() => table.restoreScrollX(session.scrollX));
    if (focus !== null) { const i = body.querySelector('#staff-search'); i?.focus(); i?.setSelectionRange(focus, focus); }
  }
  draw();
  return { title: 'Staff', back: '#/', body, context, headerActions: [exportBtn] };
}
