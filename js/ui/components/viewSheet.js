// View menu for the Squad, Shortlists and Tags tables: saved views, role
// attribute columns, columns and the development baseline. Changes apply
// straight away; a saved view is only overwritten by "Save changes".
//
// Role attributes: a position and up to one role per phase add those roles' key
// attribute columns after the manual ones (display only; Filters are separate).

import { h } from '../dom.js';
import { openSheet, confirmSheet } from './sheet.js';
import { promptSheet } from './promptSheet.js';
import { pickAttribute } from './attributePicker.js';
import {
  columnDef, INFO_COLUMNS, CONTRACT_COLUMNS, DEFAULT_COLUMNS, DEFAULT_VIEW_ID,
  emptyRoleCols, roleColsWithPosition, roleColsWithRole, hideColumn, addManualColumn,
} from '../../data/listView.js';
import { PHASES, positionByCode, rolesFor, NO_ROLES_TEXT } from '../../data/roles.js';
import { positionGrid, rolePickControl, POS_LABEL } from './filterSheet.js';
import { formatGameDate } from '../../data/snapshot.js';

/**
 * @param {object} api
 *   state() → { config, display: { columns, auto, required }, viewId, modified, views: [{id,name}] },
 *   section, latestDate, earlierDates, catalogue (role catalogue)
 *   setConfig(config), applyView(id), saveAs(name) (throws on bad name), saveChanges(), rename(id, name), remove(id)
 */
