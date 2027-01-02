// App navigation: the five main sections (icon bar at the bottom), their
// sub-widgets (text tabs under the header) and the reusable chip rows views
// use for their contextual selections. Everything is driven by SECTIONS, so a
// new sub-widget is one entry here plus its route.
//
// Memory (this session, per career): each section's last sub-widget and each
// sub-widget's last route, plus the squad context shared by Squad, Staff and
// Development. Filters, views and sorting are the screens' own saved settings
// and are never touched here.

import { h, icon } from './dom.js';
import { getCareer } from '../store.js';

export const SECTIONS = [
  { id: 'club', label: 'Club', icon: 'squad', subs: [
    { id: 'squad', label: 'Squad', href: '#/squad', routes: ['squadTeam'] },
    { id: 'staff', label: 'Staff', href: '#/staff', routes: ['staff'] },
  ] },
  { id: 'management', label: 'Management', icon: 'clipboard', subs: [
    { id: 'lineups', label: 'Lineups', href: '#/lineups', routes: ['lineups', 'lineup'] },
    { id: 'tactic', label: 'Tactic', href: '#/tactic', routes: ['tactic'] },
    { id: 'successors', label: 'Successors', href: '#/management/successors', routes: ['mgmtSuccessors'] },
  ] },
  { id: 'analysis', label: 'Analysis', icon: 'barChart', subs: [
    { id: 'development', label: 'Development', href: '#/development', routes: ['devBoard'] },
    { id: 'compare', label: 'Comparison', href: '#/compare', routes: ['compare'] },
    { id: 'depth', label: 'Squad Depth', href: '#/depth', routes: ['depth'] },
  ] },
  { id: 'scouting', label: 'Scouting', icon: 'search', subs: [
    { id: 'shortlists', label: 'Shortlists', href: '#/shortlists', routes: ['shortlists'] },
    { id: 'tags', label: 'Tags', href: '#/tags', routes: ['tags'] },
  ] },
  { id: 'world', label: 'World', icon: 'globe', subs: [
    { id: 'atlas', label: 'Atlas', href: '#/atlas', routes: ['atlas'] },
    { id: 'competitions', label: 'Competitions', href: '#/competitions', routes: ['competitions'] },
  ] },
];

/** Inner pages that keep the bottom bar (with their section lit) but have no sub-widgets. */
const INNER = { depthPosition: 'analysis', competitionClub: 'world' };
/** Pages that keep the bottom bar with no section lit. */
const NEUTRAL = new Set(['home', 'club', 'coachPlanner', 'snapshots', 'notFound']);

const fromPlayer = (route) => /^\/player\//.test(route.query?.get('from') || '');

/**
 * Where a route sits: { bar: bool, section: id|null, sub: id|null }.
 * Player pages and other detailed screens (staff profile, lineup slot picker,
 * a single snapshot, Comparison opened from a player) have no bar.
 */
export function placeOf(route) {
  if (route.name === 'compare' && fromPlayer(route)) return { bar: false, section: null, sub: null };
  for (const s of SECTIONS) {
    const sub = s.subs.find((x) => x.routes.includes(route.name));
    if (sub) return { bar: true, section: s.id, sub: sub.id };
  }
  if (INNER[route.name]) return { bar: true, section: INNER[route.name], sub: null };
  if (NEUTRAL.has(route.name)) return { bar: true, section: null, sub: null };
  return { bar: false, section: null, sub: null };
}

export const sectionById = (id) => SECTIONS.find((s) => s.id === id) || null;

// ---- Session memory ---------------------------------------------------------------------------

const mem = { careerId: undefined, lastSub: {}, subRoute: {}, squad: null, explicit: new Set() };

/** Drops every remembered choice when the career changes; returns true if it did. */
export function syncCareer() {
  const id = getCareer()?.careerId ?? null;
  if (id === mem.careerId) return false;
  const first = mem.careerId === undefined;
  Object.assign(mem, { careerId: id, lastSub: {}, subRoute: {}, squad: null, explicit: new Set() });
  return !first;
}

