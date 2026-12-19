#!/usr/bin/env node
// Builds data/fm-city-mapping.json (FM birth_city_id → city, country, latitude,
// longitude) from one or more SquadLab extracts and the GeoNames gazetteer.
// A development tool: the app only reads the finished mapping file.
//
// Usage:
//   node tools/build-city-mapping.mjs <cities.json> <extract.json> [more extracts…]
//
// <cities.json>: the GeoNames "cities1000" list as published by
//   https://github.com/lutangar/cities.json (CC BY 4.0, © GeoNames):
//   [{ name, lat, lng, country (ISO 3166-1 alpha-2), admin1, admin2 }, …]
//
// How a city is matched (never guessed):
//   1. The extract's country name → ISO code (FM nation names, flags table, aliases below).
//   2. The extract's city name, or its alias below, compared without accents,
//      case or punctuation, among that country's GeoNames places only
//      (England / Scotland / Wales / Northern Ireland: that part of the UK).
//   3. One match, or several within 30 km of each other → mapped. Several far
//      apart → mapped only if a hint below names the region; otherwise left out.
// Entries already in the mapping file are kept as they are (hand-made additions
// survive a rebuild); new IDs are added. Coordinates found directly in an
// extract (birth_latitude / birth_longitude) are used as given when valid.

import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(ROOT, 'data', 'fm-city-mapping.json');

// FM country names that differ from the nation mapping's names.
const COUNTRY_ALIASES = {
  'Türkiye': 'TR', 'Turkey': 'TR', 'DR Congo': 'CD', 'The Gambia': 'GM', 'Gambia': 'GM',
  'USA': 'US', 'United States': 'US', 'Korea Republic': 'KR', 'South Korea': 'KR',
  'Ivory Coast': 'CI', "Côte d'Ivoire": 'CI', 'Czechia': 'CZ', 'Czech Republic': 'CZ',
};
// Parts of the UK (GeoNames country GB, admin1 code).
const UK_PARTS = { England: 'ENG', Scotland: 'SCT', Wales: 'WLS', 'Northern Ireland': 'NIR', 'N. Ireland': 'NIR' };

// FM spelling → GeoNames name (and, where needed, the region or the place
// nearest to a point taken from GeoNames itself). Key: "City|Country".
const HINTS = {
  'Nürnberg|Germany': { name: 'Nuremberg' },
  'İstanbul|Türkiye': { name: 'Istanbul' },
  'Warszawa|Poland': { name: 'Warsaw' },
  'Meulan|France': { name: 'Meulan-en-Yvelines' },
  'Mülheim an der Ruhr|Germany': { name: 'Mülheim', near: [51.43218, 6.87967] },
  'Seville|Spain': { name: 'Sevilla', admin1: '51' },
  'Stary Oskol|Russia': { name: 'Staryy Oskol' },
  'Freiburg im Breisgau|Germany': { name: 'Freiburg', admin1: '01' },
  'Enfield|England': { name: 'Enfield Town' },
  'Ciutadella de Menorca|Spain': { name: 'Ciutadella' },
  'Novomoskovsk|Ukraine': { name: 'Samar', admin1: '04' }, // renamed in 2024
  'Ghent|Belgium': { name: 'Gent' },
  'Antwerpen|Belgium': { name: 'Antwerp' },
  'Évry-Courcouronnes|France': { name: 'Évry', admin1: '11' },
  'Aarhus|Denmark': { name: 'Århus' },
  'Burton on Trent|England': { name: 'Burton upon Trent' },
  'Tuxtla Gutiérrez|Mexico': { name: 'Tuxtla', admin1: '05' },
  "Modi'in|Israel": { name: 'Modi‘in Makkabbim Re‘ut' },
  'Almere|Netherlands': { name: 'Almere Stad' },
  'Las Palmas|Spain': { name: 'Las Palmas de Gran Canaria' },
  'Agoitz|Spain': { name: 'Aoiz' },
  'Santa Maria da Feira|Portugal': { name: 'Feira', admin1: '02' },
  // Same name several times in the country: the region of the city meant.
  'Anchorage|USA': { admin1: 'AK' },
  'Miami|USA': { admin1: 'FL' },
  'Dallas|USA': { admin1: 'TX' },
  'Philadelphia|USA': { admin1: 'PA' },
  'Atlanta|USA': { admin1: 'GA' },
  'Montreuil|France': { admin1: '11' },
  'Valongo|Portugal': { admin1: '17' },
  'Hengelo|Netherlands': { admin1: '15' },
  'Torrent|Spain': { admin1: '60' },
  'Warrington|England': { near: [53.39254, -2.58024] },
  'Saint-Priest|France': { near: [45.69651, 4.94385] },
};

export const norm = (s) => String(s).normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
  .toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

const km = (a, b) => {
  const r = (d) => (d * Math.PI) / 180;
  const [la1, lo1, la2, lo2] = [r(a[0]), r(a[1]), r(b[0]), r(b[1])];
  return 2 * 6371 * Math.asin(Math.sqrt(Math.sin((la2 - la1) / 2) ** 2 + Math.cos(la1) * Math.cos(la2) * Math.sin((lo2 - lo1) / 2) ** 2));
};
const validLatLng = (lat, lng) => Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180 && !(lat === 0 && lng === 0);

