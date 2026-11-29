// Manual players: placeholders for players not (yet) in an FM snapshot, and the
// manual values kept for FM players they were linked to.
//
// Stored per career as one settings record ("manual:<careerId>"), so it is in
// app backups, replaced on restore and cleared on reset. Older backups simply
// have no such record (everything empty). Pure functions; the store saves.
//
// Shape:
//   { version: 1,
//     players:    { [mid]: { id, name, fields, createdAt, updatedAt } }   active placeholders
//     fills:      { [fmKey]: { manualId, name, fields, linkedAt } }       manual values of linked FM players
//     plans:      { [playerKey]: { squad, arrival } }                      intended squad / expected arrival
//     shortlists: { [shortlistId]: [playerKey] }                           app shortlist memberships
//     rejected:   { [mid]: [fmPid] }                                       "Different player" pairings
//     deferred:   { [mid]: [{ pid, gameDate }] } }                         "Decide later" matches
//
// A placeholder's persistent id is "m…" (FM ids are numeric), so its player
// key is "<careerId>:m…" like any other player and never changes when the name
// is edited. In the model it appears as a player record shaped like an
// extract record (player_key "manual:m…", uid "manual:m…"), built from its
// fields; omitted values stay null and show as unavailable.

import { FOOTBALL_ATTRS, HIDDEN_ATTRS, PERSONALITY_ATTRS, intOrNull } from './attributes.js';
import { PITCH_CODES } from './positions.js';

export const MANUAL_VERSION = 1;
export const SQUAD_KEYS = ['first', 'reserve', 'youth'];
const ISO = /^\d{4}-\d{2}-\d{2}$/;
const MID = /^m[a-z0-9]{4,40}$/;
const POS = new Set(PITCH_CODES.map((c) => c.toUpperCase()));

/** Marks a record built from manual data (placeholder) — value: the placeholder id. */
export const MANUAL = Symbol('squadlab.manual');
/** On a linked FM record: Set of field ids filled from manual values. */
export const MANUAL_FIELDS = Symbol('squadlab.manualFields');

