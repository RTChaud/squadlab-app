// View menu for the Squad, Shortlists and Tags tables (and lineup lists), laid
// out like Filters: saved view, the current columns (drag to reorder), then a
// grid of field categories. "All fields" and each category open one searchable
// checklist inside the same sheet; ticking adds a column straight away, in the
// order picked. Changes apply immediately; a saved view is only overwritten by
// "Save changes".
//
// Role attributes: a position and up to one role per phase add those roles' key
// attribute columns after the manual ones (display only; Filters are separate).

import { h } from '../dom.js';
import { openSheet, confirmSheet } from './sheet.js';
import { promptSheet } from './promptSheet.js';
import { pictogram } from './pictograms.js';
import {
  columnDef, INFO_COLUMNS, CONTRACT_COLUMNS, ATTRIBUTE_CHOICES,
  emptyRoleCols, roleColsWithPosition, roleColsWithRole, hideColumn, addManualColumn,
} from '../../data/listView.js';
import { PHASES, positionByCode, rolesFor, NO_ROLES_TEXT } from '../../data/roles.js';
import { positionGrid, rolePickControl, POS_LABEL } from './filterSheet.js';
import { formatGameDate } from '../../data/snapshot.js';
import { normalizeSearch } from '../../data/players.js';

// ---- Field catalogue ---------------------------------------------------------------------

// Everyday words for fields whose label doesn't contain them ("wages" → Monthly salary).
const ALIASES = {
  xi: 'lineup slot first xi backup future position',
  pos: 'positions role',
  age: 'years old',
  ca: 'current ability rating',
  pa: 'potential ability',
  squad: 'team first team reserves youth loan',
  club: 'team',
  nat: 'nationality country nation flag',
  foot: 'left right strong',
  'c:expiry': 'contract end expires ends length years',
  'c:salary': 'wages wage pay earnings income',
  'c:value': 'price fee worth market valuation cost',
  'c:release': 'buyout clause minimum fee',
  'c:foreign': 'buyout clause minimum fee abroad',
  'c:champions': 'buyout clause minimum fee ucl europe',
  'c:relegation': 'buyout clause minimum fee',
  'd:ca': 'progress growth improvement delta',
};
const ATTR_ALIASES = {
  acceleration: 'speed quick', pace: 'speed quick', stamina: 'fitness endurance', natural_fitness: 'fitness',
  passing: 'pass', finishing: 'shooting scoring', long_shots: 'shooting', work_rate: 'effort', decisions: 'decision making',
};

const attrsOf = (keys) => ATTRIBUTE_CHOICES.filter((g) => keys.includes(g.key)).flatMap((g) => g.attrs);
const field = (id, extra = '') => {
  const c = columnDef(id);
  return { id, label: c.label, words: normalizeSearch(`${c.label} ${c.head || ''} ${ALIASES[id] || ''} ${extra}`) };
};
const attrField = (a, prefix) => field(`${prefix}${a.key}`, `${a.short} ${a.fullLabel} ${a.groupLabel} ${ATTR_ALIASES[a.key] || ''}${prefix === 'd:' ? ` change ${ALIASES['d:ca']}` : ''}`);

/** Picker sections, in All fields order. */
const GROUPS = [
  { id: 'profile', label: 'Player profile', fields: () => ['pos', 'age', 'ca', 'pa', 'nat', 'foot'].map((id) => field(id)) },
  { id: 'club', label: 'Squad & club', fields: () => ['xi', 'squad', 'club'].map((id) => field(id)) },
  { id: 'contract', label: 'Contract & transfer', fields: () => CONTRACT_COLUMNS.map((c) => field(c.id)) },
  { id: 'technical', label: 'Technical', fields: () => attrsOf(['technical']).map((a) => attrField(a, 'a:')) },
  { id: 'mental', label: 'Mental', fields: () => attrsOf(['mental']).map((a) => attrField(a, 'a:')) },
  { id: 'physical', label: 'Physical', fields: () => attrsOf(['physical']).map((a) => attrField(a, 'a:')) },
  { id: 'goalkeeping', label: 'Goalkeeping', fields: () => attrsOf(['goalkeeping']).map((a) => attrField(a, 'a:')) },
  { id: 'hidden', label: 'Hidden & personality', fields: () => attrsOf(['hidden', 'personality']).map((a) => attrField(a, 'a:')) },
  { id: 'changes', label: 'Changes', fields: () => [field('d:ca'), ...ATTRIBUTE_CHOICES.flatMap((g) => g.attrs).map((a) => attrField(a, 'd:'))] },
];
const groupById = (id) => GROUPS.find((g) => g.id === id);

