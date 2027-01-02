// A plain world map of countries (no tiles, roads or relief), each shaded by a
// value from 0 to 100 — used for scouting knowledge. Countries come from
// data/world-countries.json (Natural Earth 1:50m map units, public domain,
// simplified), drawn with the vendored Leaflet, loaded on first use.
//
// worldMap({ values: Map<countryName, 0–100>, label(name, value) }) → element
// Zoom is limited to country level; the map can't be dragged off the world.

import { h } from '../dom.js';

const css = (href) => { if (!document.querySelector(`link[href="${href}"]`)) document.head.append(h('link', { rel: 'stylesheet', href })); };
const js = (src) => new Promise((ok, fail) => {
  const s = document.createElement('script');
  s.src = src; s.onload = ok; s.onerror = () => fail(new Error(`Could not load ${src}`));
  document.head.append(s);
});
// Same files and check as Atlas, so the two never load Leaflet twice.
let leafletLoading = null;
function loadLeaflet() {
  if (window.L?.MarkerClusterGroup) return Promise.resolve(window.L);
  if (!leafletLoading) {
    css('vendor/leaflet/leaflet.css');
    css('vendor/leaflet/MarkerCluster.css');
    leafletLoading = (window.L ? Promise.resolve() : js('vendor/leaflet/leaflet.js')).then(() => js('vendor/leaflet/leaflet.markercluster.js')).then(() => window.L)
      .catch((e) => { leafletLoading = null; throw e; });
  }
  return leafletLoading;
}

let worldLoading = null;
function loadWorld() {
  if (!worldLoading) {
    worldLoading = fetch('data/world-countries.json').then((r) => { if (!r.ok) throw new Error('world map'); return r.json(); })
      .catch((e) => { worldLoading = null; throw e; });
  }
  return worldLoading;
}

const norm = (s) => String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/&/g, 'and').replace(/[^a-z0-9]+/g, ' ').trim();

/** Country names (and aliases) → feature name, for matching FM nation names. */
export async function worldNameIndex() {
  const w = await loadWorld();
  const idx = new Map();
  // Main names first, so an alias (France on Martinique, say) never takes a country's own name.
  for (const f of w.features) idx.set(norm(f.n), f.n);
  for (const f of w.features) for (const n of f.a) if (!idx.has(norm(n))) idx.set(norm(n), f.n);
  return (name) => idx.get(norm(name)) || null;
}

const NONE = '#2a2e35';
const LOW = [31, 77, 46];   // 1%
const HIGH = [108, 230, 146]; // 100%
/** Shade for a 0–100 value: grey when there's none, then darker to brighter green. */
export function knowledgeColour(v) {
  if (!(v > 0)) return NONE;
  const t = Math.min(1, v / 100);
  const c = LOW.map((a, i) => Math.round(a + (HIGH[i] - a) * t));
  return `rgb(${c.join(',')})`;
}

export function worldMap({ values, label }) {
  const el = h('div', { class: 'wmap', role: 'img', 'aria-label': 'World map of scouting knowledge' });
  const wrap = h('div', { class: 'wmap-wrap' }, el,
    h('div', { class: 'wmap-legend', 'aria-hidden': 'true' }, h('span', {}, '0%'), h('span', { class: 'wmap-scale' }), h('span', {}, '100%')));
  (async () => {
    let L, world;
    try { [L, world] = await Promise.all([loadLeaflet(), loadWorld()]); } catch {
      el.replaceChildren(h('p', { class: 'muted small wmap-off' }, 'The map couldn’t be loaded.'));
      return;
    }
    // Wait until the element is on screen with a size.
    for (let i = 0; i < 120 && !(el.isConnected && el.clientWidth); i += 1) await new Promise((r) => requestAnimationFrame(r));
    if (!el.isConnected) return;
    const map = L.map(el, {
      attributionControl: false, zoomControl: true, zoomSnap: 0.5, zoomDelta: 0.5,
      minZoom: 0.5, maxZoom: 4, worldCopyJump: false,
      maxBounds: [[-62, -200], [85, 200]], maxBoundsViscosity: 1,
    });
    el.wmap = map;
    const layer = L.geoJSON({
      type: 'FeatureCollection',
      features: world.features.map((f) => ({ type: 'Feature', properties: { n: f.n }, geometry: { type: 'MultiPolygon', coordinates: f.g } })),
    }, {
      style: (f) => ({ fillColor: knowledgeColour(values.get(f.properties.n)), fillOpacity: 1, color: '#12141a', weight: 0.6 }),
      onEachFeature: (f, lyr) => lyr.on('click', (e) => {
        L.popup({ closeButton: false, className: 'wmap-pop', autoPan: false }).setLatLng(e.latlng).setContent(label(f.properties.n, values.get(f.properties.n) ?? 0)).openOn(map);
      }),
    }).addTo(map);
    el.wmapLayer = layer;
    map.fitBounds([[-55, -170], [78, 180]]);
    map.setMinZoom(map.getZoom());
  })();
  return wrap;
}
