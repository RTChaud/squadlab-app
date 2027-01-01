// Management → Successors (#/management/successors): every player chosen as a
// successor to someone, once each (by persistent key), with the players he'd
// replace under his name. Read straight from the successor relationships the
// player-level Successors pages manage (store: getSuccessors), so adding or
// removing one there shows here at once. Player data comes from the newest
// snapshot, or a player's last recorded one when he's no longer in it.
//
// Search, External only, Replacing (one player being replaced), Filters (the
// usual Squad/Shortlists sheet) and Sort are kept: search for the session, the
// rest in the "successorsList" preference.

import { h, icon } from '../dom.js';
import { getCareer, getModel, getPrefSync, setPref, resolvePlayers, getAllSuccessors, listTags, tagById } from '../../store.js';
import { buildRow, matchesSearch, matchesFilters, filterChips, activeFilterCount, emptyFilters, sanitizeFilters, nationOptions, clubOptions } from '../../data/listView.js';
import { isClubOwned, normalizeSearch } from '../../data/players.js';
import { formatPositions } from '../../data/positions.js';
import { askingPrice } from '../../data/contract.js';
import { formatMoneyCompact } from '../../data/money.js';
import { loadNations } from '../../data/nations.js';
import { browserRowContext } from '../components/playerBrowser.js';
import { openFilterSheet } from '../components/filterSheet.js';
import { linkWithFrom } from '../../router.js';

const HERE = '/management/successors';
const PREF = 'successorsList';
const collator = new Intl.Collator('en-GB', { sensitivity: 'base', numeric: true });

export const SORTS = [
  { id: 'pa', label: 'PA', dir: 'desc', num: true },
  { id: 'ca', label: 'CA', dir: 'desc', num: true },
  { id: 'age', label: 'Age', dir: 'asc', num: true },
  { id: 'value', label: 'Value', dir: 'desc', num: true },
  { id: 'name', label: 'Player', dir: 'asc' },
  { id: 'pos', label: 'Position', dir: 'asc', num: true },
  { id: 'club', label: 'Club', dir: 'asc' },
  { id: 'replaced', label: 'Replacing', dir: 'asc' },
];
const SORT_BY_ID = Object.fromEntries(SORTS.map((x) => [x.id, x]));

function readPrefs() {
  const p = getPrefSync(PREF, null) || {};
  const sort = SORT_BY_ID[p.sort?.key] ? { key: p.sort.key, dir: p.sort.dir === 'asc' ? 'asc' : 'desc' } : { key: 'pa', dir: 'desc' };
  return { external: p.external === true, replacing: typeof p.replacing === 'string' ? p.replacing : '', sort, filters: sanitizeFilters(p.filters) };
}
const session = { search: '' };

/** Sort value of a row (null = unknown, always last). */
function sortValue(r, key) {
  switch (key) {
    case 'pa': return r.pa;
    case 'ca': return r.ca;
    case 'age': return r.age;
    case 'value': return r.value;
    case 'name': return r.sortName;
    case 'pos': return r.positions.sortKey === 999 ? null : r.positions.sortKey;
    case 'club': return r.club;
    case 'replaced': return r.owners[0]?.name ?? null;
    default: return null;
  }
}

/** Rows sorted by `sort`; missing values last whatever the direction; PA then CA then name break ties. */
export function sortSuccessorRows(rows, sort) {
  const cmp = (a, b, key, dir) => {
    const x = sortValue(a, key), y = sortValue(b, key);
    if (x === null && y === null) return 0;
    if (x === null) return 1;
    if (y === null) return -1;
    const c = typeof x === 'number' ? x - y : collator.compare(x, y);
    return dir === 'asc' ? c : -c;
  };
  return [...rows].sort((a, b) => cmp(a, b, sort.key, sort.dir) || cmp(a, b, 'pa', 'desc') || cmp(a, b, 'ca', 'desc') || cmp(a, b, 'name', 'asc'));
}