/** The eight tiles; each opens the picker on its sections (Role attributes: the position grid). */
const CATEGORIES = [
  { id: 'profile', label: 'Player profile', icon: 'ability', groups: ['profile'] },
  { id: 'club', label: 'Squad & club', icon: 'clubs', groups: ['club'] },
  { id: 'contract', label: 'Contract & transfer', icon: 'contract', groups: ['contract'] },
  { id: 'roles', label: 'Role attributes', icon: 'position', roles: true },
  { id: 'attributes', label: 'Attributes', icon: 'attrs', groups: ['technical', 'mental', 'physical'] },
  { id: 'goalkeeping', label: 'Goalkeeping', icon: 'goalkeeping', groups: ['goalkeeping'] },
  { id: 'hidden', label: 'Hidden & personality', icon: 'hidden', groups: ['hidden'] },
  { id: 'changes', label: 'Changes', icon: 'development', groups: ['changes'], changes: true },
];
const catFields = (cat) => cat.groups.flatMap((g) => groupById(g).fields());

// Every catalogue column must sit in a category (checked once at load).
{
  const listed = new Set(GROUPS.flatMap((g) => g.fields().map((f) => f.id)));
  const missing = [...INFO_COLUMNS.filter((c) => !c.locked), ...CONTRACT_COLUMNS].map((c) => c.id).filter((id) => !listed.has(id));
  if (missing.length) console.warn('View: columns without a category', missing);
}

const COLLAPSED_ROWS = 5;

/**
 * @param {object} api
 *   state() → { config, display: { columns, auto, required }, viewId, viewName, modified, views: [{id,name}], builtins },
 *   section, latestDate, earlierDates, catalogue (role catalogue)
 *   setConfig(config), applyView(id) (columns only), reset() (the selected view's columns again),
 *   saveAs(name) (throws on bad name), saveChanges(), rename(id, name), remove(id)
 */