export const isManualPid = (pid) => typeof pid === 'string' && MID.test(pid);
export const isManualRecord = (p) => !!p?.[MANUAL];
export const manualFieldsOf = (p) => p?.[MANUAL_FIELDS] || null;
export const newManualId = () => `m${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;

export const emptyManual = () => ({ version: MANUAL_VERSION, players: {}, fills: {}, plans: {}, shortlists: {}, rejected: {}, deferred: {} });

// ---- Fields ------------------------------------------------------------------------------

const ATTR_KEYS = [...FOOTBALL_ATTRS, ...HIDDEN_ATTRS].map((a) => a.key);
const PERS_KEYS = PERSONALITY_ATTRS.map((a) => a.key);
const str = (v, max = 120) => (typeof v === 'string' && v.replace(/\s+/g, ' ').trim() ? v.replace(/\s+/g, ' ').trim().slice(0, max) : null);
const range = (v, lo, hi) => { const n = intOrNull(typeof v === 'string' && v.trim() ? Number(v) : v); return n !== null && n >= lo && n <= hi ? n : null; };
const money = (v) => { const n = typeof v === 'string' ? Number(v.replace(/[£,\s]/g, '')) : v; return typeof n === 'number' && Number.isFinite(n) && n >= 0 ? n : null; };
const date = (v) => (typeof v === 'string' && ISO.test(v) ? v : null);
const codes = (list) => [...new Set((Array.isArray(list) ? list : []).map((c) => String(c).toUpperCase()).filter((c) => POS.has(c)))];
const intMap = (raw, keys, lo, hi) => {
  const out = {};
  if (raw && typeof raw === 'object') for (const k of keys) { const v = range(raw[k], lo, hi); if (v !== null) out[k] = v; }
  return out;
};

/** Clean manual fields (form input, stored data or a backup). Name is required elsewhere. */
export function sanitizeFields(raw) {
  const f = raw && typeof raw === 'object' ? raw : {};
  return {
    name: str(f.name),
    birthDate: date(f.birthDate),
    age: range(f.age, 10, 60),
    nationId: Number.isInteger(f.nationId) ? f.nationId : range(f.nationId, 0, 1e7),
    clubName: str(f.clubName),
    ca: range(f.ca, 1, 200),
    pa: range(f.pa, 1, 200),
    leftFoot: range(f.leftFoot, 1, 20),
    rightFoot: range(f.rightFoot, 1, 20),
    heightCm: range(f.heightCm, 120, 230),
    natural: codes(f.natural),
    accomplished: codes(f.accomplished).filter((c) => !codes(f.natural).includes(c)),
    familiarity: intMap(f.familiarity, PITCH_CODES, 1, 20),
    attributes: intMap(f.attributes, ATTR_KEYS, 1, 20),
    personality: intMap(f.personality, PERS_KEYS, 1, 20),
    contractEnd: date(f.contractEnd),
    monthlySalary: money(f.monthlySalary),
    transferValue: money(f.transferValue),
  };
}

const keyOk = (careerId) => (k) => typeof k === 'string' && k.startsWith(`${careerId}:`) && k.length > careerId.length + 1;

/** Repair stored or restored data instead of failing; unknown parts are dropped. */
export function sanitizeManual(raw, careerId) {
  const out = emptyManual();
  if (!raw || typeof raw !== 'object') return out;
  const okKey = keyOk(careerId);
  for (const [id, p] of Object.entries(raw.players || {})) {
    if (!isManualPid(id) || !p || typeof p !== 'object') continue;
    const fields = sanitizeFields(p.fields);
    if (!fields.name) continue;
    out.players[id] = { id, name: fields.name, fields, createdAt: p.createdAt ?? null, updatedAt: p.updatedAt ?? null };
  }
  for (const [key, f] of Object.entries(raw.fills || {})) {
    if (!okKey(key) || !f || typeof f !== 'object') continue;
    const fields = sanitizeFields(f.fields);
    out.fills[key] = { manualId: isManualPid(f.manualId) ? f.manualId : null, name: fields.name, fields, linkedAt: f.linkedAt ?? null };
  }
  for (const [key, pl] of Object.entries(raw.plans || {})) {
    if (!okKey(key) || !pl || typeof pl !== 'object') continue;
    const plan = { squad: SQUAD_KEYS.includes(pl.squad) ? pl.squad : null, arrival: date(pl.arrival) };
    if (plan.squad || plan.arrival) out.plans[key] = plan;
  }
  for (const [id, keys] of Object.entries(raw.shortlists || {})) {
    if (typeof id !== 'string' || !id || !Array.isArray(keys)) continue;
    const list = [...new Set(keys.filter(okKey))];
    if (list.length) out.shortlists[id] = list;
  }
  for (const [id, pids] of Object.entries(raw.rejected || {})) {
    if (!isManualPid(id) || !Array.isArray(pids)) continue;
    const list = [...new Set(pids.filter((x) => typeof x === 'string' && x && !isManualPid(x)))];
    if (list.length) out.rejected[id] = list;
  }
  for (const [id, list] of Object.entries(raw.deferred || {})) {
    if (!isManualPid(id) || !Array.isArray(list)) continue;
    const seen = new Set();
    const clean = list.filter((d) => d && typeof d.pid === 'string' && d.pid && !isManualPid(d.pid) && !seen.has(d.pid) && seen.add(d.pid))
      .map((d) => ({ pid: d.pid, gameDate: date(d.gameDate) }));
    if (clean.length) out.deferred[id] = clean;
  }
  // References to placeholders that no longer exist are dropped.
  const live = (k) => { const pid = k.slice(k.lastIndexOf(':') + 1); return !isManualPid(pid) || !!out.players[pid]; };
  for (const k of Object.keys(out.plans)) if (!live(k)) delete out.plans[k];
  for (const [id, keys] of Object.entries(out.shortlists)) { const l = keys.filter(live); if (l.length) out.shortlists[id] = l; else delete out.shortlists[id]; }
  for (const id of Object.keys(out.rejected)) if (!out.players[id]) delete out.rejected[id];
  for (const id of Object.keys(out.deferred)) if (!out.players[id]) delete out.deferred[id];
  return out;
}

// ---- Records ------------------------------------------------------------------------------

/** Whole years between two ISO dates, or null. */
export function ageOn(birthDate, onDate) {
  if (!ISO.test(birthDate || '') || !ISO.test(onDate || '')) return null;
  const [by, bm, bd] = birthDate.split('-').map(Number);
  const [y, m, d] = onDate.split('-').map(Number);
  const a = y - by - (m < bm || (m === bm && d < bd) ? 1 : 0);
  return a >= 0 && a < 100 ? a : null;
}

const weeklyFromMonthly = (monthly) => (monthly === null ? null : (monthly * 12) / 52);

/** A placeholder as a player record shaped like an extract record (omitted values null). */
export function manualRecord(entry, gameDate) {
  const f = entry.fields;
  const fam = Object.fromEntries(PITCH_CODES.map((c) => [c, f.familiarity[c] ?? null]));
  const attrs = Object.fromEntries(ATTR_KEYS.map((k) => [k, f.attributes[k] ?? null]));
  const pers = Object.fromEntries(PERS_KEYS.map((k) => [k, f.personality[k] ?? null]));
  const contract = f.contractEnd || f.monthlySalary !== null
    ? { wage: weeklyFromMonthly(f.monthlySalary), end: f.contractEnd, end_source: f.contractEnd ? 'contract' : null, club_name: f.clubName, clauses: [] }
    : null;
  return {
    uid: `manual:${entry.id}`,
    player_key: `manual:${entry.id}`,
    name: f.name, common_name: f.name, first_name: null, last_name: null, full_name: null, legal_name: null,
    birth_date: f.birthDate,
    age: f.birthDate ? ageOn(f.birthDate, gameDate) ?? f.age : f.age,
    nation_id: f.nationId, second_nation_ids: [],
    height_cm: f.heightCm,
    ability: { current: f.ca, potential: f.pa, potential_range_code: null },
    club_uid: null, club_name: f.clubName, club_short_name: f.clubName,
    is_club_player: false,
    natural_positions: [...f.natural], accomplished_positions: [...f.accomplished],
    positions: fam,
    attributes: attrs, personality: pers,
    left_foot: f.leftFoot, right_foot: f.rightFoot,
    transfer_value: f.transferValue, transfer_value_state: f.transferValue === null ? null : 'ok',
    contract,
    traits: [], traits_code: [],
    [MANUAL]: entry.id,
  };
}

const has = (v) => v !== null && v !== undefined && !(typeof v === 'string' && !v.trim()) && !(Array.isArray(v) && !v.length);

/**
 * An FM record with manual values in its gaps (snapshot values always win).
 * Returns the record itself when nothing was filled, else a copy carrying
 * MANUAL_FIELDS (field ids: ca, pa, age, birthDate, nation, club, foot,
 * height, positions, fam:<code>, attr:<key>, pers:<key>, contractEnd, salary, value).
 */
export function fillFromManual(p, fields, gameDate) {
  const f = fields;
  const filled = new Set();
  const out = { ...p };
  const sub = (k) => (out[k] === p[k] ? (out[k] = { ...(p[k] || {}) }) : out[k]);
  if (f.ca !== null && !has(p.ability?.current)) { sub('ability').current = f.ca; filled.add('ca'); }
  const pa = p.ability?.potential;
  if (f.pa !== null && !(Number.isInteger(pa) && pa > 0)) { sub('ability').potential = f.pa; filled.add('pa'); }
  if (f.birthDate && !has(p.birth_date)) { out.birth_date = f.birthDate; filled.add('birthDate'); }
  if (!has(p.age)) {
    const a = f.birthDate ? ageOn(f.birthDate, gameDate) ?? f.age : f.age;
    if (a !== null) { out.age = a; filled.add('age'); }
  }
  if (f.nationId !== null && !Number.isInteger(p.nation_id)) { out.nation_id = f.nationId; filled.add('nation'); }
  if (f.clubName && !has(p.club_name)) { out.club_name = f.clubName; out.club_short_name = p.club_short_name || f.clubName; filled.add('club'); }
  if ((f.leftFoot !== null || f.rightFoot !== null) && !Number.isInteger(p.left_foot) && !Number.isInteger(p.right_foot)) {
    out.left_foot = f.leftFoot; out.right_foot = f.rightFoot; filled.add('foot');
  }
  if (f.heightCm !== null && !Number.isInteger(p.height_cm)) { out.height_cm = f.heightCm; filled.add('height'); }
  if (f.natural.length && !has(p.natural_positions)) {
    out.natural_positions = [...f.natural];
    if (!has(p.accomplished_positions)) out.accomplished_positions = [...f.accomplished];
    filled.add('positions');
  }
  for (const [c, v] of Object.entries(f.familiarity)) if (!Number.isInteger(p.positions?.[c])) { sub('positions')[c] = v; filled.add(`fam:${c}`); }
  for (const [k, v] of Object.entries(f.attributes)) if (!Number.isInteger(p.attributes?.[k])) { sub('attributes')[k] = v; filled.add(`attr:${k}`); }
  for (const [k, v] of Object.entries(f.personality)) if (!Number.isInteger(p.personality?.[k])) { sub('personality')[k] = v; filled.add(`pers:${k}`); }
  const c = p.contract;
  const usable = c && typeof c === 'object' && c.end_source !== 'none';
  let ct = null;
  const contract = () => ct || (ct = usable ? { ...c } : { clauses: [], end_source: null });
  if (f.contractEnd && !(usable && has(c.end))) { Object.assign(contract(), { end: f.contractEnd, end_source: 'contract' }); filled.add('contractEnd'); }
  if (f.monthlySalary !== null && !(usable && typeof c.wage === 'number' && Number.isFinite(c.wage))) {
    contract().wage = weeklyFromMonthly(f.monthlySalary); filled.add('salary');
  }
  if (ct) out.contract = ct;
  if (f.transferValue !== null && !(typeof p.transfer_value === 'number' && Number.isFinite(p.transfer_value))) {
    out.transfer_value = f.transferValue; out.transfer_value_state = 'ok'; filled.add('value');
  }
  if (!filled.size) return p;
  out[MANUAL_FIELDS] = filled;
  return out;
}

/** Readable names of filled field ids, in a stable order. */
export function manualFieldLabels(ids, labelOf) {
  return [...ids].map((id) => labelOf(id)).filter(Boolean);
}

// ---- Name matching ------------------------------------------------------------------------

/** Lower-case, accent-free, single-spaced; curly apostrophes as straight ones. */
export const normName = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '')
  .replace(/[‘’ʼ`´]/g, "'").toLowerCase().replace(/\s+/g, ' ').trim();

