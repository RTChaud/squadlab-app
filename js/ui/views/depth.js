// Squad Depth — how many players of a chosen population can play each position.
//
// Population: players of the latest snapshot in the selected squads (First
// Team, Reserve Team, Youth Team, Out on Loan — the extract's own squad
// membership, not lineups), once each, narrowed by the shared filters (the
// Squad filter sheet, all eight panels).
// Eligibility at a position: the player's recorded familiarity there (the
// extract's `positions` value, 1–20) ≥ the minimum familiarity (default 16).
// Nothing else counts (no natural/accomplished labels, attributes or lineups).
//
// #/depth            the pitch with a count per position, coloured by that count
// #/depth/<pos>      the players counted at that position, with optional
//                    In / Out of possession role scores (the shared roleScore)
//
// Settings (squads, minimum familiarity, filters) are Squad Depth's own
// (setting "depth"), independent of Squad and Shortlists. Players removed from a
// position (setting "depthRemoved": { pos: [player key] }) don't count or show
// there until added back. The position screen
// keeps its roles, sort and scroll while you visit a profile and come back;
// opening another position starts it afresh.

import { h, icon, DASH } from '../dom.js';
import { getModel, getPrefSync, setPref, listTags, getSlotRoles } from '../../store.js';
import { resolveTeams } from '../../data/snapshot.js';
import { formatPositions } from '../../data/positions.js';
import { loadNations } from '../../data/nations.js';
import { scoreBand } from '../../data/attributes.js';
import { loadRoleCatalogue, rolesFor, roleScore, familiarityAt, fmtScore, resolveSavedRole, PHASES, NO_ROLES_TEXT } from '../../data/roles.js';
import { SLOTS } from '../../data/lineups.js';
import {
  buildRow, matchesFilters, sanitizeFilters, emptyFilters, activeFilterCount, sortRows,
  nationOptions, clubOptions, NO_CLUB, columnDef,
} from '../../data/listView.js';
import { browserRowContext } from '../components/playerBrowser.js';
import { FamiliarityPitch } from '../components/familiarityPitch.js';
import { openFilterSheet } from '../components/filterSheet.js';
import { openSheet } from '../components/sheet.js';
import { PlayerTable } from '../components/playerTable.js';

const PREF = 'depth';
export const DEPTH_CODES = ['stc', 'aml', 'amc', 'amr', 'ml', 'mc', 'mr', 'wbl', 'dm', 'wbr', 'dl', 'dc', 'dr', 'gk'];
const DEFAULT_SQUADS = ['first'];
const DEFAULT_MIN = 16;
const DEFAULT_SORT = { key: 'ca', dir: 'desc' };

// ---- Settings -----------------------------------------------------------------------------------

/** The shared filters (all eight panels; Position & roles narrows the population like the others). */
const cleanFilters = (raw) => sanitizeFilters(raw || emptyFilters());

function loadSettings(squadKeys) {
  const raw = getPrefSync(PREF, null) || {};
  const squads = Array.isArray(raw.squads) ? raw.squads.filter((k) => squadKeys.includes(k)) : DEFAULT_SQUADS;
  const minFam = Number.isInteger(raw.minFam) && raw.minFam >= 1 && raw.minFam <= 20 ? raw.minFam : DEFAULT_MIN;
  return { squads, minFam, filters: cleanFilters(raw.filters) };
}
const defaults = () => ({ squads: [...DEFAULT_SQUADS], minFam: DEFAULT_MIN, filters: cleanFilters(null) });
const sameSquads = (a, b) => a.length === b.length && a.every((k) => b.includes(k));

/** Active filters, counted from the defaults (First Team only, familiarity 16, nothing else). */
export function depthFilterCount(s) {
  return activeFilterCount(s.filters) + (sameSquads(s.squads, DEFAULT_SQUADS) ? 0 : 1) + (s.minFam === DEFAULT_MIN ? 0 : 1);
}

// ---- Population ---------------------------------------------------------------------------------