export function openViewSheet(api) {
  const body = h('div', { class: 'view-form' });
  let sheet;
  let view = 'main';          // 'main' | 'all' | category id
  let expanded = false;       // "Show all columns"
  let query = '';             // picker search (kept while moving between pickers)
  let mainScroll = 0;
  let lastTile = null;
  let focusHandle = null;     // column id whose drag handle gets focus after a keyboard move

  async function askName(title, value, run) {
    // Re-ask until the name is valid or the user cancels.
    let v = value;
    for (;;) {
      const name = await promptSheet({ title, label: 'View name', value: v, confirmLabel: 'Save' });
      if (name === null) return false;
      try { await run(name); return true; } catch (e) { v = name; await confirmSheet({ title: 'Can’t use that name', message: e.message, confirmLabel: 'Try again', cancelLabel: 'Close' }); }
    }
  }

  // ---- Saved view: selector + ⋯ menu ------------------------------------------------------
  function viewsRow(st) {
    const active = st.views.find((v) => v.id === st.viewId) || null; // a saved (not built-in) view
    const select = h('select', {
      class: 'select', id: 'view-select', 'aria-label': 'Saved view',
      onchange: (e) => { api.applyView(e.target.value); render(); },
    },
      h('optgroup', { label: 'Built-in' }, st.builtins.map((v) => h('option', { value: v.id, selected: v.id === st.viewId }, v.name))),
      st.views.length ? h('optgroup', { label: 'Saved views' }, st.views.map((v) => h('option', { value: v.id, selected: v.id === st.viewId }, v.name))) : null);

    const item = (label, run, cls = '') => h('button', {
      type: 'button', role: 'menuitem', class: `vmenu-item${cls}`,
      onclick: async () => { closeMenu(); await run(); render(); },
    }, label);
    const menu = h('div', { class: 'vmenu', role: 'menu', hidden: true },
      active && st.modified ? item('Save changes', () => api.saveChanges(), ' accent') : null,
      item('Save as new view…', () => askName('Save view', '', (n) => api.saveAs(n))),
      active ? item('Rename…', () => askName('Rename view', active.name, (n) => api.rename(active.id, n))) : null,
      active ? item('Delete…', async () => {
        const ok = await confirmSheet({ title: `Delete “${active.name}”?`, message: 'The saved view is removed for Squad, Shortlists and Tags. Your players and other data are not affected.', confirmLabel: 'Delete view', danger: true });
        if (ok) await api.remove(active.id);
      }, ' danger') : null,
    );
    const more = h('button', {
      type: 'button', class: 'vmore', 'aria-label': 'View options', 'aria-haspopup': 'menu', 'aria-expanded': 'false',
      onclick: (e) => { e.stopPropagation(); menu.hidden ? openMenu() : closeMenu(); },
    }, h('span', { 'aria-hidden': 'true' }, '•••'));
    const outside = (e) => { if (!menu.contains(e.target) && !more.contains(e.target)) closeMenu(); };
    function openMenu() {
      menu.hidden = false;
      more.setAttribute('aria-expanded', 'true');
      document.addEventListener('pointerdown', outside, true);
      menu.querySelector('.vmenu-item')?.focus();
    }
    function closeMenu() {
      menu.hidden = true;
      more.setAttribute('aria-expanded', 'false');
      document.removeEventListener('pointerdown', outside, true);
    }
    menu.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.stopPropagation(); closeMenu(); more.focus(); } });
    // Back to the selected view's columns (and their order); search, filters and sort stay.
    const reset = h('button', {
      type: 'button', class: 'tool-btn vreset', 'aria-label': `Reset to ${st.viewName}`, disabled: !st.modified,
      onclick: () => { api.reset(); render(); },
    }, 'Reset');
    return h('div', { class: 'vsaved' }, select, reset, more, menu);
  }

  // ---- Current columns ------------------------------------------------------------------
  function columnsSection(st) {
    const cfg = st.config;
    const cols = cfg.columns; // manual columns, in table order
    const shown = st.display.columns;
    const set = (next) => { api.setConfig(next); render(); };
    const setOrder = (order) => {
      // Visible manual columns in their new order; anything else keeps its place after them.
      const rest = cols.filter((id) => !order.includes(id));
      set({ ...cfg, columns: [...order, ...rest] });
    };
    const move = (id, d) => {
      const i = cols.indexOf(id), j = i + d;
      if (i < 0 || j < 0 || j >= cols.length) return;
      const n = [...cols];
      [n[i], n[j]] = [n[j], n[i]];
      focusHandle = id;
      set({ ...cfg, columns: n });
    };

    // "Add all": every field in the All fields list except the change columns, in list order.
    const missing = GROUPS.filter((g) => g.id !== 'changes').flatMap((g) => g.fields().map((f) => f.id)).filter((id) => !shown.includes(id));
    const visible = expanded ? shown : shown.slice(0, COLLAPSED_ROWS);
    const list = h('ol', { class: 'col-list vcols', 'aria-label': 'Current columns, in table order' });
    const rows = visible.map((id) => {
      const c = columnDef(id);
      const auto = st.display.auto.has(id);
      const hide = c.locked ? h('span', { class: 'col-btn-spacer' })
        : h('button', { type: 'button', class: 'col-btn vcol-remove', 'aria-label': `Remove ${c.label}`, onclick: () => set(hideColumn(cfg, id, st.display.required)) }, '×');
      if (auto) {
        return h('li', { class: 'col-row vcol col-auto', 'data-col': id },
          h('span', { class: 'vgrip-spacer' }),
          h('span', { class: 'col-name' }, c.label, h('span', { class: 'col-auto-tag', title: 'Shown for the selected roles' }, 'Role')),
          hide);
      }
      const i = cols.indexOf(id);
      const handle = h('button', {
        type: 'button', class: 'vgrip', 'aria-label': `Reorder ${c.label}. Use the up and down arrow keys to move it.`,
        dataset: { col: id },
        onkeydown: (e) => {
          if (e.key === 'ArrowUp') { e.preventDefault(); move(id, -1); }
          else if (e.key === 'ArrowDown') { e.preventDefault(); move(id, 1); }
        },
      }, pictogram('grip', 'vgrip-icon'));
      handle.addEventListener('pointerdown', (e) => startDrag(e, handle.closest('li'), list, setOrder));
      return h('li', { class: 'col-row vcol', 'data-col': id },
        handle,
        h('span', { class: 'col-name' }, c.label),
        // Screen-reader move actions (the handle covers touch and keyboard).
        h('button', { type: 'button', class: 'sr-only', disabled: i === 0, onclick: () => move(id, -1) }, `Move ${c.label} up`),
        h('button', { type: 'button', class: 'sr-only', disabled: i === cols.length - 1, onclick: () => move(id, 1) }, `Move ${c.label} down`),
        hide);
    });
    list.append(...rows);
    const more = shown.length > COLLAPSED_ROWS ? h('button', {
      type: 'button', class: 'vshow-all', 'aria-expanded': String(expanded),
      onclick: () => { expanded = !expanded; render(); },
    }, expanded ? 'Show fewer' : `Show all columns (${shown.length})`, h('span', { class: `vshow-chev${expanded ? ' open' : ''}`, 'aria-hidden': 'true' })) : null;

    return h('section', { class: 'fsec vsec-cols' },
      h('div', { class: 'vhead-row' },
        h('h3', { class: 'fsec-title' }, 'Columns'),
        h('div', { class: 'vhead-tools' },
          h('button', {
            type: 'button', class: 'tool-btn vadd-every', disabled: !missing.length,
            'aria-label': `Add all fields (${missing.length})`,
            onclick: () => set(missing.reduce((c, id) => addManualColumn(c, id), cfg)),
          }, 'Add all'),
          h('button', { type: 'button', class: 'tool-btn tool-btn-accent vall-btn', onclick: () => openPanel('all') }, '+ All fields'))),
      list,
      more);
  }

  // ---- Category tiles ---------------------------------------------------------------------
  function tiles(st) {
    const shownSet = new Set(st.display.columns);
    const rc = st.config.roleCols || emptyRoleCols();
    return h('section', { class: 'fsec vsec-tiles' },
      h('h3', { class: 'fsec-title' }, 'Add columns'),
      h('div', { class: 'vgrid-wrap' }, h('div', { class: 'fov vgrid', role: 'list' }, CATEGORIES.map((cat) => {
        const n = cat.roles ? (rc.position ? 1 : 0) : catFields(cat).filter((f) => shownSet.has(f.id)).length;
        return h('button', {
          type: 'button', class: `fov-tile${n ? ' on' : ''}`, role: 'listitem', dataset: { panel: cat.id },
          'aria-label': cat.roles ? `${cat.label}${rc.position ? `: ${POS_LABEL[rc.position]}` : ''}` : `${cat.label}${n ? `, ${n} shown` : ''}`,
          onclick: () => { lastTile = cat.id; openPanel(cat.id); },
        }, pictogram(cat.icon, `fov-icon${n ? ' on' : ''}`), h('span', { class: 'fov-label' }, cat.label));
      }))));
  }

  // ---- Field picker (All fields, or one category) -------------------------------------------
  function pickerPanel(catId) {
    const cats = catId === 'all' ? GROUPS : CATEGORIES.find((c) => c.id === catId).groups.map(groupById);
    const st0 = api.state();
    const isShown = (id) => api.state().display.columns.includes(id);
    const countEl = h('span', { class: 'fnat-count' });
    const setCount = () => {
      const n = api.state().display.columns.length;
      countEl.textContent = `${n} column${n === 1 ? '' : 's'} shown`;
    };
    const toggle = (id, on) => {
      const st = api.state();
      if (on && !st.config.columns.includes(id)) api.setConfig(addManualColumn(st.config, id));
      else if (!on) api.setConfig(hideColumn(st.config, id, st.display.required));
      setCount();
    };
    const groups = cats.map((cat) => {
      const fields = cat.fields();
      const rows = fields.map((f) => {
        const locked = columnDef(f.id)?.locked;
        const box = h('input', {
          type: 'checkbox', class: 'fnat-box', checked: isShown(f.id), disabled: !!locked, value: f.id,
          onchange: (e) => { toggle(f.id, e.target.checked); syncGroups(); },
        });
        const row = h('label', { class: 'fnat-row vfield', dataset: { col: f.id } }, box, h('span', { class: 'fnat-name' }, f.label));
        return { f, row, box };
      });
      const addAll = h('button', {
        type: 'button', class: 'chip-clear vadd-all',
        onclick: () => {
          // Every matching field not yet shown, in list order.
          let cfg = api.state().config;
          for (const r of rows) if (!r.row.hidden && !r.box.checked) { cfg = addManualColumn(cfg, r.f.id); r.box.checked = true; }
          api.setConfig(cfg);
          setCount(); syncGroups();
        },
      });
      const head = h('div', { class: 'opt-head-row vgroup-head' }, h('p', { class: 'opt-head' }, cat.label), addAll);
      const el = h('div', { class: 'vgroup', role: 'group', 'aria-label': cat.label, dataset: { cat: cat.id } }, head, h('div', { class: 'fnat-list' }, rows.map((r) => r.row)));
      return { cat, rows, el, addAll };
    });
    const empty = h('p', { class: 'fhint fnat-none', hidden: true }, 'No fields match.');
    function syncGroups() {
      let any = 0;
      for (const g of groups) {
        const vis = g.rows.filter((r) => !r.row.hidden);
        const free = vis.filter((r) => !r.box.checked).length;
        g.el.hidden = !vis.length;
        any += vis.length;
        g.addAll.hidden = free < 2;
        g.addAll.textContent = `Add all${query ? ' matching' : ''} (${free})`;
      }
      empty.hidden = any > 0;
    }
    function filter() {
      const words = normalizeSearch(query).split(/\s+/).filter(Boolean);
      for (const g of groups) for (const r of g.rows) r.row.hidden = !words.every((w) => r.f.words.includes(w));
      syncGroups();
    }
    const search = h('input', {
      type: 'search', class: 'finput fnat-search vsearch', placeholder: 'Search fields', 'aria-label': 'Search fields',
      autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', enterkeyhint: 'search',
      oninput: (e) => { query = e.target.value; filter(); },
      onkeydown: (e) => { if (e.key === 'Enter') { e.preventDefault(); e.target.blur(); } },
    });
    search.value = query;
    filter();
    setCount();

    const cat = CATEGORIES.find((c) => c.id === catId);
    const head = h('div', { class: 'fpanel-tools' }, h('div', { class: 'fnat-head' }, countEl), search);
    return {
      title: catId === 'all' ? 'All fields' : cat.label,
      head,
      body: [cat?.changes ? baselineRow(st0) : null, h('div', { class: 'vpicker' }, groups.map((g) => g.el), empty)],
      focus: catId === 'all' ? search : null,
    };
  }

  /** Changes: which snapshot the change columns compare with. */
  function baselineRow(st) {
    const dates = api.earlierDates; // chronological, before the latest snapshot
    const missing = st.config.baseline !== 'first' && !dates.includes(st.config.baseline);
    const sel = h('select', {
      class: 'select', id: 'baseline-select', 'aria-label': 'Compare changes with',
      onchange: (e) => { api.setConfig({ ...api.state().config, baseline: e.target.value }); },
    },
      h('option', { value: 'first', selected: st.config.baseline === 'first' }, 'First recorded'),
      missing ? h('option', { value: st.config.baseline, selected: true }, `${formatGameDate(st.config.baseline)} (no longer available)`) : null,
      dates.map((d) => h('option', { value: d, selected: d === st.config.baseline }, formatGameDate(d))));
    return h('div', { class: 'frow vbaseline' }, h('label', { class: 'muted small', for: 'baseline-select' }, `Compare ${formatGameDate(api.latestDate)} with`), sel);
  }

  // ---- Role attributes (the position grid and role pickers) -----------------------------------------
  function rolePanel(st) {
    const cat = api.catalogue;
    const rc = st.config.roleCols || emptyRoleCols();
    const set = (roleCols) => { api.setConfig({ ...api.state().config, roleCols }); render(); };
    const grid = positionGrid((code) => rc.position === code, (code) => set(roleColsWithPosition(rc.position === code ? null : code)));
    let picks = null;
    if (rc.position) {
      if (!cat) picks = h('p', { class: 'fhint' }, 'Loading roles…');
      else if (cat.error) picks = h('p', { class: 'fhint' }, cat.error);
      else if (!positionByCode(cat, rc.position)) picks = h('p', { class: 'fhint' }, `The role catalogue has no roles for ${POS_LABEL[rc.position]}.`);
      else {
        picks = h('div', { class: 'frole-picks vrole-picks' }, PHASES.map((ph) => {
          const roles = rolesFor(cat, rc.position, ph.id);
          return h('div', { class: 'frole-col', 'data-phase': ph.id },
            h('p', { class: 'frole-phase' }, ph.label),
            roles.length
              ? rolePickControl({
                roles, value: rc[ph.id], noneLabel: 'None', label: `${ph.label} role for columns`,
                dataset: { roleCols: ph.id }, onChange: (id) => set(roleColsWithRole(rc, ph.id, id)),
              })
              : h('p', { class: 'role-none muted small' }, NO_ROLES_TEXT));
        }));
      }
    }
    return [h('section', { class: 'fsec' }, grid, picks,
      rc.position ? h('button', { type: 'button', class: 'chip-clear col-restore', onclick: () => set(emptyRoleCols()) }, 'Clear role attributes') : null)];
  }

  // ---- Navigation & render ---------------------------------------------------------------------
  function header(title, tools) {
    if (!title) return h('div', { class: 'fhead' }, h('div', { class: 'fhead-row' }, h('h2', { class: 'fhead-title' }, 'View')));
    return h('div', { class: 'fhead' },
      h('button', { type: 'button', class: 'fback', onclick: back }, h('span', { class: 'fback-chev', 'aria-hidden': 'true' }), 'Back to view'),
      h('h2', { class: 'fhead-title' }, title),
      tools || null);
  }

  function openPanel(id) {
    mainScroll = sheet?.el.scrollTop ?? 0;
    view = id;
    render();
    if (sheet) sheet.el.scrollTop = 0;
    sheet?.el.querySelector('.fback')?.focus({ preventScroll: true });
  }
  function back() {
    view = 'main';
    render();
    if (sheet) sheet.el.scrollTop = mainScroll;
    const sel = lastTile ? `.fov-tile[data-panel="${CSS.escape(lastTile)}"]` : '.vall-btn';
    sheet?.el.querySelector(sel)?.focus({ preventScroll: true });
    lastTile = null;
  }

  function render() {
    const st = api.state();
    const scroll = sheet?.el.scrollTop ?? 0;
    if (view === 'main') {
      body.replaceChildren(header(null), viewsRow(st), columnsSection(st), tiles(st));
    } else if (view === 'roles') {
      body.replaceChildren(header('Role attributes'), ...rolePanel(st));
    } else {
      const p = pickerPanel(view);
      body.replaceChildren(header(p.title, p.head), ...p.body.filter(Boolean));
    }
    body.dataset.view = view;
    if (sheet) sheet.el.scrollTop = scroll;
    if (focusHandle) {
      body.querySelector(`.vgrip[data-col="${CSS.escape(focusHandle)}"]`)?.focus({ preventScroll: true });
      focusHandle = null;
    }
  }

  sheet = openSheet({ title: null, content: body, label: 'View', actions: [{ label: 'Done', onClick: (close) => close() }] });
  sheet.el.classList.add('sheet-tall', 'sheet-filters', 'sheet-view');
  render();
}

