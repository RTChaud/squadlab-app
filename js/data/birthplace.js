// Where a player was born, as map coordinates — for Atlas.
//
// Snapshots carry birth_city_id (0 is a real FM ID), birth_city and
// birth_country; older snapshots have none of these. Coordinates are resolved
// locally, never by a live geocoding service, in this order:
//   1. birth_latitude / birth_longitude on the player, when an extract has them;
//   2. data/fm-city-mapping.json by birth_city_id;
//   3. the same file by city + country, when exactly one entry matches
//      (accents, case and punctuation ignored; the country must match too).
// Anything else is not placed. Nothing is guessed. The mapping file can grow
// independently of the code (see tools/build-city-mapping.mjs).

const URL_MAPPING = 'data/fm-city-mapping.json';
let loading = null;

export const normPlace = (s) => String(s ?? '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
  .toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

const validLatLng = (lat, lng) => Number.isFinite(lat) && Number.isFinite(lng)
  && lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180 && !(lat === 0 && lng === 0);

const text = (v) => (typeof v === 'string' && v.trim() ? v.trim() : null);

/**
 * Load the mapping once: { byId: Map<number, entry>, byName: Map<"city|country", entry|null> }
 * (null under a name = several entries, so not usable). A failed load gives empty maps.
 */
export function loadCityMapping() {
  if (!loading) {
    loading = fetch(URL_MAPPING, { cache: 'no-cache' })
      .then((r) => (r.ok ? r.json() : { cities: {} }))
      .catch(() => ({ cities: {} }))
      .then((json) => indexMapping(json));
  }
  return loading;
}

/** Entries as [id, value] from either file layout:
 *  v1 { cities: { "<id>": { city, country, latitude, longitude } } }
 *  v2 { fields, countries, rows: [[id, latitude, longitude, city, countryIndex, uid]] } (compact) */
function mappingEntries(json) {
  if (Array.isArray(json?.rows)) {
    const countries = Array.isArray(json.countries) ? json.countries : [];
    return json.rows.filter(Array.isArray).map(([id, latitude, longitude, city, country, uid]) =>
      [id, { latitude, longitude, city, country: Number.isInteger(country) ? countries[country] ?? null : null, uid }]);
  }
  return Object.entries(json?.cities || {});
}

export function indexMapping(json) {
  const byId = new Map();
  const byName = new Map();
  for (const [k, v] of mappingEntries(json)) {
    const id = Number(k);
    const lat = Number(v?.latitude), lng = Number(v?.longitude);
    if (!Number.isInteger(id) || id < 0 || !validLatLng(lat, lng)) continue;
    const entry = { id, city: text(v.city), country: text(v.country), lat, lng };
    byId.set(id, entry);
    if (entry.city && entry.country) {
      const nk = `${normPlace(entry.city)}|${normPlace(entry.country)}`;
      byName.set(nk, byName.has(nk) ? null : entry);
    }
  }
  return { byId, byName };
}

// One place per city name at one point: FM sometimes has several IDs for the same
// city (e.g. London), which must not show as separate markers that never split.
const placeKey = (city, country, lat, lng) => `${normPlace(city)}|${normPlace(country)}|${lat.toFixed(3)},${lng.toFixed(3)}`;

/**
 * The player's birthplace on the map, or null when it can't be placed.
 * { key (same place → same key), lat, lng, city, country }
 */
export function birthplaceOf(p, mapping) {
  const loc = resolve(p, mapping);
  return loc ? { ...loc, key: placeKey(loc.city, loc.country, loc.lat, loc.lng) } : null;
}

function resolve(p, mapping) {
  const id = Number.isInteger(p?.birth_city_id) && p.birth_city_id >= 0 ? p.birth_city_id : null;
  const city = text(p?.birth_city);
  const country = text(p?.birth_country);
  // 1. Coordinates in the extract itself.
  const lat = Number(p?.birth_latitude), lng = Number(p?.birth_longitude);
  if (validLatLng(lat, lng) && (city || id !== null)) {
    const m = id !== null ? mapping?.byId.get(id) : null;
    return { key: id !== null ? `id:${id}` : `ll:${lat.toFixed(4)},${lng.toFixed(4)}`, lat, lng, city: city || m?.city || null, country: country || m?.country || null };
  }
  if (!mapping) return null;
  // 2. By FM city ID.
  if (id !== null) {
    const m = mapping.byId.get(id);
    if (m) return { key: `id:${id}`, lat: m.lat, lng: m.lng, city: city || m.city, country: country || m.country };
  }
  // 3. By an unambiguous city + country.
  if (city && country) {
    const m = mapping.byName.get(`${normPlace(city)}|${normPlace(country)}`);
    if (m) return { key: `id:${m.id}`, lat: m.lat, lng: m.lng, city, country };
  }
  return null;
}

/** Great-circle distance in km (Haversine, mean Earth radius). */
export function distanceKm(lat1, lng1, lat2, lng2) {
  const R = 6371.0088, rad = Math.PI / 180;
  const dLat = (lat2 - lat1) * rad, dLng = (lng2 - lng1) * rad;
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(a)));
}

// Managed clubs whose name doesn't contain their town: FM club uid → FM city id
// (a city of data/fm-city-mapping.json).
const CLUB_CITY_IDS = { 865: 245 }; // Olympique Lyonnais → Lyon

/**
 * Where the managed club is: { lat, lng, city, country } or null.
 * From the table above, else from a mapped city whose name starts a word of the
 * club's name ("Olympique Lyonnais" → Lyon, "Manchester United" → Manchester);
 * the longest such name wins, and nothing is returned when that is ambiguous.
 */
export function clubPlace(club, mapping) {
  if (!club || !mapping) return null;
  const fixed = mapping.byId.get(CLUB_CITY_IDS[club.uid]);
  if (fixed) return { lat: fixed.lat, lng: fixed.lng, city: fixed.city, country: fixed.country };
  const name = ` ${normPlace(club.name)}`;
  if (name.length < 2) return null;
  let best = [];
  for (const e of mapping.byId.values()) {
    const c = normPlace(e.city);
    if (c.length < 4 || !name.includes(` ${c}`)) continue;
    if (!best.length || c.length > normPlace(best[0].city).length) best = [e];
    else if (c.length === normPlace(best[0].city).length) best.push(e);
  }
  const places = new Map(best.map((e) => [`${e.lat.toFixed(2)},${e.lng.toFixed(2)}`, e]));
  if (places.size !== 1) return null;
  const e = [...places.values()][0];
  return { lat: e.lat, lng: e.lng, city: e.city, country: e.country };
}