// Rows built once per snapshot (the model changes on import/restore).
let cache = { model: null, teams: null, rows: null };
function squadRows(model) {
  if (cache.model !== model) {
    const teams = resolveTeams(model).filter((t) => !t.fatal);
    const ctx = browserRowContext(model);
    const rows = new Map(); // player key → row (once, whatever squads they appear in)
    const bySquad = new Map();
    for (const t of teams) {
      const keys = [];
      for (const p of t.players) {
        const row = buildRow(p, ctx);
        if (!rows.has(row.key)) rows.set(row.key, row);
        keys.push(row.key);
      }
      bySquad.set(t.key, keys);
    }
    cache = { model, teams: teams.map((t) => ({ key: t.key, label: t.label })), rows, bySquad };
  }
  return cache;
}

/** Unique players in the selected squads (before the other filters). */
function pool(c, squads) {
  const keys = new Set(squads.flatMap((k) => c.bySquad.get(k) || []));
  return [...keys].map((k) => c.rows.get(k));
}

// ---- Players removed from a position ------------------------------------------------------------
const REMOVED = 'depthRemoved';
const removedAt = (pos) => { const r = getPrefSync(REMOVED, null); return new Set(Array.isArray(r?.[pos]) ? r[pos] : []); };
function setRemoved(pos, keys) {
  const r = { ...(getPrefSync(REMOVED, null) || {}) };
  if (keys.size) r[pos] = [...keys]; else delete r[pos];
  return setPref(REMOVED, r);
}

/** Familiarity at a position, as recorded (1–20), or null. */
export const famAt = (row, code) => familiarityAt(row.p, code);
const eligibleAll = (rows, code, min) => rows.filter((r) => { const v = famAt(r, code); return v !== null && v >= min; });
/** Eligible at a position, without the players removed from it. */
const eligible = (rows, code, min) => { const out = removedAt(code); return eligibleAll(rows, code, min).filter((r) => !out.has(r.key)); };

/** The filtered population and the count per position. */
function compute(model, s) {
  const c = squadRows(model);
  const base = pool(c, s.squads);
  const rows = base.filter((r) => matchesFilters(r, s.filters));
  const counts = Object.fromEntries(DEPTH_CODES.map((code) => [code, eligible(rows, code, s.minFam).length]));
  return { c, base, rows, counts };
}

// ---- Main screen --------------------------------------------------------------------------------

