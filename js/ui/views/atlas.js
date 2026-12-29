// Atlas — where the players were born, on a satellite map of the world.
//
// Players: the latest snapshot's players in the selected sources (squads and
// shortlists, plus tags when ticked), once each by player key, narrowed by the
// shared filter engine (the same Filters sheet as Squad, Shortlists and Tags).
// Atlas keeps its own sources and filters (setting "atlas"), independent of
// the other pages.
//
// Map: Leaflet + Leaflet.markercluster (vendor/leaflet, built from the official
// sources); MapTiler Satellite Hybrid tiles, or CARTO Dark Matter (keys and
// switches in js/config.js). Only tile coordinates go to the tile server; no
// player data leaves the device. One marker per birthplace; clusters show the
// number of players they hold.
//
// Opened from a profile (#/atlas?player=…&from=…), Atlas starts on that player
// alone, highlighted; other players can be shown around them. A long press sets
// a scouting radius: the players born within it, listed with their distance.
//
// Each Atlas (the normal one, and each player's) keeps its view, open list or
// card and radius for the session, so Back from a profile returns to it.

import { h, icon } from '../dom.js';
import {
  getModel, playerKeyOf, listTags, getTagMembers, getPrefSync, setPref, getPlayerProfile,
} from '../../store.js';
import { resolveTeams, formatGameDate } from '../../data/snapshot.js';
import { persistentId } from '../../data/players.js';
import { loadNations } from '../../data/nations.js';
import {
  buildRow, matchesFilters, emptyFilters, sanitizeFilters, activeFilterCount, nationOptions, clubOptions, NO_CLUB,
} from '../../data/listView.js';
import { loadCityMapping, birthplaceOf, clubPlace, distanceKm } from '../../data/birthplace.js?v=2026-12-28a';
import { browserRowContext } from '../components/playerBrowser.js';
import { openFilterSheet } from '../components/filterSheet.js';
import { openSheet } from '../components/sheet.js';
import { linkWithFrom, backTarget } from '../../router.js';
import { CARTO_BASEMAPS_KEY, MAPTILER_API_KEY, MAPTILER_MAP_ID, ATLAS_MAX_ZOOM, ATLAS_CARTO_FALLBACK, ATLAS_VECTOR_MAP } from '../../config.js?v=2026-12-19j';

const PREF = 'atlas';
// The world without Antarctica and the high Arctic: what the map can show and fill the screen with.
const LAT_MIN = -58, LAT_MAX = 78;
const EUROPE = [[35.5, -11], [60.5, 31]];
const RADII = [10, 25, 50, 100, 250, 500];
const DEFAULT_RADIUS = 50;
const SORTS = [{ key: 'pa', label: 'PA' }, { key: 'ca', label: 'CA' }, { key: 'age', label: 'Age' }, { key: 'dist', label: 'Distance' }];
const LONG_PRESS_MS = 550;
// Base maps. Satellite: MapTiler Satellite Hybrid (imagery + place names, borders,
// main roads), 256 px raster tiles, @2x on Retina screens. Fallback: CARTO Dark
// Matter, used when no MapTiler key is set or the satellite tiles fail to load.
// Keys live in js/config.js. Only tile coordinates (and the key) are requested.
const MAX_ZOOM = Math.max(1, Math.min(18, Number(ATLAS_MAX_ZOOM) || 11));
const SATELLITE = MAPTILER_API_KEY ? {
  url: `https://api.maptiler.com/maps/${encodeURIComponent(MAPTILER_MAP_ID)}/256/{z}/{x}/{y}{r}.jpg?key=${encodeURIComponent(MAPTILER_API_KEY)}`,
  attribution: '<a href="https://www.maptiler.com/copyright/" target="_blank" rel="noopener">© MapTiler</a> <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">© OpenStreetMap contributors</a>',
  options: {},
} : null;
// The same map as a vector style (MapLibre): its place names can be filtered.
const VECTOR_STYLE = SATELLITE && ATLAS_VECTOR_MAP
  ? `https://api.maptiler.com/maps/${encodeURIComponent(MAPTILER_MAP_ID)}/style.json?key=${encodeURIComponent(MAPTILER_API_KEY)}`
  : null;
const PLACE_CLASSES = ['city', 'town', 'village', 'hamlet', 'suburb', 'quarter', 'neighbourhood', 'isolated_dwelling', 'locality'];
const DARK = {
  url: `https://{s}.basemaps.cartocdn.com/rastertiles/dark_all/{z}/{x}/{y}.png?key=${encodeURIComponent(CARTO_BASEMAPS_KEY)}`,
  attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors © <a href="https://carto.com/attributions">CARTO</a>',
  options: { subdomains: 'abcd' },
};
const BLANK_TILE = 'data:image/gif;base64,R0lGODlhAQABAAAAACw=';
// Satellite counts as failed when its first tiles all error (bad key, quota, outage).
const FAIL_AFTER = 6;

const CITY_ZOOM = Math.min(MAX_ZOOM, 10);

// Kept for the session (Back from a profile restores all of it): one for Atlas,
// one per player-focused Atlas (by its address).
const blankSession = () => ({
  center: null, zoom: null, openKeys: null, missingOpen: false, sheetFull: false, sheetScroll: 0, cardKey: null,
  showOthers: false, radius: null, // radius: { lat, lng, km, sort, size: 'collapsed' | 'half' | 'full', scroll }
});
const session = blankSession();
const focusSessions = new Map();
let satelliteFailed = false; // for this visit; a reload tries again
let vectorFailed = false;

// ---- Leaflet (loaded on first visit) -------------------------------------------------------
const css = (href) => { if (!document.querySelector(`link[href="${href}"]`)) document.head.append(h('link', { rel: 'stylesheet', href })); };
const js = (src) => new Promise((ok, fail) => {
  const s = document.createElement('script');
  s.src = src; s.onload = ok; s.onerror = () => fail(new Error(`Could not load ${src}`));
  document.head.append(s);
});
let leafletLoading = null;
function loadLeaflet() {
  if (window.L?.MarkerClusterGroup) return Promise.resolve(window.L);
  if (!leafletLoading) {
    css('vendor/leaflet/leaflet.css');
    css('vendor/leaflet/MarkerCluster.css');
    leafletLoading = js('vendor/leaflet/leaflet.js').then(() => js('vendor/leaflet/leaflet.markercluster.js')).then(() => window.L)
      .catch((e) => { leafletLoading = null; throw e; });
  }
  return leafletLoading;
}

// MapLibre (vendor/maplibre, 5.6.0) and its Leaflet layer, for the vector satellite map.
let mapLibreLoading = null;
function loadMapLibre() {
  if (window.L?.maplibreGL && window.maplibregl) return Promise.resolve();
  if (!mapLibreLoading) {
    css('vendor/maplibre/maplibre-gl.css');
    mapLibreLoading = js('vendor/maplibre/maplibre-gl.js').then(() => js('vendor/maplibre/leaflet-maplibre-gl.js'))
      .catch((e) => { mapLibreLoading = null; throw e; });
  }
  return mapLibreLoading;
}
function hasWebGL() {
  try { const c = document.createElement('canvas'); return !!(c.getContext('webgl2') || c.getContext('webgl')); } catch { return false; }
}