/** Every normalised name a record is known by (display, full and common names). */
export function nameKeysOf(p) {
  const t = (v) => (typeof v === 'string' && v.trim() ? v : null);
  const first = t(p.first_name), last = t(p.last_name);
  return new Set([t(p.common_name), t(p.name), t(p.full_name), first && last ? `${first} ${last}` : null].filter(Boolean).map(normName).filter(Boolean));
}

/**
 * Candidate FM records in one snapshot for a placeholder: same normalised name,
 * not a known different player (rejected) and not already linked to another
 * placeholder (`linkedPids`). `pidOf` gives an FM record's persistent id.
 */
export function candidatesFor(entry, players, { rejected = [], linkedPids = new Set(), pidOf }) {
  const name = normName(entry.fields.name);
  if (!name) return [];
  const no = new Set(rejected);
  return players.filter((p) => {
    if (isManualRecord(p)) return false;
    const pid = pidOf(p);
    return pid && !isManualPid(pid) && !no.has(pid) && !linkedPids.has(pid) && nameKeysOf(p).has(name);
  });
}

// ---- Reference transfer (linking) and removal ------------------------------------------------

const uniq = (a) => [...new Set(a)];

/** Tags: move every tag from one key to another (merged, no duplicates). */
export function moveTags(tags, from, to) {
  const mine = tags.assignments[from];
  if (!mine) return tags;
  const assignments = { ...tags.assignments, [to]: uniq([...(tags.assignments[to] || []), ...mine]) };
  delete assignments[from];
  return { ...tags, assignments };
}