/**
 * Drag a column row by its handle: the row follows the finger by swapping places
 * with its neighbours, and the new order is saved on release.
 */
function startDrag(e, row, list, setOrder) {
  if (e.button !== undefined && e.button !== 0) return;
  const handle = e.currentTarget;
  const startY = e.clientY;
  let moved = false;
  handle.setPointerCapture?.(e.pointerId);
  const draggable = () => [...list.querySelectorAll('li.vcol:not(.col-auto)')];
  const onMove = (ev) => {
    if (!moved && Math.abs(ev.clientY - startY) < 4) return;
    if (!moved) { moved = true; row.classList.add('dragging'); list.classList.add('is-dragging'); }
    ev.preventDefault();
    // Near the sheet's top or bottom edge, scroll it so the row can travel further.
    const sc = list.closest('.sheet');
    if (sc) {
      const r = sc.getBoundingClientRect();
      const bottom = sc.querySelector('.sheet-actions')?.getBoundingClientRect().top ?? r.bottom;
      if (ev.clientY > bottom - 36) sc.scrollTop += 10;
      else if (ev.clientY < r.top + 36) sc.scrollTop -= 10;
    }
    const others = draggable().filter((r) => r !== row);
    // First row whose middle lies below the finger: the dragged row goes before it.
    const before = others.find((r) => { const b = r.getBoundingClientRect(); return ev.clientY < b.top + b.height / 2; });
    if (before) { if (row.nextElementSibling !== before) list.insertBefore(row, before); }
    else {
      const last = others.at(-1);
      if (last && last.nextElementSibling !== row) last.after(row);
    }
  };
  const onUp = () => {
    handle.removeEventListener('pointermove', onMove);
    handle.removeEventListener('pointerup', onUp);
    handle.removeEventListener('pointercancel', onUp);
    row.classList.remove('dragging');
    list.classList.remove('is-dragging');
    if (moved) setOrder(draggable().map((r) => r.dataset.col));
  };
  handle.addEventListener('pointermove', onMove);
  handle.addEventListener('pointerup', onUp);
  handle.addEventListener('pointercancel', onUp);
}