export function openViewSheet(api) {
  const body = h('div', { class: 'view-form' });
  let sheet;

  const sec = (title, ...children) => h('section', { class: 'fsec' }, h('h3', { class: 'fsec-title' }, title), ...children);

  async function askName(title, value, run) {
    // Re-ask until the name is valid or the user cancels.
    let v = value;
    for (;;) {
      const name = await promptSheet({ title, label: 'View name', value: v, confirmLabel: 'Save' });
      if (name === null) return false;
      try { await run(name); return true; } catch (e) { v = name; await confirmSheet({ title: 'Can’t use that name', message: e.message, confirmLabel: 'Try again', cancelLabel: 'Close' }); }
    }
  }

  function viewsSection(st) {
    const active = st.viewId === DEFAULT_VIEW_ID ? null : st.views.find((v) => v.id === st.viewId);
    const select = h('select', {
      class: 'select', id: 'view-select', 'aria-label': 'Saved view',
      onchange: (e) => { api.applyView(e.target.value); render(); },
    },
      h('option', { value: DEFAULT_VIEW_ID, selected: st.viewId === DEFAULT_VIEW_ID }, 'Default'),
      st.views.map((v) => h('option', { value: v.id, selected: v.id === st.viewId }, v.name)));
    const btn = (label, onclick, cls = 'tool-btn') => h('button', { type: 'button', class: cls, onclick }, label);
    return sec('Saved views',
      h('div', { class: 'frow' }, select),
      h('div', { class: 'tool-row' },
        active && st.modified ? btn('Save changes', async () => { await api.saveChanges(); render(); }, 'tool-btn tool-btn-accent') : null,
        btn('Save as new view…', async () => { await askName('Save view', '', (n) => api.saveAs(n)); render(); }),
        active ? btn('Rename…', async () => { await askName('Rename view', active.name, (n) => api.rename(active.id, n)); render(); }) : null,
        active ? btn('Delete…', async () => {
          const ok = await confirmSheet({ title: `Delete “${active.name}”?`, message: 'The saved view is removed for Squad, Shortlists and Tags. Your players and other data are not affected.', confirmLabel: 'Delete view', danger: true });
          if (ok) { await api.remove(active.id); render(); }
        }) : null,
        st.viewId !== DEFAULT_VIEW_ID || st.modified ? btn('Back to Default', () => { api.applyView(DEFAULT_VIEW_ID); render(); }) : null));
  }

  function roleSection(st) {
    const cat = api.catalogue;
    const rc = st.config.roleCols || emptyRoleCols();
    const set = (roleCols) => { api.setConfig({ ...st.config, roleCols }); render(); };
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
    return sec('Role attributes',
      grid,
      picks,
      rc.position ? h('button', { type: 'button', class: 'chip-clear col-restore', onclick: () => set(emptyRoleCols()) }, 'Clear role attributes') : null);
  }

  function columnsSection(st) {
    const cfg = st.config;
    const cols = cfg.columns; // manual columns
    const shown = st.display.columns;
    const set = (next) => { api.setConfig(next); render(); };
    const setManual = (columns) => set({ ...cfg, columns });
    const move = (i, d) => { const n = [...cols]; [n[i], n[i + d]] = [n[i + d], n[i]]; setManual(n); };
    const rows = shown.map((id) => {
      const c = columnDef(id);
      const auto = st.display.auto.has(id);
      const i = cols.indexOf(id);
      const hide = h('button', { type: 'button', class: 'col-btn', 'aria-label': `Hide ${c.label}`, onclick: () => set(hideColumn(cfg, id, st.display.required)) }, '×');
      if (auto) {
        return h('li', { class: 'col-row col-auto', 'data-col': id },
          h('span', { class: 'col-name' }, c.label, h('span', { class: 'col-auto-tag', title: 'Shown for the selected roles' }, 'Role')),
          hide);
      }
      return h('li', { class: 'col-row', 'data-col': id },
        h('span', { class: 'col-name' }, c.label),
        h('button', { type: 'button', class: 'col-btn', 'aria-label': `Move ${c.label} earlier`, disabled: i === 0, onclick: () => move(i, -1) }, '↑'),
        h('button', { type: 'button', class: 'col-btn', 'aria-label': `Move ${c.label} later`, disabled: i === cols.length - 1, onclick: () => move(i, 1) }, '↓'),
        c.locked ? h('span', { class: 'col-btn-spacer' }) : hide);
    });
    const groups = [
      { label: 'Player', cols: [...INFO_COLUMNS, columnDef('d:ca')] },
      { label: 'Contract & transfer', cols: CONTRACT_COLUMNS },
    ].map((g) => ({ ...g, cols: g.cols.filter((c) => !cols.includes(c.id)) })).filter((g) => g.cols.length);
    // "All …" options add every field not yet shown (all groups, or one group), in list order.
    const addMany = (list) => set(list.reduce((c, col) => addManualColumn(c, col.id), cfg));
    const allFields = groups.flatMap((g) => g.cols);
    const addSel = h('select', {
      class: 'select select-sm', 'aria-label': 'Add a column',
      onchange: (e) => {
        const v = e.target.value;
        if (!v) return;
        if (v === '*all') addMany(allFields);
        else if (v.startsWith('*group:')) addMany(groups[Number(v.slice(7))].cols);
        else set(addManualColumn(cfg, v));
      },
    }, h('option', { value: '' }, groups.length ? 'Add column…' : 'All columns shown'),
      allFields.length > 1 ? h('option', { value: '*all' }, `All fields (${allFields.length})`) : null,
      groups.map((g, i) => h('optgroup', { label: g.label },
        g.cols.length > 1 ? h('option', { value: `*group:${i}` }, `All ${g.label.toLowerCase()} fields (${g.cols.length})`) : null,
        g.cols.map((c) => h('option', { value: c.id }, c.label)))));
    const addAttr = (prefix, title) => async () => {
      const used = new Set(cols.filter((id) => id.startsWith(prefix)).map((id) => id.slice(2)));
      const picked = await pickAttribute({ title, exclude: used, excludeNote: 'Shown', addAll: true });
      const keys = Array.isArray(picked) ? picked : picked ? [picked] : [];
      if (keys.length) set(keys.reduce((c, key) => addManualColumn(c, `${prefix}${key}`), cfg));
    };
    return sec('Columns',
      h('ol', { class: 'col-list' }, rows),
      h('div', { class: 'tool-row' },
        addSel,
        h('button', { type: 'button', class: 'tool-btn', onclick: addAttr('a:', 'Add attribute column') }, '+ Attribute'),
        h('button', { type: 'button', class: 'tool-btn', onclick: addAttr('d:', 'Add attribute change') }, '+ Change')),
      h('button', {
        type: 'button', class: 'chip-clear col-restore', onclick: () => set({ ...cfg, columns: [...DEFAULT_COLUMNS[api.section]], roleCols: emptyRoleCols() }),
      }, 'Restore default columns'));
  }

  function baselineSection(st) {
    const dates = api.earlierDates; // chronological, before the latest snapshot
    const missing = st.config.baseline !== 'first' && !dates.includes(st.config.baseline);
    const sel = h('select', {
      class: 'select', id: 'baseline-select', 'aria-label': 'Compare changes with',
      onchange: (e) => { api.setConfig({ ...st.config, baseline: e.target.value }); render(); },
    },
      h('option', { value: 'first', selected: st.config.baseline === 'first' }, 'First recorded'),
      missing ? h('option', { value: st.config.baseline, selected: true }, `${formatGameDate(st.config.baseline)} (no longer available)`) : null,
      dates.map((d) => h('option', { value: d, selected: d === st.config.baseline }, formatGameDate(d))));
    return sec('Change columns',
      h('div', { class: 'frow' }, h('label', { class: 'muted small', for: 'baseline-select' }, 'Compare with'), sel),
      h('p', { class: 'fhint' }, st.config.baseline === 'first'
        ? `Latest (${formatGameDate(api.latestDate)}) against each player’s first recorded snapshot.`
        : `Latest (${formatGameDate(api.latestDate)}) against ${formatGameDate(st.config.baseline)}. Players or values missing on that date show a dash.`));
  }

  function render() {
    const st = api.state();
    const scroll = sheet?.el.scrollTop ?? 0;
    body.replaceChildren(viewsSection(st), roleSection(st), columnsSection(st), baselineSection(st));
    if (sheet) sheet.el.scrollTop = scroll;
  }

  sheet = openSheet({ title: 'View', titleClass: 'sheet-title-sm', content: body, actions: [{ label: 'Done', onClick: (close) => close() }] });
  sheet.el.classList.add('sheet-tall');
  render();
}