export async function DepthView() {
  const model = getModel();
  if (!model) return { title: 'Squad Depth', back: '#/', body: h('div', { class: 'empty' }, h('p', { class: 'empty-title' }, 'No snapshot yet')) };
  await loadNations();
  const squadKeys = squadRows(model).teams.map((t) => t.key);
  let s = loadSettings(squadKeys);
  const body = h('div', { class: 'stack depth' });

  const save = (next) => {
    s = next;
    setPref(PREF, { squads: s.squads, minFam: s.minFam, filters: s.filters });
    draw();
  };

  function squadsLabel(teams) {
    if (!s.squads.length) return 'No squad';
    if (s.squads.length === teams.length) return 'All squads';
    return teams.filter((t) => s.squads.includes(t.key)).map((t) => t.label).join(', ');
  }

  function openSquads(c) {
    let draft = [...s.squads];
    const content = h('div', { class: 'depth-squads' });
    const count = () => pool(c, draft).filter((r) => matchesFilters(r, s.filters)).length;
    let sheet = null;
    const render = () => {
      const all = draft.length === c.teams.length;
      content.replaceChildren(
        h('div', { class: 'fnat-head' },
          h('span', { class: 'fnat-count' }, `${draft.length} of ${c.teams.length}`),
          h('button', { type: 'button', class: 'chip-clear', id: 'depth-squads-all', onclick: () => { draft = all ? [] : c.teams.map((t) => t.key); render(); } }, all ? 'Deselect all' : 'Select all')),
        h('div', { class: 'fnat-list' }, c.teams.map((t) => h('label', { class: 'fnat-row', dataset: { squad: t.key } },
          h('input', { type: 'checkbox', class: 'fnat-box', checked: draft.includes(t.key),
            onchange: (e) => { draft = e.target.checked ? [...draft, t.key] : draft.filter((k) => k !== t.key); render(); } }),
          h('span', { class: 'fnat-name' }, t.label),
          h('span', { class: 'fnat-n' }, String((c.bySquad.get(t.key) || []).length))))));
      sheet?.setActions(actions());
    };
    const actions = () => [{ label: ['Apply', h('span', { class: 'apply-count' }, h('span', { class: 'apply-dot' }, '\u00a0·\u00a0'), `${count()} player${count() === 1 ? '' : 's'}`)],
      onClick: (close) => { save({ ...s, squads: c.teams.map((t) => t.key).filter((k) => draft.includes(k)) }); close(); } }];
    render();
    sheet = openSheet({ title: 'Squads', content, actions: actions() });
    sheet.el.classList.add('depth-squads-sheet');
  }

  function openFilters(c) {
    const base = pool(c, s.squads);
    // Nationality / club choices: the players the squads and other filters leave (ticked ones stay listed).
    const narrowed = (f, key, options) => {
      const fit = options(base.filter((r) => matchesFilters(r, { ...f, [key]: [] })));
      const have = new Set(fit.map((x) => x.name));
      const kept = options(base).filter((x) => f[key].includes(x.name) && !have.has(x.name));
      const byName = (a, b) => (a === NO_CLUB ? 1 : b === NO_CLUB ? -1 : a.localeCompare(b, 'en-GB', { sensitivity: 'base' }));
      return kept.length ? [...fit, ...kept].sort((x, y) => byName(x.name, y.name)) : fit;
    };
    openFilterSheet({
      filters: s.filters,
      tags: listTags(),
      nations: (f) => narrowed(f, 'nations', nationOptions),
      clubs: (f) => narrowed(f, 'clubs', clubOptions),
      count: (f) => base.filter((r) => matchesFilters(r, f)).length,
      onApply: (f) => save({ ...s, filters: cleanFilters(f) }),
    });
  }

  function draw() {
    const { c, counts } = compute(model, s);
    const n = depthFilterCount(s);
    const shared = activeFilterCount(s.filters);
    const famSelect = h('select', { class: 'select depth-fam-select', id: 'depth-min-fam', 'aria-label': 'Minimum familiarity',
      onchange: (e) => save({ ...s, minFam: Number(e.target.value) }) },
    Array.from({ length: 20 }, (_, i) => 20 - i).map((v) => h('option', { value: v, selected: v === s.minFam }, String(v))));
    body.replaceChildren(
      FamiliarityPitch(null, { depth: counts, onSelect: (code) => { location.hash = `#/depth/${code}`; } }),
      h('div', { class: 'depth-controls' },
        h('div', { class: 'field depth-field' },
          h('span', { class: 'field-label' }, 'Squads'),
          h('button', { type: 'button', class: 'select depth-squads-btn', id: 'depth-squads', 'aria-haspopup': 'dialog', onclick: () => openSquads(c) },
            h('span', { class: 'depth-squads-text' }, squadsLabel(c.teams)))),
        h('div', { class: 'field depth-field depth-field-fam' },
          h('label', { class: 'field-label', for: 'depth-min-fam' }, 'Minimum familiarity'),
          famSelect)),
      h('div', { class: 'depth-filter-row' },
        h('button', { type: 'button', class: 'tool-btn depth-filters-btn', id: 'depth-filters', 'aria-haspopup': 'dialog',
          'aria-label': shared ? `Filters, ${shared} active` : 'Filters', onclick: () => openFilters(c) },
        icon('settings'), 'Filters', shared ? h('span', { class: 'count-badge' }, String(shared)) : null),
        h('button', { type: 'button', class: 'chip-clear depth-reset', id: 'depth-reset', disabled: !n, onclick: () => save(defaults()) }, 'Reset filters')));
  }
  draw();
  return { title: 'Squad Depth', back: '#/', pageClass: 'page-depth', body };
}

// ---- Position screen ----------------------------------------------------------------------------

// The last opened position's roles, sort and table scroll (kept for Back from a profile).
let posState = null;
const freshState = (pos) => ({ pos, in_possession: null, out_of_possession: null, sort: { ...DEFAULT_SORT }, scrollX: 0 });