/** Records the page shown (path only: one-off query options such as a focus club aren't replayed). */
export function remember(route, place) {
  if (!place.section || !place.sub) return;
  mem.lastSub[place.section] = place.sub;
  mem.subRoute[place.sub] = `#${route.path}`;
}

const subHref = (sub) => mem.subRoute[sub.id] || sub.href;

/** Bottom bar target: the section's last page, or its default sub-widget when it's already open. */
export function sectionTarget(section, activeSection) {
  const def = section.subs[0];
  if (section.id === activeSection) return subHref(def);
  const last = section.subs.find((x) => x.id === mem.lastSub[section.id]) || def;
  return subHref(last);
}

// ---- Shared squad context (Squad, Staff, Development) -------------------------------------------

/** A squad chosen explicitly in one of the three features. */
export function chooseSquad(feature, key) {
  mem.squad = key;
  mem.explicit.add(feature);
}

/** The shared squad for a feature not explicitly set this session, if valid for it; else null. */
export function sharedSquadFor(feature, valid) {
  if (mem.explicit.has(feature) || !mem.squad) return null;
  return valid.includes(mem.squad) ? mem.squad : null;
}

// ---- Components ---------------------------------------------------------------------------------

/** The icon-only bottom bar; `active` is a section id or null. */
export function BottomNav(active) {
  return h('nav', { class: 'bnav', id: 'bnav', 'aria-label': 'Main sections' },
    h('div', { class: 'bnav-inner' }, SECTIONS.map((s) => h('a', {
      class: `bnav-btn${s.id === active ? ' on' : ''}`, href: sectionTarget(s, active), dataset: { section: s.id },
      'aria-label': s.label, title: s.label, 'aria-current': s.id === active ? 'page' : null,
    }, h('span', { class: 'bnav-pill' }, icon(s.icon, 'bnav-icon'))))));
}

/** Text tabs for a section's sub-widgets. */
export function SubTabs(section, active) {
  return h('nav', { class: 'subnav', 'aria-label': section.label },
    section.subs.map((x) => h('a', {
      class: `subnav-tab${x.id === active ? ' on' : ''}`, href: x.id === active ? `#${location.hash.slice(1).split('?')[0]}` : subHref(x),
      dataset: { sub: x.id }, 'aria-current': x.id === active ? 'page' : null,
    }, x.label)));
}

/**
 * A single-row chip selector.
 * items: [{ id, label, aria?, content? (node instead of the label), title? }]
 * opts: { active, onSelect(id), label (aria), variant: 'ctx' | 'lite' | 'flag', fill (spread
 *         a small fixed set across the width), trailing (extra node at the end), id }
 * Scrolls sideways when the chips don't fit, with the active one brought into view.
 */
export function ChipRow(items, { active, onSelect, label, variant = 'ctx', fill = false, trailing = null, id = null } = {}) {
  const row = h('div', {
    class: `chips-row chips-${variant}${fill ? ' fill' : ''}`, role: 'tablist', 'aria-label': label, id,
  }, items.map((x) => h('button', {
    type: 'button', role: 'tab', class: `chip-nav${x.id === active ? ' on' : ''}`, dataset: { id: x.id },
    'aria-selected': String(x.id === active), 'aria-label': x.aria || null, title: x.title || null,
    onclick: () => { if (x.id !== active || x.reselect) onSelect?.(x.id); },
  }, x.content || x.label)), trailing);
  const center = () => {
    const on = row.querySelector('.chip-nav.on');
    if (!on || row.scrollWidth <= row.clientWidth) return;
    row.scrollLeft = Math.max(0, on.offsetLeft - (row.clientWidth - on.offsetWidth) / 2);
  };
  // Once it's laid out (the row is built before it's in the page).
  let tries = 0;
  const wait = () => { if (row.isConnected && row.clientWidth) center(); else if (tries++ < 60) requestAnimationFrame(wait); };
  requestAnimationFrame(wait);
  return row;
}
