// Development Centre (#/development): how the club's players developed between
// two stored snapshots, in five tabs (Overview, Attributes, Roles, Positions,
// Alerts) sharing one period (From / To), search and filters.
//
// Population: players in the selected squads at the To snapshot (its own squad
// membership), once each, narrowed by the shared filters (values at To) and the
// development filters. History: the shared comparison engine (data/devCentre.js)
// on the career's metrics, matched by player key only. Nothing after To is read.
//
// Settings: squads, filters and development filters persist (setting
// "devCentre"), independent of other screens; tab, period, search, sorting and
// tab choices are kept for the session so Back from a profile returns here.

import { h, icon, DASH } from '../dom.js';
import { getModel, getSnapshotModel, getCareerMetrics, getPrefSync, setPref, listTags, tagById } from '../../store.js';
import { resolveTeams, formatGameDate } from '../../data/snapshot.js';
import { formatPositions } from '../../data/positions.js';
import { loadNations } from '../../data/nations.js';
import { attributeDirection, scoreBand } from '../../data/attributes.js';
import { loadRoleCatalogue, rolesFor, fmtScore, PHASES, NO_ROLES_TEXT } from '../../data/roles.js';
import {
  buildRow, matchesFilters, matchesSearch, sanitizeFilters, emptyFilters, activeFilterCount, filterChips,
  nationOptions, clubOptions, NO_CLUB, columnDef,
} from '../../data/listView.js';
import {
  indexMetrics, periodFrom, comparePlayer, attrChange, groupChange, famChange, famMilestones, roleChange, alertsFor,
  sortBy, mixedDirection, PERIODS, DEV_POSITIONS, ATTRIBUTE_CATEGORIES, ATTRIBUTE_AGGREGATES, ATTR_LABEL, ALERT_CATEGORIES,
} from '../../data/devCentre.js';
import { buildDevPrompt } from '../../data/devExport.js';
import { browserRowContext } from '../components/playerBrowser.js';
import { openFilterSheet, stepper } from '../components/filterSheet.js';
import { openSheet } from '../components/sheet.js';
import { PlayerTable } from '../components/playerTable.js';
import { openTextExportSheet } from '../components/listExportSheet.js';
import { linkWithFrom } from '../../router.js';

const PREF = 'devCentre';
const HERE = '/development';
const TABS = [
  { id: 'overview', label: 'Overview' }, { id: 'attributes', label: 'Attributes' }, { id: 'roles', label: 'Roles' },
  { id: 'positions', label: 'Positions' }, { id: 'alerts', label: 'Alerts' },
];
const STATUSES = [
  { id: 'all', label: 'All' }, { id: 'improved', label: 'Improved' }, { id: 'unchanged', label: 'Unchanged' },
  { id: 'declined', label: 'Declined' }, { id: 'insufficient', label: 'Insufficient data' },
];
const DEFAULT_SORTS = {
  overview: { key: 'caChange', dir: 'desc' },
  attributes: { key: 'change', dir: 'desc' },
  roles: { key: 'ca', dir: 'desc' },
  positions: { key: 'fchange', dir: 'desc' },
};

// ---- Session (kept while the app is open) and saved settings --------------------------------

const session = {
  tab: 'overview', period: 'first', from: null, to: null, search: '',
  sorts: structuredClone(DEFAULT_SORTS),
  attr: 'g:outfield', rolePos: null, ip: null, oop: null, roleFam: 16,
  posCode: 'all', changesOnly: false, alertCat: 'all', onlyChanged: true, scrollX: {},
};

const emptyDev = () => ({ caMin: null, caMax: null, remMin: null, remMax: null, status: 'all', full: false });
function loadSettings(squadKeys) {
  const raw = getPrefSync(PREF, null) || {};
  const squads = Array.isArray(raw.squads) ? raw.squads.filter((k) => squadKeys.includes(k)) : ['first'];
  const num = (v) => (Number.isInteger(v) ? v : null);
  const d = raw.dev || {};
  return {
    squads,
    filters: sanitizeFilters(raw.filters || emptyFilters()),
    dev: { caMin: num(d.caMin), caMax: num(d.caMax), remMin: num(d.remMin), remMax: num(d.remMax),
      status: STATUSES.some((s) => s.id === d.status) ? d.status : 'all', full: d.full === true },
  };
}
const devCount = (d) => [d.caMin !== null || d.caMax !== null, d.remMin !== null || d.remMax !== null, d.status !== 'all', d.full].filter(Boolean).length;
const isDefault = (s) => s.squads.length === 1 && s.squads[0] === 'first' && !activeFilterCount(s.filters) && !devCount(s.dev);

// ---- Formatting -----------------------------------------------------------------------------

const signed = (n, fmt = String) => (n > 0 ? `+${fmt(n)}` : n < 0 ? `−${fmt(Math.abs(n))}` : fmt(0));
const fmtAvg = (v) => (Math.round(v * 100) / 100).toFixed(2);
const toneOf = (change, direction = 'positive') => {
  if (change === null) return 'na';
  if (change === 0) return 'none';
  if (direction === 'positive') return change > 0 ? 'good' : 'bad';
  if (direction === 'negative') return change > 0 ? 'bad' : 'good';
  return 'neutral';
};
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
const shortDate = (iso) => formatGameDate(iso);

