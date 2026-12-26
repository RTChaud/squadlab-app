// Recruitment (#/recruitment): shortlisted players against the First XI,
// Backup XI and Future XI of the 11 Lineups slots, with the Lineups roles.
// Four tabs on one engine (data/recruitment.js): Overview (pitch + summary),
// Targets (one slot), Opportunities (all slots, by category) and Retraining
// (unfamiliar positions).
//
// Candidates: the selected imported shortlists of the latest snapshot (all by
// default), once each, without the managed club's players; then the shared
// filters, search and the recruitment filters. Everything is computed from the
// stored data on each render, so imports, lineup and role changes show at once.
//
// Settings (shortlists, filters, recruitment filters, thresholds) persist as
// "recruitment". Tab, slot, benchmark, temporary roles, mode, sorting and
// scroll are kept for the session so Back from Comparison or a profile
// returns to the same place.

import { h, icon, DASH } from '../dom.js';
import { getModel, getPrefSync, setPref, listTags, tagById, listLineups, getSlotRoles, resolvePlayers, setCompareView, getCompare } from '../../store.js';
import { formatGameDate } from '../../data/snapshot.js';
import { formatPositions, famBand } from '../../data/positions.js';
import { loadNations } from '../../data/nations.js';
import { scoreBand, attrBand, attributeDirection, describeTraits, HIDDEN_ATTRS, PERSONALITY_ATTRS, intOrNull } from '../../data/attributes.js';
import { loadRoleCatalogue, rolesFor, fmtScore, PHASES, NO_ROLES_TEXT, positionByCode, keyAttrs } from '../../data/roles.js';
import {
  buildRow, matchesFilters, matchesSearch, sanitizeFilters, emptyFilters, activeFilterCount, filterChips,
  nationOptions, clubOptions, NO_CLUB,
} from '../../data/listView.js';
import { formatMoneyDisplay, parseMoney, formatMoneyInput } from '../../data/money.js';
import { askingPrice } from '../../data/contract.js';
import { playerBlock, managerClub, releaseClauses } from '../../data/comparisonRequest.js';
import {
  BENCHES, BENCH_BY_ID, REC_SLOTS, QUICK_FILTERS, OPP_CATEGORIES, OPP_BY_ID,
  emptyRecFilters, sanitizeRecFilters, recFilterCount, sanitizeThresholds, DEFAULT_THRESHOLDS,
  createScorer, slotContext, evaluate, passesRec, overviewSummary, opportunities, retraining,
  sortChain, defaultKeys, salaryOf, valueOf, remainingOf, versatilityOf, contractEndOf, knownClauses,
} from '../../data/recruitment.js';
import { buildOverviewPrompt, buildTargetsPrompt, buildAssessmentPrompt } from '../../data/recruitExport.js';
import { browserRowContext } from '../components/playerBrowser.js';
import { openFilterSheet } from '../components/filterSheet.js';
import { openSheet } from '../components/sheet.js';
import { PlayerTable } from '../components/playerTable.js';
import { openTextExportSheet } from '../components/listExportSheet.js';
import { FamiliarityPitch } from '../components/familiarityPitch.js';
import { compareRow, compareSummaryRow } from './compare.js';
import { linkWithFrom } from '../../router.js';
import { SLOT_BY_ID } from '../../data/lineups.js';

const PREF = 'recruitment';
const HERE = '/recruitment';
const TABS = [{ id: 'overview', label: 'Overview' }, { id: 'targets', label: 'Targets' }, { id: 'opportunities', label: 'Opportunities' }, { id: 'retraining', label: 'Retraining' }];
const MODES = [{ id: 'ability', label: 'Ability' }, { id: 'roles', label: 'Roles' }, { id: 'financial', label: 'Financial' }];
const PITCH_ROWS = [['ST'], ['LW', 'CAM', 'RW'], ['LDM', 'RDM'], ['LB', 'LCB', 'RCB', 'RB'], ['GK']];
const PAGE = 150;
const KEY_PERSONALITY = [
  ['attributes', 'consistency'], ['attributes', 'important_matches'], ['attributes', 'injury_proneness'], ['attributes', 'versatility'],
  ['personality', 'adaptability'], ['personality', 'ambition'], ['attributes', 'determination'], ['personality', 'professionalism'],
  ['personality', 'pressure'], ['personality', 'temperament'],
];
const LABEL_OF = Object.fromEntries([...HIDDEN_ATTRS, ...PERSONALITY_ATTRS, { key: 'determination', label: 'Determination' }].map((a) => [a.key, a.label]));

// ---- Session (while the app is open) ---------------------------------------------------------

const session = {
  tab: 'overview', ovBench: 'first', slot: 'GK', bench: 'first', override: {}, mode: 'roles', search: '',
  sorts: { overview: { key: 'slot', dir: 'asc' }, targets: null, opportunities: null, retraining: null },
  scrollX: {}, limit: {}, oppCats: [], maxFam: 15, minVers: null, crossGk: false,
};

// Role scores, cached per snapshot (role id × player key).
let scorer = { modelId: null, s: createScorer() };
const scorerFor = (model) => {
  if (scorer.modelId !== model.id) scorer = { modelId: model.id, s: createScorer() };
  return scorer.s;
};

function loadSettings() {
  const raw = getPrefSync(PREF, null) || {};
  return {
    lists: Array.isArray(raw.lists) ? raw.lists.filter((x) => typeof x === 'string') : null, // null = all shortlists
    filters: sanitizeFilters(raw.filters || emptyFilters()),
    rf: sanitizeRecFilters(raw.rf),
    th: sanitizeThresholds(raw.th),
  };
}

// ---- Formatting -------------------------------------------------------------------------------

const plural = (n, w, ws = `${w}s`) => `${n} ${n === 1 ? w : ws}`;
const signed = (n, fmt = String) => (n > 0 ? `+${fmt(n)}` : n < 0 ? `−${fmt(-n)}` : fmt(0));
const fmtD = (v) => (Math.round(v * 10) / 10).toFixed(1);
const money = (v) => (v === null || v === undefined ? null : formatMoneyDisplay(v));
const surname = (row) => row.name.common || row.name.last || row.name.main;

/** A difference: green above zero, red below, neutral when equal; a dash when unavailable. */
function dCell(v, label, { fmt = String, invert = false } = {}) {
  if (v === null || v === undefined) return h('div', { class: 'tc num delta d-na dash', 'aria-label': `${label} unavailable` }, DASH);
  const good = invert ? v < 0 : v > 0;
  const tone = v === 0 ? 'none' : good ? 'good' : 'bad';
  return h('div', { class: `tc num delta d-${tone}`, 'aria-label': `${label} ${signed(v, fmt)}` }, signed(v, fmt));
}
const numCell = (v, cls = '') => h('div', { class: `tc num ${cls}${v === null || v === undefined ? ' dash' : ''}` }, v === null || v === undefined ? DASH : String(v));
const scoreSpan = (v, label) => (v === null || v === undefined
  ? h('span', { class: 'dash', 'aria-label': `${label} unavailable` }, DASH)
  : h('span', { class: `tval attr-val ${scoreBand(v) || 'none'}`, 'aria-label': `${label} ${fmtScore(v)}` }, fmtScore(v)));
const scoreCell = (v, label) => h('div', { class: 'tc num' }, scoreSpan(v, label));
const famCell = (v) => h('div', { class: 'tc num' }, v === null ? h('span', { class: 'dash', 'aria-label': 'Familiarity unavailable' }, DASH)
  : h('span', { class: `fam-chip rec-fam ${famBand(v)?.cls || ''}`, 'aria-label': `Familiarity ${v}` }, String(v)));
const moneyCell = (v, label) => h('div', { class: 'tc num ct-cell' }, v === null || v === undefined ? h('span', { class: 'ct-na', 'aria-label': `${label} unavailable` }, 'Unavailable') : money(v));
const col = (id, head, label, width, render, value, dir = 'desc', extra = {}) => ({ id, head, label, width, num: true, dir, render, value, ...extra });

// ---- View -------------------------------------------------------------------------------------