// MapLibre's own test for expression vs legacy filters (they can't be mixed).
function isExpressionFilter(f) {
  if (f === true || f === false) return true;
  if (!Array.isArray(f) || f.length === 0) return false;
  switch (f[0]) {
    case 'has': return f.length >= 2 && f[1] !== '$id' && f[1] !== '$type';
    case 'in': return f.length >= 3 && (typeof f[1] !== 'string' || Array.isArray(f[2]));
    case '!in': case '!has': case 'none': return false;
    case '==': case '!=': case '>': case '>=': case '<': case '<=': return f.length !== 3 || Array.isArray(f[1]) || Array.isArray(f[2]);
    case 'any': case 'all': return f.slice(1).every((x) => typeof x === 'boolean' || isExpressionFilter(x));
    default: return true;
  }
}
/** A place-label filter that also leaves out towns and cities with these names. */
function withoutNames(orig, names) {
  if (!names.length) return orig;
  if (orig == null || isExpressionFilter(orig)) {
    const named = (k) => ['in', ['coalesce', ['get', k], ''], ['literal', names]];
    const excl = ['!', ['all', ['in', ['coalesce', ['get', 'class'], ''], ['literal', PLACE_CLASSES]], ['any', named('name'), named('name:latin'), named('name:en')]]];
    return orig == null ? excl : ['all', orig, excl];
  }
  return ['all', orig, ['none', ['all', ['in', 'class', ...PLACE_CLASSES], ['any', ['in', 'name', ...names], ['in', 'name:latin', ...names], ['in', 'name:en', ...names]]]]];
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

/**
 * Every player of the sources once: { row, groups: Set("t:id" | "l:id" | "g:id") }.
 * Placed players (row.loc) go on the map; the others are listed under "Not on the
 * map", with row.missing = 'unmapped' (a birthplace the city mapping can't place)
 * or 'none' (no birthplace in the snapshot) and row.birth = the snapshot's label.
 */
function gatherPlayers(model, sources, mapping) {
  const ctx = browserRowContext(model);
  const out = new Map();
  const add = (p, group) => {
    const key = playerKeyOf(p);
    if (!key) return;
    let e = out.get(key);
    if (!e) {
      const row = buildRow(p, ctx);
      const loc = birthplaceOf(p, mapping);
      if (loc) row.loc = loc;
      else {
        const city = typeof p.birth_city === 'string' && p.birth_city.trim() ? p.birth_city.trim() : null;
        const country = typeof p.birth_country === 'string' && p.birth_country.trim() ? p.birth_country.trim() : null;
        const hasId = Number.isInteger(p.birth_city_id) && p.birth_city_id >= 0;
        row.missing = city || country || hasId ? 'unmapped' : 'none';
        row.birth = [city, country].filter(Boolean).join(', ') || null;
      }
      e = { row, groups: new Set() };
      out.set(key, e);
    }
    e.groups.add(group);
  };
  for (const t of sources.teams) for (const p of t.players) add(p, `t:${t.id}`);
  for (const l of sources.lists) for (const p of l.players) add(p, `l:${l.id}`);
  for (const g of sources.tags) for (const p of g.players) add(p, `g:${g.id}`);
  const every = [...out.values()];
  return { placed: every.filter((e) => e.row.loc), missing: every.filter((e) => !e.row.loc) };
}
const placedPlayers = (model, sources, mapping) => gatherPlayers(model, sources, mapping).placed;

/** Players shown for a set of sources and filters (unique by construction). */
function selectRows(all, s) {
  const offT = new Set(s.offTeams), offL = new Set(s.offLists), tagOn = new Set(s.tags);
  const inSource = (g) => (g.startsWith('t:') ? !offT.has(g.slice(2)) : g.startsWith('l:') ? !offL.has(g.slice(2)) : tagOn.has(g.slice(2)));
  return all.filter((e) => [...e.groups].some(inSource) && matchesFilters(e.row, s.filters)).map((e) => e.row);
}

const isDefault = (s) => !s.offTeams.length && !s.offLists.length && !s.tags.length && activeFilterCount(s.filters) === 0;


// ---- View ---------------------------------------------------------------------------------------
export async function AtlasView({ query } = {}) {
  const model = getModel();
  if (!model) return { title: 'Atlas', back: '#/', body: h('div', { class: 'empty' }, h('p', { class: 'empty-title' }, 'No snapshot yet')) };

  const focusPid = query?.get('player') || null;
  const from = focusPid ? (query.get('from') || null) : null;
  const here = focusPid ? `/atlas?${query.toString()}` : '/atlas';
  const S = focusPid ? (focusSessions.get(here) || focusSessions.set(here, blankSession()).get(here)) : session;

  const [mapping, sources, profile] = await Promise.all([loadCityMapping(), gatherSources(model), focusPid ? getPlayerProfile(focusPid) : null, loadNations()]);
  const { placed: all, missing } = gatherPlayers(model, sources, mapping);
  // The player Atlas was opened for: drawn on their own, highlighted, whatever the filters.
  let focus = null;
  if (profile?.player) {
    const loc = birthplaceOf(profile.player, mapping);
    if (loc) { focus = buildRow(profile.player, browserRowContext(model)); focus.loc = loc; }
  }
  const club = clubPlace(model.club, mapping);
  let settings = loadSettings();
  // Sources that no longer exist don't count as left out.
  const teamIds = new Set(sources.teams.map((t) => t.id)), listIds = new Set(sources.lists.map((l) => l.id)), tagIds = new Set(sources.tags.map((t) => t.id));
  settings = { ...settings, offTeams: settings.offTeams.filter((x) => teamIds.has(x)), offLists: settings.offLists.filter((x) => listIds.has(x)), tags: settings.tags.filter((x) => tagIds.has(x)) };

  const root = h('div', { class: `atlas${focus ? ' atlas-focus-mode' : ''}` });
  const mapEl = h('div', { class: 'atlas-map', role: 'application', 'aria-label': 'World map of player birthplaces' });
  const cardHost = h('div', { class: 'atlas-card-host' });
  const sheetHost = h('div', { class: 'atlas-sheet-host' });
  const fail = h('div', { class: 'atlas-fail', hidden: true });
  const tileError = h('div', { class: 'atlas-tile-error', role: 'alert', hidden: true });
  const topLeft = h('div', { class: 'atlas-float atlas-top-left' });
  const navBox = h('div', { class: 'atlas-float atlas-nav' });
  root.append(mapEl, topLeft, navBox, tileError, cardHost, sheetHost, fail);

  const filterBtn = h('button', {
    type: 'button', class: 'icon-btn header-action atlas-filter-btn', 'aria-label': 'Players and filters', 'aria-haspopup': 'dialog',
    onclick: () => openSourcesSheet(),
  }, icon('filter', 'atlas-hdr-icon'), h('span', { class: 'atlas-dot', 'aria-hidden': 'true' }));
  const syncDot = () => { filterBtn.classList.toggle('active', !isDefault(settings)); syncMissing(); };
  // Players of the selected sources and filters who can't be placed on the map.
  const missingRows = () => selectRows(missing, settings);
  const missingBtn = h('button', {
    type: 'button', class: 'icon-btn header-action atlas-missing-btn', id: 'atlas-missing-btn', 'aria-haspopup': 'dialog',
    onclick: () => openMissing(),
  }, icon('pinOff', 'atlas-hdr-icon'), h('span', { class: 'atlas-missing-n', 'aria-hidden': 'true' }));
  function syncMissing() {
    const n = missingRows().length;
    missingBtn.querySelector('.atlas-missing-n').textContent = n ? (n > 99 ? '99+' : String(n)) : '';
    missingBtn.setAttribute('aria-label', `Players not on the map: ${n}`);
    missingBtn.disabled = !n;
  }

  let map = null, cluster = null, L = null;
  let shown = []; // rows in the cluster layer (the focus player is drawn apart)
  let byLoc = new Map(); // loc key → rows
  let inRadius = []; // [{ r, d }] for the open radius, focus player included
  const markerByKey = new Map();
  let selectedKey = null;

  const profileHref = (r) => (r.pid ? linkWithFrom(`/player/${encodeURIComponent(r.pid)}`, here) : null);
  const isFocus = (r) => !!focus && r.key === focus.key;

  function save(next) {
    settings = next;
    setPref(PREF, { offTeams: settings.offTeams, offLists: settings.offLists, tags: settings.tags, filters: settings.filters });
    syncDot();
    if (focus && !S.showOthers && !S.radius) { S.showOthers = true; renderTopLeft(); } // filters only matter with others shown
    draw();
    // A list or card whose players are gone closes; an open list updates.
    if (S.openKeys) { const keys = S.openKeys.filter((k) => byLoc.has(k)); S.openKeys = keys.length ? keys : null; }
    if (S.missingOpen && !missingRows().length) S.missingOpen = false;
    if (S.cardKey && !isFocus({ key: S.cardKey }) && !shown.some((r) => r.key === S.cardKey)) S.cardKey = null;
    renderBottom({ keepScroll: true });
  }

  // ---- Markers ----
  // A plain dot for one player; a number for more, growing slowly with it (log scale, capped).
  const size = (n) => (n <= 1 ? 16 : Math.round(Math.min(48, 24 + 8.5 * Math.log10(n))));
  const esc = (t) => String(t).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
  // Birthplace markers carry their name (placed by placeLabels); clusters don't.
  const markerIcon = (n, city = '', sel = false) => L.divIcon({
    className: `atlas-mk${n > 1 ? ' atlas-mk-n' : ''}${n >= 100 ? ' atlas-mk-big' : ''}${sel ? ' is-sel' : ''}`,
    html: `<span>${n > 1 ? n : ''}</span>${city ? `<b class="atlas-mk-label" aria-hidden="true">${esc(city)}</b>` : ''}`,
    iconSize: [size(n), size(n)],
  });

  function select(key) {
    if (selectedKey === key) return;
    const prev = markerByKey.get(selectedKey);
    selectedKey = key;
    if (prev) prev.setIcon(markerIcon(prev.options.count, prev.options.city, false));
    const m = markerByKey.get(key);
    if (m) m.setIcon(markerIcon(m.options.count, m.options.city, true));
    placeLabels();
  }

  // Names: shown where they don't collide with a marker or another name — below the
  // marker, else above, right or left. The focus player, the tapped place, then the
  // places with most players get their name first.
  const LABEL_POSITIONS = ['below', 'above', 'right', 'left'];
  let labelFrame = 0;
  function placeLabels() {
    cancelAnimationFrame(labelFrame);
    labelFrame = requestAnimationFrame(() => {
      if (!map) return;
      if (glMap) { syncGlNames(); return; }
      const icons = [...mapEl.querySelectorAll('.leaflet-marker-pane .leaflet-marker-icon:not(.atlas-crosshair)')];
      const dots = icons.map((el) => ({ el, r: (el.querySelector('span') || el).getBoundingClientRect() }));
      const rank = (el) => (el.classList.contains('atlas-mk-focus') ? 1e9 : el.classList.contains('is-sel') ? 1e8 : +(el.querySelector('span')?.textContent) || 1);
      const labels = icons.map((el) => ({ el, label: el.querySelector('.atlas-mk-label'), n: rank(el) }))
        .filter((x) => x.label).sort((a, b) => b.n - a.n);
      const hit = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
      const pad = (r, p) => ({ left: r.left - p, right: r.right + p, top: r.top - p, bottom: r.bottom + p });
      const kept = [];
      for (const x of labels) {
        x.label.style.visibility = '';
        let placed = false;
        for (const pos of LABEL_POSITIONS) {
          x.label.dataset.pos = pos;
          const r = pad(x.label.getBoundingClientRect(), 2);
          if (dots.some((d) => d.el !== x.el && hit(r, d.r)) || kept.some((k) => hit(r, k))) continue;
          kept.push(r); placed = true; break;
        }
        if (!placed) { x.label.dataset.pos = LABEL_POSITIONS[0]; x.label.style.visibility = 'hidden'; }
      }
    });
  }

  function candidates() {
    let rows = !focus || S.showOthers || S.radius ? selectRows(all, settings) : [];
    if (focus) rows = rows.filter((r) => r.key !== focus.key);
    return rows;
  }

  function draw() {
    let rows = candidates();
    inRadius = [];
    if (S.radius) {
      const { lat, lng, km } = S.radius;
      const near = (r) => ({ r, d: distanceKm(lat, lng, r.loc.lat, r.loc.lng) });
      const list = rows.map(near).filter((x) => x.d <= km);
      const f = focus ? near(focus) : null;
      inRadius = f && f.d <= km ? [f, ...list] : list;
      rows = list.map((x) => x.r);
    }
    shown = rows;
    byLoc = new Map();
    for (const r of shown) {
      if (!byLoc.has(r.loc.key)) byLoc.set(r.loc.key, []);
      byLoc.get(r.loc.key).push(r);
    }
    root.classList.toggle('is-empty', !shown.length && !focus);
    root.dataset.players = String(shown.length + (focus ? 1 : 0));
    root.dataset.places = String(byLoc.size);
    if (!map) return;
    markerByKey.clear();
    const markers = [...byLoc].map(([key, rws]) => {
      const city = rws[0].loc.city || '';
      const m = L.marker([rws[0].loc.lat, rws[0].loc.lng], {
        icon: markerIcon(rws.length, city, key === selectedKey), count: rws.length, city, locKey: key, keyboard: true,
        title: `${city}: ${plural(rws.length, 'player')}`,
      });
      m.on('click', () => (rws.length > 1 ? openList([key], { pan: true }) : openCard(rws[0])));
      markerByKey.set(key, m);
      return m;
    });
    cluster.clearLayers();
    cluster.addLayers(markers);
    drawFocus();
    syncGlFilters();
    placeLabels();
  }

  // The focus player: their own marker, above the others, with an orange pulse.
  let focusMarker = null;
  function drawFocus() {
    if (!focus || focusMarker) return;
    const city = focus.loc.city || '';
    focusMarker = L.marker([focus.loc.lat, focus.loc.lng], {
      icon: L.divIcon({ className: 'atlas-mk atlas-mk-focus', html: `<i class="atlas-pulse" aria-hidden="true"></i><span></span><b class="atlas-mk-label" aria-hidden="true">${esc(city)}</b>`, iconSize: [20, 20] }),
      zIndexOffset: 1000, keyboard: true, title: `${focus.name.main}: ${city}`,
    }).addTo(map);
    focusMarker.on('click', () => openCard(focus));
  }

  // ---- Bottom of the map: the card, a birthplace list, or the radius results ----
  function renderBottom({ keepScroll = false } = {}) {
    if (S.missingOpen) { openMissing({ keepScroll }); return; }
    if (S.openKeys) { openList(S.openKeys, { keepScroll }); return; }
    if (S.cardKey) {
      const r = isFocus({ key: S.cardKey }) ? focus : shown.find((x) => x.key === S.cardKey);
      if (r) { openCard(r); return; }
      S.cardKey = null;
    }
    cardHost.replaceChildren();
    select(null);
    if (S.radius) { radiusSheet({ keepScroll }); return; }
    sheetHost.replaceChildren();
    root.classList.remove('sheet-open', 'sheet-full', 'sheet-low');
  }

  // ---- Names on the vector map ----
  // The map leaves out its own name for every birthplace on Atlas; Atlas's names are
  // drawn by the map itself, in orange, beside each dot (below, above, left or right),
  // and every dot and cluster keeps the map's other names off it.
  let glMap = null, glPlaceLayers = [];
  function setupGlNames(m) {
    const layers = m.getStyle().layers || [];
    glPlaceLayers = layers.filter((l) => l.type === 'symbol' && (l['source-layer'] === 'place' || /\b(city|town|village|hamlet|suburb|place)/i.test(l.id))).map((l) => ({ id: l.id, filter: l.filter }));
    const fonts = layers.filter((l) => l.type === 'symbol' && Array.isArray(l.layout?.['text-font']) && l.layout['text-font'].every((x) => typeof x === 'string')).map((l) => l.layout['text-font']);
    const font = fonts.find((f) => f.some((x) => /bold/i.test(x))) || fonts[0] || ['Noto Sans Bold'];
    if (!m.hasImage('atlas-blk')) m.addImage('atlas-blk', { width: 2, height: 2, data: new Uint8Array(16) });
    m.addSource('atlas', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
    m.addLayer({
      id: 'atlas-names', type: 'symbol', source: 'atlas',
      layout: {
        'icon-image': 'atlas-blk', 'icon-size': ['/', ['get', 'size'], 2], 'icon-allow-overlap': true, 'icon-ignore-placement': false,
        'text-field': ['get', 'name'], 'text-font': font, 'text-size': ['case', ['get', 'big'], 13.5, 12.5],
        'text-variable-anchor': ['top', 'bottom', 'right', 'left'], 'text-radial-offset': ['/', ['+', ['/', ['get', 'size'], 2], 3], 12.5],
        'text-justify': 'auto', 'text-optional': true, 'text-padding': 2, 'symbol-sort-key': ['-', 0, ['get', 'rank']],
      },
      paint: { 'text-color': '#f7861e', 'text-halo-color': 'rgba(8, 8, 10, 0.9)', 'text-halo-width': 1.6, 'text-halo-blur': 0.4 },
    });
    glMap = m;
    mapEl._atlas = { ...mapEl._atlas, gl: m }; // for tests
    root.classList.add('gl-labels');
    syncGlFilters();
    syncGlNames();
  }
  function syncGlFilters() {
    if (!glMap) return;
    const names = [...new Set([...byLoc.values()].map((rows) => rows[0].loc.city).concat(focus ? [focus.loc.city] : []).filter(Boolean))];
    for (const l of glPlaceLayers) glMap.setFilter(l.id, withoutNames(l.filter, names));
  }
  function syncGlNames() {
    const src = glMap?.getSource('atlas');
    if (!src || !cluster) return;
    const feats = [], seen = new Set();
    const pt = (ll, props) => feats.push({ type: 'Feature', geometry: { type: 'Point', coordinates: [ll.lng, ll.lat] }, properties: props });
    for (const mk of cluster.getLayers()) {
      const v = cluster.getVisibleParent(mk);
      if (!v || seen.has(v)) continue;
      seen.add(v);
      if (v === mk) {
        const sel = mk.options.locKey === selectedKey;
        pt(mk.getLatLng(), { name: mk.options.city || '', size: size(mk.options.count), rank: sel ? 1e8 : mk.options.count, big: sel });
      } else {
        pt(v.getLatLng(), { name: '', size: size(v.getAllChildMarkers().reduce((s, m) => s + (m.options.count || 1), 0)), rank: 0, big: false });
      }
    }
    if (focusMarker) pt(focusMarker.getLatLng(), { name: focus.loc.city || '', size: 26, rank: 1e9, big: true });
    if (radiusLayers) pt(radiusLayers.centre.getLatLng(), { name: '', size: 36, rank: 0, big: false });
    src.setData({ type: 'FeatureCollection', features: feats });
  }

  // ---- Player card ----
  function closeCard() { if (!S.cardKey) return; S.cardKey = null; renderBottom({ keepScroll: true }); }
  /** A player's card: name, age and nation, club and positions, birthplace, CA and PA; opens the profile. */
  function cardLink(row) {
    // Back to the profile Atlas was opened from (no new step), else the player's profile.
    const href = isFocus(row) && from ? `#${from}` : profileHref(row);
    const nat = row.primaryNation;
    const line = (...xs) => xs.filter(Boolean).join(' · ');
    return h(href ? 'a' : 'div', { class: 'atlas-card-link', href },
      h('div', { class: 'atlas-card-main' },
        h('p', { class: 'atlas-card-name' }, row.name.main),
        h('p', { class: 'atlas-card-sub' }, line(row.age !== null ? `Age ${row.age}` : null, nat ? `${nat.flag ? `${nat.flag} ` : ''}${nat.name}` : null)),
        h('p', { class: 'atlas-card-sub' }, line(row.club || 'No club', row.positions?.natural || null)),
        h('p', { class: 'atlas-card-sub atlas-card-place' }, icon('location', 'atlas-card-pin'), h('span', {}, [row.loc.city, row.loc.country].filter(Boolean).join(', ') || 'Unknown place'))),
      h('div', { class: 'atlas-card-stats' }, stat('CA', row.ca, 'ph-ca'), stat('PA', row.pa, 'ph-pa')));
  }
  // A birthplace's players as the same cards, one under the other.
  const playerCard = (r) => h('li', { class: 'atlas-pcard-item' },
    h('div', { class: `atlas-card atlas-pcard${isFocus(r) ? ' is-focus' : ''}`, role: 'group', 'aria-label': r.name.main }, cardLink(r)));

  /**
   * An always-visible scrollbar for a sheet body (iOS hides its own until you
   * scroll): a thin track whose thumb follows the list and can be dragged.
   */
  function withScrollbar(scroller) {
    const thumb = h('span', { class: 'atlas-sb-thumb' });
    const track = h('div', { class: 'atlas-sb', 'aria-hidden': 'true' }, thumb);
    const wrap = h('div', { class: 'atlas-sheet-scroll' }, scroller, track);
    const sync = () => {
      const { scrollHeight: sh, clientHeight: ch, scrollTop: st } = scroller;
      const need = sh > ch + 2;
      track.hidden = !need;
      if (!need) return;
      const th = track.clientHeight;
      const tH = Math.max(28, Math.round(th * ch / sh));
      thumb.style.height = `${tH}px`;
      thumb.style.transform = `translateY(${Math.round((th - tH) * (st / (sh - ch)))}px)`;
    };
    scroller.addEventListener('scroll', sync, { passive: true });
    new ResizeObserver(sync).observe(scroller);
    let drag = null;
    const at = (y) => {
      const r = track.getBoundingClientRect(); const tH = thumb.offsetHeight;
      const f = Math.min(1, Math.max(0, (y - r.top - drag.off) / Math.max(1, r.height - tH)));
      scroller.scrollTop = f * (scroller.scrollHeight - scroller.clientHeight);
    };
    track.addEventListener('pointerdown', (e) => {
      e.preventDefault(); e.stopPropagation();
      const tr = thumb.getBoundingClientRect();
      drag = { off: e.target === thumb ? e.clientY - tr.top : tr.height / 2 };
      track.setPointerCapture(e.pointerId); track.classList.add('dragging'); at(e.clientY);
    });
    track.addEventListener('pointermove', (e) => { if (drag) at(e.clientY); });
    const end = () => { drag = null; track.classList.remove('dragging'); };
    track.addEventListener('pointerup', end); track.addEventListener('pointercancel', end);
    requestAnimationFrame(sync);
    return wrap;
  }

  function openCard(row) {
    S.cardKey = row.key; S.openKeys = null; S.missingOpen = false;
    sheetHost.replaceChildren();
    root.classList.remove('sheet-open', 'sheet-full', 'sheet-low');
    select(isFocus(row) ? null : row.loc.key);
    const card = h('div', { class: `atlas-card${isFocus(row) ? ' is-focus' : ''}`, role: 'group', 'aria-label': row.name.main },
      cardLink(row),
      h('button', { type: 'button', class: 'atlas-card-near', onclick: () => setRadius(row.loc.lat, row.loc.lng, DEFAULT_RADIUS) },
        icon('radius', 'atlas-card-near-icon'), h('span', {}, 'Explore nearby')));
    cardHost.replaceChildren(card, h('button', { type: 'button', class: 'atlas-card-close', 'aria-label': 'Close', onclick: closeCard }, icon('close')));
  }

  // ---- Birthplace list (several players born in one place, or a cluster at the closest zoom) ----
  function closeSheet() { S.openKeys = null; S.missingOpen = false; S.sheetScroll = 0; S.sheetFull = false; renderBottom({ keepScroll: true }); }
  const byRank = (a, b) => (b.pa ?? -1) - (a.pa ?? -1) || (b.ca ?? -1) - (a.ca ?? -1) || a.name.main.localeCompare(b.name.main, 'en-GB');
  const playerRow = (r, d = null, sub = null) => h('li', {},
    h(r.pid ? 'a' : 'div', { class: `atlas-row${isFocus(r) ? ' is-focus' : ''}`, href: profileHref(r) },
      h('span', { class: 'atlas-row-main' },
        h('span', { class: 'atlas-row-name' }, r.name.main),
        h('span', { class: 'atlas-row-club' }, sub ?? (d === null ? (r.club || '—') : [r.club || 'No club', r.positions?.natural].filter(Boolean).join(' · ')))),
      h('span', { class: 'atlas-row-num atlas-row-age', 'aria-label': `Age ${r.age ?? 'unknown'}` }, r.age ?? '—'),
      h('span', { class: 'atlas-row-num atlas-row-ca', 'aria-label': `CA ${r.ca ?? 'unknown'}` }, r.ca ?? '—'),
      h('span', { class: 'atlas-row-num atlas-row-pa', 'aria-label': `PA ${r.pa ?? 'unknown'}` }, r.pa ?? '—'),
      d === null ? null : h('span', { class: 'atlas-row-num atlas-row-km', 'aria-label': `${kmText(d)} km away` }, kmText(d))));

  /** Players of the current sources and filters who aren't on the map. */
  function openMissing({ keepScroll = false } = {}) {
    const rows = missingRows().sort(byRank);
    if (!rows.length) { S.missingOpen = false; renderBottom(); return; }
    if (!S.missingOpen) { S.sheetScroll = 0; keepScroll = false; }
    S.missingOpen = true; S.openKeys = null; S.cardKey = null;
    cardHost.replaceChildren();
    select(null);
    const groups = [
      { id: 'unmapped', label: 'Birthplace not on the map', rows: rows.filter((r) => r.missing === 'unmapped') },
      { id: 'none', label: 'No birthplace', rows: rows.filter((r) => r.missing !== 'unmapped') },
    ].filter((g) => g.rows.length);
    const list = h('div', { class: 'atlas-groups' }, groups.map((g) => h('section', { class: 'atlas-group', dataset: { missing: g.id }, 'aria-label': g.label },
      h('h3', { class: 'atlas-group-head' }, h('span', {}, g.label), h('span', { class: 'atlas-group-n' }, String(g.rows.length))),
      h('ul', { class: 'atlas-list', role: 'list' }, g.rows.map((r) => playerRow(r, null, g.id === 'unmapped' ? [r.birth, r.club].filter(Boolean).join(' · ') || '—' : null))))));
    const scroller = h('div', { class: 'atlas-sheet-body' }, listHead(false), list);
    scroller.addEventListener('scroll', () => { S.sheetScroll = scroller.scrollTop; }, { passive: true });
    const title = 'Not on the map';
    const sub = plural(rows.length, 'player');
    const grab = h('div', { class: 'atlas-sheet-top' },
      h('div', { class: 'sheet-grabber', 'aria-hidden': 'true' }),
      h('div', { class: 'atlas-sheet-head' },
        h('div', {}, h('h2', { class: 'atlas-sheet-title' }, title), h('p', { class: 'atlas-sheet-sub' }, sub)),
        h('button', { type: 'button', class: 'icon-btn atlas-sheet-close', 'aria-label': 'Close', onclick: closeSheet }, icon('close'))));
    const sheet = h('section', { class: 'atlas-sheet atlas-missing-sheet', role: 'dialog', 'aria-label': `${title}, ${sub}` }, grab, scroller);
    sheetHost.replaceChildren(sheet);
    root.classList.add('sheet-open');
    root.classList.remove('sheet-low');
    root.classList.toggle('sheet-full', S.sheetFull);
    dragSheet(grab, sheet, {
      tap: () => { S.sheetFull = !S.sheetFull; },
      up: () => { S.sheetFull = true; },
      down: () => { if (S.sheetFull) S.sheetFull = false; else return 'close'; },
      apply: () => root.classList.toggle('sheet-full', S.sheetFull),
      close: closeSheet,
    });
    if (keepScroll) requestAnimationFrame(() => { scroller.scrollTop = S.sheetScroll; });
  }

  function openList(keys, { keepScroll = false, pan = false } = {}) {
    const groups = keys.map((k) => byLoc.get(k)).filter(Boolean)
      .map((rows) => ({ loc: rows[0].loc, rows: [...rows].sort(byRank) }))
      .sort((a, b) => b.rows.length - a.rows.length || (a.loc.city || '').localeCompare(b.loc.city || '', 'en-GB'));
    if (!groups.length) { S.openKeys = null; renderBottom(); return; }
    S.cardKey = null;
    cardHost.replaceChildren();
    const id = groups.map((g) => g.loc.key).sort().join('|');
    if ((S.openKeys || []).slice().sort().join('|') !== id) { S.sheetScroll = 0; keepScroll = false; }
    S.openKeys = groups.map((g) => g.loc.key); S.missingOpen = false;
    select(groups.length === 1 ? groups[0].loc.key : null);
    const total = groups.reduce((n, g) => n + g.rows.length, 0);
    const one = groups.length === 1 ? groups[0].loc : null;
    const placeLabel = (loc) => [loc.city || 'Unknown place', loc.country].filter(Boolean).join(', ');
    const list = one
      ? h('ul', { class: 'atlas-pcards', role: 'list' }, groups[0].rows.map((r) => playerCard(r)))
      : h('div', { class: 'atlas-groups' }, groups.map((g) => h('section', { class: 'atlas-group', 'aria-label': placeLabel(g.loc) },
        h('h3', { class: 'atlas-group-head' }, h('span', {}, placeLabel(g.loc)), h('span', { class: 'atlas-group-n' }, String(g.rows.length))),
        h('ul', { class: 'atlas-pcards', role: 'list' }, g.rows.map((r) => playerCard(r))))));
    const scroller = h('div', { class: 'atlas-sheet-body atlas-pcards-body' }, list);
    scroller.addEventListener('scroll', () => { S.sheetScroll = scroller.scrollTop; }, { passive: true });
    const title = one ? (one.city || 'Unknown place') : plural(total, 'player');
    const sub = one ? `${one.country || ''}${one.country ? ' · ' : ''}${plural(total, 'player')}` : plural(groups.length, 'birthplace');
    const grab = h('div', { class: 'atlas-sheet-top' },
      h('div', { class: 'sheet-grabber', 'aria-hidden': 'true' }),
      h('div', { class: 'atlas-sheet-head' },
        h('div', {}, h('h2', { class: 'atlas-sheet-title' }, title), h('p', { class: 'atlas-sheet-sub' }, sub)),
        h('button', { type: 'button', class: 'icon-btn atlas-sheet-close', 'aria-label': 'Close', onclick: closeSheet }, icon('close'))));
    // Explore nearby, as on a single player's card: centred on the place (or, for
    // several close places, on their players' average position).
    const centre = one ? { lat: one.lat, lng: one.lng } : {
      lat: groups.reduce((n, g) => n + g.loc.lat * g.rows.length, 0) / total,
      lng: groups.reduce((n, g) => n + g.loc.lng * g.rows.length, 0) / total,
    };
    const near = Number.isFinite(centre.lat) && Number.isFinite(centre.lng)
      ? h('button', { type: 'button', class: 'atlas-card-near atlas-sheet-near', id: 'atlas-sheet-near', onclick: () => setRadius(centre.lat, centre.lng, DEFAULT_RADIUS) },
        icon('radius', 'atlas-card-near-icon'), h('span', {}, 'Explore nearby'))
      : null;
    const sheet = h('section', { class: `atlas-sheet${near ? ' has-near' : ''}`, role: 'dialog', 'aria-label': `${title}, ${sub}` }, grab, withScrollbar(scroller), near);
    sheetHost.replaceChildren(sheet);
    root.classList.add('sheet-open');
    root.classList.remove('sheet-low');
    root.classList.toggle('sheet-full', S.sheetFull);
    dragSheet(grab, sheet, {
      tap: () => { S.sheetFull = !S.sheetFull; },
      up: () => { S.sheetFull = true; },
      down: () => { if (S.sheetFull) S.sheetFull = false; else return 'close'; },
      apply: () => root.classList.toggle('sheet-full', S.sheetFull),
      close: closeSheet,
    });
    if (keepScroll) requestAnimationFrame(() => { scroller.scrollTop = S.sheetScroll; });
    if (pan && map) {
      const lat = groups.reduce((s, g) => s + g.loc.lat, 0) / groups.length, lng = groups.reduce((s, g) => s + g.loc.lng, 0) / groups.length;
      keepVisible([lat, lng]);
    }
  }

  const listHead = (withKm) => h('div', { class: 'atlas-list-head', 'aria-hidden': 'true' },
    h('span', {}), h('span', {}, 'Age'), h('span', {}, 'CA'), h('span', {}, 'PA'), withKm ? h('span', {}, 'Km') : null);

  /** Drag the top of a sheet: up / down change its size; a tap toggles it. */
  function dragSheet(handle, sheet, on) {
    let y0 = null, h0 = 0;
    handle.addEventListener('pointerdown', (e) => {
      if (e.target.closest('button')) return;
      y0 = e.clientY; h0 = sheet.getBoundingClientRect().height;
      handle.setPointerCapture?.(e.pointerId);
      sheet.classList.add('dragging');
    });
    handle.addEventListener('pointermove', (e) => {
      if (y0 === null) return;
      sheet.style.height = `${Math.max(60, h0 - (e.clientY - y0))}px`;
    });
    const end = (e) => {
      if (y0 === null) return;
      const dy = e.clientY - y0;
      y0 = null;
      sheet.classList.remove('dragging');
      sheet.style.height = '';
      const r = Math.abs(dy) < 6 ? on.tap() : dy < -40 ? on.up() : dy > 40 ? on.down() : null;
      if (r === 'close') on.close(); else on.apply();
    };
    handle.addEventListener('pointerup', end);
    handle.addEventListener('pointercancel', end);
  }

  /** Pan so a point sits in the map area left above the half-height list. */
  function keepVisible(latlng) {
    const sz = map.getSize();
    const visibleH = sz.y * 0.5;
    const p = map.latLngToContainerPoint(latlng);
    const target = L.point(sz.x / 2, visibleH / 2);
    if (p.y < 40 || p.y > visibleH - 30 || p.x < 30 || p.x > sz.x - 30) map.panBy(p.subtract(target), { animate: true, duration: 0.4 });
  }

  // ---- Scouting radius ----
  let radiusLayers = null; // { circle, centre }
  const radiusBar = h('div', { class: 'atlas-float atlas-radius-bar', role: 'radiogroup', 'aria-label': 'Scouting radius', hidden: true });

  function setRadius(lat, lng, km = S.radius?.km || DEFAULT_RADIUS) {
    S.radius = { lat, lng, km, sort: S.radius?.sort || 'pa', size: 'collapsed', scroll: 0 };
    S.openKeys = null; S.cardKey = null; S.missingOpen = false; S.sheetFull = false;
    drawRadius(); renderTopLeft(); draw(); renderBottom();
    fitRadius();
    haptic();
  }
  function clearRadius() {
    S.radius = null;
    drawRadius(); renderTopLeft(); draw(); renderBottom();
  }
  function setRadiusKm(km) {
    if (!S.radius || S.radius.km === km) return;
    S.radius.km = km; S.radius.scroll = 0;
    drawRadius(); draw(); renderBottom();
    fitRadius();
  }
  function drawRadius() {
    root.classList.toggle('has-radius', !!S.radius);
    radiusBar.hidden = !S.radius;
    if (!S.radius) {
      if (radiusLayers) { radiusLayers.circle.remove(); radiusLayers.centre.remove(); radiusLayers = null; }
      return;
    }
    radiusBar.replaceChildren(...RADII.map((km) => h('button', {
      type: 'button', role: 'radio', class: `atlas-radius-chip${km === S.radius.km ? ' on' : ''}`, 'aria-checked': String(km === S.radius.km),
      onclick: () => setRadiusKm(km),
    }, `${km} km`)));
    requestAnimationFrame(() => radiusBar.querySelector('.on')?.scrollIntoView({ block: 'nearest', inline: 'nearest' }));
    if (!map) return;
    const c = [S.radius.lat, S.radius.lng];
    if (!radiusLayers) {
      // L.circle is drawn in metres on the projected map, so it stays a true radius at any latitude.
      const circle = L.circle(c, { radius: S.radius.km * 1000, interactive: false, className: 'atlas-circle', color: '#f7861e', weight: 1.5, opacity: 0.95, fillColor: '#f7861e', fillOpacity: 0.12 }).addTo(map);
      const centre = L.marker(c, {
        draggable: true, keyboard: false, zIndexOffset: 2000, title: 'Radius centre (drag to move)',
        icon: L.divIcon({ className: 'atlas-crosshair', html: '<span></span>', iconSize: [36, 36] }),
      }).addTo(map);
      // While dragging, only the circle and the count follow (cheap); markers and list on release.
      let frame = 0;
      centre.on('drag', (e) => {
        circle.setLatLng(e.latlng);
        cancelAnimationFrame(frame);
        frame = requestAnimationFrame(() => {
          const { lat, lng } = e.latlng, km = S.radius.km;
          const n = candidates().filter((r) => distanceKm(lat, lng, r.loc.lat, r.loc.lng) <= km).length
            + (focus && distanceKm(lat, lng, focus.loc.lat, focus.loc.lng) <= km ? 1 : 0);
          const t = sheetHost.querySelector('.atlas-radius-title');
          if (t) t.textContent = `${plural(n, 'player')} within ${km} km`;
        });
      });
      centre.on('dragend', () => { cancelAnimationFrame(frame); const ll = centre.getLatLng(); S.radius.lat = ll.lat; S.radius.lng = ll.lng; draw(); renderBottom({ keepScroll: true }); });
      radiusLayers = { circle, centre };
    } else {
      radiusLayers.circle.setLatLng(c).setRadius(S.radius.km * 1000);
      radiusLayers.centre.setLatLng(c);
    }
  }
  /** Zoom to show the whole circle between the radius chips and the results bar. */
  function fitRadius() {
    if (!map || !radiusLayers) return;
    const mapTop = mapEl.getBoundingClientRect().top;
    const top = Math.max(0, radiusBar.getBoundingClientRect().bottom - mapTop) + 16;
    const sheet = sheetHost.firstElementChild;
    const bottom = (sheet ? sheet.getBoundingClientRect().height : 0) + 16;
    map.flyToBounds(radiusLayers.circle.getBounds(), { paddingTopLeft: [16, top], paddingBottomRight: [16, bottom], maxZoom: MAX_ZOOM, duration: 0.6 });
  }

  const SORTERS = {
    pa: (a, b) => byRank(a.r, b.r) || a.d - b.d,
    ca: (a, b) => (b.r.ca ?? -1) - (a.r.ca ?? -1) || byRank(a.r, b.r),
    age: (a, b) => (a.r.age ?? 99) - (b.r.age ?? 99) || byRank(a.r, b.r),
    dist: (a, b) => a.d - b.d || byRank(a.r, b.r),
  };
  function radiusSheet({ keepScroll = false } = {}) {
    const R = S.radius;
    const rows = [...inRadius].sort(SORTERS[R.sort] || SORTERS.pa);
    const title = `${plural(rows.length, 'player')} within ${R.km} km`;
    const grab = h('div', { class: 'atlas-sheet-top' },
      h('div', { class: 'sheet-grabber', 'aria-hidden': 'true' }),
      h('div', { class: 'atlas-sheet-head' },
        h('div', {}, h('h2', { class: 'atlas-sheet-title atlas-radius-title' }, title)),
        h('button', { type: 'button', class: 'icon-btn atlas-sheet-close atlas-radius-clear', 'aria-label': 'Clear radius', onclick: clearRadius }, icon('close'))));
    const sheet = h('section', { class: `atlas-sheet atlas-radius-sheet size-${R.size}`, role: 'dialog', 'aria-label': title }, grab);
    if (R.size !== 'collapsed') {
      const sorts = h('div', { class: 'atlas-sorts', role: 'radiogroup', 'aria-label': 'Sort by' }, SORTS.map((s) => h('button', {
        type: 'button', role: 'radio', class: `atlas-sort${R.sort === s.key ? ' on' : ''}`, 'aria-checked': String(R.sort === s.key),
        onclick: () => { R.sort = s.key; R.scroll = 0; radiusSheet(); },
      }, s.label)));
      const scroller = h('div', { class: 'atlas-sheet-body' },
        rows.length ? listHead(true) : null,
        rows.length ? h('ul', { class: 'atlas-list atlas-list-km', role: 'list' }, rows.map((x) => playerRow(x.r, x.d))) : h('p', { class: 'atlas-none' }, 'No players born here'));
      scroller.addEventListener('scroll', () => { R.scroll = scroller.scrollTop; }, { passive: true });
      sheet.append(sorts, scroller);
      if (keepScroll) requestAnimationFrame(() => { scroller.scrollTop = R.scroll; });
    }
    sheetHost.replaceChildren(sheet);
    root.classList.toggle('sheet-open', R.size !== 'collapsed');
    root.classList.toggle('sheet-low', R.size === 'collapsed');
    root.classList.toggle('sheet-full', R.size === 'full');
    const SIZES = ['collapsed', 'half', 'full'];
    const step = (d) => { R.size = SIZES[Math.max(0, Math.min(2, SIZES.indexOf(R.size) + d))]; };
    dragSheet(grab, sheet, {
      tap: () => { R.size = R.size === 'collapsed' ? 'half' : 'collapsed'; },
      up: () => step(1), down: () => step(-1),
      apply: () => radiusSheet({ keepScroll: true }),
      close: clearRadius,
    });
  }

  /** Long press on the map (not a drag, not a pinch) sets the radius centre. */
  function watchLongPress() {
    let timer = 0, start = null;
    const pointers = new Set();
    const cancel = () => { clearTimeout(timer); timer = 0; start = null; };
    mapEl.addEventListener('pointerdown', (e) => {
      pointers.add(e.pointerId);
      cancel();
      if (pointers.size !== 1 || (e.pointerType === 'mouse' && e.button !== 0)) return;
      if (e.target.closest('.leaflet-marker-icon, .leaflet-control, .atlas-float')) return;
      start = { x: e.clientX, y: e.clientY };
      timer = setTimeout(() => {
        const rect = mapEl.getBoundingClientRect();
        const ll = map.containerPointToLatLng([start.x - rect.left, start.y - rect.top]);
        cancel();
        suppressClick = true; // the click that may follow the press
        setTimeout(() => { suppressClick = false; }, 600);
        setRadius(ll.lat, ll.lng);
      }, LONG_PRESS_MS);
    });
    mapEl.addEventListener('pointermove', (e) => { if (start && Math.hypot(e.clientX - start.x, e.clientY - start.y) > 8) cancel(); });
    const up = (e) => { pointers.delete(e.pointerId); cancel(); };
    mapEl.addEventListener('pointerup', up);
    mapEl.addEventListener('pointercancel', up);
    mapEl.addEventListener('pointerleave', (e) => { if (e.pointerType === 'mouse') up(e); });
    mapEl.addEventListener('contextmenu', (e) => e.preventDefault());
    map.on('zoomstart movestart', cancel);
  }
  let suppressClick = false;

  // ---- Floating controls: focus toggle (top left) and quick navigation (top right) ----
  function renderTopLeft() {
    topLeft.replaceChildren(radiusBar);
    if (focus && !S.radius) {
      topLeft.append(h('button', {
        type: 'button', class: `atlas-pill atlas-others${S.showOthers ? ' on' : ''}`, 'aria-pressed': String(S.showOthers),
        onclick: () => { S.showOthers = !S.showOthers; renderTopLeft(); draw(); renderBottom({ keepScroll: true }); },
      }, h('span', { class: 'atlas-switch', 'aria-hidden': 'true' }), h('span', {}, 'Show other players')));
    }
  }

  function renderNav() {
    let open = false;
    const menu = h('div', { class: 'atlas-nav-menu', role: 'menu', hidden: true });
    const go = (fn) => () => { toggle(false); fn(); };
    const items = [
      { label: 'World', ic: 'globe', run: () => worldView(true) },
      { label: 'Europe', ic: 'compass', run: () => map.flyToBounds(EUROPE, { duration: 0.8 }) },
      club ? { label: model.club?.name || club.city, ic: 'home2', run: () => map.flyTo([club.lat, club.lng], CITY_ZOOM, { duration: 0.9 }) } : null,
    ].filter(Boolean);
    menu.append(...items.map((it) => h('button', { type: 'button', role: 'menuitem', class: 'atlas-nav-item', onclick: go(it.run) }, icon(it.ic, 'atlas-nav-icon'), h('span', {}, it.label))));
    const btn = h('button', { type: 'button', class: 'atlas-fab', 'aria-label': 'Go to', 'aria-haspopup': 'menu', 'aria-expanded': 'false', onclick: () => toggle(!open) }, icon('compass', 'atlas-fab-icon'));
    const outside = (e) => { if (!navBox.contains(e.target)) toggle(false); };
    function toggle(v) {
      open = v; menu.hidden = !v; btn.setAttribute('aria-expanded', String(v)); navBox.classList.toggle('open', v);
      if (v) document.addEventListener('pointerdown', outside, true); else document.removeEventListener('pointerdown', outside, true);
    }
    navBox.replaceChildren(btn, menu);
  }

  // ---- Sources & filters sheet ----
  function openSourcesSheet() {
    let draft = { ...settings, offTeams: [...settings.offTeams], offLists: [...settings.offLists], tags: [...settings.tags], filters: settings.filters };
    const body = h('div', { class: 'atlas-src' });
    const countOf = (s) => selectRows(all, s).length;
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
      sheet?.setActions(actions(countOf(draft)));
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

  // ---- Base map: satellite (vector, else image tiles), falling back to the dark map ----
  let logo = null;
  function addBaseMap() {
    const useSatellite = SATELLITE && !satelliteFailed;
    root.classList.toggle('atlas-satellite', !!useSatellite);
    if (useSatellite && !logo) {
      // MapTiler's free plan asks for its logo on the map.
      logo = L.control({ position: 'bottomleft' });
      logo.onAdd = () => h('a', { class: 'atlas-maptiler-logo', href: 'https://www.maptiler.com/', target: '_blank', rel: 'noopener', 'aria-label': 'MapTiler' },
        h('img', { src: 'https://api.maptiler.com/resources/logo.svg', alt: 'MapTiler', width: 67, height: 20, onerror: (e) => { e.target.replaceWith('MapTiler'); } }));
      logo.addTo(map);
    }
    if (useSatellite && VECTOR_STYLE && !vectorFailed && hasWebGL()) addVectorMap();
    else addTileMap(useSatellite);
  }

  async function addVectorMap() {
    try { await loadMapLibre(); } catch { vectorFailed = true; addTileMap(true); return; }
    if (!map || !mapEl.isConnected) return;
    const gl = L.maplibreGL({ style: VECTOR_STYLE, attribution: SATELLITE.attribution, renderWorldCopies: false });
    gl.addTo(map);
    const m = gl.getMaplibreMap();
    let styleOk = false, gaveUp = false;
    m.once('styledata', () => { styleOk = true; });
    // The style itself can't be loaded (key, network): use the image tiles, which report the error.
    m.on('error', () => {
      if (styleOk || gaveUp) return;
      gaveUp = true; vectorFailed = true;
      setTimeout(() => { if (map.hasLayer(gl)) map.removeLayer(gl); addTileMap(true); }, 0);
    });
    m.on('load', () => { if (!gaveUp && map) setupGlNames(m); });
    glLayer = gl;
  }
  let glLayer = null;

  function addTileMap(useSatellite) {
    const base = useSatellite ? SATELLITE : DARK;
    root.classList.toggle('atlas-satellite', !!useSatellite);
    const layer = L.tileLayer(base.url, {
      attribution: base.attribution, maxZoom: MAX_ZOOM, maxNativeZoom: MAX_ZOOM, detectRetina: false, errorTileUrl: BLANK_TILE,
      // One world only: no repeated copies, no tiles requested outside it.
      noWrap: true, bounds: [[-85.0511, -180], [85.0511, 180]],
      ...base.options,
    }).addTo(map);
    if (!useSatellite) return;
    let loaded = 0, failed = 0, reported = false;
    const fallBack = () => {
      if (loaded || !failed || satelliteFailed) return;
      if (!ATLAS_CARTO_FALLBACK) { if (!reported) { reported = true; reportTileError(layer); } return; }
      satelliteFailed = true;
      // Outside the tile layer's own event, so it can be removed cleanly.
      setTimeout(() => {
        if (map.hasLayer(layer)) map.removeLayer(layer); // also drops its attribution
        layer.off();
        logo?.remove(); logo = null;
        scale?.remove(); scale = null;
        addBaseMap();
        addScale();
      }, 0);
    };
    // A failed tile shows the blank placeholder, which also reports 'tileload'.
    layer.on('tileload', (e) => { if (e.tile.src !== BLANK_TILE) { loaded++; tileError.hidden = true; } });
    // Fall back once the first tiles are done with none loaded, or after several failures.
    layer.on('tileerror', () => { failed++; if (failed >= FAIL_AFTER) fallBack(); });
    layer.on('load', fallBack);
  }
  let scale = null;
  function addScale() { scale = L.control.scale({ position: 'bottomleft', metric: true, imperial: false, maxWidth: 90 }).addTo(map); }

  // Shows why satellite tiles failed: an <img> can't see the HTTP status, so one
  // failed tile is fetched again to read it (MapTiler answers with CORS headers).
  async function reportTileError(layer) {
    const url = layer.getTileUrl({ x: 0, y: 0, z: 0 });
    let detail = '';
    try {
      const res = await fetch(url, { cache: 'no-store' });
      if (res.ok) detail = `HTTP ${res.status}, but the tile images were blocked`;
      else {
        const text = (await res.text().catch(() => '')).replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 140).replace(/[.\s]+$/, '');
        detail = `HTTP ${res.status}${res.statusText ? ` ${res.statusText}` : ''}${text ? ` — ${text}` : ''}`;
        if (res.status === 403) detail += '. Check the key and its allowed domains (rtchaud.github.io).';
      }
    } catch (e) {
      detail = navigator.onLine === false ? 'You are offline' : `Network error (${e.message || e})`;
    }
    tileError.replaceChildren(h('strong', {}, 'Satellite map could not load'), h('span', {}, detail));
    tileError.hidden = false;
  }

  // ---- The visible world ----
  // The closest-out zoom fills the whole map with the world between LAT_MIN and
  // LAT_MAX (no empty bands above or below; panning sideways is fine).
  function fitMinZoom() {
    const sz = map.getSize();
    if (!sz.x || !sz.y) return;
    const top = map.project([LAT_MAX, 0], 0).y, bottom = map.project([LAT_MIN, 0], 0).y;
    const z = Math.max(Math.log2(sz.y / (bottom - top)), Math.log2(sz.x / 256), 0);
    map.setMinZoom(Math.min(MAX_ZOOM, Math.ceil(z * 4) / 4));
  }
  function worldView(animate) {
    const z = map.getMinZoom();
    const centre = [map.unproject(L.point(0, (map.project([LAT_MAX, 0], 0).y + map.project([LAT_MIN, 0], 0).y) / 2), 0).lat, 12];
    if (animate) map.flyTo(centre, z, { duration: 0.8 }); else map.setView(centre, z, { animate: false });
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
      zoomControl: false, attributionControl: true, worldCopyJump: false, tapHold: false,
      minZoom: 0, maxZoom: MAX_ZOOM, zoomSnap: 0.25, zoomDelta: 1, wheelPxPerZoomLevel: 90,
      maxBounds: [[LAT_MIN, -180], [LAT_MAX, 180]], maxBoundsViscosity: 1,
    });
    map.attributionControl.setPrefix(false);
    addBaseMap();
    addScale();
    cluster = L.markerClusterGroup({
      // Cluster taps are handled below: zoom in while possible, else list its players.
      showCoverageOnHover: false, spiderfyOnMaxZoom: false, zoomToBoundsOnClick: false, chunkedLoading: true,
      animate: true, animateAddingMarkers: false,
      // About the size of the biggest cluster, so neighbours rarely overlap.
      maxClusterRadius: (z) => (z < 4 ? 60 : z < 8 ? 52 : 44),
      // The number shown is players, not places.
      iconCreateFunction: (c) => markerIcon(c.getAllChildMarkers().reduce((s, m) => s + (m.options.count || 1), 0)),
    });
    map.addLayer(cluster);
    cluster.on('clusterclick', (e) => {
      const c = e.layer;
      const target = Math.min(MAX_ZOOM, map.getBoundsZoom(c.getBounds().pad(0.15)));
      if (map.getZoom() < MAX_ZOOM - 0.01 && target > map.getZoom() + 0.01) {
        map.flyToBounds(c.getBounds().pad(0.15), { maxZoom: MAX_ZOOM, duration: 0.5 });
      } else {
        openList([...new Set(c.getAllChildMarkers().map((m) => m.options.locKey))], { pan: true });
      }
    });
    mapEl._atlas = { ...mapEl._atlas, map, cluster }; // for tests
    fitMinZoom();
    if (S.center && Number.isFinite(S.zoom)) map.setView(S.center, S.zoom, { animate: false });
    else if (focus) map.setView([focus.loc.lat, focus.loc.lng], CITY_ZOOM, { animate: false });
    else worldView(false);
    map.on('moveend', () => { S.center = map.getCenter(); S.zoom = map.getZoom(); });
    map.on('moveend zoomend', placeLabels);
    cluster.on('animationend', placeLabels);
    map.on('click', () => { if (suppressClick) { suppressClick = false; return; } closeCard(); });
    map.on('contextmenu', (e) => setRadius(e.latlng.lat, e.latlng.lng)); // right click / two-finger click on a computer
    watchLongPress();
    drawRadius();
    draw();
    // Opened from a profile: start on the player's card (once; afterwards the session decides).
    if (focus && !S.started) { S.started = true; S.cardKey = focus.key; }
    renderBottom({ keepScroll: true });
    // Rotation, the toolbar showing / hiding and the sheet resizing change the map's size.
    // Keep the centre where it was (pan: true), so Back and rotation don't shift the view.
    const ro = new ResizeObserver(() => { if (!map) return; map.invalidateSize({ pan: true, animate: false }); fitMinZoom(); });
    ro.observe(mapEl);
    const stop = () => { ro.disconnect(); window.removeEventListener('hashchange', stop); };
    window.addEventListener('hashchange', stop);
  }

  draw();
  syncDot();
  renderTopLeft();
  renderNav();
  requestAnimationFrame(() => requestAnimationFrame(start));

  return {
    title: 'Atlas',
    subtitle: focus ? focus.name.main : formatGameDate(model.gameDate),
    back: focusPid ? backTarget(query, '#/') : '#/',
    headerActions: [missingBtn, filterBtn],
    pageClass: 'page-atlas',
    body: root,
  };
}

function stat(label, v, cls) {
  return h('span', { class: `ph-stat ${cls}` }, h('span', { class: 'ph-stat-k' }, label), h('span', { class: 'ph-stat-v' }, v ?? '—'));
}
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
const kmText = (d) => (d < 10 ? d.toFixed(1) : String(Math.round(d)));

/** A light tap of the Taptic Engine where the browser offers one (Android vibration; iOS 18+ switch). */
function haptic() {
  try {
    if (navigator.vibrate) { navigator.vibrate(12); return; }
    const label = document.createElement('label');
    const input = document.createElement('input');
    input.type = 'checkbox'; input.setAttribute('switch', '');
    label.style.cssText = 'position:fixed;opacity:0;pointer-events:none;width:1px;height:1px;overflow:hidden';
    label.append(input); document.body.append(label);
    label.click(); label.remove();
  } catch { /* no haptics */ }
}

/** Test hook: the pure parts. */
export const _atlas = { select: selectRows, placedPlayers, gatherPlayers, isDefault };