/** A change cell: green / red / neutral, a muted dash when unavailable. */
function deltaCell(change, { direction = 'positive', fmt = String, label = 'Change' } = {}) {
  if (change === null) return h('div', { class: 'tc num delta d-na dash', 'aria-label': `${label} unavailable` }, DASH);
  const tone = toneOf(change, direction);
  return h('div', { class: `tc num delta d-${tone}`, 'aria-label': `${label} ${signed(change, fmt)}` }, signed(change, fmt));
}
const numCell = (v, cls = '') => h('div', { class: `tc num ${cls}${v === null || v === undefined ? ' dash' : ''}` }, v === null || v === undefined ? DASH : String(v));
const scoreCell = (v, label) => h('div', { class: 'tc num' }, v === null
  ? h('span', { class: 'dash', 'aria-label': `${label} unavailable` }, DASH)
  : h('span', { class: `tval attr-val ${scoreBand(v) || 'none'}`, 'aria-label': `${label} ${fmtScore(v)}` }, fmtScore(v)));

/** Column object for the shared PlayerTable: render(row) and value(row) for sorting. */
const col = (id, head, label, width, render, value, dir = 'desc') => ({ id, head, label, width, num: true, dir, render, value });

// ---- View -----------------------------------------------------------------------------------

export async function DevCentreView() {
  const model = getModel();
  if (!model) return { title: 'Development', back: '#/', body: h('div', { class: 'empty' }, h('p', { class: 'empty-title' }, 'No snapshot yet')) };
  const [metrics, cat] = await Promise.all([getCareerMetrics(), loadRoleCatalogue(), loadNations()]);
  const index = indexMetrics(metrics);
  const dates = index.dates;
  const body = h('div', { class: 'stack devc' });
  const exportBtn = h('button', { type: 'button', class: 'icon-btn header-action lx-btn', id: 'devc-export', 'aria-label': 'Copy for ChatGPT', title: 'Copy for ChatGPT', 'aria-haspopup': 'dialog', onclick: () => openExport() }, icon('share', 'lx-icon'));

  if (dates.length < 2) {
    body.append(h('div', { class: 'empty devc-need' }, h('p', { class: 'empty-title' }, 'At least two snapshots are needed'),
      h('p', { class: 'muted' }, 'Development is calculated between two stored snapshots. Import another snapshot of this career to compare.')));
    return { title: 'Development', back: '#/', body };
  }

  const S = session;
  const latest = dates[dates.length - 1];
  // To: the chosen date while it exists (null = always the latest, so a new import shows at once).
  const resolveTo = () => (S.to && dates.includes(S.to) && S.to !== latest ? S.to : latest);
  const resolveFrom = (to) => {
    if (S.period === 'custom' && S.from && dates.includes(S.from) && S.from < to) return S.from;
    if (S.period === 'custom') S.period = 'first';
    return periodFrom(dates, to, S.period).from;
  };

  // End-snapshot population (rows as in Squad, values of that date), cached per date.
  let popCache = { to: null, rows: null, bySquad: null, teams: null };
  async function population(to) {
    if (popCache.to === to) return popCache;
    const m = to === model.gameDate ? model : await getSnapshotModel(to);
    const teams = m ? resolveTeams(m).filter((t) => !t.fatal) : [];
    const ctx = m ? browserRowContext(m) : null;
    const rows = new Map(), bySquad = new Map();
    for (const t of teams) {
      const keys = [];
      for (const p of t.players) {
        const row = buildRow(p, ctx);
        if (!row.key) continue;
        if (!rows.has(row.key)) rows.set(row.key, { ...row, squadKey: t.key, squadLabel: t.label });
        keys.push(row.key);
      }
      bySquad.set(t.key, keys);
    }
    popCache = { to, rows, bySquad, teams: teams.map((t) => ({ key: t.key, label: t.label })) };
    return popCache;
  }

  let s = null; // settings
  const save = (next) => { s = next; setPref(PREF, { squads: s.squads, filters: s.filters, dev: s.dev }); draw(); };

  // Players shown (after squads, filters, search and development filters), each with his comparison.
  function computeRows(pop, from, to) {
    const keys = [...new Set(s.squads.flatMap((k) => pop.bySquad.get(k) || []))];
    const q = S.search.trim();
    const out = [];
    for (const k of keys) {
      const row = pop.rows.get(k);
      if (!matchesFilters(row, s.filters) || (q && !matchesSearch(row, q))) continue;
      const cmp = comparePlayer(index, k, from, to);
      if (!cmp) continue;
      const d = s.dev;
      if (d.full && !cmp.base?.full) continue;
      if (d.status !== 'all' && cmp.status !== d.status) continue;
      if ((d.caMin !== null || d.caMax !== null) && (cmp.caChange === null || (d.caMin !== null && cmp.caChange < d.caMin) || (d.caMax !== null && cmp.caChange > d.caMax))) continue;
      if ((d.remMin !== null || d.remMax !== null) && (cmp.remaining === null || (d.remMin !== null && cmp.remaining < d.remMin) || (d.remMax !== null && cmp.remaining > d.remMax))) continue;
      out.push({ ...row, cmp });
    }
    return out;
  }

  // ---- Controls ----
  function periodControls(from, to) {
    const opt = (d, sel, disabled) => h('option', { value: d, selected: d === sel, disabled }, shortDate(d));
    const fromSel = h('select', { class: 'select devc-date', id: 'devc-from', 'aria-label': 'From',
      onchange: (e) => { S.from = e.target.value; S.period = 'custom'; draw(); } }, dates.map((d) => opt(d, from, d >= to)));
    const toSel = h('select', { class: 'select devc-date', id: 'devc-to', 'aria-label': 'To',
      onchange: (e) => {
        S.to = e.target.value === latest ? null : e.target.value;
        if (S.period === 'custom' && S.from >= e.target.value) S.period = 'first';
        draw();
      } }, dates.map((d) => opt(d, to, d === dates[0])));
    const chips = h('div', { class: 'devc-periods', role: 'radiogroup', 'aria-label': 'Comparison period' },
      PERIODS.map((p) => h('button', {
        type: 'button', role: 'radio', class: `devc-period${S.period === p.id ? ' on' : ''}`, 'aria-checked': String(S.period === p.id), dataset: { period: p.id },
        onclick: () => { if (p.id === 'custom') { S.period = 'custom'; S.from = from; } else S.period = p.id; draw(); },
      }, p.label)));
    return h('div', { class: 'devc-period-box' },
      h('div', { class: 'devc-dates' },
        h('div', { class: 'field devc-field' }, h('label', { class: 'field-label', for: 'devc-from' }, 'From'), fromSel),
        h('span', { class: 'devc-arrow', 'aria-hidden': 'true' }, '→'),
        h('div', { class: 'field devc-field' }, h('label', { class: 'field-label', for: 'devc-to' }, 'To'), toSel)),
      chips);
  }

  function filterControls(pop) {
    const shared = activeFilterCount(s.filters), dn = devCount(s.dev);
    const search = h('input', { type: 'search', class: 'bsearch-input', id: 'devc-search', 'aria-label': 'Search players', value: S.search, autocomplete: 'off',
      oninput: (e) => { S.search = e.target.value; clearTimeout(searchTimer); searchTimer = setTimeout(() => draw({ keepFocus: true }), 180); } });
    const squadText = s.squads.length === pop.teams.length ? 'All squads' : pop.teams.filter((t) => s.squads.includes(t.key)).map((t) => t.label).join(', ') || 'No squad';
    return h('div', { class: 'devc-filters' },
      h('div', { class: 'bsearch' }, icon('search', 'icon bsearch-icon'), search),
      h('div', { class: 'devc-filter-row' },
        h('button', { type: 'button', class: 'select devc-squads-btn', id: 'devc-squads', 'aria-haspopup': 'dialog', 'aria-label': `Squads: ${squadText}`, onclick: () => openSquads(pop) },
          h('span', { class: 'depth-squads-text' }, squadText)),
        h('button', { type: 'button', class: 'tool-btn', id: 'devc-filter-btn', 'aria-haspopup': 'dialog', 'aria-label': shared ? `Filters, ${shared} active` : 'Filters', onclick: () => openFilters(pop) },
          icon('settings'), 'Filters', shared ? h('span', { class: 'count-badge' }, String(shared)) : null),
        h('button', { type: 'button', class: 'tool-btn', id: 'devc-dev-btn', 'aria-haspopup': 'dialog', 'aria-label': dn ? `Development filters, ${dn} active` : 'Development filters', onclick: () => openDevFilters() },
          icon('chart'), 'Change', dn ? h('span', { class: 'count-badge' }, String(dn)) : null)),
      isDefault(s) ? null : h('button', { type: 'button', class: 'chip-clear devc-reset', id: 'devc-reset', onclick: () => save({ squads: ['first'], filters: emptyFilters(), dev: emptyDev() }) }, 'Reset filters'));
  }
  let searchTimer = 0;

  function openSquads(pop) {
    let draft = [...s.squads];
    const content = h('div', {});
    let sheet = null;
    const render = () => {
      const all = draft.length === pop.teams.length;
      content.replaceChildren(
        h('div', { class: 'fnat-head' }, h('span', { class: 'fnat-count' }, `${draft.length} of ${pop.teams.length}`),
          h('button', { type: 'button', class: 'chip-clear', id: 'devc-squads-all', onclick: () => { draft = all ? [] : pop.teams.map((t) => t.key); render(); } }, all ? 'Deselect all' : 'Select all')),
        h('div', { class: 'fnat-list' }, pop.teams.map((t) => h('label', { class: 'fnat-row', dataset: { squad: t.key } },
          h('input', { type: 'checkbox', class: 'fnat-box', checked: draft.includes(t.key), onchange: (e) => { draft = e.target.checked ? [...draft, t.key] : draft.filter((k) => k !== t.key); render(); } }),
          h('span', { class: 'fnat-name' }, t.label), h('span', { class: 'fnat-n' }, String((pop.bySquad.get(t.key) || []).length))))));
    };
    render();
    sheet = openSheet({ title: 'Squads', content, actions: [{ label: 'Apply', onClick: (close) => { save({ ...s, squads: pop.teams.map((t) => t.key).filter((k) => draft.includes(k)) }); close(); } }] });
    return sheet;
  }

  function openFilters(pop) {
    const base = [...new Set(s.squads.flatMap((k) => pop.bySquad.get(k) || []))].map((k) => pop.rows.get(k));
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

  function openDevFilters() {
    const d = { ...s.dev };
    // The Filters menu's − value + fields; empty = no limit, 0 is a value.
    const range = (key, label, minKey, maxKey) => {
      const input = (k, which) => stepper({
        value: d[k] === null ? '' : String(d[k]), min: -200, max: 200, start: 0, placeholder: which === 'minimum' ? 'Min' : 'Max', label: `${label} ${which}`,
        signed: true, id: `devc-${key}${which === 'minimum' ? 'min' : 'max'}`,
        onInput: (v) => { d[k] = v === '' || !/^[-−]?\d+$/.test(v) ? null : Number(v.replace('−', '-')); },
      });
      return h('div', { class: 'frange devc-range', dataset: { range: key } }, input(minKey, 'minimum'), h('span', { class: 'muted' }, '–'), input(maxKey, 'maximum'));
    };
    const status = h('div', { class: 'tchips devc-status', role: 'radiogroup' });
    const renderStatus = () => status.replaceChildren(...STATUSES.map((x) => h('button', { type: 'button', role: 'radio', class: `tchip${d.status === x.id ? ' on' : ''}`, 'aria-checked': String(d.status === x.id), dataset: { status: x.id }, onclick: () => { d.status = x.id; renderStatus(); } }, x.label)));
    renderStatus();
    const full = h('label', { class: 'ftoggle devc-full' }, h('input', { type: 'checkbox', class: 'fnat-box', id: 'devc-full', checked: d.full, onchange: (e) => { d.full = e.target.checked; } }), h('span', {}, 'Require full comparison period'));
    openSheet({
      title: 'Development filters',
      content: [
        h('p', { class: 'fsec-title' }, 'CA change'), range('ca', 'CA change', 'caMin', 'caMax'),
        h('p', { class: 'fsec-title' }, 'Remaining potential (PA − CA)'), range('rem', 'Remaining potential', 'remMin', 'remMax'),
        h('p', { class: 'fsec-title' }, 'Development status'), status,
        h('p', { class: 'fsec-title' }, 'Comparison coverage'), full,
      ],
      actions: [
        { label: 'Clear', kind: 'secondary', onClick: (close) => { save({ ...s, dev: emptyDev() }); close(); } },
        { label: 'Apply', onClick: (close) => { save({ ...s, dev: d }); close(); } },
      ],
    });
  }

  // ---- Table helpers ----
  const tableFor = (tab, rows, cols, { onSort } = {}) => {
    const sort = S.sorts[tab];
    const t = PlayerTable({
      rows, columns: cols, sort, from: HERE,
      onSort: onSort || ((id) => {
        const def = cols.find((c) => typeof c === 'object' && c.id === id) || columnDef(id);
        S.sorts[tab] = sort.key === id ? { key: id, dir: sort.dir === 'asc' ? 'desc' : 'asc' } : { key: id, dir: def?.dir || 'desc' };
        draw();
      }),
      scrollX: S.scrollX[tab] || 0, onScrollX: (x) => { S.scrollX[tab] = x; },
    });
    requestAnimationFrame(() => t.restoreScrollX(S.scrollX[tab] || 0));
    return h('div', { class: 'btable' }, t);
  };
  const byNameTie = (a, b) => a.sortName.localeCompare(b.sortName, 'en-GB', { sensitivity: 'base' }) || String(a.pid).localeCompare(String(b.pid));
  const BASE_VALUE = { name: (r) => r.sortName, age: (r) => r.age, ca: (r) => r.ca, pa: (r) => r.pa };
  function sorted(tab, rows, cols) {
    const sort = S.sorts[tab];
    const c = cols.find((x) => typeof x === 'object' && x.id === sort.key);
    const value = c?.value || BASE_VALUE[sort.key];
    if (!value) { S.sorts[tab] = { ...DEFAULT_SORTS[tab] }; return sorted(tab, rows, cols); }
    return sortBy(rows, value, sort.dir, byNameTie);
  }
  /** "1 Oct 2028 → 1 Dec 2028" (shorter than the selected period). */
  const shortMark = (r) => (r.cmp.base && !r.cmp.base.full ? h('span', { class: 'devc-short', title: `From ${shortDate(r.cmp.base.date)}`, 'aria-label': `shorter period, from ${shortDate(r.cmp.base.date)}` }, '*') : null);

  // ---- Tabs ----
  function overview(rows, from, to) {
    const ok = rows.filter((r) => r.cmp.caChange !== null);
    const n = (st) => rows.filter((r) => r.cmp.status === st).length;
    const avg = ok.length ? ok.reduce((sum, r) => sum + r.cmp.caChange, 0) / ok.length : null;
    // Sized to fit a 375pt iPhone without scrolling (Name takes the rest).
    const cols = ['name', { ...columnDef('age'), width: 1.9 },
      col('caStart', 'Start', 'Starting CA', 2.8, (r) => h('div', { class: `tc num${r.cmp.caStart === null ? ' dash' : ''}` }, r.cmp.caStart ?? DASH, shortMark(r)), (r) => r.cmp.caStart),
      col('caEnd', 'CA', 'Ending CA', 2, (r) => numCell(r.cmp.caEnd), (r) => r.cmp.caEnd),
      col('caChange', 'ΔCA', 'CA change', 2.4, (r) => deltaCell(r.cmp.caChange, { label: 'CA change' }), (r) => r.cmp.caChange),
      col('pa', 'PA', 'PA', 2, (r) => numCell(r.cmp.pa, 'pa'), (r) => r.cmp.pa),
      col('rem', 'Rem.', 'Remaining potential (PA − CA)', 2.1, (r) => numCell(r.cmp.remaining, 'muted-num'), (r) => r.cmp.remaining)];
    const summary = h('p', { class: 'devc-summary', id: 'devc-summary' },
      h('span', {}, plural(rows.length, 'player')), ' · ',
      h('span', { class: 'd-good' }, `${n('improved')} improved`), ' · ',
      h('span', {}, `${n('unchanged')} unchanged`), ' · ',
      h('span', { class: 'd-bad' }, `${n('declined')} declined`), ' · ',
      h('span', {}, `avg ΔCA ${avg === null ? DASH : signed(Math.round(avg * 10) / 10, (v) => v.toFixed(1))}`));
    const shorter = rows.some((r) => r.cmp.base && !r.cmp.base.full);
    const shown = sorted('overview', rows, cols);
    last.items = shown;
    return [summary,
      rows.length ? (() => { const t = tableFor('overview', shown, cols); t.classList.add('devc-ov-table'); return t; })() : emptyRows(),
      shorter ? h('p', { class: 'devc-note' }, '* shorter comparison: first record after the From date') : null];
  }

  function attributeSelect() {
    return h('div', { class: 'field' }, h('label', { class: 'field-label', for: 'devc-attr' }, 'Attribute'),
      h('select', { class: 'select', id: 'devc-attr', onchange: (e) => {
        const wasGroup = S.attr.startsWith('g:'); S.attr = e.target.value;
        if (wasGroup !== S.attr.startsWith('g:')) S.sorts.attributes = { key: S.attr.startsWith('g:') ? 'net' : 'change', dir: 'desc' };
        draw();
      } },
      h('optgroup', { label: 'Groups' }, ATTRIBUTE_AGGREGATES.map((g) => h('option', { value: g.id, selected: S.attr === g.id }, g.label))),
      ATTRIBUTE_CATEGORIES.map((c) => h('optgroup', { label: c.label }, c.attrs.map((a) => h('option', { value: a.key, selected: S.attr === a.key }, a.label))))));
  }

  function attributes(rows) {
    const agg = ATTRIBUTE_AGGREGATES.find((g) => g.id === S.attr);
    let cols;
    if (!agg) {
      const key = S.attr, dir = attributeDirection(key), name = ATTR_LABEL[key] || key;
      const ch = (r) => (r._a ||= attrChange(r.cmp, key));
      cols = ['name', 'age', 'ca', 'pa',
        col('start', 'Start', `${name} at the start`, 2.6, (r) => h('div', { class: `tc num${ch(r).start === null ? ' dash' : ''}` }, ch(r).start ?? DASH, shortMark(r)), (r) => ch(r).start),
        col('end', 'Now', `${name} at the end`, 2.6, (r) => numCell(ch(r).end), (r) => ch(r).end),
        col('change', 'Δ', `${name} change`, 2.6, (r) => deltaCell(ch(r).change, { direction: dir, label: `${name} change` }), (r) => ch(r).change)];
      if (!['start', 'end', 'change', 'name', 'age', 'ca', 'pa'].includes(S.sorts.attributes.key)) S.sorts.attributes = { key: 'change', dir: 'desc' };
    } else {
      const mixed = mixedDirection(agg.keys);
      const gc = (r) => (r._g ||= groupChange(r.cmp, agg.keys));
      cols = ['name', 'age', 'ca', 'pa',
        col('gained', '+', 'Total points gained', 2.6, (r) => gc(r).gained === null ? numCell(null) : h('div', { class: `tc num ${gc(r).gained === 0 ? 'd-none' : mixed ? 'd-neutral' : 'd-good'}` }, gc(r).gained === 0 ? '0' : `+${gc(r).gained}`), (r) => gc(r).gained),
        col('lost', '−', 'Total points lost', 2.6, (r) => gc(r).lost === null ? numCell(null) : h('div', { class: `tc num ${mixed ? 'd-neutral' : (gc(r).lost < 0 ? 'd-bad' : 'd-none')}` }, gc(r).lost === 0 ? '0' : `−${-gc(r).lost}`), (r) => gc(r).lost),
        col('net', 'Net', 'Net change', 2.6, (r) => deltaCell(gc(r).net, { direction: mixed ? 'neutral' : 'positive', label: 'Net change' }), (r) => gc(r).net),
        col('avg', 'Avg', 'Average change per comparable attribute', 3, (r) => deltaCell(gc(r).avg, { direction: mixed ? 'neutral' : 'positive', fmt: fmtAvg, label: 'Average change' }), (r) => gc(r).avg),
        col('n', 'N', 'Comparable attributes', 2.2, (r) => numCell(gc(r).n || null, 'muted-num'), (r) => gc(r).n || null),
        { id: 'more', head: '', label: 'Show the attribute changes', width: 2.2, static: true,
          render: (r) => h('div', { class: 'tc depth-rm-cell' }, h('button', { type: 'button', class: 'devc-more', 'aria-label': `${r.name.main}: attribute changes`, onclick: (e) => { e.stopPropagation(); breakdown(r, agg, gc(r)); } }, icon('chevron'))) }];
      if (!['gained', 'lost', 'net', 'avg', 'n', 'name', 'age', 'ca', 'pa'].includes(S.sorts.attributes.key)) S.sorts.attributes = { key: 'net', dir: 'desc' };
    }
    const shown = sorted('attributes', rows, cols);
    last.items = shown;
    return [attributeSelect(),
      agg && mixedDirection(agg.keys) ? h('p', { class: 'devc-note' }, 'This group mixes attributes where a higher value is not better, so its totals are shown without good / bad colours.') : null,
      rows.length ? tableFor('attributes', shown, cols) : emptyRows()];
  }

  function breakdown(r, agg, g) {
    const list = h('ul', { class: 'devc-break', role: 'list' });
    const only = h('label', { class: 'ftoggle' }, h('input', { type: 'checkbox', class: 'fnat-box', id: 'devc-only-changed', checked: S.onlyChanged, onchange: (e) => { S.onlyChanged = e.target.checked; fill(); } }), h('span', {}, 'Only changed attributes'));
    const fill = () => list.replaceChildren(...g.parts.filter((x) => !S.onlyChanged || (x.change !== null && x.change !== 0)).map((x) => h('li', { class: 'devc-break-row', dataset: { attr: x.key } },
      h('span', { class: 'devc-break-name' }, ATTR_LABEL[x.key] || x.key),
      h('span', { class: 'devc-break-vals' }, `${x.start ?? DASH} → ${x.end ?? DASH}`),
      h('span', { class: `devc-break-d d-${toneOf(x.change, attributeDirection(x.key))}` }, x.change === null ? DASH : signed(x.change)))));
    fill();
    const dates = r.cmp.base ? `${shortDate(r.cmp.base.date)} → ${shortDate(r.cmp.endDate)}` : `${shortDate(r.cmp.endDate)} only`;
    openSheet({ title: r.name.main, content: [h('p', { class: 'muted small' }, `${agg.label} · ${dates}`), only, list], actions: [{ label: 'Close', kind: 'secondary', onClick: (close) => close() }] });
  }

  function roles(rows) {
    const pos = S.rolePos;
    const list = (ph) => (pos && cat && !cat.error ? rolesFor(cat, pos, ph) : []);
    const roleOf = (ph) => list(ph).find((x) => x.id === S[ph === 'in_possession' ? 'ip' : 'oop']) || null;
    const posSel = h('select', { class: 'select', id: 'devc-role-pos', 'aria-label': 'Position', onchange: (e) => { S.rolePos = e.target.value || null; S.ip = null; S.oop = null; S.sorts.roles = { ...DEFAULT_SORTS.roles }; draw(); } },
      h('option', { value: '', selected: !pos }, 'Choose a position'), DEV_POSITIONS.map((c) => h('option', { value: c, selected: pos === c }, formatPositions([c]))));
    const famSel = h('select', { class: 'select', id: 'devc-role-fam', 'aria-label': 'Minimum familiarity', onchange: (e) => { S.roleFam = Number(e.target.value); draw(); } },
      Array.from({ length: 20 }, (_, i) => 20 - i).map((v) => h('option', { value: v, selected: v === S.roleFam }, String(v))));
    const picker = (ph) => {
      const p = PHASES.find((x) => x.id === ph);
      const items = list(ph);
      if (pos && !items.length) return h('div', { class: 'tac-col' }, h('p', { class: 'tac-phase' }, p.label), h('p', { class: 'role-none muted small' }, NO_ROLES_TEXT));
      const role = roleOf(ph);
      const k = ph === 'in_possession' ? 'ip' : 'oop';
      return h('div', { class: 'tac-col', 'data-phase': ph }, h('p', { class: 'tac-phase' }, p.label),
        h('div', { class: `role-pick${role ? '' : ' role-pick-none'}${!pos ? ' tac-off' : ''}` },
          h('span', { class: 'role-pick-name' }, role ? role.name : 'No role'), h('span', { class: 'role-pick-chev', 'aria-hidden': 'true' }),
          h('select', { class: 'role-pick-select', id: `devc-role-${ph}`, 'aria-label': `${p.label} role`, disabled: !pos,
            onchange: (e) => { S[k] = e.target.value || null; if (!S[k] && S.sorts.roles.key.startsWith(k)) S.sorts.roles = { ...DEFAULT_SORTS.roles }; draw(); } },
          h('option', { value: '', selected: !role }, 'No role'), items.map((x) => h('option', { value: x.id, selected: role?.id === x.id }, x.name)))));
    };
    const controls = [h('div', { class: 'devc-role-top' },
      h('div', { class: 'field' }, h('label', { class: 'field-label', for: 'devc-role-pos' }, 'Position'), posSel),
      h('div', { class: 'field' }, h('label', { class: 'field-label', for: 'devc-role-fam' }, 'Min. familiarity'), famSel)),
    h('div', { class: 'tac-cols' }, picker('in_possession'), picker('out_of_possession'))];
    if (!pos) { last.items = []; return [...controls, h('p', { class: 'devc-note' }, 'Choose a position, then one or both roles.')]; }
    // Eligible at the end date only (a newly learned position still gets its history).
    const eligible = rows.filter((r) => { const v = r.cmp.end.pos?.[pos]; return Number.isInteger(v) && v >= S.roleFam; });
    const ip = roleOf('in_possession'), oop = roleOf('out_of_possession');
    const cols = ['name', 'age', 'ca', 'pa'];
    const phaseCols = (role, k, label) => {
      const rc = (r) => ((r[`_${k}`] ||= roleChange(r.cmp, role)));
      return [
        col(`${k}Start`, `${label} start`, `${label} score at the start (${role.name})`, 3.6, (r) => scoreCell(rc(r).start, `${label} start score`), (r) => rc(r).start),
        col(`${k}End`, `${label} end`, `${label} score at the end (${role.name})`, 3.4, (r) => scoreCell(rc(r).end, `${label} end score`), (r) => rc(r).end),
        col(`${k}Change`, `Δ${label}`, `${label} score change (${role.name})`, 3, (r) => deltaCell(rc(r).change, { fmt: (v) => fmtScore(v), label: `${label} change` }), (r) => rc(r).change),
      ];
    };
    if (ip) cols.push(...phaseCols(ip, 'ip', 'IP'));
    if (oop) cols.push(...phaseCols(oop, 'oop', 'OOP'));
    if (ip || oop) cols.push({ id: 'more', head: '', label: 'Key attributes', width: 2.2, static: true,
      render: (r) => h('div', { class: 'tc depth-rm-cell' }, h('button', { type: 'button', class: 'devc-more', 'aria-label': `${r.name.main}: key attributes`, onclick: (e) => { e.stopPropagation(); roleBreakdown(r, ip, oop); } }, icon('chevron'))) });
    const shown = sorted('roles', eligible, cols);
    last.items = shown;
    return [...controls,
      h('p', { class: 'devc-count', id: 'devc-role-count' }, `${plural(eligible.length, 'player')} at ${formatPositions([pos])} (familiarity ≥ ${S.roleFam} at To)`),
      eligible.length ? tableFor('roles', shown, cols) : emptyRows()];
  }

  function roleBreakdown(r, ip, oop) {
    const section = (role, label) => {
      if (!role) return null;
      return h('div', { class: 'devc-break-sec' }, h('p', { class: 'fsec-title' }, `${label}: ${role.name}`),
        h('ul', { class: 'devc-break', role: 'list' }, role.attrs.map((a) => {
          const c = a.mapped ? attrChange(r.cmp, a.key) : { start: null, end: null, change: null };
          return h('li', { class: 'devc-break-row' }, h('span', { class: 'devc-break-name' }, a.label),
            h('span', { class: 'devc-break-vals' }, `${c.start ?? DASH} → ${c.end ?? DASH}`),
            h('span', { class: `devc-break-d d-${toneOf(c.change, attributeDirection(a.key))}` }, c.change === null ? DASH : signed(c.change)));
        })));
    };
    const dates = r.cmp.base ? `${shortDate(r.cmp.base.date)} → ${shortDate(r.cmp.endDate)}` : `${shortDate(r.cmp.endDate)} only`;
    openSheet({ title: r.name.main, content: [h('p', { class: 'muted small' }, dates), section(ip, 'In possession'), section(oop, 'Out of possession')], actions: [{ label: 'Close', kind: 'secondary', onClick: (close) => close() }] });
  }

  function positions(rows) {
    const sel = h('select', { class: 'select', id: 'devc-pos', 'aria-label': 'Position', onchange: (e) => { S.posCode = e.target.value; draw(); } },
      h('option', { value: 'all', selected: S.posCode === 'all' }, 'All positions'), DEV_POSITIONS.map((c) => h('option', { value: c, selected: S.posCode === c }, formatPositions([c]))));
    const toggle = h('label', { class: 'ftoggle devc-changes-only' }, h('input', { type: 'checkbox', class: 'fnat-box', id: 'devc-changes-only', checked: S.changesOnly, onchange: (e) => { S.changesOnly = e.target.checked; draw(); } }), h('span', {}, 'Show changes only'));
    const items = [];
    for (const r of rows) {
      const codes = S.posCode === 'all' ? DEV_POSITIONS : [S.posCode];
      for (const code of codes) {
        const f = famChange(r.cmp, code);
        if ((S.posCode === 'all' || S.changesOnly) && !(f.change !== null && f.change !== 0)) continue;
        items.push({ ...r, posCode: code, fam: f, milestones: famMilestones(f) });
      }
    }
    const anyHistory = rows.some((r) => r.cmp.base && Object.values(r.cmp.base.rec.pos || {}).some((v) => v !== null));
    const cols = ['name', 'age',
      { id: 'position', head: 'Pos', label: 'Position', width: 3.6, dir: 'asc', render: (r) => h('div', { class: 'tc text' }, formatPositions([r.posCode])), value: (r) => DEV_POSITIONS.indexOf(r.posCode) },
      col('fstart', 'Start', 'Familiarity at the start', 2.6, (r) => h('div', { class: `tc num${r.fam.start === null ? ' dash' : ''}` }, r.fam.start ?? DASH, shortMark(r)), (r) => r.fam.start),
      col('fend', 'Now', 'Familiarity at the end', 2.5, (r) => numCell(r.fam.end), (r) => r.fam.end),
      col('fchange', 'Δ', 'Familiarity change', 2.5, (r) => deltaCell(r.fam.change, { label: 'Familiarity change' }), (r) => r.fam.change),
      col('vers', 'Vers.', 'Versatility (hidden attribute, at the end)', 2.6, (r) => numCell(Number.isInteger(r.cmp.end.attrs?.versatility) ? r.cmp.end.attrs.versatility : null, 'muted-num'), (r) => r.cmp.end.attrs?.versatility ?? null),
      { id: 'mile', head: '', label: 'Milestone', width: 5.4, static: true, render: (r) => h('div', { class: 'tc devc-mile-cell' }, r.milestones.map((m) => h('span', { class: `devc-mile${/Lost|Below/.test(m) ? ' bad' : ''}` }, m))) }];
    return [h('div', { class: 'devc-pos-top' }, h('div', { class: 'field' }, h('label', { class: 'field-label', for: 'devc-pos' }, 'Position'), sel), S.posCode === 'all' ? null : toggle),
      !anyHistory ? h('p', { class: 'devc-note' }, 'Historical positional familiarity isn’t available for these players and dates.') : null,
      items.length ? tableFor('positions', (last.items = sorted('positions', items, cols)), cols)
        : h('div', { class: 'empty' }, h('p', { class: 'empty-title' }, S.posCode === 'all' ? 'No familiarity changes' : 'No players'))];
  }

  function alerts(rows) {
    const all = rows.flatMap((r) => alertsFor(index, r.cmp).map((a) => ({ ...a, row: r })));
    const count = Object.fromEntries(ALERT_CATEGORIES.map((c) => [c.id, all.filter((a) => a.category === c.id).length]));
    const chips = h('div', { class: 'devc-periods devc-alert-cats', role: 'radiogroup', 'aria-label': 'Alert category' },
      [{ id: 'all', label: 'All' }, ...ALERT_CATEGORIES].map((c) => h('button', {
        type: 'button', role: 'radio', class: `devc-period${S.alertCat === c.id ? ' on' : ''}`, 'aria-checked': String(S.alertCat === c.id), dataset: { cat: c.id },
        onclick: () => { S.alertCat = c.id; draw(); },
      }, `${c.label} (${c.id === 'all' ? all.length : count[c.id]})`)));
    const shown = all.filter((a) => S.alertCat === 'all' || a.category === S.alertCat);
    const groups = ALERT_CATEGORIES.map((c) => ({ c, items: sortBy(shown.filter((a) => a.category === c.id), (a) => a.change ?? a.end, c.id === 'regressing' || c.id === 'positionLost' || c.id === 'personality' ? 'asc' : 'desc', (x, y) => byNameTie(x.row, y.row)) })).filter((g) => g.items.length);
    const card = (a) => {
      const r = a.row;
      const metric = a.category.startsWith('position') || a.category === 'naturalAcquired' ? `Familiarity at ${formatPositions([a.metric])}` : a.metric;
      const text = a.text.replace('{pos}', formatPositions([a.metric]));
      return h('li', { class: 'devc-alert', dataset: { cat: a.category, key: r.key } },
        h('div', { class: 'devc-alert-head' },
          r.pid ? h('a', { class: 'devc-alert-name', href: linkWithFrom(`/player/${encodeURIComponent(r.pid)}`, HERE) }, r.name.main) : h('span', { class: 'devc-alert-name' }, r.name.main),
          h('span', { class: 'devc-alert-meta' }, `Age ${r.age ?? DASH} · CA ${r.cmp.caEnd ?? DASH} · PA ${r.cmp.pa ?? DASH}`)),
        h('p', { class: 'devc-alert-text' }, text),
        h('p', { class: 'devc-alert-vals' },
          h('span', {}, metric), a.start !== null ? h('span', {}, `${a.start} → ${a.end}`) : h('span', {}, String(a.end)),
          a.change !== null ? h('span', { class: `d-${toneOf(a.change, a.category === 'personality' ? 'positive' : 'positive')}` }, signed(a.change)) : null),
        h('p', { class: 'devc-alert-dates' }, a.basis === 'six' ? `Six-month check · ${shortDate(a.from)} → ${shortDate(a.to)}` : a.basis === 'current' ? `At ${shortDate(a.to)}` : `Comparison period · ${shortDate(a.from)} → ${shortDate(a.to)}`));
    };
    last.items = groups.flatMap((g) => g.items);
    return [chips,
      shown.length ? h('div', { class: 'devc-alerts' }, groups.map((g) => h('section', { class: 'devc-alert-group', dataset: { cat: g.c.id } },
        h('h3', { class: 'devc-alert-title' }, g.c.label, h('span', { class: 'devc-alert-basis' }, g.c.basis === 'six' ? 'six-month check' : g.c.basis === 'current' ? 'at To' : 'comparison period')),
        h('ul', { class: 'devc-alert-list', role: 'list' }, g.items.map(card)))))
        : h('div', { class: 'empty' }, h('p', { class: 'empty-title' }, 'No alerts'))];
  }

  const emptyRows = () => h('div', { class: 'empty' }, h('p', { class: 'empty-title' }, 'No players'), h('p', { class: 'muted' }, 'No players match the current filters.'));

  // ---- Export (what the active tab shows) ----
  let last = null; // { tab, from, to, items (as shown) }
  function openExport() {
    if (!last) return;
    const tags = (id) => tagById(id)?.name || 'Deleted tag';
    const filters = [
      `Squads: ${popCache.teams.filter((t) => s.squads.includes(t.key)).map((t) => t.label).join(', ') || 'none'}`,
      ...filterChips(s.filters, tags).map((c) => c.text),
      s.dev.caMin !== null || s.dev.caMax !== null ? `CA change ${s.dev.caMin ?? '…'} to ${s.dev.caMax ?? '…'}` : null,
      s.dev.remMin !== null || s.dev.remMax !== null ? `Remaining potential ${s.dev.remMin ?? '…'} to ${s.dev.remMax ?? '…'}` : null,
      s.dev.status !== 'all' ? `Status: ${STATUSES.find((x) => x.id === s.dev.status).label}` : null,
      s.dev.full ? 'Require full comparison period' : null,
    ].filter(Boolean);
    if (!last.items.length) return;
    const data = { ...last, club: model.club?.name, search: S.search.trim(), filters, sort: S.sorts[last.tab] || null, index, cat,
      attr: S.attr, rolePos: S.rolePos, ip: S.ip, oop: S.oop, roleFam: S.roleFam, posCode: S.posCode, changesOnly: S.changesOnly, alertCat: S.alertCat };
    const built = buildDevPrompt(data);
    openTextExportSheet({ count: `${plural(built.players, 'player')} · ${TABS.find((t) => t.id === last.tab).label}${last.tab === 'alerts' ? ` · ${plural(last.items.length, 'alert')}` : ''}`, countData: String(built.players),
      build: (q) => buildDevPrompt(data, q).text, fileName: `SquadLab-Development-${last.tab}-${last.from}-${last.to}.txt` });
  }

  // ---- Draw ----
  async function draw({ keepFocus = false } = {}) {
    const to = resolveTo();
    const from = resolveFrom(to);
    const pop = await population(to);
    if (!s) s = loadSettings(pop.teams.map((t) => t.key));
    const rows = computeRows(pop, from, to);
    const tabs = h('div', { class: 'seg seg-fill devc-tabs', role: 'tablist', 'aria-label': 'Development' },
      TABS.map((t) => h('button', { type: 'button', role: 'tab', class: `seg-btn${S.tab === t.id ? ' on' : ''}`, 'aria-selected': String(S.tab === t.id), dataset: { tab: t.id },
        onclick: () => { S.tab = t.id; draw(); } }, t.label)));
    last = { tab: S.tab, from, to, items: [] };
    const content = S.tab === 'overview' ? overview(rows, from, to) : S.tab === 'attributes' ? attributes(rows)
      : S.tab === 'roles' ? roles(rows) : S.tab === 'positions' ? positions(rows) : alerts(rows);
    exportBtn.disabled = !last.items.length;
    const focused = keepFocus && document.activeElement?.id === 'devc-search' ? document.activeElement.selectionStart : null;
    body.replaceChildren(periodControls(from, to), tabs, filterControls(pop), ...[].concat(content).filter(Boolean));
    if (focused !== null) { const i = body.querySelector('#devc-search'); i.focus(); i.setSelectionRange(focused, focused); }
  }
  await draw();
  return { title: 'Development', back: '#/', pageClass: 'page-devc', headerActions: [exportBtn], body };
}
