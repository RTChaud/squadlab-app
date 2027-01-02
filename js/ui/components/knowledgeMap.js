// Scouting knowledge shown as a world map (countries shaded green by %) with
// a collapsible country list below — used by My Club → Staff (all scouts) and
// by a staff member's profile (his own knowledge).
//
// knowledgeMap({ entries: [{ name, flag, value 0–100 }], open, onToggle(open), id })
// → [map, toggle, list] nodes (or a short note when there is nothing to show).
// collapsibleCountries({ id, title, rows: [{ name, flag, value, rank? }], open, onToggle })
// → [toggle, list]: the same expandable country list, for other lists of countries.

import { h, icon } from '../dom.js';
import { worldMap, worldNameIndex, knowledgeColour } from './worldMap.js';

const collator = new Intl.Collator('en-GB', { sensitivity: 'base', numeric: true });

export function knowledgeMap({ entries, open = false, onToggle = () => {}, id = 'kn', empty = 'No scouting knowledge recorded.' }) {
  const list = entries.filter((e) => e.value > 0).map((e) => ({ ...e, value: Math.min(100, e.value) }))
    .sort((a, b) => b.value - a.value || collator.compare(a.name, b.name));
  if (!list.length) return [h('p', { class: 'muted small' }, empty)];
  const [toggle, ul] = collapsibleCountries({ id, title: `Countries (${list.length})`, rows: list, open, onToggle });
  const mapHost = h('div', { class: 'st-kn-map' });
  worldNameIndex().then((toMap) => {
    const values = new Map();
    for (const c of list) { const n = toMap(c.name); if (n) values.set(n, Math.max(values.get(n) || 0, c.value)); }
    mapHost.replaceChildren(worldMap({ values, label: (name, v) => h('span', {}, h('b', {}, name), ` · ${Math.round(v)}%`) }));
  }).catch(() => mapHost.replaceChildren(h('p', { class: 'muted small' }, 'The map couldn’t be loaded.')));
  return [mapHost, toggle, ul];
}

export function collapsibleCountries({ id, title, rows, open = false, onToggle = () => {} }) {
  const ul = h('ul', { class: 'cl-list st-kn-list', id: `${id}-list`, hidden: !open }, rows.map((c) => h('li', {}, h('div', { class: 'cl-row', dataset: { nation: c.name } },
    c.rank != null ? h('span', { class: 'st-kn-rank' }, String(c.rank)) : null,
    h('span', { class: 'cl-flag', 'aria-hidden': 'true' }, c.flag || '·'),
    h('span', { class: 'cl-row-main' }, c.name),
    h('span', { class: 'st-kn-swatch', style: `background:${knowledgeColour(c.value)}`, 'aria-hidden': 'true' }),
    h('span', { class: 'cl-row-num' }, `${Math.round(c.value)}%`)))));
  let isOpen = open;
  const toggle = h('button', { type: 'button', class: 'st-kn-toggle', id: `${id}-toggle`, 'aria-expanded': String(open), 'aria-controls': `${id}-list`,
    onclick: () => { isOpen = !isOpen; ul.hidden = !isOpen; toggle.setAttribute('aria-expanded', String(isOpen)); onToggle(isOpen); } },
    h('span', {}, title), icon('chevron', 'st-kn-chev'));
  return [toggle, ul];
}
