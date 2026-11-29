// Searchable, grouped attribute chooser in a sheet (technical, mental,
// physical, goalkeeping, hidden, personality). Used for filter conditions and
// for adding attribute / change columns. Resolves the chosen key or null; with
// `addAll`, also offers "Add all" (every listed attribute not yet used, or
// one category's) and then resolves an array of keys.

import { h } from '../dom.js';
import { openSheet } from './sheet.js';
import { ATTRIBUTE_CHOICES } from '../../data/listView.js';
import { normalizeSearch } from '../../data/players.js';

/**
 * @param {object} o  title, exclude (Set of keys already used), excludeNote, addAll (bool)
 */
export function pickAttribute(o = {}) {
  return new Promise((resolve) => {
    let result = null;
    const exclude = o.exclude || new Set();
    const list = h('div', { class: 'picker-list attr-pick-list', role: 'listbox', 'aria-label': 'Attributes' });
    const search = h('input', {
      type: 'search', class: 'picker-search', placeholder: 'Search attributes', 'aria-label': 'Search attributes',
      autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', enterkeyhint: 'search',
      oninput: () => render(),
      onkeydown: (e) => {
        if (e.key !== 'Enter') return;
        e.preventDefault();
        list.querySelector('button.opt:not([disabled])')?.click();
      },
    });

    // By category (default) or one A–Z list of every attribute.
    let alpha = false;
    const orderBtn = h('button', {
      type: 'button', class: 'tool-btn picker-order', 'aria-pressed': 'false',
      onclick: () => { alpha = !alpha; render(); },
    });

    const free = (attrs) => attrs.filter((a) => !exclude.has(a.key)).map((a) => a.key);
    const addAllBtn = (keys, label, cls = 'tool-btn') => h('button', {
      type: 'button', class: `${cls} attr-add-all`, disabled: !keys.length,
      onclick: () => { result = keys; sheet.close(); },
    }, label);
    const allBtnHost = h('div', { class: 'attr-all-row' });

    const optionBtn = (a) => {
      const used = exclude.has(a.key);
      return h('button', {
        type: 'button', class: `opt opt-btn${used ? ' disabled' : ''}`, disabled: used, role: 'option',
        onclick: () => { result = a.key; sheet.close(); },
      }, h('span', {}, a.label), used ? h('span', { class: 'muted small' }, o.excludeNote || 'Added') : null);
    };

    function render() {
      orderBtn.textContent = alpha ? 'By category' : 'A–Z';
      orderBtn.setAttribute('aria-pressed', String(alpha));
      orderBtn.setAttribute('aria-label', alpha ? 'Show attributes by category' : 'Show attributes alphabetically');
      const q = normalizeSearch(search.value.trim());
      const matches = (a, g) => !q || normalizeSearch(`${a.label} ${a.short} ${g.label}`).includes(q);
      if (o.addAll) {
        const keys = free(ATTRIBUTE_CHOICES.flatMap((g) => g.attrs.filter((a) => matches(a, g))));
        allBtnHost.replaceChildren(addAllBtn(keys, keys.length ? `Add all${q ? ' matching' : ''} (${keys.length})` : `All${q ? ' matching' : ''} added`));
      }
      if (alpha) {
        const all = ATTRIBUTE_CHOICES.flatMap((g) => g.attrs.filter((a) => matches(a, g)))
          .sort((a, b) => a.label.localeCompare(b.label, 'en-GB'));
        list.replaceChildren(...(all.length ? [h('div', { class: 'opt-group', role: 'group', 'aria-label': 'All attributes, A to Z' }, all.map(optionBtn))]
          : [h('p', { class: 'muted small' }, 'No matching attributes.')]));
        return;
      }
      const groups = ATTRIBUTE_CHOICES.map((g) => {
        const attrs = g.attrs.filter((a) => matches(a, g));
        if (!attrs.length) return null;
        return h('div', { class: 'opt-group', role: 'group', 'aria-label': g.label },
          o.addAll
            ? h('div', { class: 'opt-head-row' }, h('p', { class: 'opt-head' }, g.label),
              free(attrs).length ? addAllBtn(free(attrs), `Add all ${g.label.toLowerCase()}`, 'chip-clear opt-head-add') : null)
            : h('p', { class: 'opt-head' }, g.label),
          attrs.map(optionBtn));
      }).filter(Boolean);
      list.replaceChildren(...(groups.length ? groups : [h('p', { class: 'muted small' }, 'No matching attributes.')]));
    }

    const sheet = openSheet({
      title: o.title || 'Choose attribute',
      content: [h('div', { class: 'picker-top' }, search, orderBtn), o.addAll ? allBtnHost : null, list],
      actions: [{ label: 'Cancel', kind: 'secondary', onClick: (close) => close() }],
      onClose: () => resolve(result),
    });
    render();
    setTimeout(() => search.focus(), 60);
  });
}
