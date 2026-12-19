// Atlas — where the players were born, on a dark world map.
//
// Players: the latest snapshot's players in the selected sources (squads and
// shortlists, plus tags when ticked), once each by player key, narrowed by the
// shared filter engine (the same Filters sheet as Squad, Shortlists and Tags).
// Atlas keeps its own sources and filters (setting "atlas"), independent of
// the other pages.
//
// Map: Leaflet + Leaflet.markercluster (vendor/leaflet, built from the official
// sources), CARTO "Dark Matter" tiles (© OpenStreetMap contributors, © CARTO),
// requested with the Basemaps key in js/config.js.
// Only tile coordinates go to the tile server; no player data leaves the device.
// One marker per birthplace; a place with several players shows their number
// and opens the city list; clusters show the number of players they hold.
//
// The view (centre, zoom), the open city list (and its scroll and size) and
// the open player card are kept for the session, so Back from a profile
// returns to the same place.

import { h, icon } from '../dom.js';
import {
  getModel, playerKeyOf, listTags, getTagMembers, getPrefSync, setPref,
} from '../../store.js';
import { resolveTeams, formatGameDate } from '../../data/snapshot.js';
import { persistentId } from '../../data/players.js';
import { loadNations } from '../../data/nations.js';
import {
  buildRow, matchesFilters, emptyFilters, sanitizeFilters, activeFilterCount, nationOptions, clubOptions, NO_CLUB,
} from '../../data/listView.js';
import { loadCityMapping, birthplaceOf } from '../../data/birthplace.js';
import { browserRowContext } from '../components/playerBrowser.js';
import { openFilterSheet } from '../components/filterSheet.js';
import { openSheet } from '../components/sheet.js';
import { linkWithFrom } from '../../router.js';
import { CARTO_BASEMAPS_KEY } from '../../config.js';

const PREF = 'atlas';
const HERE = '/atlas';
const WORLD = [[-56, -168], [74, 190]];
// CARTO raster tiles with the Basemaps key (set in js/config.js). The keyed URL
// differs from the old keyless one, so watermarked tiles cached before can't be reused.
const TILE_URL = `https://{s}.basemaps.cartocdn.com/rastertiles/dark_all/{z}/{x}/{y}.png?key=${encodeURIComponent(CARTO_BASEMAPS_KEY)}`;
const TILE_ATTRIBUTION = '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors © <a href="https://carto.com/attributions">CARTO</a>';

// Kept for the session (Back from a profile restores all of it).
const session = { center: null, zoom: null, openLoc: null, sheetFull: false, sheetScroll: 0, cardKey: null };

// ---- Leaflet (loaded on first visit) -------------------------------------------------------
let leafletLoading = null;
function loadLeaflet() {
  if (window.L?.MarkerClusterGroup) return Promise.resolve(window.L);
  if (!leafletLoading) {
    const css = (href) => { if (!document.querySelector(`link[href="${href}"]`)) document.head.append(h('link', { rel: 'stylesheet', href })); };
    const js = (src) => new Promise((ok, fail) => {
      const s = document.createElement('script');
      s.src = src; s.onload = ok; s.onerror = () => fail(new Error(`Could not load ${src}`));
      document.head.append(s);
    });
    css('vendor/leaflet/leaflet.css');
    css('vendor/leaflet/MarkerCluster.css');
    leafletLoading = js('vendor/leaflet/leaflet.js').then(() => js('vendor/leaflet/leaflet.markercluster.js')).then(() => window.L)
      .catch((e) => { leafletLoading = null; throw e; });
  }
  return leafletLoading;
}

// ---- Settings: sources + filters ---------------------------------------------------------------
// Squads and shortlists are stored as the ones left out (new ones are in);
// tags as the ones ticked (none by default — everyone is already shown, and a
// ticked tag only adds its players, so it never brings back a deselected group).
function loadSettings() {
  const v = getPrefSync(PREF, null) || {};
  const ids = (a) => (Array.isArray(a) ? a.filter((x) => typeof x === 'string') : []);
  return { offTeams: ids(v.offTeams), offLists: ids(v.offLists), tags: ids(v.tags), filters: sanitizeFilters(v.filters || {}) };
}
const DEFAULT_SETTINGS = () => ({ offTeams: [], offLists: [], tags: [], filters: emptyFilters() });