export async function DepthPositionView({ pos }) {
  const model = getModel();
  const label = formatPositions([pos]);
  const title = `Squad Depth — ${label}`;
  if (!model) return { title, back: '#/depth', body: h('div', { class: 'empty' }, h('p', { class: 'empty-title' }, 'No snapshot yet')) };
  const [cat] = await Promise.all([loadRoleCatalogue(), loadNations()]);
  const squadKeys = squadRows(model).teams.map((t) => t.key);
  const s = loadSettings(squadKeys);
  const { rows } = compute(model, s);
  let players = eligible(rows, pos, s.minFam);
  if (posState?.pos !== pos) posState = freshState(pos);
  const st = posState;
  const from = `/depth/${pos}`;
  const body = h('div', { class: 'stack depth-pos' });

  const roleOf = (phase) => (cat && !cat.error ? rolesFor(cat, pos, phase).find((r) => r.id === st[phase]) || null : null);

  // Scores computed once per role choice.
  const scoreCache = new Map();
  const scoreOf = (role, row) => {
    const k = `${role.id}|${row.key}`;
    if (!scoreCache.has(k)) scoreCache.set(k, roleScore(role, row.p).value);
    return scoreCache.get(k);
  };
  const scoreColumn = (phase, head, role) => ({
    id: phase === 'in_possession' ? 'ip' : 'oop', label: `${PHASES.find((p) => p.id === phase).label}: ${role.name}`,
    head, width: 3, dir: 'desc', num: true, phase,
    render: (row) => {
      const v = scoreOf(role, row);
      return h('div', { class: 'tc num' }, v === null
        ? h('span', { class: 'dash', 'aria-label': `${head} score unavailable` }, DASH)
        : h('span', { class: `tval attr-val ${scoreBand(v) || 'none'}`, 'aria-label': `${head} score ${fmtScore(v)}` }, fmtScore(v)));
    },
    value: (row) => scoreOf(role, row),
  });

  function sorted(cols) {
    const col = cols.find((c) => typeof c === 'object' && c.id === st.sort.key);
    if (!col) return sortRows(players, st.sort);
    // Role score: missing last in either direction, ties by name (stable sort over a name-sorted list).
    const d = st.sort.dir === 'asc' ? 1 : -1;
    return sortRows(players, { key: 'name', dir: 'asc' }).map((r) => ({ r, v: col.value(r) })).sort((a, b) => {
      if ((a.v === null) !== (b.v === null)) return a.v === null ? 1 : -1;
      return a.v === null ? 0 : (a.v - b.v) * d;
    }).map((x) => x.r);
  }

  // The roles set for this position's lineup slots (e.g. RCB and LCB at D (C)), shared by the three XIs.
  const slots = SLOTS.filter((x) => x.fam === pos);
  function lineupRoles(phase) {
    if (!slots.length || !cat || cat.error) return null;
    const saved = getSlotRoles();
    const parts = slots.map((x) => {
      const r = resolveSavedRole(cat, pos, phase, saved[x.id]?.[phase]).role;
      return `${x.id} ${r ? r.name : 'not set'}`;
    });
    return h('p', { class: 'depth-lineup-roles', 'data-phase': phase }, parts.join(' · '));
  }

  function openRemoved() {
    const out = removedAt(pos);
    const c = squadRows(model);
    const content = h('div', { class: 'depth-removed' });
    let sheet = null;
    const render = () => {
      const list = [...removedAt(pos)].map((k) => c.rows.get(k)).filter(Boolean)
        .sort((a, b) => (b.ca ?? -1) - (a.ca ?? -1) || a.name.main.localeCompare(b.name.main, 'en-GB'));
      const gone = removedAt(pos).size - list.length; // no longer in the club's squads
      content.replaceChildren(list.length || gone
        ? h('ul', { class: 'depth-removed-list', role: 'list' }, list.map((r) => h('li', { class: 'depth-removed-row', dataset: { key: r.key } },
          h('span', { class: 'depth-removed-name' }, r.name.main, h('span', { class: 'depth-removed-sub' }, [r.team?.label, r.ca !== null ? `CA ${r.ca}` : null].filter(Boolean).join(' · '))),
          h('button', { type: 'button', class: 'btn btn-secondary btn-sm depth-add-back', onclick: async () => {
            const keys = removedAt(pos); keys.delete(r.key); await setRemoved(pos, keys); render(); refresh();
          } }, 'Add back'))))
        : h('p', { class: 'muted' }, 'No removed players'));
      sheet?.setActions(actions());
    };
    const actions = () => (removedAt(pos).size ? [{ label: 'Add all back', kind: 'secondary', onClick: async (close) => { await setRemoved(pos, new Set()); refresh(); close(); } }] : []);
    render();
    sheet = openSheet({ title: `Removed from ${label}`, content, actions: actions() });
    sheet.el.classList.add('depth-removed-sheet');
    return out;
  }
  const refresh = () => { players = eligible(rows, pos, s.minFam); draw(); };

  function rolePicker(phase) {
    const ph = PHASES.find((p) => p.id === phase);
    const list = cat && !cat.error ? rolesFor(cat, pos, phase) : [];
    if (!list.length) {
      return h('div', { class: 'tac-col', 'data-phase': phase },
        h('p', { class: 'tac-phase' }, ph.label), h('p', { class: 'role-none muted small' }, NO_ROLES_TEXT));
    }
    const role = roleOf(phase);
    const select = h('select', {
      class: 'role-pick-select', id: `depth-role-${phase}`, 'data-phase': phase, 'aria-label': `${ph.label} role`,
      onchange: (e) => {
        st[phase] = e.target.value || null;
        const key = phase === 'in_possession' ? 'ip' : 'oop';
        if (!st[phase] && st.sort.key === key) st.sort = { ...DEFAULT_SORT };
        draw();
      },
    }, h('option', { value: '', selected: !role }, 'No role'), list.map((r) => h('option', { value: r.id, selected: role?.id === r.id }, r.name)));
    return h('div', { class: 'tac-col', 'data-phase': phase },
      h('p', { class: 'tac-phase' }, ph.label),
      h('div', { class: `role-pick${role ? '' : ' role-pick-none'}` },
        h('span', { class: 'role-pick-name' }, role ? role.name : 'No role'),
        h('span', { class: 'role-pick-chev', 'aria-hidden': 'true' }),
        select),
      lineupRoles(phase));
  }

  function draw() {
    const ip = roleOf('in_possession'), oop = roleOf('out_of_possession');
    const cols = ['name', 'xi', 'age', 'ca', 'pa',
      ip ? scoreColumn('in_possession', 'IP', ip) : null,
      oop ? scoreColumn('out_of_possession', 'OOP', oop) : null,
      { id: 'rm', label: `Remove from ${label}`, head: '', width: 2.2, static: true, render: (row) => h('div', { class: 'tc depth-rm-cell' },
        h('button', { type: 'button', class: 'depth-rm', 'aria-label': `Remove ${row.name.main} from ${label}`, title: `Remove from ${label}`,
          onclick: async (e) => { e.stopPropagation(); const keys = removedAt(pos); keys.add(row.key); await setRemoved(pos, keys); refresh(); } }, icon('close'))) },
    ].filter(Boolean);
    const n = players.length;
    const nOut = removedAt(pos).size;
    const table = n ? PlayerTable({
      rows: sorted(cols), columns: cols, sort: st.sort, from,
      onSort: (id) => {
        if (id === 'rm') return;
        const def = typeof id === 'string' ? (cols.find((c) => typeof c === 'object' && c.id === id) || columnDef(id)) : id;
        st.sort = st.sort.key === id ? { key: id, dir: st.sort.dir === 'asc' ? 'desc' : 'asc' } : { key: id, dir: def?.dir || 'desc' };
        draw();
      },
      scrollX: st.scrollX, onScrollX: (x) => { st.scrollX = x; },
    }) : null;
    body.replaceChildren(
      h('button', { type: 'button', class: 'tool-btn depth-removed-btn', id: 'depth-removed', disabled: !nOut, 'aria-haspopup': 'dialog', onclick: openRemoved },
        `Removed players (${nOut})`),
      h('div', { class: 'tac-cols depth-roles' }, rolePicker('in_possession'), rolePicker('out_of_possession')),
      h('p', { class: 'depth-count', id: 'depth-count' }, `${n} player${n === 1 ? '' : 's'}`),
      n ? h('div', { class: 'btable' }, table)
        : h('div', { class: 'empty depth-empty' },
          h('p', { class: 'empty-title' }, 'No players'),
          h('p', { class: 'muted' }, `No players match the current filters for ${label}.`)));
    if (table) requestAnimationFrame(() => table.restoreScrollX(st.scrollX));
  }
  draw();
  return { title, back: '#/depth', pageClass: 'page-depth', body };
}