/** Player rows for every successor: { …buildRow, owners: [{ key, pid, name }], internal, value, current }. */
async function buildRows() {
  const model = getModel();
  const careerId = getCareer()?.careerId;
  const pairs = getAllSuccessors(); // [{ owner, successor }]
  const keys = [...new Set(pairs.flatMap((x) => [x.owner, x.successor]))];
  const found = new Map((await resolvePlayers(keys)).map((x) => [x.key, x]));
  const older = new Map([...found.values()].filter((x) => !x.current).map((x) => [x.player, x.gameDate]));
  const ctx = browserRowContext(model, older);
  const pidOf = (k) => k.slice(careerId.length + 1);
  const ownerName = new Map();
  for (const k of new Set(pairs.map((x) => x.owner))) {
    const f = found.get(k);
    ownerName.set(k, f ? buildRow(f.player, ctx).name.main : null);
  }
  const bySuccessor = new Map();
  for (const { owner, successor } of pairs) {
    if (!bySuccessor.has(successor)) bySuccessor.set(successor, []);
    const list = bySuccessor.get(successor);
    if (!list.some((o) => o.key === owner)) list.push({ key: owner, pid: pidOf(owner), name: ownerName.get(owner) || 'Unknown player' });
  }
  const rows = [];
  for (const [key, owners] of bySuccessor) {
    const f = found.get(key);
    if (!f) continue; // not in any stored snapshot: the relationship is kept, there's just nothing to show
    const r = buildRow(f.player, ctx);
    owners.sort((a, b) => collator.compare(a.name, b.name));
    const natural = Array.isArray(f.player.natural_positions) ? f.player.natural_positions : [];
    const value = askingPrice(f.player).amount;
    rows.push({
      ...r, owners, current: f.current,
      // Internal = at the club in the newest snapshot (club ownership, loans included); otherwise external.
      internal: f.current && isClubOwned(f.player, model.raw),
      pos: natural.length ? formatPositions([natural[0]]) : null,
      value: typeof value === 'number' && Number.isFinite(value) ? value : null,
      search: normalizeSearch(`${r.search} ${r.club || ''} ${f.player.club_name || ''} ${owners.map((o) => o.name).join(' ')}`),
    });
  }
  return rows;
}

/** The usual Squad / Shortlists filters. */
const matches = (r, f) => matchesFilters(r, f);