// ---- Players ---------------------------------------------------------------------------------
async function gatherSources(model) {
  const teams = resolveTeams(model).filter((t) => t.squad || t.players?.length)
    .map((t) => ({ id: t.key, name: t.label, players: t.players || [] }));
  const lists = model.visibleShortlists.map((l) => ({ id: l.id, name: l.name, players: model.resolve(l.playerUids) }));
  const tags = await Promise.all(listTags().map(async (t) => ({
    id: t.id, name: t.name,
    // Tagged players from the latest snapshot only (Atlas shows the current snapshot).
    players: (await getTagMembers(t.id)).filter((m) => m.current).map((m) => m.player),
  })));
  return { teams, lists, tags };
}

/** Every placed player once: Map key → { row, groups: Set("t:id" | "l:id" | "g:id") }. */
function placedPlayers(model, sources, mapping) {
  const ctx = browserRowContext(model);
  const out = new Map();
  const add = (p, group) => {
    const key = playerKeyOf(p);
    if (!key) return;
    let e = out.get(key);
    if (e === undefined) {
      const loc = birthplaceOf(p, mapping);
      if (!loc) { out.set(key, null); return; } // no birthplace: not on the map
      const row = buildRow(p, ctx);
      row.loc = loc;
      e = { row, groups: new Set() };
      out.set(key, e);
    }
    if (e) e.groups.add(group);
  };
  for (const t of sources.teams) for (const p of t.players) add(p, `t:${t.id}`);
  for (const l of sources.lists) for (const p of l.players) add(p, `l:${l.id}`);
  for (const g of sources.tags) for (const p of g.players) add(p, `g:${g.id}`);
  return [...out.values()].filter(Boolean);
}

/** Players shown for a set of sources and filters (unique by construction). */
function select(all, s) {
  const offT = new Set(s.offTeams), offL = new Set(s.offLists), tagOn = new Set(s.tags);
  const inSource = (g) => (g.startsWith('t:') ? !offT.has(g.slice(2)) : g.startsWith('l:') ? !offL.has(g.slice(2)) : tagOn.has(g.slice(2)));
  return all.filter((e) => [...e.groups].some(inSource) && matchesFilters(e.row, s.filters)).map((e) => e.row);
}

const isDefault = (s) => !s.offTeams.length && !s.offLists.length && !s.tags.length && activeFilterCount(s.filters) === 0;

