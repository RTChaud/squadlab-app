// Shared Squad / Shortlists / Tags browser: Search, Filters and View around the
// player table. Each screen passes in its selected source's players; this
// component never adds players from elsewhere.
//
// Remembered per section (Squad, Shortlists, Tags): the configuration (filters,
// columns, role attribute columns, sort, change baseline) and active saved view — stored with the
// career, so it is in backups. Search text and horizontal scroll are kept for
// the session so Back from a profile restores them; vertical scroll is
// restored by the app shell.

import { h, icon } from '../dom.js';
import {
  getModel, getCareer, playerKeyOf, squadSlotsFor, tagsForPlayer, listTags, tagById,
  getListSection, getListPrefs, setListSection, createListView, updateListView, renameListView, deleteListView,
  getCareerMetrics, plannedArrivalFor,
} from '../../store.js';
import { resolveTeams, TEAM_SLOTS, formatGameDate as fmt } from '../../data/snapshot.js';
import { SLOT_IDS } from '../../data/lineups.js';
import { resolveNation, loadNations } from '../../data/nations.js';
import {
  buildRow, matchesSearch, matchesFilters, filterChips, activeFilterCount, sortRows, sortableKeys,
  columnDef, defaultConfig, sanitizeConfig, sameConfig, emptyFilters, buildDevContext, DEFAULT_VIEW_ID,
  builtinView, builtinViewsFor, builtinColumns, viewPart,
  nationOptions, clubOptions, NO_CLUB, tacticPoolFilters, reconcileRoleFilter, reconcileRoleCols, displayColumns, DEFAULT_SORT,
} from '../../data/listView.js';
import { loadRoleCatalogue, resolveSavedRole } from '../../data/roles.js';
import { PlayerTable } from './playerTable.js';
import { openFilterSheet } from './filterSheet.js';
import { openViewSheet } from './viewSheet.js';
import { ListExportButton } from './listExportSheet.js';

const session = {}; // section → { search, scrollX, source }

/** Start a section's next visit with an empty search (e.g. Tactic → Shortlists → All). */
export function clearBrowserSearch(section) {
  if (session[section]) { session[section].search = ''; session[section].scrollX = 0; }
}

/**
 * Row context shared by the browser and anything that must count rows the same
 * way (Tactic's match count). `older`: Map player → game date for members only
 * found in an earlier snapshot.
 */
export function browserRowContext(model, older = new Map()) {
  const careerId = getCareer()?.careerId;
  const teamByUid = new Map();
  for (const t of resolveTeams(model)) for (const p of t.players) if (!teamByUid.has(p.uid)) teamByUid.set(p.uid, { key: t.key, label: t.label, short: t.short });
  return {
    keyOf: playerKeyOf,
    slotsOf: squadSlotsFor,
    tagsOf: (key) => (key ? tagsForPlayer(key) : []),
    // Squad membership comes from the latest snapshot, so older records have none;
    // a planned arrival shows his intended squad (marked planned).
    teamOf: (p) => {
      if (older.has(p)) return null;
      const t = teamByUid.get(p.uid);
      if (t) return t;
      const plan = plannedArrivalFor(playerKeyOf(p));
      const team = plan && TEAM_SLOTS.find((x) => x.key === plan.squad);
      return team ? { key: team.key, label: team.label, short: team.short, planned: true } : null;
    },
    plannedOf: (key) => plannedArrivalFor(key),
    // Contract dates are measured from the row's own snapshot.
    gameDateOf: (p) => (older.has(p) ? older.get(p) : model.gameDate),
    nationsOf: (p) => [p.nation_id, ...(Array.isArray(p.second_nation_ids) ? p.second_nation_ids : [])]
      .filter(Number.isInteger).map((id) => resolveNation(id, careerId)).filter(Boolean)
      .filter((n, i, all) => all.findIndex((x) => x.name === n.name) === i),
    primaryNationOf: (p) => (Number.isInteger(p.nation_id) ? resolveNation(p.nation_id, careerId) : null),
  };
}

/**
 * @param {object} o
 *   section 'squad' | 'shortlists' | 'tags' | 'lineups' | 'clubs', source (stable id of the selected squad/list/tag/lineup),
 *   sourceName, players (members; latest snapshot unless listed in `older`),
 *   older (Map player → game date, for members only found in an earlier snapshot),
 *   selectionName (plain name of the selection, for Copy for ChatGPT; defaults to sourceName),
 *   from (route to return to), emptyTitle, emptyText,
 *   nationPool: 'source' (default: every player in the selected squad/list/tag) or
 *     'tactic' (Tactic results: the players at the filtered position and roles)
 *   lineup: { name, tier, slotOf(key) → slot id } — a lineup's players: always in slot
 *     order (GK, RB, …, ST), XI shows the slot in this lineup, and only View is offered
 *     (no search, filters or sorting).
 */