function countryCodes() {
  const nations = JSON.parse(readFileSync(join(ROOT, 'data', 'fm-nation-mapping.json'), 'utf8'));
  const flags = readFileSync(join(ROOT, 'js', 'data', 'flags.js'), 'utf8');
  const codeById = Object.fromEntries([...flags.matchAll(/(\d+)\s*:\s*'([^']*)'/g)].map((m) => [m[1], m[2]]));
  const out = new Map();
  for (const [id, v] of Object.entries(nations.database_nations || {})) {
    const code = codeById[id];
    if (v?.name && code && !code.startsWith('gb-')) out.set(v.name, code.toUpperCase());
  }
  for (const [k, v] of Object.entries(COUNTRY_ALIASES)) out.set(k, v);
  return out;
}

function main() {
  const [citiesPath, ...extracts] = process.argv.slice(2);
  if (!citiesPath || !extracts.length) {
    console.error('Usage: node tools/build-city-mapping.mjs <cities.json> <extract.json> [more…]');
    process.exit(1);
  }
  const places = JSON.parse(readFileSync(citiesPath, 'utf8'));
  const index = new Map(); // "CC|normalised name" → places
  for (const c of places) {
    const k = `${c.country}|${norm(c.name)}`;
    if (!index.has(k)) index.set(k, []);
    index.get(k).push(c);
  }
  const codes = countryCodes();
  const mapping = existsSync(OUT) ? JSON.parse(readFileSync(OUT, 'utf8')) : {};
  const cities = mapping.cities || {};

  // Unique birth cities across the extracts.
  const wanted = new Map();
  for (const f of extracts) {
    for (const p of JSON.parse(readFileSync(f, 'utf8')).players || []) {
      const id = p.birth_city_id;
      if (!Number.isInteger(id) || id < 0) continue; // 0 is a real ID
      const prev = wanted.get(id) || {};
      wanted.set(id, {
        city: prev.city || (typeof p.birth_city === 'string' && p.birth_city.trim() ? p.birth_city.trim() : null),
        country: prev.country || (typeof p.birth_country === 'string' && p.birth_country.trim() ? p.birth_country.trim() : null),
        lat: prev.lat ?? (Number.isFinite(p.birth_latitude) ? p.birth_latitude : null),
        lng: prev.lng ?? (Number.isFinite(p.birth_longitude) ? p.birth_longitude : null),
      });
    }
  }

  const report = { kept: 0, added: 0, direct: 0, noName: [], noCountry: [], notFound: [], ambiguous: [] };
  for (const [id, w] of [...wanted].sort((a, b) => a[0] - b[0])) {
    if (cities[id]) { report.kept++; continue; }
    if (!w.city || !w.country) { report.noName.push(id); continue; }
    if (validLatLng(w.lat, w.lng)) {
      cities[id] = { city: w.city, country: w.country, latitude: w.lat, longitude: w.lng, source: 'extract' };
      report.direct++; continue;
    }
    const part = UK_PARTS[w.country];
    const cc = part ? 'GB' : codes.get(w.country);
    if (!cc) { report.noCountry.push(`${w.city}, ${w.country}`); continue; }
    const hint = HINTS[`${w.city}|${w.country}`] || {};
    let cand = index.get(`${cc}|${norm(hint.name || w.city)}`) || [];
    if (part) cand = cand.filter((c) => c.admin1 === part);
    if (hint.admin1) cand = cand.filter((c) => c.admin1 === hint.admin1);
    if (hint.near) cand = cand.filter((c) => km(hint.near, [+c.lat, +c.lng]) < 5);
    if (!cand.length) { report.notFound.push(`${w.city}, ${w.country}`); continue; }
    const far = cand.some((a) => cand.some((b) => km([+a.lat, +a.lng], [+b.lat, +b.lng]) > 30));
    if (far) { report.ambiguous.push(`${w.city}, ${w.country} (${cand.length})`); continue; }
    const lat = +cand[0].lat, lng = +cand[0].lng;
    if (!validLatLng(lat, lng)) { report.notFound.push(`${w.city}, ${w.country}`); continue; }
    cities[id] = { city: w.city, country: w.country, latitude: +lat.toFixed(5), longitude: +lng.toFixed(5), source: 'GeoNames' };
    report.added++;
  }

  const sorted = Object.fromEntries(Object.entries(cities).sort((a, b) => +a[0] - +b[0]));
  const out = {
    schema_version: 1,
    description: 'Football Manager birth city ID → coordinates, for Atlas. Keys are FM birth_city_id values (0 is valid).',
    attribution: 'Coordinates from GeoNames (geonames.org, CC BY 4.0) unless source says otherwise.',
    cities: sorted,
  };
  writeFileSync(OUT, `${JSON.stringify(out, null, 1)}\n`);
  console.log(`Mapping: ${Object.keys(sorted).length} cities (kept ${report.kept}, added ${report.added}, from extract ${report.direct}).`);
  console.log(`Without a city name or country: ${report.noName.length}`);
  for (const k of ['noCountry', 'notFound', 'ambiguous']) if (report[k].length) console.log(`${k}: ${report[k].join('; ')}`);
}

main();