export async function RecruitmentView() {
  const model = getModel();
  if (!model) return { title: 'Recruitment', back: '#/', body: h('div', { class: 'empty' }, h('p', { class: 'empty-title' }, 'No snapshot yet')) };
  const [cat] = await Promise.all([loadRoleCatalogue(), loadNations()]);
  const S = session;
  const sc = scorerFor(model);
  let s = loadSettings();
  const save = (next) => { s = next; setPref(PREF, { lists: s.lists, filters: s.filters, rf: s.rf, th: s.th }); draw(); };

  // Lineups: the three default XIs, their holders resolved (latest snapshot, else last recorded).
  const lineups = listLineups();
  const savedRoles = getSlotRoles();
  const holderKeys = [...new Set(BENCHES.flatMap((b) => Object.values(lineups.find((l) => l.id === b.lineupId)?.slots || {}).filter(Boolean)))];
  const resolved = await resolvePlayers(holderKeys);
  const older = new Map(resolved.filter((r) => !r.current).map((r) => [r.player, r.gameDate]));
  const ctxRow = browserRowContext(model, older);
  const holderRows = new Map(resolved.map((r) => [r.key, { ...buildRow(r.player, ctxRow), historic: !r.current }]));
  const rowOfKey = (k) => holderRows.get(k) || null;

  // Shortlists and candidate rows (built once per render).
  const clubUid = model.club?.uid ?? null;
  const isMine = (p) => p.is_club_player === true || (clubUid != null && (p.club_uid === clubUid || p.loan_parent_club_uid === clubUid));
  const lists = [...model.visibleShortlists].sort((a, b) => a.name.localeCompare(b.name, 'en-GB', { sensitivity: 'base', numeric: true }));
  const rowByUid = new Map();
  const ctxCand = browserRowContext(model);
  const listRows = new Map(lists.map((l) => [l.id, model.resolve(l.playerUids).filter((p) => !isMine(p)).map((p) => {
    if (!rowByUid.has(p.uid)) rowByUid.set(p.uid, buildRow(p, ctxCand));
    return rowByUid.get(p.uid);
  }).filter((r) => r.key)]));
  const selectedLists = () => (s.lists === null ? lists : lists.filter((l) => s.lists.includes(l.id)));
  /** Selected shortlists, once each by persistent id. */
  function pool() {
    const seen = new Map();
    for (const l of selectedLists()) for (const r of listRows.get(l.id)) if (!seen.has(r.key)) seen.set(r.key, r);
    return [...seen.values()];
  }
  /** After shared filters and search (the population every tab starts from). */
  const candidates = () => {
    const q = S.search.trim();
    return pool().filter((r) => matchesFilters(r, s.filters) && (!q || matchesSearch(r, q)));
  };

  const contextFor = (slot, override) => slotContext({ slot, cat, savedRoles, override, lineups, rowOfKey, scorer: sc });
  const savedContexts = () => REC_SLOTS.map((slot) => contextFor(slot, undefined));
  const targetCtx = () => contextFor(S.slot, S.override[S.slot]);

  const body = h('div', { class: 'stack rec' });
  const exportBtn = h('button', { type: 'button', class: 'icon-btn header-action lx-btn', id: 'rec-export', 'aria-label': 'Copy for ChatGPT', title: 'Copy for ChatGPT', 'aria-haspopup': 'dialog', onclick: () => openExportChooser() }, icon('share', 'lx-icon'));
  const catOk = cat && !cat.error;

  // ---- Shared controls ----
  let searchTimer = 0;
  const filtersActive = () => activeFilterCount(s.filters) + recFilterCount(s.rf) + (s.lists === null ? 0 : 1);
  const resetFilters = () => { S.search = ''; save({ ...s, lists: null, filters: emptyFilters(), rf: emptyRecFilters() }); };

  function filterBar(count, { famMode = 'min' } = {}) {
    const shared = activeFilterCount(s.filters), rn = recFilterCount(s.rf), n = filtersActive();
    const search = h('input', { type: 'search', class: 'bsearch-input', id: 'rec-search', 'aria-label': 'Search players', value: S.search, autocomplete: 'off',
      oninput: (e) => { S.search = e.target.value; clearTimeout(searchTimer); searchTimer = setTimeout(() => draw({ keepFocus: true }), 180); } });
    const sel = selectedLists();
    const listText = s.lists === null ? 'All shortlists' : sel.length ? sel.map((l) => l.name).join(', ') : 'No shortlist';
    const quick = h('div', { class: 'devc-periods rec-quick', role: 'group', 'aria-label': 'Quick filters' },
      QUICK_FILTERS.map((q) => {
        const on = s.rf.quick.includes(q.id);
        return h('button', { type: 'button', class: `devc-period${on ? ' on' : ''}`, 'aria-pressed': String(on), dataset: { quick: q.id },
          onclick: () => save({ ...s, rf: { ...s.rf, quick: on ? s.rf.quick.filter((x) => x !== q.id) : [...s.rf.quick, q.id] } }) }, q.label);
      }));
    return h('div', { class: 'rec-filters' },
      h('div', { class: 'bsearch' }, icon('search', 'icon bsearch-icon'), search),
      h('div', { class: 'rec-filter-row' },
        h('button', { type: 'button', class: 'select rec-lists-btn', id: 'rec-lists', 'aria-haspopup': 'dialog', 'aria-label': `Shortlists: ${listText}`, onclick: openLists },
          h('span', { class: 'depth-squads-text' }, listText)),
        h('button', { type: 'button', class: 'tool-btn', id: 'rec-filter-btn', 'aria-haspopup': 'dialog', 'aria-label': shared ? `Filters, ${shared} active` : 'Filters', onclick: openFilters },
          icon('settings'), 'Filters', shared ? h('span', { class: 'count-badge' }, String(shared)) : null),
        h('button', { type: 'button', class: 'tool-btn', id: 'rec-rf-btn', 'aria-haspopup': 'dialog', 'aria-label': rn ? `Recruitment filters, ${rn} active` : 'Recruitment filters', onclick: () => openRecFilters(famMode) },
          icon('filter'), 'Recruit', rn ? h('span', { class: 'count-badge' }, String(rn)) : null)),
      quick,
      h('div', { class: 'rec-count-row' },
        h('p', { class: 'rec-count', id: 'rec-count' }, `${plural(count, 'candidate')} · ${plural(n, 'filter')} active`),
        n || S.search ? h('button', { type: 'button', class: 'chip-clear', id: 'rec-reset', onclick: resetFilters }, 'Reset filters') : null));
  }

  function openLists() {
    let draft = s.lists === null ? lists.map((l) => l.id) : [...s.lists];
    const content = h('div', {});
    const render = () => {
      const all = draft.length === lists.length;
      content.replaceChildren(
        h('div', { class: 'fnat-head' }, h('span', { class: 'fnat-count' }, `${draft.length} of ${lists.length}`),
          h('button', { type: 'button', class: 'chip-clear', id: 'rec-lists-all', onclick: () => { draft = all ? [] : lists.map((l) => l.id); render(); } }, all ? 'Deselect all' : 'Select all')),
        lists.length ? h('div', { class: 'fnat-list' }, lists.map((l) => h('label', { class: 'fnat-row', dataset: { list: l.id } },
          h('input', { type: 'checkbox', class: 'fnat-box', checked: draft.includes(l.id), onchange: (e) => { draft = e.target.checked ? [...draft, l.id] : draft.filter((k) => k !== l.id); render(); } }),
          h('span', { class: 'fnat-name' }, l.name), h('span', { class: 'fnat-n' }, String(listRows.get(l.id).length)))))
          : h('p', { class: 'muted' }, 'No shortlists in this snapshot'));
    };
    render();
    openSheet({ title: 'Shortlists', content, actions: [{ label: 'Apply', onClick: (close) => {
      save({ ...s, lists: draft.length === lists.length ? null : lists.map((l) => l.id).filter((id) => draft.includes(id)) }); close();
    } }] });
  }

  function openFilters() {
    const base = pool();
    const narrowed = (f, key, options) => {
      const fit = options(base.filter((r) => matchesFilters(r, { ...f, [key]: [] })));
      const have = new Set(fit.map((x) => x.name));
      const kept = options(base).filter((x) => f[key].includes(x.name) && !have.has(x.name));
      const byName = (a, b) => (a === NO_CLUB ? 1 : b === NO_CLUB ? -1 : a.localeCompare(b, 'en-GB', { sensitivity: 'base' }));
      return kept.length ? [...fit, ...kept].sort((x, y) => byName(x.name, y.name)) : fit;
    };
    openFilterSheet({
      filters: s.filters, tags: listTags(),
      nations: (f) => narrowed(f, 'nations', nationOptions), clubs: (f) => narrowed(f, 'clubs', clubOptions),
      count: (f) => base.filter((r) => matchesFilters(r, f)).length,
      onApply: (f) => save({ ...s, filters: sanitizeFilters(f) }),
    });
  }

  function openRecFilters(famMode) {
    const d = { ...s.rf, quick: [...s.rf.quick] };
    const parse = (raw, intOnly) => {
      const t = String(raw).trim().replace(',', '.').replace(/^\+/, '');
      if (t === '' || !Number.isFinite(Number(t))) return null;
      return intOnly ? Math.round(Number(t)) : Math.round(Number(t) * 100) / 100;
    };
    const numInput = (id, label, key, { intOnly = true, step = '1' } = {}) => h('div', { class: 'field devc-num' },
      h('label', { class: 'field-label', for: id }, label),
      h('input', { type: 'text', inputmode: intOnly ? 'numeric' : 'decimal', class: 'input', id, value: d[key] ?? '', step, autocomplete: 'off',
        oninput: (e) => { d[key] = parse(e.target.value, intOnly); } }));
    const fam = h('select', { class: 'select', id: 'rec-rf-minfam', onchange: (e) => { d.minFam = Number(e.target.value); } },
      Array.from({ length: 20 }, (_, i) => 20 - i).map((v) => h('option', { value: v, selected: v === d.minFam }, String(v))));
    const quick = h('div', { class: 'rec-quick-list' }, QUICK_FILTERS.map((q) => h('label', { class: 'ftoggle', dataset: { quick: q.id } },
      h('input', { type: 'checkbox', class: 'fnat-box', checked: d.quick.includes(q.id), onchange: (e) => { d.quick = e.target.checked ? [...d.quick, q.id] : d.quick.filter((x) => x !== q.id); } }),
      h('span', {}, q.label))));
    openSheet({
      title: 'Recruitment filters',
      content: [
        famMode === 'min' ? h('div', { class: 'field' }, h('label', { class: 'field-label', for: 'rec-rf-minfam' }, 'Minimum positional familiarity'), fam) : null,
        h('p', { class: 'fsec-title' }, 'Remaining potential (PA − CA)'), h('div', { class: 'devc-num-row' }, numInput('rec-rf-remmin', 'Minimum', 'remMin'), numInput('rec-rf-remmax', 'Maximum', 'remMax')),
        h('p', { class: 'fsec-title' }, 'Role scores'), h('div', { class: 'devc-num-row' }, numInput('rec-rf-minip', 'Minimum IP', 'minIp', { intOnly: false }), numInput('rec-rf-minoop', 'Minimum OOP', 'minOop', { intOnly: false })),
        h('p', { class: 'fsec-title' }, 'Improvement on the benchmark'), h('div', { class: 'devc-num-row' }, numInput('rec-rf-minipd', 'Minimum IP +', 'minIpDiff', { intOnly: false }), numInput('rec-rf-minoopd', 'Minimum OOP +', 'minOopDiff', { intOnly: false })),
        h('div', { class: 'devc-num-row' }, numInput('rec-rf-mincad', 'Minimum CA difference', 'minCaDiff'), numInput('rec-rf-minpad', 'Minimum PA difference', 'minPaDiff')),
        h('p', { class: 'fsec-title' }, 'Quick filters'), quick,
      ],
      actions: [
        { label: 'Clear', kind: 'secondary', onClick: (close) => { save({ ...s, rf: emptyRecFilters() }); close(); } },
        { label: 'Apply', onClick: (close) => { save({ ...s, rf: sanitizeRecFilters(d) }); close(); } },
      ],
    });
  }

  // ---- Slot, benchmark and role controls (Targets and Retraining) ----
  function slotControls(ctx) {
    const slotSel = h('select', { class: 'select', id: 'rec-slot', onchange: (e) => { S.slot = e.target.value; draw(); } },
      REC_SLOTS.map((x) => h('option', { value: x, selected: x === S.slot }, x === 'GK' ? x : `${x} · ${formatPositions([SLOT_BY_ID[x].fam])}`)));
    const benchSel = h('select', { class: 'select', id: 'rec-bench', onchange: (e) => { S.bench = e.target.value; draw(); } },
      BENCHES.map((b) => h('option', { value: b.id, selected: b.id === S.bench }, b.label)));
    const ov = S.override[S.slot] || {};
    const picker = (phase) => {
      const ph = PHASES.find((p) => p.id === phase);
      const list = catOk ? rolesFor(cat, ctx.fam, phase) : [];
      const role = phase === 'in_possession' ? ctx.roles.ip : ctx.roles.oop;
      if (!list.length) return h('div', { class: 'tac-col', 'data-phase': phase }, h('p', { class: 'tac-phase' }, ph.label), h('p', { class: 'role-none muted small' }, NO_ROLES_TEXT));
      const select = h('select', { class: 'role-pick-select', id: `rec-role-${phase}`, 'data-phase': phase, 'aria-label': `${ph.label} role`,
        onchange: (e) => {
          const o = { ...(S.override[S.slot] || {}), [phase]: e.target.value || null };
          const saved = contextFor(S.slot, undefined).roles[phase === 'in_possession' ? 'ip' : 'oop'];
          if ((saved?.id || null) === o[phase]) delete o[phase];
          if (Object.keys(o).length) S.override[S.slot] = o; else delete S.override[S.slot];
          S.sorts.targets = null; S.sorts.retraining = null;
          draw();
        } }, h('option', { value: '', selected: !role }, 'No role'), list.map((r) => h('option', { value: r.id, selected: role?.id === r.id }, r.name)));
      return h('div', { class: 'tac-col', 'data-phase': phase },
        h('p', { class: 'tac-phase' }, ph.label, phase in ov ? h('span', { class: 'rec-temp', title: 'Temporary role' }, ' · temporary') : null),
        h('div', { class: `role-pick${role ? '' : ' role-pick-none'}` }, h('span', { class: 'role-pick-name' }, role ? role.name : 'No role'), h('span', { class: 'role-pick-chev', 'aria-hidden': 'true' }), select));
    };
    return [
      h('div', { class: 'rec-slot-row' },
        h('div', { class: 'field' }, h('label', { class: 'field-label', for: 'rec-slot' }, 'Tactical slot'), slotSel),
        h('div', { class: 'field' }, h('label', { class: 'field-label', for: 'rec-bench' }, 'Benchmark'), benchSel)),
      h('div', { class: 'tac-cols rec-roles' }, picker('in_possession'), picker('out_of_possession')),
      h('button', { type: 'button', class: 'chip-clear rec-reset-roles', id: 'rec-reset-roles', disabled: !S.override[S.slot],
        onclick: () => { delete S.override[S.slot]; S.sorts.targets = null; S.sorts.retraining = null; draw(); } }, 'Reset to Lineup roles'),
    ];
  }

  /** The three holders, the benchmark highlighted; tapping a row makes it the benchmark. */
  function holdersTable(ctx) {
    const cell = (cls, kids) => h('span', { class: `rec-h-cell ${cls}` }, kids);
    return h('section', { class: 'rec-holders', 'aria-label': 'Current squad' },
      h('div', { class: 'rec-h-row rec-h-head', 'aria-hidden': 'true' }, ['Lineup', 'Name', 'Age', 'CA', 'PA', 'IP', 'OOP'].map((t, i) => cell(i < 2 ? 'txt' : 'num', t))),
      BENCHES.map((b) => {
        const hd = ctx.holder(b.id);
        const row = hd?.row || null;
        return h('button', { type: 'button', class: `rec-h-row${b.id === S.bench ? ' on' : ''}`, dataset: { bench: b.id }, 'aria-pressed': String(b.id === S.bench),
          'aria-label': `${b.label}: ${row ? row.name.main : hd ? 'unknown player' : 'vacant'}${b.id === S.bench ? ' (benchmark)' : ''}`,
          onclick: () => { S.bench = b.id; draw(); } },
        cell('txt', h('span', { class: `xi t${b.tier}` }, b.short)),
        cell('txt rec-h-name', row ? row.name.main : hd ? 'Unknown player' : 'Vacant'),
        cell('num', row?.age ?? DASH), cell('num', row?.ca ?? DASH), cell('num pa', row?.pa ?? DASH),
        cell('num', scoreSpan(hd?.ip ?? null, 'IP')), cell('num', scoreSpan(hd?.oop ?? null, 'OOP')));
      }));
  }

  // ---- Candidate tables ----
  /** The engine's default order, on table rows (row + ev). */
  const rowDefaults = (ctx, vacant) => defaultKeys(ctx, vacant).map((k) => ({ value: (r) => k.value(r.ev), dir: k.dir }));
  const BASE_VALUE = { name: (r) => r.sortName, age: (r) => r.age, ca: (r) => r.ca, pa: (r) => r.pa, pos: (r) => (r.positions.sortKey >= 999 ? null : r.positions.sortKey) };
  const actionCol = (ctxOf, opts = {}) => ({ id: 'act', head: '', label: 'Compare / details', width: 4.4, static: true,
    render: (r) => {
      const ctx = ctxOf(r);
      const ok = canCompare(r.ev, ctx);
      return h('div', { class: 'tc rec-act' },
        h('button', { type: 'button', class: 'rec-act-btn rec-cmp', disabled: !ok, 'aria-label': `Compare ${r.name.main} with the benchmark`, title: 'Compare', onclick: (e) => { e.stopPropagation(); compareWith(r.ev, ctx); } }, icon('compare')),
        h('button', { type: 'button', class: 'rec-act-btn rec-more', 'aria-label': `${r.name.main}: details`, title: 'Details', onclick: (e) => { e.stopPropagation(); openCandidate(r.ev, ctx, opts); } }, icon('chevron')));
    } });
  const famCol = (label = 'Familiarity') => col('fam', 'Fam', label, 2.6, (r) => famCell(r.ev.fam), (r) => r.ev.fam);
  const ipCol = col('ip', 'IP', 'In Possession score', 3, (r) => scoreCell(r.ev.ip, 'IP'), (r) => r.ev.ip);
  const oopCol = col('oop', 'OOP', 'Out of Possession score', 3, (r) => scoreCell(r.ev.oop, 'OOP'), (r) => r.ev.oop);
  const ipDCol = col('ipD', 'ΔIP', 'IP difference', 3, (r) => dCell(r.ev.d.ip, 'IP difference', { fmt: fmtD }), (r) => r.ev.d.ip);
  const oopDCol = col('oopD', 'ΔOOP', 'OOP difference', 3.2, (r) => dCell(r.ev.d.oop, 'OOP difference', { fmt: fmtD }), (r) => r.ev.d.oop);
  const caDCol = col('caD', 'ΔCA', 'CA difference', 2.8, (r) => dCell(r.ev.d.ca, 'CA difference'), (r) => r.ev.d.ca);
  const paDCol = col('paD', 'ΔPA', 'PA difference', 2.8, (r) => dCell(r.ev.d.pa, 'PA difference'), (r) => r.ev.d.pa);
  const remCol = col('rem', 'Rem.', 'Remaining potential (PA − CA)', 2.8, (r) => numCell(remainingOf(r), 'muted-num'), (r) => remainingOf(r));
  const valueCol = col('value', 'Value', 'Transfer value (indicative)', 7.4, (r) => moneyCell(valueOf(r), 'Transfer value'), (r) => valueOf(r), 'asc');
  const salaryCol = col('salary', 'Salary/m', 'Monthly salary', 7, (r) => moneyCell(salaryOf(r), 'Monthly salary'), (r) => salaryOf(r), 'asc');
  const salDCol = col('salD', 'ΔSalary', 'Monthly salary difference', 7.6, (r) => dCell(r.ev.d.salary, 'Salary difference', { fmt: formatMoneyDisplay, invert: true }), (r) => r.ev.d.salary, 'asc');
  const expiryCol = col('expiry', 'Expiry', 'Contract expiry', 5.4, (r) => { const e = contractEndOf(r); return h('div', { class: 'tc num ct-cell ct-date' }, e ? formatGameDate(e) : h('span', { class: 'ct-na' }, 'Unavailable')); }, (r) => contractEndOf(r), 'asc');
  const clauseCol = col('clause', 'Release', 'Release clauses', 8.6, (r) => clauseCell(r), (r) => { const c = knownClauses(r); return c.length ? c[0].clause.value : null; }, 'asc');
  const versCol = col('vers', 'Vers.', 'Versatility', 2.6, (r) => numCell(versatilityOf(r), 'muted-num'), (r) => versatilityOf(r));

  function clauseCell(r) {
    const c = knownClauses(r);
    if (!c.length) return h('div', { class: 'tc num ct-cell dash', 'aria-label': 'No release clause recorded' }, DASH);
    const first = c[0];
    const tag = { standard: '', foreign: ' For.', champions: ' UCL', relegation: ' Rel.' }[first.type.id] || '';
    return h('div', { class: 'tc num ct-cell rec-clause', title: c.map((x) => `${x.type.label} ${formatMoneyDisplay(x.clause.value)}`).join(' · ') },
      formatMoneyDisplay(first.clause.value), tag ? h('span', { class: 'rec-clause-t' }, tag) : null, c.length > 1 ? h('span', { class: 'rec-clause-t' }, ` +${c.length - 1}`) : null);
  }

  function tableFor(key, items, cols, defaults, { defaultKeyId = null } = {}) {
    const sort = S.sorts[key];
    const colOf = (id) => cols.find((c) => typeof c === 'object' && c.id === id);
    const valueFn = (id) => colOf(id)?.value || BASE_VALUE[id];
    let keys = defaults;
    if (sort && valueFn(sort.key)) keys = [{ value: valueFn(sort.key), dir: sort.dir }, ...defaults];
    else if (sort) S.sorts[key] = null;
    const sorted = sortChain(items, keys, (r) => r.sortName);
    const limit = S.limit[key] || PAGE;
    const shown = sorted.slice(0, limit);
    const shownSort = S.sorts[key] || (defaultKeyId ? { key: defaultKeyId, dir: colOf(defaultKeyId)?.dir || 'desc' } : { key: null, dir: 'desc' });
    const t = PlayerTable({
      rows: shown, columns: cols, sort: shownSort, from: HERE,
      onSort: (id) => {
        const c = colOf(id);
        if (c?.static) return;
        const cur = S.sorts[key] || shownSort;
        S.sorts[key] = cur.key === id ? { key: id, dir: cur.dir === 'asc' ? 'desc' : 'asc' } : { key: id, dir: c?.dir || (id === 'name' ? 'asc' : 'desc') };
        draw();
      },
      scrollX: S.scrollX[key] || 0, onScrollX: (x) => { S.scrollX[key] = x; },
    });
    requestAnimationFrame(() => t.restoreScrollX(S.scrollX[key] || 0));
    return {
      sorted,
      el: h('div', { class: 'rec-table' }, h('div', { class: 'btable' }, t),
        sorted.length > limit ? h('button', { type: 'button', class: 'btn btn-secondary rec-more-rows', id: 'rec-more-rows', onclick: () => { S.limit[key] = limit + PAGE; draw(); } },
          `Show more (${sorted.length - limit} more)`) : null),
    };
  }
  const emptyBox = (title) => h('div', { class: 'empty' }, h('p', { class: 'empty-title' }, title), h('p', { class: 'muted' }, 'No candidates match the current filters.'));

  // ---- Overview ----
  function overviewTab() {
    const cands = candidates();
    const sum = overviewSummary({ contexts: savedContexts(), cands, benchId: S.ovBench, scorer: sc, rf: s.rf, th: s.th });
    const bySlot = Object.fromEntries(sum.map((x) => [x.slot, x]));
    last.overview = sum;
    const seg = h('div', { class: 'seg seg-fill rec-ov-bench', role: 'radiogroup', 'aria-label': 'Lineup' }, BENCHES.map((b) => h('button', {
      type: 'button', role: 'radio', class: `seg-btn${S.ovBench === b.id ? ' on' : ''}`, 'aria-checked': String(S.ovBench === b.id), dataset: { bench: b.id },
      onclick: () => { S.ovBench = b.id; draw(); } }, b.label)));
    const openSlot = (slot) => { S.tab = 'targets'; S.slot = slot; S.bench = S.ovBench; delete S.override[slot]; S.sorts.targets = null; S.limit.targets = PAGE; draw(); window.scrollTo(0, 0); };
    const tile = (slot) => {
      const x = bySlot[slot];
      const hd = x.holder, row = hd?.row || null;
      const count = x.vacant ? plural(x.eligible, 'eligible', 'eligible')
        : x.upgrades === null ? `${DASH} upgrades` : plural(x.upgrades, 'upgrade');
      return h('button', { type: 'button', class: `pslot ${x.vacant ? 'empty-slot' : 'filled'} rec-tile${row?.historic ? ' historic' : ''}`, dataset: { slot },
        'aria-label': `${slot}: ${row ? row.name.main : x.vacant ? 'vacant' : 'unknown player'}, ${x.upgrades === null && !x.vacant ? 'upgrades unavailable' : count}`, onclick: () => openSlot(slot) },
      h('span', { class: 'pslot-pos' }, slot),
      h('span', { class: 'pslot-name' }, row ? surname(row) : x.vacant ? 'Vacant' : 'Unknown player'),
      x.vacant ? null : h('span', { class: 'rec-tile-scores' }, h('span', {}, 'IP ', h('b', {}, fmtScore(hd.ip))), h('span', { class: 'rec-tile-sep', 'aria-hidden': 'true' }, '|'), h('span', {}, 'OOP ', h('b', {}, fmtScore(hd.oop)))),
      h('span', { class: `rec-tile-count${x.vacant ? ' vac' : x.upgrades ? ' up' : ''}`, dataset: { count: x.vacant ? x.eligible : x.upgrades ?? '' } }, count));
    };
    const pitch = h('div', { class: 'pitch-field rec-pitch', role: 'group', 'aria-label': `${BENCH_BY_ID[S.ovBench].label} pitch` },
      h('div', { class: 'pitch-lines', 'aria-hidden': 'true' }, h('span', { class: 'pl-half' }), h('span', { class: 'pl-circle' }), h('span', { class: 'pl-box top' }), h('span', { class: 'pl-box bottom' })),
      PITCH_ROWS.map((r) => h('div', { class: `pitch-line n${r.length}` }, r.map(tile))));

    const rows = sum.map((x) => ({ pid: null, sortName: x.slot, x }));
    const order = Object.fromEntries(REC_SLOTS.map((id, i) => [id, i]));
    const cols = [
      { id: 'slot', head: 'Slot', label: 'Tactical slot', width: 3, dir: 'asc', render: (r) => h('div', { class: 'tc' }, h('button', { type: 'button', class: 'rec-slot-link', dataset: { slot: r.x.slot }, onclick: () => openSlot(r.x.slot) }, r.x.slot)), value: (r) => order[r.x.slot] },
      { id: 'player', head: 'Player', label: 'Current player', width: 7.4, dir: 'asc', render: (r) => {
        const row = r.x.holder?.row;
        return h('div', { class: 'tc text clip rec-ov-player' }, row ? (row.pid ? h('a', { class: 'pname-link', href: linkWithFrom(`/player/${encodeURIComponent(row.pid)}`, HERE) }, row.name.main) : row.name.main) : h('span', { class: 'muted' }, r.x.vacant ? 'Vacant' : 'Unknown'));
      }, value: (r) => r.x.holder?.row?.sortName ?? null },
      col('hAge', 'Age', 'Age', 2.4, (r) => numCell(r.x.holder?.row?.age ?? null), (r) => r.x.holder?.row?.age ?? null, 'asc'),
      col('hCa', 'CA', 'CA', 2.4, (r) => numCell(r.x.holder?.row?.ca ?? null), (r) => r.x.holder?.row?.ca ?? null),
      col('hPa', 'PA', 'PA', 2.4, (r) => numCell(r.x.holder?.row?.pa ?? null, 'pa'), (r) => r.x.holder?.row?.pa ?? null),
      col('hIp', 'IP', 'In Possession score', 3, (r) => scoreCell(r.x.holder?.ip ?? null, 'IP'), (r) => r.x.holder?.ip ?? null),
      col('hOop', 'OOP', 'Out of Possession score', 3, (r) => scoreCell(r.x.holder?.oop ?? null, 'OOP'), (r) => r.x.holder?.oop ?? null),
      col('elig', 'Elig.', 'Eligible candidates', 2.8, (r) => numCell(r.x.eligible), (r) => r.x.eligible),
      col('upg', 'Upg.', 'Both-phase upgrades', 2.8, (r) => numCell(r.x.vacant ? null : r.x.upgrades, r.x.upgrades ? 'd-good' : ''), (r) => (r.x.vacant ? null : r.x.upgrades)),
      col('hpa', '↑PA', 'Higher PA candidates', 2.8, (r) => numCell(r.x.higherPa), (r) => r.x.higherPa),
    ];
    const sort = S.sorts.overview;
    const c = cols.find((x) => x.id === sort.key) || cols[0];
    const sorted = sortChain(rows, [{ value: c.value, dir: sort.dir }, { value: (r) => order[r.x.slot], dir: 'asc' }], (r) => r.x.slot);
    const t = PlayerTable({ rows: sorted, columns: cols, sort, from: HERE,
      onSort: (id) => { const cc = cols.find((x) => x.id === id); S.sorts.overview = sort.key === id ? { key: id, dir: sort.dir === 'asc' ? 'desc' : 'asc' } : { key: id, dir: cc.dir }; draw(); },
      scrollX: S.scrollX.overview || 0, onScrollX: (x) => { S.scrollX.overview = x; } });
    requestAnimationFrame(() => t.restoreScrollX(S.scrollX.overview || 0));
    t.classList.add('rec-summary');
    return [seg, pitch, filterBar(cands.length), h('div', { class: 'btable' }, t)];
  }

  // ---- Targets ----
  function targetsItems(ctx) {
    const vacant = !ctx.holder(S.bench);
    const items = candidates().map((r) => evaluate(r, ctx, S.bench, sc)).filter((ev) => passesRec(ev, s.rf, { th: s.th })).map((ev) => ({ ...ev.row, ev }));
    return { items, vacant };
  }
  function targetsCols(ctx) {
    const act = actionCol(() => ctx);
    if (S.mode === 'ability') return ['name', act, 'age', famCol(), 'ca', caDCol, 'pa', paDCol, remCol, valueCol];
    if (S.mode === 'financial') return ['name', act, 'age', 'ca', 'pa', valueCol, salaryCol, salDCol, expiryCol, clauseCol];
    return ['name', act, 'age', famCol(), ipCol, ipDCol, oopCol, oopDCol, valueCol];
  }
  const defaultIdOf = (ctx, vacant) => (S.mode !== 'roles' ? null : ctx.roles.ip ? (vacant ? 'ip' : 'ipD') : ctx.roles.oop ? (vacant ? 'oop' : 'oopD') : null);
  function targetsTab() {
    const ctx = targetCtx();
    const { items, vacant } = targetsItems(ctx);
    const cols = targetsCols(ctx);
    const modeSeg = h('div', { class: 'seg seg-fill rec-mode', role: 'radiogroup', 'aria-label': 'Display mode' }, MODES.map((m) => h('button', {
      type: 'button', role: 'radio', class: `seg-btn${S.mode === m.id ? ' on' : ''}`, 'aria-checked': String(S.mode === m.id), dataset: { mode: m.id },
      onclick: () => { S.mode = m.id; draw(); } }, m.label)));
    const tbl = items.length ? tableFor('targets', items, cols, rowDefaults(ctx, vacant), { defaultKeyId: defaultIdOf(ctx, vacant) }) : null;
    last.targets = { ctx, items: tbl ? tbl.sorted.map((r) => r.ev) : [] };
    return [...slotControls(ctx), filterBar(items.length), holdersTable(ctx), modeSeg, tbl ? tbl.el : emptyBox('No candidates')];
  }

  // ---- Opportunities ----
  function opportunitiesTab() {
    const cands = candidates();
    const all = opportunities({ contexts: savedContexts(), cands, scorer: sc, rf: s.rf, th: s.th });
    const count = Object.fromEntries(OPP_CATEGORIES.map((c) => [c.id, all.filter((o) => o.cats.includes(c.id)).length]));
    const on = new Set(S.oppCats);
    const shown = on.size ? all.filter((o) => o.cats.some((c) => on.has(c))) : all;
    const chips = h('div', { class: 'devc-periods rec-opp-cats', role: 'group', 'aria-label': 'Opportunity categories' },
      h('button', { type: 'button', class: `devc-period${on.size ? '' : ' on'}`, 'aria-pressed': String(!on.size), dataset: { cat: 'all' }, onclick: () => { S.oppCats = []; draw(); } }, `All (${all.length})`),
      OPP_CATEGORIES.map((c) => h('button', { type: 'button', class: `devc-period${on.has(c.id) ? ' on' : ''}`, 'aria-pressed': String(on.has(c.id)), dataset: { cat: c.id },
        onclick: () => { S.oppCats = on.has(c.id) ? S.oppCats.filter((x) => x !== c.id) : [...S.oppCats, c.id]; S.limit.opportunities = PAGE; draw(); } }, `${c.short} (${count[c.id]})`)));
    const players = new Set(shown.map((o) => o.ev.row.key)).size;
    const ctxBySlot = Object.fromEntries(savedContexts().map((c) => [c.slot, c]));
    const items = shown.map((o) => ({ ...o.ev.row, ev: o.ev, cats: o.cats }));
    const order = Object.fromEntries(REC_SLOTS.map((id, i) => [id, i]));
    const cols = ['name', actionCol((r) => ctxBySlot[r.ev.slot]),
      { id: 'slot', head: 'Slot', label: 'Suggested tactical slot', width: 3, dir: 'asc', num: true, render: (r) => h('div', { class: 'tc rec-opp-slot' }, r.ev.slot), value: (r) => order[r.ev.slot] },
      { id: 'bench', head: 'vs', label: 'Benchmark', width: 3.4, dir: 'asc', num: true, render: (r) => h('div', { class: 'tc' }, h('span', { class: `xi t${BENCH_BY_ID[r.ev.bench].tier}` }, BENCH_BY_ID[r.ev.bench].short)), value: (r) => BENCH_BY_ID[r.ev.bench].tier },
      'age', 'ca', 'pa', ipDCol, oopDCol, valueCol,
      { id: 'cats', head: 'Category', label: 'Opportunity category', width: 9, dir: 'desc', render: (r) => h('div', { class: 'tc rec-badges' }, r.cats.map((c) => h('span', { class: `rec-badge c-${c}`, dataset: { cat: c } }, OPP_BY_ID[c].short))), value: (r) => r.cats.length }];
    const defaults = [{ value: (r) => order[r.ev.slot], dir: 'asc' }, { value: (r) => r.ev.d.ip, dir: 'desc' }, { value: (r) => r.ev.d.oop, dir: 'desc' }, { value: (r) => valueOf(r), dir: 'asc' }];
    const tbl = items.length ? tableFor('opportunities', items, cols, defaults, { defaultKeyId: 'slot' }) : null;
    return [filterBar(cands.length),
      h('div', { class: 'rec-opp-top' }, chips,
        h('button', { type: 'button', class: 'tool-btn rec-th-btn', id: 'rec-thresholds', 'aria-haspopup': 'dialog', onclick: openThresholds }, icon('settings'), 'Thresholds')),
      h('p', { class: 'rec-count', id: 'rec-opp-summary', dataset: { players, opps: shown.length } }, `${plural(players, 'unique player')} · ${plural(shown.length, 'positional opportunity', 'positional opportunities')}`),
      tbl ? tbl.el : emptyBox('No opportunities')];
  }

  function openThresholds() {
    const d = { ...s.th };
    const intInput = (id, label, key) => h('div', { class: 'field devc-num' }, h('label', { class: 'field-label', for: id }, label),
      h('input', { type: 'text', inputmode: 'numeric', class: 'input', id, value: d[key], oninput: (e) => { const n = Number(e.target.value.trim()); d[key] = e.target.value.trim() === '' || !Number.isFinite(n) ? null : Math.round(n); } }));
    const maxInput = h('input', { type: 'text', inputmode: 'decimal', class: 'input', id: 'rec-th-max', value: formatMoneyInput(d.affordableMax), oninput: (e) => { d.affordableMax = parseMoney(e.target.value); } });
    openSheet({
      title: 'Opportunity thresholds',
      content: [
        h('p', { class: 'fsec-title' }, 'Future XI upgrades'), h('div', { class: 'devc-num-row' }, intInput('rec-th-fage', 'Maximum age', 'futureMaxAge')),
        h('p', { class: 'fsec-title' }, 'High-potential prospects'),
        h('div', { class: 'devc-num-row' }, intInput('rec-th-page', 'Maximum age', 'prospectMaxAge'), intInput('rec-th-ppa', 'Minimum PA', 'prospectMinPa')),
        h('div', { class: 'devc-num-row' }, intInput('rec-th-prem', 'Minimum remaining potential', 'prospectMinRem')),
        h('p', { class: 'fsec-title' }, 'Contract opportunities'), h('div', { class: 'devc-num-row' }, intInput('rec-th-months', 'Expires within (months)', 'contractMonths')),
        h('p', { class: 'fsec-title' }, 'Affordable upgrades'), h('div', { class: 'field devc-num' }, h('label', { class: 'field-label', for: 'rec-th-max' }, 'Maximum transfer value (£)'), maxInput),
      ],
      actions: [
        { label: 'Defaults', kind: 'secondary', onClick: (close) => { save({ ...s, th: { ...DEFAULT_THRESHOLDS } }); close(); } },
        { label: 'Apply', onClick: (close) => { save({ ...s, th: sanitizeThresholds(d) }); close(); } },
      ],
    });
  }

  // ---- Retraining ----
  function retrainingTab() {
    const ctx = targetCtx();
    const vacant = !ctx.holder(S.bench);
    const evs = retraining({ ctx, benchId: S.bench, cands: candidates(), scorer: sc, rf: s.rf, th: s.th, maxFam: S.maxFam, minVers: S.minVers, crossGk: S.crossGk });
    const items = evs.map((ev) => ({ ...ev.row, ev }));
    const cols = ['name', actionCol(() => ctx, { retraining: true }), 'age', 'pos', famCol(`Familiarity at ${formatPositions([ctx.fam])}`), versCol, 'ca', 'pa', ipCol, ipDCol, oopCol, oopDCol, valueCol];
    const maxSel = h('select', { class: 'select', id: 'rec-max-fam', onchange: (e) => { S.maxFam = Number(e.target.value); draw(); } },
      Array.from({ length: 20 }, (_, i) => 20 - i).map((v) => h('option', { value: v, selected: v === S.maxFam }, String(v))));
    const versSel = h('select', { class: 'select', id: 'rec-min-vers', onchange: (e) => { S.minVers = e.target.value === '' ? null : Number(e.target.value); draw(); } },
      h('option', { value: '', selected: S.minVers === null }, 'No minimum'), Array.from({ length: 20 }, (_, i) => i + 1).map((v) => h('option', { value: v, selected: v === S.minVers }, String(v))));
    const tbl = items.length ? tableFor('retraining', items, cols, rowDefaults(ctx, vacant), { defaultKeyId: ctx.roles.ip ? (vacant ? 'ip' : 'ipD') : ctx.roles.oop ? (vacant ? 'oop' : 'oopD') : 'ca' }) : null;
    return [...slotControls(ctx),
      h('div', { class: 'rec-slot-row' },
        h('div', { class: 'field' }, h('label', { class: 'field-label', for: 'rec-max-fam' }, 'Maximum familiarity'), maxSel),
        h('div', { class: 'field' }, h('label', { class: 'field-label', for: 'rec-min-vers' }, 'Minimum Versatility'), versSel)),
      h('label', { class: 'ftoggle rec-cross' }, h('input', { type: 'checkbox', class: 'fnat-box', id: 'rec-cross-gk', checked: S.crossGk, onchange: (e) => { S.crossGk = e.target.checked; draw(); } }),
        h('span', {}, 'Include goalkeeper ↔ outfield')),
      filterBar(items.length, { famMode: 'max' }),
      holdersTable(ctx),
      tbl ? tbl.el : emptyBox('No candidates')];
  }

  // ---- Direct comparison ----
  function canCompare(ev, ctx) {
    const hd = ctx.holder(ev.bench);
    return !!(hd?.row?.pid && ev.row.pid && hd.row.pid !== ev.row.pid);
  }
  async function compareWith(ev, ctx) {
    if (!canCompare(ev, ctx)) return;
    const byPos = { ...(getCompare()?.roleByPos || {}) };
    const roles = {};
    if (ctx.roles.ip) roles.in_possession = ctx.roles.ip.id;
    if (ctx.roles.oop) roles.out_of_possession = ctx.roles.oop.id;
    byPos[ctx.fam] = roles;
    await setCompareView({ left: ctx.holder(ev.bench).row.pid, right: ev.row.pid, mode: 'role', rolePos: ctx.fam, roleByPos: byPos });
    location.hash = linkWithFrom('/compare', HERE);
  }

  // ---- Expandable candidate summary ----
  function openCandidate(ev, ctx, { retraining: retr = false } = {}) {
    const r = ev.row, p = r.p;
    const evs = BENCHES.map((b) => evaluate(r, ctx, b.id, sc));
    const traits = describeTraits(p).known;
    const ask = askingPrice(p);
    const clauses = releaseClauses(p, managerClub(model), false);
    const dl = (pairs) => h('dl', { class: 'rec-dl' }, pairs.filter(Boolean).flatMap(([k, v]) => [h('dt', {}, k), h('dd', {}, v)]));
    const na = h('span', { class: 'ct-na' }, 'Unavailable');
    const pos = r.positions;
    const hidden = h('div', { class: 'rec-hidden' }, KEY_PERSONALITY.map(([block, key]) => {
      const v = intOrNull(p[block]?.[key]);
      const band = attrBand(v, attributeDirection(key));
      return h('div', { class: 'rec-hidden-item', dataset: { key } }, h('span', { class: 'rec-hidden-k' }, LABEL_OF[key] || key),
        v === null ? h('span', { class: 'dash' }, DASH) : h('span', { class: `tval attr-val ${band || 'none'}` }, String(v)));
    }));
    const cmpTable = h('div', { class: 'rec-mini' },
      h('div', { class: 'rec-mini-row rec-mini-head' }, ['Lineup', 'ΔCA', 'ΔPA', 'ΔIP', 'ΔOOP'].map((t) => h('span', {}, t))),
      evs.map((e) => {
        const b = BENCH_BY_ID[e.bench];
        const cell = (v, fmt) => (e.vacant ? h('span', { class: 'muted' }, DASH) : dCell(v, '', { fmt }));
        return h('div', { class: `rec-mini-row${e.bench === ev.bench ? ' on' : ''}`, dataset: { bench: e.bench } },
          h('span', { class: `xi t${b.tier}` }, e.vacant ? `${b.short} · vacant` : b.label), cell(e.d.ca), cell(e.d.pa), cell(e.d.ip, fmtD), cell(e.d.oop, fmtD));
      }));
    const hd = ctx.holder(ev.bench);
    const L = hd?.row ? { player: hd.row.p, name: hd.row.name.main } : null;
    const Rr = { player: p, name: r.name.main };
    const keyCmp = (role, label) => {
      if (!role) return h('p', { class: 'muted small' }, `${label}: no role`);
      const acc = { net: 0 };
      const d = h('details', { class: 'group cmp-group rec-keys', dataset: { phase: label } },
        h('summary', {}, h('span', {}, `${label} · ${role.name}`)),
        L ? h('p', { class: 'rec-keys-who' }, h('span', {}, L.name), h('span', {}, Rr.name)) : null,
        h('ul', { class: 'cmp-list' }, keyAttrs(role).map((a) => compareRow({ key: a.key, label: a.label }, a.block, L, Rr, acc))),
        L ? compareSummaryRow(acc, `${label}: ${role.name}`, L, Rr) : null);
      return d;
    };
    const finance = dl([
      ['Transfer value', valueOf(r) === null ? na : h('span', {}, money(valueOf(r)), h('span', { class: 'rec-note' }, ' indicative'))],
      ask.source === 'verified' ? ['Asking price', money(ask.amount)] : null,
      ['Monthly salary', salaryOf(r) === null ? na : h('span', {}, money(salaryOf(r)), h('span', { class: 'rec-note' }, ' current contract'))],
      ['Contract expiry', contractEndOf(r) ? formatGameDate(contractEndOf(r)) : na],
      ['Release clauses', clauses.length ? h('ul', { class: 'rec-clauses' }, clauses.map((c) => h('li', {},
        h('b', {}, c.fee ? c.fee.display : 'Fee unavailable'), ` · ${c.type} · ${c.condition}`,
        c.activation_status ? ` · ${c.activation_status === 'unknown' ? 'status unknown' : c.activation_status}` : '',
        c.applies_to_manager_club === false ? ' · not applicable to your club' : ''))) : 'None recorded'],
    ]);
    const content = h('div', { class: 'rec-cand' },
      h('p', { class: 'rec-cand-sub' }, [r.club || 'No club', r.age !== null ? `Age ${r.age}` : null, r.foot ? `${r.foot} foot` : null].filter(Boolean).join(' · ')),
      dl([
        ['Positions', [pos.natural || DASH, pos.accomplished ? h('span', { class: 'rec-note' }, ` · ${pos.accomplished}`) : null]],
        [`Familiarity at ${formatPositions([ctx.fam])}`, ev.fam === null ? na : h('span', { class: `fam-chip rec-fam ${famBand(ev.fam)?.cls || ''}` }, String(ev.fam))],
        ['CA / PA', `${r.ca ?? DASH} / ${r.pa ?? DASH}`],
        ['Remaining potential', remainingOf(r) === null ? na : String(remainingOf(r))],
        [`IP · ${ctx.roles.ip?.name || 'no role'}`, scoreSpan(ev.ip, 'IP')],
        [`OOP · ${ctx.roles.oop?.name || 'no role'}`, scoreSpan(ev.oop, 'OOP')],
        ['Traits', traits.length ? traits.join(', ') : 'None recorded'],
      ]),
      h('h3', { class: 'rec-h3' }, `Against the ${ctx.slot} holders`), cmpTable,
      h('h3', { class: 'rec-h3' }, 'Contract & transfer'), finance,
      h('h3', { class: 'rec-h3' }, 'Hidden & personality'), hidden,
      h('h3', { class: 'rec-h3' }, `Key attributes${L ? ` vs ${L.name}` : ''}`),
      keyCmp(ctx.roles.ip, 'In Possession'), keyCmp(ctx.roles.oop, 'Out of Possession'),
      h('details', { class: 'group cmp-group rec-fampitch' }, h('summary', {}, h('span', {}, 'Position familiarity')), FamiliarityPitch(p)));
    openSheet({
      title: r.name.main, titleClass: 'sheet-title-sm', content: [content],
      actions: [
        { label: 'Compare', disabled: !canCompare(ev, ctx), onClick: (close) => { close(); compareWith(ev, ctx); } },
        { label: 'Copy for ChatGPT', kind: 'secondary', onClick: () => exportAssessment(ev, ctx, retr) },
        ...(r.pid ? [{ label: 'View profile', kind: 'secondary', onClick: (close) => { close(); location.hash = linkWithFrom(`/player/${encodeURIComponent(r.pid)}`, HERE); } }] : []),
        { label: 'Close', kind: 'text', onClick: (close) => close() },
      ],
    }).el?.classList.add('rec-cand-sheet');
  }

  // ---- Exports ----
  let last = { overview: null, targets: null };
  const exportBase = () => {
    const tags = (id) => tagById(id)?.name || 'Deleted tag';
    const sel = selectedLists();
    return {
      club: model.club?.name, gameDate: model.gameDate,
      lists: s.lists === null ? `All imported shortlists (${lists.map((l) => l.name).join(', ') || 'none'})` : `Selected shortlists: ${sel.map((l) => l.name).join(', ') || 'none'}`,
      minFam: s.rf.minFam,
      filters: [
        ...filterChips(s.filters, tags).map((c) => c.text),
        s.rf.remMin !== null || s.rf.remMax !== null ? `Remaining potential ${s.rf.remMin ?? '…'} to ${s.rf.remMax ?? '…'}` : null,
        s.rf.minIp !== null ? `Minimum IP ${s.rf.minIp}` : null, s.rf.minOop !== null ? `Minimum OOP ${s.rf.minOop}` : null,
        s.rf.minIpDiff !== null ? `Minimum IP improvement ${s.rf.minIpDiff}` : null, s.rf.minOopDiff !== null ? `Minimum OOP improvement ${s.rf.minOopDiff}` : null,
        s.rf.minCaDiff !== null ? `Minimum CA difference ${s.rf.minCaDiff}` : null, s.rf.minPaDiff !== null ? `Minimum PA difference ${s.rf.minPaDiff}` : null,
        ...s.rf.quick.map((q) => QUICK_FILTERS.find((x) => x.id === q).label),
      ].filter(Boolean),
    };
  };
  function exportOverview() {
    const rows = overviewSummary({ contexts: savedContexts(), cands: candidates(), benchId: S.ovBench, scorer: sc, rf: s.rf, th: s.th });
    const data = { ...exportBase(), bench: S.ovBench, rows };
    openTextExportSheet({ count: `Recruitment Overview · 11 slots · ${BENCH_BY_ID[S.ovBench].label}`, countData: '11', build: (q) => buildOverviewPrompt(data, q).text, fileName: `SquadLab-Recruitment-Overview-${model.gameDate}.txt` });
  }
  function exportTargets(limit) {
    const ctx = targetCtx();
    const { items, vacant } = targetsItems(ctx);
    const cols = targetsCols(ctx);
    const sort = S.sorts.targets;
    const c = sort && cols.find((x) => typeof x === 'object' && x.id === sort.key);
    const vf = c?.value || (sort ? BASE_VALUE[sort.key] : null);
    const sorted = sortChain(items, vf ? [{ value: vf, dir: sort.dir }, ...rowDefaults(ctx, vacant)] : rowDefaults(ctx, vacant), (r) => r.sortName).map((r) => r.ev);
    const ov = S.override[S.slot] || {};
    const sortText = sort ? `${(c?.label) || sort.key}, ${sort.dir === 'asc' ? 'ascending' : 'descending'}, then the default order` : `${ctx.roles.ip ? 'IP difference ↓, ' : ''}${ctx.roles.oop ? 'OOP difference ↓, ' : ''}${!ctx.roles.ip && !ctx.roles.oop ? 'CA ↓, ' : ''}transfer value ↑, name ↑`;
    const data = { ...exportBase(), ctx, bench: S.bench, items: sorted, limit, search: S.search.trim(), sortText, overridden: { ip: 'in_possession' in ov, oop: 'out_of_possession' in ov } };
    const n = limit ? Math.min(limit, sorted.length) : sorted.length;
    openTextExportSheet({ count: `${plural(n, 'candidate')} · ${S.slot} · vs ${BENCH_BY_ID[S.bench].label}`, countData: String(n), build: (q) => buildTargetsPrompt(data, q).text, fileName: `SquadLab-Recruitment-${S.slot}-${model.gameDate}.txt` });
  }
  function exportAssessment(ev, ctx, retr) {
    const club = managerClub(model);
    const position = catOk ? positionByCode(cat, ctx.fam) : null;
    const basis = { position, roles: { in_possession: ctx.roles.ip, out_of_possession: ctx.roles.oop } };
    const bctx = { teamLabelOf: (squad) => squad.name };
    const block = (row, label) => (row ? playerBlock({ player: row.p, model }, label, bctx, basis, club) : null);
    const data = { ...exportBase(), ctx, bench: ev.bench, ev, retraining: retr, evs: BENCHES.map((b) => evaluate(ev.row, ctx, b.id, sc)),
      blocks: { candidate: block(ev.row, 'Candidate'), holders: Object.fromEntries(BENCHES.map((b) => [b.id, block(ctx.holder(b.id)?.row || null, `${b.label} holder`)])) } };
    openTextExportSheet({ count: `${ev.row.name.main} · ${ctx.slot} · vs ${BENCH_BY_ID[ev.bench].label}`, countData: '1', build: (q) => buildAssessmentPrompt(data, q).text, fileName: `SquadLab-Recruitment-${ev.row.name.main.replace(/[^\w-]+/g, '_')}-${ctx.slot}.txt` });
  }
  function openExportChooser() {
    let limit = 10;
    const seg = h('div', { class: 'seg seg-fill rec-export-n', role: 'radiogroup', 'aria-label': 'Candidates' });
    const renderSeg = () => seg.replaceChildren(...[5, 10, 20, 0].map((n) => h('button', { type: 'button', role: 'radio', class: `seg-btn${limit === n ? ' on' : ''}`, 'aria-checked': String(limit === n), dataset: { n },
      onclick: () => { limit = n; renderSeg(); } }, n ? `Top ${n}` : 'All')));
    renderSeg();
    openSheet({
      title: 'Copy for ChatGPT',
      content: [h('p', { class: 'fsec-title' }, `Filtered targets · ${S.slot} vs ${BENCH_BY_ID[S.bench].label}`), seg],
      actions: [
        { label: 'Filtered Recruitment Targets', onClick: (close) => { close(); exportTargets(limit); } },
        { label: 'Recruitment Overview', kind: 'secondary', onClick: (close) => { close(); exportOverview(); } },
        { label: 'Close', kind: 'text', onClick: (close) => close() },
      ],
    });
  }

  // ---- Draw ----
  function draw({ keepFocus = false } = {}) {
    if (!REC_SLOTS.includes(S.slot)) S.slot = 'GK';
    const tabs = h('div', { class: 'seg seg-fill devc-tabs rec-tabs', role: 'tablist', 'aria-label': 'Recruitment' },
      TABS.map((t) => h('button', { type: 'button', role: 'tab', class: `seg-btn${S.tab === t.id ? ' on' : ''}`, 'aria-selected': String(S.tab === t.id), dataset: { tab: t.id },
        onclick: () => { S.tab = t.id; draw(); } }, t.label)));
    const content = S.tab === 'targets' ? targetsTab() : S.tab === 'opportunities' ? opportunitiesTab() : S.tab === 'retraining' ? retrainingTab() : overviewTab();
    const focused = keepFocus && document.activeElement?.id === 'rec-search' ? document.activeElement.selectionStart : null;
    body.replaceChildren(tabs, ...content.filter(Boolean));
    if (focused !== null) { const i = body.querySelector('#rec-search'); i?.focus(); i?.setSelectionRange(focused, focused); }
  }
  draw();
  return { title: 'Recruitment', subtitle: formatGameDate(model.gameDate), back: '#/', pageClass: 'page-rec', headerActions: [exportBtn], body };
}