// ---- View ---------------------------------------------------------------------------------------
export async function AtlasView() {
  const model = getModel();
  if (!model) return { title: 'Atlas', back: '#/', body: h('div', { class: 'empty' }, h('p', { class: 'empty-title' }, 'No snapshot yet')) };

  const [mapping, sources] = await Promise.all([loadCityMapping(), gatherSources(model), loadNations()]);
  const all = placedPlayers(model, sources, mapping);
  let settings = loadSettings();
  // Sources that no longer exist don't count as left out.
  const teamIds = new Set(sources.teams.map((t) => t.id)), listIds = new Set(sources.lists.map((l) => l.id)), tagIds = new Set(sources.tags.map((t) => t.id));
  settings = { ...settings, offTeams: settings.offTeams.filter((x) => teamIds.has(x)), offLists: settings.offLists.filter((x) => listIds.has(x)), tags: settings.tags.filter((x) => tagIds.has(x)) };

  const root = h('div', { class: 'atlas' });
  const mapEl = h('div', { class: 'atlas-map', role: 'application', 'aria-label': 'World map of player birthplaces' });
  const cardHost = h('div', { class: 'atlas-card-host' });
  const sheetHost = h('div', { class: 'atlas-sheet-host' });
  const fail = h('div', { class: 'atlas-fail', hidden: true });
  root.append(mapEl, cardHost, sheetHost, fail);

  const filterBtn = h('button', {
    type: 'button', class: 'icon-btn header-action atlas-filter-btn', 'aria-label': 'Players and filters', 'aria-haspopup': 'dialog',
    onclick: () => openSourcesSheet(),
  }, icon('filter', 'atlas-hdr-icon'), h('span', { class: 'atlas-dot', 'aria-hidden': 'true' }));
  const resetBtn = h('button', {
    type: 'button', class: 'icon-btn header-action atlas-reset-btn', 'aria-label': 'Show the whole world',
    onclick: () => { closeCard(); map?.flyToBounds(WORLD, { duration: 0.6 }); },
  }, icon('recenter', 'atlas-hdr-icon'));
  const syncDot = () => filterBtn.classList.toggle('active', !isDefault(settings));

  let map = null, cluster = null, L = null;
  let shown = []; // rows on the map
  let byLoc = new Map(); // loc key → rows

  function save(next) {
    settings = next;
    setPref(PREF, { offTeams: settings.offTeams, offLists: settings.offLists, tags: settings.tags, filters: settings.filters });
    syncDot();
    draw();
    // A list or card whose players are gone closes; an open list updates.
    if (session.openLoc) { if (byLoc.has(session.openLoc)) openCity(session.openLoc, { keepScroll: true, pan: false }); else closeSheet(); }
    if (session.cardKey && !shown.some((r) => r.key === session.cardKey)) closeCard();
  }

  // ---- Markers ----
  const size = (n) => (n <= 1 ? 16 : Math.min(46, Math.round(26 + 7 * Math.log10(n))));
  const markerIcon = (n) => L.divIcon({
    className: `atlas-mk${n > 1 ? ' atlas-mk-n' : ''}`,
    html: n > 1 ? `<span>${n}</span>` : '<span></span>',
    iconSize: [size(n), size(n)],
  });

  function draw() {
    shown = select(all, settings);
    byLoc = new Map();
    for (const r of shown) {
      if (!byLoc.has(r.loc.key)) byLoc.set(r.loc.key, []);
      byLoc.get(r.loc.key).push(r);
    }
    if (!map) return;
    const markers = [...byLoc].map(([key, rows]) => {
      const m = L.marker([rows[0].loc.lat, rows[0].loc.lng], { icon: markerIcon(rows.length), count: rows.length, locKey: key, keyboard: true, title: `${rows[0].loc.city || ''}: ${rows.length} player${rows.length > 1 ? 's' : ''}` });
      m.on('click', () => (rows.length > 1 ? openCity(key, { pan: true }) : openCard(rows[0])));
      return m;
    });
    cluster.clearLayers();
    cluster.addLayers(markers);
    root.classList.toggle('is-empty', !shown.length);
    root.dataset.players = String(shown.length);
    root.dataset.places = String(byLoc.size);
  }

  // ---- Player card (one player) ----
  function closeCard() { session.cardKey = null; cardHost.replaceChildren(); }
  function openCard(row) {
    closeSheet();
    session.cardKey = row.key;
    const href = row.pid ? linkWithFrom(`/player/${encodeURIComponent(row.pid)}`, HERE) : null;
    const card = h(href ? 'a' : 'div', { class: 'atlas-card', href },
      h('div', { class: 'atlas-card-main' },
        h('p', { class: 'atlas-card-name' }, row.name.main),
        h('p', { class: 'atlas-card-sub' }, row.club || '—'),
        h('p', { class: 'atlas-card-sub' }, placeText(row.loc))),
      h('div', { class: 'atlas-card-stats' },
        row.age !== null ? h('span', { class: 'atlas-age' }, `Age ${row.age}`) : null,
        stat('CA', row.ca, 'ph-ca'), stat('PA', row.pa, 'ph-pa')));
    cardHost.replaceChildren(card, h('button', { type: 'button', class: 'atlas-card-close', 'aria-label': 'Close', onclick: closeCard }, icon('close')));
  }

  // ---- City list (several players born in the same place) ----
  function closeSheet() {
    session.openLoc = null; session.sheetScroll = 0; session.sheetFull = false;
    sheetHost.replaceChildren();
    root.classList.remove('sheet-open', 'sheet-full');
  }
  function openCity(key, { keepScroll = false, pan = false } = {}) {
    const rows = byLoc.get(key);
    if (!rows) return;
    closeCard();
    if (session.openLoc !== key) { session.sheetScroll = 0; }
    session.openLoc = key;
    const sorted = [...rows].sort((a, b) => (b.pa ?? -1) - (a.pa ?? -1) || (b.ca ?? -1) - (a.ca ?? -1) || a.name.main.localeCompare(b.name.main, 'en-GB'));
    const loc = rows[0].loc;
    const list = h('ul', { class: 'atlas-list', role: 'list' }, sorted.map((r) => h('li', {},
      h(r.pid ? 'a' : 'div', { class: 'atlas-row', href: r.pid ? linkWithFrom(`/player/${encodeURIComponent(r.pid)}`, HERE) : null },
        h('span', { class: 'atlas-row-main' },
          h('span', { class: 'atlas-row-name' }, r.name.main),
          h('span', { class: 'atlas-row-club' }, r.club || '—')),
        h('span', { class: 'atlas-row-num atlas-row-age', 'aria-label': `Age ${r.age ?? 'unknown'}` }, r.age ?? '—'),
        h('span', { class: 'atlas-row-num atlas-row-ca', 'aria-label': `CA ${r.ca ?? 'unknown'}` }, r.ca ?? '—'),
        h('span', { class: 'atlas-row-num atlas-row-pa', 'aria-label': `PA ${r.pa ?? 'unknown'}` }, r.pa ?? '—')))));
    const scroller = h('div', { class: 'atlas-sheet-body' },
      h('div', { class: 'atlas-list-head', 'aria-hidden': 'true' }, h('span', {}), h('span', {}, 'Age'), h('span', {}, 'CA'), h('span', {}, 'PA')),
      list);
    scroller.addEventListener('scroll', () => { session.sheetScroll = scroller.scrollTop; }, { passive: true });
    const grab = h('div', { class: 'atlas-sheet-top' },
      h('div', { class: 'sheet-grabber', 'aria-hidden': 'true' }),
      h('div', { class: 'atlas-sheet-head' },
        h('div', {},
          h('h2', { class: 'atlas-sheet-title' }, loc.city || 'Unknown place'),
          h('p', { class: 'atlas-sheet-sub' }, `${loc.country || ''}${loc.country ? ' · ' : ''}${rows.length} player${rows.length > 1 ? 's' : ''}`)),
        h('button', { type: 'button', class: 'icon-btn atlas-sheet-close', 'aria-label': 'Close', onclick: closeSheet }, icon('close'))));
    const sheet = h('section', { class: 'atlas-sheet', role: 'dialog', 'aria-label': `${loc.city || 'Place'}, ${rows.length} players` }, grab, scroller);
    sheetHost.replaceChildren(sheet);
    root.classList.add('sheet-open');
    root.classList.toggle('sheet-full', session.sheetFull);
    dragToResize(grab, sheet);
    if (keepScroll) requestAnimationFrame(() => { scroller.scrollTop = session.sheetScroll; });
    if (pan && map) keepVisible([loc.lat, loc.lng]);
  }

  /** Drag the top of the sheet: up → full height, down → half, further down → close. */
  function dragToResize(handle, sheet) {
    let y0 = null, h0 = 0;
    handle.addEventListener('pointerdown', (e) => {
      if (e.target.closest('button')) return;
      y0 = e.clientY; h0 = sheet.getBoundingClientRect().height;
      handle.setPointerCapture?.(e.pointerId);
      sheet.classList.add('dragging');
    });
    handle.addEventListener('pointermove', (e) => {
      if (y0 === null) return;
      sheet.style.height = `${Math.max(80, h0 - (e.clientY - y0))}px`;
    });
    const end = (e) => {
      if (y0 === null) return;
      const dy = e.clientY - y0;
      y0 = null;
      sheet.classList.remove('dragging');
      sheet.style.height = '';
      if (Math.abs(dy) < 6) { session.sheetFull = !session.sheetFull; } // a tap toggles the size
      else if (dy < -40) session.sheetFull = true;
      else if (dy > 40) { if (session.sheetFull) session.sheetFull = false; else { closeSheet(); return; } }
      root.classList.toggle('sheet-full', session.sheetFull);
    };
    handle.addEventListener('pointerup', end);
    handle.addEventListener('pointercancel', end);
  }

  /** Pan so a point sits in the map area left above the half-height list. */
  function keepVisible(latlng) {
    const size = map.getSize();
    const visibleH = size.y * 0.5;
    const p = map.latLngToContainerPoint(latlng);
    const target = L.point(size.x / 2, visibleH / 2);
    if (p.y < 40 || p.y > visibleH - 30 || p.x < 30 || p.x > size.x - 30) map.panBy(p.subtract(target), { animate: true, duration: 0.4 });
  }

  // ---- Sources & filters sheet ----
  function openSourcesSheet() {
    let draft = { ...settings, offTeams: [...settings.offTeams], offLists: [...settings.offLists], tags: [...settings.tags], filters: settings.filters };
    const body = h('div', { class: 'atlas-src' });
    const countOf = (s) => select(all, s).length;
    const sections = [
      { key: 'teams', label: 'Squads', items: sources.teams, isOn: (id) => !draft.offTeams.includes(id), set: (ids, on) => { draft.offTeams = on ? draft.offTeams.filter((x) => !ids.includes(x)) : [...new Set([...draft.offTeams, ...ids])]; } },
      { key: 'lists', label: 'Shortlists', items: sources.lists, isOn: (id) => !draft.offLists.includes(id), set: (ids, on) => { draft.offLists = on ? draft.offLists.filter((x) => !ids.includes(x)) : [...new Set([...draft.offLists, ...ids])]; } },
      { key: 'tags', label: 'Tags', items: sources.tags, isOn: (id) => draft.tags.includes(id), set: (ids, on) => { draft.tags = on ? [...new Set([...draft.tags, ...ids])] : draft.tags.filter((x) => !ids.includes(x)); } },
    ].filter((s) => s.items.length);

    function render() {
      const allIds = (s) => s.items.map((i) => i.id);
      const section = (s) => {
        const on = s.items.filter((i) => s.isOn(i.id)).length;
        const head = h('input', { type: 'checkbox', class: 'fnat-box', checked: on === s.items.length, 'aria-label': `All ${s.label.toLowerCase()}`, onchange: (e) => { s.set(allIds(s), e.target.checked); render(); } });
        head.indeterminate = on > 0 && on < s.items.length;
        return h('section', { class: 'fsec atlas-src-sec', dataset: { src: s.key } },
          h('div', { class: 'atlas-src-head' },
            h('label', { class: 'atlas-src-title' }, head, h('span', {}, s.label)),
            h('button', { type: 'button', class: 'chip-clear', onclick: () => { s.set(allIds(s), on < s.items.length); render(); } }, on < s.items.length ? 'Select all' : 'Deselect all')),
          h('div', { class: 'fnat-list atlas-src-list' }, s.items.map((i) => h('label', { class: 'fnat-row', dataset: { id: i.id } },
            h('input', { type: 'checkbox', class: 'fnat-box', checked: s.isOn(i.id), onchange: (e) => { s.set([i.id], e.target.checked); render(); } }),
            h('span', { class: 'fnat-name' }, i.name)))));
      };
      const adv = activeFilterCount(draft.filters);
      const scroll = sheet?.el.scrollTop ?? 0;
      body.replaceChildren(
        h('div', { class: 'atlas-src-all' },
          h('button', { type: 'button', class: 'chip-clear', onclick: () => { for (const s of sections) s.set(allIds(s), true); render(); } }, 'Select all'),
          h('button', { type: 'button', class: 'chip-clear', onclick: () => { for (const s of sections) s.set(allIds(s), false); render(); } }, 'Deselect all')),
        ...sections.map(section),
        h('button', {
          type: 'button', class: `atlas-adv${adv ? ' on' : ''}`, 'aria-haspopup': 'dialog',
          onclick: () => openFilterSheet({
            filters: draft.filters,
            tags: listTags(),
            nations: (f) => narrowedOptions(f, 'nations', nationOptions),
            clubs: (f) => narrowedOptions(f, 'clubs', clubOptions),
            count: (f) => countOf({ ...draft, filters: f }),
            onApply: (f) => { draft.filters = f; render(); },
          }),
        }, icon('filter', 'atlas-adv-icon'), h('span', {}, 'Advanced filters'), adv ? h('span', { class: 'atlas-adv-n' }, String(adv)) : null, icon('chevron', 'atlas-adv-chev')));
      if (sheet) sheet.el.scrollTop = scroll;
      const n = countOf(draft);
      sheet?.setActions(actions(n));
    }
    // Nationality / club choices: the players the sources and other filters leave.
    function narrowedOptions(f, key, options) {
      const offT = new Set(draft.offTeams), offL = new Set(draft.offLists), tagOn = new Set(draft.tags);
      const inSource = (g) => (g.startsWith('t:') ? !offT.has(g.slice(2)) : g.startsWith('l:') ? !offL.has(g.slice(2)) : tagOn.has(g.slice(2)));
      const pool = all.filter((e) => [...e.groups].some(inSource)).map((e) => e.row);
      const fit = options(pool.filter((r) => matchesFilters(r, { ...f, [key]: [] })));
      const have = new Set(fit.map((x) => x.name));
      const kept = options(pool).filter((x) => f[key].includes(x.name) && !have.has(x.name));
      const sortName = (a, b) => (a === NO_CLUB ? 1 : b === NO_CLUB ? -1 : a.localeCompare(b, 'en-GB', { sensitivity: 'base' }));
      return kept.length ? [...fit, ...kept].sort((x, y) => sortName(x.name, y.name)) : fit;
    }
    const actions = (n) => [
      { label: 'Reset all', kind: 'secondary', onClick: () => { draft = DEFAULT_SETTINGS(); render(); } },
      { label: n === 1 ? 'Show 1 player' : `Show ${n} players`, kind: 'primary', onClick: (close) => { save(draft); close(); } },
    ];
    const sheet = openSheet({ title: 'Players', content: body, actions: actions(countOf(draft)) });
    sheet.el.classList.add('sheet-tall', 'atlas-src-sheet');
    render();
  }

  // ---- Map setup (after the view is in the page) ----
  async function start() {
    try { L = await loadLeaflet(); } catch {
      fail.hidden = false;
      fail.replaceChildren(h('p', { class: 'empty-title' }, 'The map could not be loaded'), h('button', { type: 'button', class: 'btn', onclick: () => location.reload() }, 'Try again'));
      return;
    }
    if (!mapEl.isConnected) return;
    map = L.map(mapEl, {
      zoomControl: false, attributionControl: true, worldCopyJump: true,
      minZoom: 0, maxZoom: 13, zoomSnap: 0.25, zoomDelta: 1, wheelPxPerZoomLevel: 90,
      tap: false, maxBounds: [[-85, -400], [85, 400]], maxBoundsViscosity: 0.8,
    });
    map.attributionControl.setPrefix(false);
    L.tileLayer(TILE_URL, {
      attribution: TILE_ATTRIBUTION, subdomains: 'abcd', maxZoom: 19, detectRetina: false,
      // A missing tile stays dark rather than broken.
      errorTileUrl: 'data:image/gif;base64,R0lGODlhAQABAAAAACw=',
    }).addTo(map);
    cluster = L.markerClusterGroup({
      showCoverageOnHover: false, spiderfyOnMaxZoom: true, zoomToBoundsOnClick: true, chunkedLoading: true,
      maxClusterRadius: (z) => (z < 4 ? 46 : z < 7 ? 38 : 28),
      // The number shown is players, not places.
      iconCreateFunction: (c) => markerIcon(c.getAllChildMarkers().reduce((s, m) => s + (m.options.count || 1), 0)),
    });
    map.addLayer(cluster);
    mapEl._atlas = { map, cluster }; // for tests
    if (session.center && Number.isFinite(session.zoom)) map.setView(session.center, session.zoom, { animate: false });
    else map.fitBounds(WORLD, { animate: false });
    map.on('moveend', () => { session.center = map.getCenter(); session.zoom = map.getZoom(); });
    map.on('click', () => closeCard());
    draw();
    if (session.openLoc) openCity(session.openLoc, { keepScroll: true });
    else if (session.cardKey) { const r = shown.find((x) => x.key === session.cardKey); if (r) openCard(r); }
    // Rotation, the toolbar showing / hiding and the sheet resizing change the map's size.
    // Keep the centre where it was (pan: true), so Back and rotation don't shift the view.
    const ro = new ResizeObserver(() => map?.invalidateSize({ pan: true, animate: false }));
    ro.observe(mapEl);
    const stop = () => { ro.disconnect(); window.removeEventListener('hashchange', stop); };
    window.addEventListener('hashchange', stop);
  }

  draw();
  syncDot();
  requestAnimationFrame(() => requestAnimationFrame(start));

  return {
    title: 'Atlas',
    subtitle: formatGameDate(model.gameDate),
    back: '#/',
    headerActions: [filterBtn, resetBtn],
    pageClass: 'page-atlas',
    body: root,
  };
}

function stat(label, v, cls) {
  return h('span', { class: `ph-stat ${cls}` }, h('span', { class: 'ph-stat-k' }, label), h('span', { class: 'ph-stat-v' }, v ?? '—'));
}
const placeText = (loc) => ['Born in', [loc.city, loc.country].filter(Boolean).join(', ') || 'unknown place'].join(' ');

/** Test hook: the pure parts. */
export const _atlas = { select, placedPlayers, isDefault };