export async function SuccessorsListView() {
  await loadNations();
  let prefs = readPrefs();
  let all = await buildRows();
  const save = (patch) => { prefs = { ...prefs, ...patch }; setPref(PREF, prefs); refresh(); };

  // ---- Controls -----------------------------------------------------------------------------
  const searchInput = h('input', {
    type: 'search', class: 'bsearch-input', id: 'sl-search', placeholder: 'Search', 'aria-label': 'Search successors',
    autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', enterkeyhint: 'search', value: session.search,
    oninput: (e) => { session.search = e.target.value; clearBtn.hidden = !session.search; refresh(); },
    onkeydown: (e) => { if (e.key === 'Enter') e.target.blur(); },
  });
  searchInput.value = session.search;
  const clearBtn = h('button', {
    type: 'button', class: 'bsearch-clear', 'aria-label': 'Clear search', hidden: !session.search,
    onclick: () => { session.search = ''; searchInput.value = ''; clearBtn.hidden = true; refresh(); searchInput.focus(); },
  }, '×');
  const extBox = h('input', { type: 'checkbox', class: 'fnat-box', id: 'sl-external', checked: prefs.external, onchange: (e) => save({ external: e.target.checked }) });
  // The players being replaced (A–Z); a remembered choice that no longer has successors counts as none.
  const ownersAll = [...new Map(all.flatMap((r) => r.owners).map((o) => [o.pid, o])).values()].sort((a, b) => collator.compare(a.name, b.name));
  const replacing = () => (ownersAll.some((o) => o.pid === prefs.replacing) ? prefs.replacing : '');
  const pool = () => all.filter((r) => (!prefs.external || !r.internal) && (!replacing() || r.owners.some((o) => o.pid === replacing())));
  const replacingSel = h('select', {
    class: 'select select-sm sl-replacing', id: 'sl-replacing', 'aria-label': 'Replacing',
    onchange: (e) => save({ replacing: e.target.value }),
  }, h('option', { value: '' }, 'Replacing: all'), ownersAll.map((o) => h('option', { value: o.pid }, o.name)));
  const searched = (rows) => (session.search.trim() ? rows.filter((r) => matchesSearch(r, session.search)) : rows);
  const narrowed = (f, key, options) => options(searched(pool()).filter((r) => matches(r, { ...f, [key]: [] })));
  const filtersBtn = h('button', {
    type: 'button', class: 'tool-btn', id: 'sl-filters', 'aria-haspopup': 'dialog',
    onclick: () => openFilterSheet({
      filters: prefs.filters, tags: listTags(),
      nations: (f) => narrowed(f, 'nations', nationOptions),
      clubs: (f) => narrowed(f, 'clubs', clubOptions),
      count: (f) => searched(pool()).filter((r) => matches(r, f)).length,
      onApply: (filters) => save({ filters }),
    }),
  });
  const tools = h('div', { class: 'sl-tools' },
    h('div', { class: 'bsearch sl-search' }, icon('search', 'icon bsearch-icon'), searchInput, clearBtn),
    h('div', { class: 'sl-row2' }, h('label', { class: 'sl-ext', for: 'sl-external' }, extBox, h('span', {}, 'External only')), replacingSel, filtersBtn));
  const chipsEl = h('div', { class: 'bchips' });
  const metaEl = h('div', { class: 'bmeta' });
  const tableEl = h('div', { class: 'sl-table', role: 'table', 'aria-label': 'Successors' });
  const body = h('div', { class: 'browser sl-page' }, tools, chipsEl, metaEl, tableEl);

  // ---- Table ----------------------------------------------------------------------------------
  const here = HERE;
  const heads = [['name', 'Player', 'sl-c-player'], ['age', 'Age', 'sl-c-num'], ['ca', 'CA', 'sl-c-num'], ['pa', 'PA', 'sl-c-num'], ['value', 'Value', 'sl-c-val']];
  function headRow(sort) {
    return h('div', { class: 'sl-head', role: 'row' }, heads.map(([id, label, cls]) => h('button', {
      type: 'button', role: 'columnheader', class: `sl-th ${cls}${sort.key === id ? ' on' : ''}`, dataset: { sort: id },
      'aria-sort': sort.key === id ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none',
      onclick: () => save({ sort: sort.key === id ? { key: id, dir: sort.dir === 'asc' ? 'desc' : 'asc' } : { key: id, dir: SORT_BY_ID[id].dir } }),
    }, h('span', {}, label), sort.key === id ? h('span', { class: 'sl-arrow', 'aria-hidden': 'true' }, sort.dir === 'asc' ? '\u25B2' : '\u25BC') : null)));
  }
  const dash = '\u2014';
  function row(r) {
    const profile = linkWithFrom(`/player/${encodeURIComponent(r.pid)}`, here);
    const nat = r.primaryNation;
    const sub = [nat ? h('span', { class: 'sl-flag', title: nat.name, 'aria-label': nat.name, role: 'img' }, nat.flag || nat.name) : null, r.pos, r.club || 'No club'].filter(Boolean);
    return h('div', {
      class: `sl-row ${r.internal ? 'internal' : 'external'}`, role: 'row', dataset: { pid: r.pid },
      // The row opens the profile; the "replacing" links handle their own taps.
      onclick: (e) => { if (!e.target.closest('a')) location.hash = profile; },
    },
      h('div', { class: 'sl-c-player', role: 'cell' },
        h('a', { class: 'sl-name', href: profile }, r.name.main),
        h('p', { class: 'sl-sub' }, sub.flatMap((x, i) => (i ? [h('span', { class: 'sl-dot', 'aria-hidden': 'true' }, '\u00b7'), x] : [x]))),
        r.owners.map((o) => h('a', {
          class: 'sl-rel', href: linkWithFrom(`/player/${encodeURIComponent(o.pid)}/successors`, here), dataset: { owner: o.pid },
          'aria-label': `Successor to ${o.name}: open ${o.name}'s Successors`,
        }, h('span', { class: 'sl-rel-arrow', 'aria-hidden': 'true' }, '\u21B3'), h('span', {}, o.name)))),
      h('span', { class: 'sl-c-num sl-age', role: 'cell' }, r.age ?? dash),
      h('span', { class: 'sl-c-num sl-ca', role: 'cell' }, r.ca ?? dash),
      h('span', { class: 'sl-c-num sl-pa', role: 'cell' }, r.pa ?? dash),
      h('span', { class: 'sl-c-val', role: 'cell' }, formatMoneyCompact(r.value) ?? dash));
  }

  function refresh() {
    const f = prefs.filters;
    const n = activeFilterCount(f);
    filtersBtn.replaceChildren(...[icon('settings'), 'Filters', n ? h('span', { class: 'count-badge' }, String(n)) : null].filter(Boolean));
    filtersBtn.setAttribute('aria-label', n ? `Filters, ${n} active` : 'Filters');
    extBox.checked = prefs.external;
    replacingSel.value = replacing();
    replacingSel.classList.toggle('on', !!replacing());
    const shown = sortSuccessorRows(searched(pool()).filter((r) => matches(r, f)), prefs.sort);
    const chips = filterChips(f, (id) => tagById(id)?.name);
    chipsEl.hidden = !chips.length;
    chipsEl.replaceChildren(...[
      ...chips.map((c) => h('span', { class: 'chip fchip' }, h('span', { class: 'fchip-text' }, c.text),
        h('button', { type: 'button', class: 'chip-x', 'aria-label': `Remove filter: ${c.label}`, onclick: () => save({ filters: c.remove() }) }, '\u00d7'))),
      chips.length ? h('button', { type: 'button', class: 'chip-clear', id: 'sl-clear', onclick: () => save({ filters: emptyFilters() }) }, 'Reset filters') : null,
    ].filter(Boolean));
    const sortSel = h('select', {
      class: 'select select-sm', id: 'sl-sort', 'aria-label': 'Sort by',
      onchange: (e) => save({ sort: { key: e.target.value, dir: SORT_BY_ID[e.target.value].dir } }),
    }, SORTS.map((x) => h('option', { value: x.id, selected: x.id === prefs.sort.key }, `Sort: ${x.label}`)));
    const dirBtn = h('button', {
      type: 'button', class: 'tool-btn', id: 'sl-dir', 'aria-label': prefs.sort.dir === 'asc' ? 'Ascending — switch to descending' : 'Descending — switch to ascending',
      onclick: () => save({ sort: { ...prefs.sort, dir: prefs.sort.dir === 'asc' ? 'desc' : 'asc' } }),
    }, prefs.sort.dir === 'asc' ? '\u25B2' : '\u25BC');
    const total = all.length;
    const narrowedCount = shown.length !== total;
    metaEl.replaceChildren(
      h('div', { class: 'bcount' }, h('span', { class: 'bcount-n', id: 'sl-count' }, narrowedCount ? `${shown.length} of ${total} successor${total === 1 ? '' : 's'}` : `${total} successor${total === 1 ? '' : 's'}`)),
      h('div', { class: 'bsort' }, sortSel, dirBtn));
    tableEl.replaceChildren(headRow(prefs.sort), ...(shown.length
      ? shown.map(row)
      : [h('div', { class: 'empty sl-empty' }, h('p', { class: 'empty-title' }, total ? 'No successors match' : 'No successors yet'))]));
  }
  refresh();

  return { title: 'Successors', back: '#/', body };
}