/**
 * Lineups: slots holding `from` now hold `to`; where `to` is already in that
 * lineup, the duplicate slot is cleared instead.
 */
export function moveLineups(state, from, to) {
  let changed = false;
  const lineups = state.lineups.map((l) => {
    const keys = Object.values(l.slots);
    if (!keys.includes(from)) return l;
    changed = true;
    const already = keys.includes(to);
    let placed = already;
    const slots = Object.fromEntries(Object.entries(l.slots).map(([s, k]) => {
      if (k !== from) return [s, k];
      if (placed) return [s, null];
      placed = true;
      return [s, to];
    }));
    return { ...l, slots };
  });
  return changed ? { ...state, lineups } : state;
}

/** Lineups: clear every slot holding `key`. */
export function clearFromLineups(state, key) {
  let changed = false;
  const lineups = state.lineups.map((l) => {
    if (!Object.values(l.slots).includes(key)) return l;
    changed = true;
    return { ...l, slots: Object.fromEntries(Object.entries(l.slots).map(([s, k]) => [s, k === key ? null : k])) };
  });
  return changed ? { ...state, lineups } : state;
}

/** Manual state after linking placeholder `mid` (key mKey) to the FM player fmPid (key fKey). */
export function linkInManual(m, mid, mKey, fKey) {
  const entry = m.players[mid];
  const next = { ...m, players: { ...m.players }, fills: { ...m.fills }, plans: { ...m.plans }, shortlists: {}, rejected: { ...m.rejected }, deferred: { ...m.deferred } };
  for (const [id, keys] of Object.entries(m.shortlists)) next.shortlists[id] = uniq(keys.map((k) => (k === mKey ? fKey : k)));
  const plan = m.plans[mKey];
  if (plan) {
    const old = m.plans[fKey] || { squad: null, arrival: null };
    next.plans[fKey] = { squad: plan.squad || old.squad, arrival: plan.arrival || old.arrival };
    delete next.plans[mKey];
  }
  const prev = m.fills[fKey];
  next.fills[fKey] = prev
    ? { ...prev, fields: mergeFields(prev.fields, entry.fields) }
    : { manualId: mid, name: entry.name, fields: entry.fields, linkedAt: new Date().toISOString() };
  delete next.players[mid];
  delete next.rejected[mid];
  delete next.deferred[mid];
  return next;
}

/** Earlier manual values win; the later placeholder only fills what's still empty. */
function mergeFields(a, b) {
  const out = { ...a };
  for (const [k, v] of Object.entries(b)) {
    if (v && typeof v === 'object' && !Array.isArray(v)) out[k] = { ...v, ...(a[k] || {}) };
    else if (!has(a[k])) out[k] = v;
  }
  return out;
}

/** Manual state after deleting placeholder `mid` (key mKey) and its references. */
export function removeFromManual(m, mid, mKey) {
  const next = { ...m, players: { ...m.players }, plans: { ...m.plans }, shortlists: {}, rejected: { ...m.rejected }, deferred: { ...m.deferred } };
  delete next.players[mid];
  delete next.plans[mKey];
  delete next.rejected[mid];
  delete next.deferred[mid];
  for (const [id, keys] of Object.entries(m.shortlists)) {
    const l = keys.filter((k) => k !== mKey);
    if (l.length) next.shortlists[id] = l;
  }
  return next;
}