export async function PlayerBrowser(o) {
  const model = getModel();
  const [metrics, cat] = await Promise.all([getCareerMetrics(), loadRoleCatalogue(), loadNations()]);
  // Saved role filters follow the role catalogue (migrated ids, cleared roles, current key attributes).
  const resolveRole = (position, phase, id) => (cat && !cat.error ? resolveSavedRole(cat, position, phase, id).role : null);
  const resolveRoleId = (position, phase, id) => (cat && !cat.error ? resolveSavedRole(cat, position, phase, id).id : id);
  const withRoles = (c) => {
    if (!c || !cat || cat.error) return c;
    const f = c.filters?.roles ? reconcileRoleFilter(c.filters, resolveRole) : c.filters;
    const out = reconcileRoleCols(f === c.filters ? c : { ...c, filters: f }, resolveRoleId);
    return out;
  };
  /** Displayed columns: manual ones, then the selected roles' key attributes (View → Role attributes). */
  const shown = (c) => displayColumns(c, resolveRole);

  const ses = session[o.section] || (session[o.section] = { search: '', scrollX: 0, source: null });
  const sourceChanged = ses.source !== null && ses.source !== o.source;
  if (sourceChanged) ses.scrollX = 0;
  ses.source = o.source;

  // ---- Rows (built once per render) -------------------------------------------------
  const older = o.older || new Map();
  const rowCtx = browserRowContext(model, older);
  const lineup = o.lineup || null;
  // o.exclude: { label, on, test(player), set(on) } — a tick box in the Filters sheet (not a filter).
  const excl = o.exclude || null;
  const everyRow = o.players.map((p) => {
    const row = buildRow(p, rowCtx);
    if (older.has(p)) row.note = `Last recorded ${fmt(older.get(p))}`;
    if (lineup) {
      const slot = lineup.slotOf(row.key);
      row.slots = slot ? [{ tier: lineup.tier || 0, slot, lineupName: lineup.name }] : [];
      row.lineupRank = slot ? SLOT_IDS.indexOf(slot) : SLOT_IDS.length;
    }
    if (excl) row.excluded = !!excl.test(p);
    return row;
  });
  const rowsFor = (on) => (excl && on ? everyRow.filter((r) => !r.excluded) : everyRow);
  const allRows = rowsFor(excl?.on);

  // ---- State helpers ---------------------------------------------------------------------
  const current = () => getListSection(o.section);
  const config = () => current().config;
  const savedView = (id) => getListPrefs().views.find((v) => v.id === id) || null;
  // A view sets columns, role attributes and the change baseline; search, filters
  // and sort are left as they are. Reset restores the selected view's part.
  const viewRef = (viewId) => {
    if (builtinView(viewId)) return viewPart({ ...defaultConfig(o.section), columns: builtinColumns(viewId, o.section) });
    const saved = savedView(viewId);
    return viewPart(saved ? withRoles(sanitizeConfig(saved.config, o.section)) : defaultConfig(o.section));
  };
  const withView = (cfg, viewId) => sanitizeConfig({ ...cfg, ...viewRef(viewId) }, o.section);
  const isModified = () => !sameConfig(viewPart(config()), viewPart(withView(config(), current().viewId)));
  const viewName = () => builtinView(current().viewId)?.name || savedView(current().viewId)?.name || 'Overview';

  function setConfig(next) {
    setListSection(o.section, { config: sanitizeConfig(next, o.section) });
    refresh();
  }

  // ---- Nationality options: the view's player pool, not the filtered results ---------------
  const poolRows = (f) => (o.nationPool === 'tactic' ? allRows.filter((r) => matchesFilters(r, tacticPoolFilters(f))) : allRows);
  const countriesFor = (f) => nationOptions(poolRows(f));
  const clubsFor = (f) => clubOptions(poolRows(f));
  // In the Filters sheet the two long lists only offer what the other filters leave:
  // countries of players matching every filter except Nationality (clubs likewise).
  // Ticked entries stay listed even when nobody matches them any more.
  const sortName = (a, b) => (a === NO_CLUB ? 1 : b === NO_CLUB ? -1 : a.localeCompare(b, 'en-GB', { sensitivity: 'base', numeric: true }));
  const narrowed = (f, key, options) => {
    const pool = poolRows(f);
    const fit = options(pool.filter((r) => matchesFilters(r, { ...f, [key]: [] })));
    const have = new Set(fit.map((x) => x.name));
    const kept = options(pool).filter((x) => f[key].includes(x.name) && !have.has(x.name));
    return kept.length ? [...fit, ...kept].sort((x, y) => sortName(x.name, y.name)) : fit;
  };

  // ---- Controls ---------------------------------------------------------------------------
  const searchInput = h('input', {
    type: 'search', class: 'bsearch-input', placeholder: 'Search', 'aria-label': `Search ${o.sourceName}`,
    autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', enterkeyhint: 'search', value: ses.search,
    oninput: (e) => { ses.search = e.target.value; clearBtn.hidden = !ses.search; refresh(); },
    onkeydown: (e) => { if (e.key === 'Enter') e.target.blur(); },
  });
  searchInput.value = ses.search;
  const clearBtn = h('button', {
    type: 'button', class: 'bsearch-clear', 'aria-label': 'Clear search', hidden: !ses.search,
    onclick: () => { ses.search = ''; searchInput.value = ''; clearBtn.hidden = true; refresh(); searchInput.focus(); },
  }, '×');
  const filtersBtn = h('button', {
    type: 'button', class: 'tool-btn', 'aria-haspopup': 'dialog',
    onclick: () => openFilterSheet({
      filters: config().filters,
      tags: listTags(),
      nations: (filters) => narrowed(filters, 'nations', nationOptions),
      clubs: (filters) => narrowed(filters, 'clubs', clubOptions),
      // Live match count for the draft: the selected squad/list and the current search.
      count: (filters, on) => rowsFor(excl ? on : false).filter((r) => (!ses.search.trim() || matchesSearch(r, ses.search)) && matchesFilters(r, filters)).length,
      toggle: excl ? { label: excl.label, on: !!excl.on } : null,
      onApply: (filters, on) => {
        setConfig({ ...config(), filters });
        if (excl && on !== !!excl.on) excl.set(on); // redraws the page with it
      },
    }),
  });
  const viewBtn = h('button', {
    type: 'button', class: 'tool-btn', 'aria-haspopup': 'dialog',
    onclick: () => openViewSheet(viewApi),
  });
  const tools = lineup ? null // View sits beside the count instead
    : h('div', { class: 'btools' },
      h('div', { class: 'bsearch' }, icon('search', 'icon bsearch-icon'), searchInput, clearBtn),
      filtersBtn, viewBtn);

  const chipsEl = h('div', { class: 'bchips' });
  const metaEl = h('div', { class: 'bmeta' });
  const tableHost = h('div', { class: 'btable' });
  const live = h('p', { class: 'sr-only', 'aria-live': 'polite' });

  // ---- Saved-view API for the View sheet ---------------------------------------------------
  const viewApi = {
    section: o.section,
    latestDate: model.gameDate,
    earlierDates: buildDevContext(metrics, model.gameDate, 'first').earlierDates,
    state: () => ({ config: config(), display: shown(config()), viewId: current().viewId, viewName: viewName(), modified: isModified(), views: getListPrefs().views, builtins: builtinViewsFor(o.section) }),
    catalogue: cat,
    setConfig: (c) => setConfig(c),
    applyView: (id) => {
      // Columns only: the squad/shortlist, search, filters and sort stay.
      setListSection(o.section, { viewId: id, config: withView(config(), id) });
      refresh();
    },
    reset: () => {
      setListSection(o.section, { config: withView(config(), current().viewId) });
      refresh();
    },
    saveAs: async (name) => {
      const v = await createListView(name, config());
      await setListSection(o.section, { viewId: v.id });
      refresh();
    },
    saveChanges: async () => { await updateListView(current().viewId, config()); refresh(); },
    rename: async (id, name) => { await renameListView(id, name); refresh(); },
    remove: async (id) => { await deleteListView(id); refresh(); },
  };

  // ---- Copy for ChatGPT: exactly what the table shows (same rows, columns, order) -------------
  let shownState = null; // set by refresh()
  const exportBtn = ListExportButton(() => {
    if (!shownState || !shownState.rows.length) return null;
    const { cfg, rows, disp, sort, dev, chips } = shownState;
    const rc = cfg.roleCols;
    return {
      section: o.section, selection: o.selectionName || o.sourceName,
      club: model.club?.name || null, gameDate: model.gameDate,
      search: lineup ? '' : ses.search.trim(), filters: chips.map((c) => c.label),
      sort, rows, total: allRows.length, columns: disp.columns, auto: disp.auto,
      dev, baseline: cfg.baseline,
      roleCols: rc?.position ? {
        position: rc.position,
        roles: { in_possession: rc.in_possession ? resolveRole(rc.position, 'in_possession', rc.in_possession) : null,
          out_of_possession: rc.out_of_possession ? resolveRole(rc.position, 'out_of_possession', rc.out_of_possession) : null },
      } : null,
    };
  });

  // ---- Render the dynamic parts ----------------------------------------------------------------
  let table = null;

  function refresh() {
    let cfg = config();
    const reconciled = withRoles(cfg);
    if (reconciled !== cfg) {
      setListSection(o.section, { config: sanitizeConfig(reconciled, o.section) });
      cfg = config();
    }
    // A new pool (other squad, shortlist, position or role) drops selected countries it doesn't contain.
    if (cfg.filters.nations.length) {
      const available = new Set(countriesFor(cfg.filters).map((n) => n.name));
      const kept = cfg.filters.nations.filter((n) => available.has(n));
      if (kept.length !== cfg.filters.nations.length) {
        setListSection(o.section, { config: sanitizeConfig({ ...cfg, filters: { ...cfg.filters, nations: kept } }, o.section) });
        cfg = config();
      }
    }
    if (cfg.filters.clubs.length) {
      const available = new Set(clubsFor(cfg.filters).map((c) => c.name));
      const kept = cfg.filters.clubs.filter((n) => available.has(n));
      if (kept.length !== cfg.filters.clubs.length) {
        setListSection(o.section, { config: sanitizeConfig({ ...cfg, filters: { ...cfg.filters, clubs: kept } }, o.section) });
        cfg = config();
      }
    }
    const f = lineup ? emptyFilters() : cfg.filters; // a lineup is shown whole
    const disp = shown(cfg);
    // The sort key must be a displayed column (or Squad slot / Nationality); otherwise the default.
    const sortable = sortableKeys(disp.columns, cfg.sort.key);
    const sort = lineup ? { key: 'lineup', dir: 'asc' }
      : sortable.includes(cfg.sort.key) ? cfg.sort : (disp.columns.includes('ca') ? { ...DEFAULT_SORT } : { key: 'name', dir: 'asc' });
    const nFilters = activeFilterCount(f);
    filtersBtn.replaceChildren(...[icon('settings'), 'Filters', nFilters ? h('span', { class: 'count-badge' }, String(nFilters)) : null].filter(Boolean));
    filtersBtn.setAttribute('aria-label', nFilters ? `Filters, ${nFilters} active` : 'Filters');
    const modified = isModified();
    const vName = viewName();
    viewBtn.replaceChildren(...[icon('columns'), h('span', { class: 'view-btn-name' }, current().viewId === DEFAULT_VIEW_ID ? 'View' : vName), modified ? h('span', { class: 'mod-dot', 'aria-hidden': 'true' }) : null].filter(Boolean));
    viewBtn.setAttribute('aria-label', `View: ${vName}${modified ? ' (modified)' : ''}`);

    // Results
    const dev = buildDevContext(metrics, model.gameDate, cfg.baseline);
    const filtered = lineup ? allRows : allRows.filter((r) => (!ses.search.trim() || matchesSearch(r, ses.search)) && matchesFilters(r, f));
    const sorted = lineup ? [...filtered].sort((a, b) => a.lineupRank - b.lineupRank) : sortRows(filtered, sort, dev);
    const total = allRows.length;
    const narrowed = !lineup && (!!ses.search.trim() || nFilters > 0);

    // Chips for active filters
    const chips = lineup ? [] : filterChips(f, (id) => tagById(id)?.name);
    chipsEl.hidden = !chips.length;
    chipsEl.replaceChildren(...[
      ...chips.map((c) => h('span', { class: `chip fchip${c.tiers ? ' tiers' : ''}${c.role ? ' fchip-role' : ''}` },
        c.tiers ? c.tiers.map((t) => h('span', { class: `xi-dot t${t}`, 'aria-hidden': 'true' })) : null,
        h('span', { class: 'fchip-text' }, c.text),
        h('button', { type: 'button', class: 'chip-x', 'aria-label': `Remove filter: ${c.label}`, onclick: () => setConfig({ ...cfg, filters: c.remove() }) }, '×'))),
      chips.length ? h('button', { type: 'button', class: 'chip-clear', onclick: () => setConfig({ ...cfg, filters: emptyFilters() }) }, 'Clear filters') : null,
    ].filter(Boolean));

    // Count + sort
    // Nationality has its own A–Z and Z–A entries; other keys use the direction button.
    const sortKeys = sortable.filter((k) => k !== 'nat');
    const sortValueOf = sort.key === 'nat' ? `nat:${sort.dir}` : sort.key;
    const sortSel = h('select', {
      class: 'select select-sm', 'aria-label': 'Sort by',
      onchange: (e) => {
        const v = e.target.value;
        if (v.startsWith('nat:')) { setConfig({ ...cfg, sort: { key: 'nat', dir: v.slice(4) } }); return; }
        const c = columnDef(v); setConfig({ ...cfg, sort: { key: c.id, dir: c.dir } });
      },
    }, [
      ...sortKeys.map((k) => h('option', { value: k, selected: k === sortValueOf }, `Sort: ${k === 'xi' ? 'Squad slot' : columnDef(k).label}`)),
      h('option', { value: 'nat:asc', selected: sortValueOf === 'nat:asc' }, 'Sort: Nationality A–Z'),
      h('option', { value: 'nat:desc', selected: sortValueOf === 'nat:desc' }, 'Sort: Nationality Z–A'),
    ]);
    const dirBtn = h('button', {
      type: 'button', class: 'tool-btn', 'aria-label': sort.dir === 'asc' ? 'Ascending — switch to descending' : 'Descending — switch to ascending',
      onclick: () => setConfig({ ...cfg, sort: { ...sort, dir: sort.dir === 'asc' ? 'desc' : 'asc' } }),
    }, sort.dir === 'asc' ? '▲' : '▼');
    const countText = narrowed ? `${sorted.length} of ${total} player${total === 1 ? '' : 's'}` : `${total} player${total === 1 ? '' : 's'}`;
    const devCols = disp.columns.filter((id) => columnDef(id)?.dev);
    metaEl.replaceChildren(
      h('div', { class: 'bcount' },
        h('span', { class: 'bcount-n' }, countText),
        devCols.length ? h('span', { class: 'bcount-dev' }, cfg.baseline === 'first'
          ? `Changes: first recorded → ${fmt(model.gameDate)}` : `Changes: ${fmt(cfg.baseline)} → ${fmt(model.gameDate)}`) : null),
      lineup ? h('div', { class: 'bsort' }, viewBtn) : h('div', { class: 'bsort' }, sortSel, dirBtn));
    live.textContent = countText;
    shownState = { cfg, rows: sorted, disp, sort, dev, chips };
    exportBtn.update(sorted.length > 0);

    // Table or empty state
    const keepX = ses.scrollX;
    if (!total) {
      table = null;
      tableHost.replaceChildren(h('div', { class: 'empty' },
        h('p', { class: 'empty-title' }, o.emptyTitle || 'No players'),
        o.emptyText ? h('p', { class: 'empty-text' }, o.emptyText) : null));
    } else if (!sorted.length) {
      table = null;
      tableHost.replaceChildren(h('div', { class: 'empty' },
        h('p', { class: 'empty-title' }, 'No players match'),
        h('p', { class: 'empty-text' }, `${ses.search.trim() ? `“${ses.search.trim()}”` : 'The current filters'}${ses.search.trim() && nFilters ? ' with the current filters' : ''} match none of the ${total} players in ${o.sourceName}.`),
        h('div', { class: 'tool-row center' },
          ses.search.trim() ? h('button', { type: 'button', class: 'btn btn-secondary', onclick: () => clearBtn.click() }, 'Clear search') : null,
          nFilters ? h('button', { type: 'button', class: 'btn btn-secondary', onclick: () => setConfig({ ...cfg, filters: emptyFilters() }) }, 'Clear filters') : null)));
    } else {
      table = PlayerTable({
        rows: sorted, columns: disp.columns, auto: disp.auto, sort, dev, from: o.from,
        onSort: lineup ? null : (id) => {
          const c = columnDef(id);
          const next = sort.key === id ? { key: id, dir: sort.dir === 'asc' ? 'desc' : 'asc' } : { key: id, dir: c.dir };
          setConfig({ ...cfg, sort: next });
        },
        onScrollX: (x) => { ses.scrollX = x; },
      });
      tableHost.replaceChildren(table);
      if (keepX) requestAnimationFrame(() => table?.restoreScrollX(keepX));
    }
  }

  refresh();
  // A newly selected squad/shortlist starts at the top (filters and view are kept).
  if (sourceChanged) requestAnimationFrame(() => window.scrollTo(0, 0));

  const el = h('div', { class: 'browser' }, ...[tools, chipsEl, metaEl, live, tableHost].filter(Boolean));
  el.headerActions = [exportBtn]; // shown left of Home by the app shell
  return el;
}
