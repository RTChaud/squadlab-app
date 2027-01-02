// App state: one active career, its snapshot history, and the newest snapshot
// as the in-memory model. All data operations go through here.

import * as db from './data/db.js';
import {
  readJsonFile, validateSnapshot, validateBackup, ImportError,
  BACKUP_FORMAT, BACKUP_VERSION,
} from './data/importer.js';
import { makeSnapshotRecord, buildModel, jsonBytes } from './data/snapshot.js';
import * as Staff from './data/staff.js';
import { sanitizeCoachAttrs } from './data/coachRatings.js';
import { sanitizePlanner } from './data/planner/plans.js';
import * as Comp from './data/competitions.js';
import { buildMetrics, keyFor, findInSnapshot, playerHistory, playerKey, persistentId, matchIncomingPlayers, isClubOwned, METRICS_VERSION } from './data/players.js';
import * as Manual from './data/manual.js';
import { copySnapshotFormat } from './data/contract.js';
import * as Tags from './data/tags.js';
import * as Lineups from './data/lineups.js';
import * as LineupHistory from './data/lineupHistory.js';
import * as Radar from './data/radar.js';
import * as Changes from './data/changes.js';
import * as ListView from './data/listView.js';

const state = {
  career: null,   // { careerId, createdAt }
  history: [],    // snapshot metadata for the active career, newest first
  model: null,    // newest snapshot, with manual players and manual values added
  baseModel: null, // newest snapshot exactly as imported
  manual: Manual.emptyManual(), // manual players, plans, app shortlist memberships, match decisions
  metrics: null,  // cached metrics for the active career (loaded on demand)
  tags: Tags.emptyTags(), // app-created player tags for the active career
  lineups: { lineups: [] }, // app-created lineups for the active career
  lineupHistory: null,      // lineup membership per snapshot date (see data/lineupHistory.js)
  slotIndex: new Map(),     // derived: playerKey → Squad slot entries (default lineups only)
  prefs: new Map(),         // cached "pref:*" settings, readable synchronously
  radar: Radar.emptyRadarPrefs(), // per-player radar choices for the active career
  changes: Changes.emptyChangePrefs(), // per-player 'Show changes' toggle + baseline
  lists: ListView.emptyListPrefs(),     // Squad/Shortlists table settings + saved views
  compare: { left: null, right: null, mode: 'all', selected: [], rolePos: null, roleByPos: {} }, // Comparison: players (persistent ids), Compare by mode, selected attributes, position / roles
  competitions: null, // the active career's competition record (one per career, apart from snapshots)
};

const listeners = new Set();
export function subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); }
function emit() { listeners.forEach((fn) => fn(state)); }

export const getModel = () => state.model;
/** The newest snapshot exactly as imported (no manual players or values). */
export const getBaseModel = () => state.baseModel;
export const getCareer = () => state.career;
export const getHistory = () => [...state.history];

const byDateDesc = (a, b) => b.gameDate.localeCompare(a.gameDate);

async function reload() {
  let career = await db.getSetting('career', null);
  const metas = await db.listSnapshotMeta();
  if (!career && metas.length) {
    // Data without a career record (shouldn't happen): adopt the latest import.
    const latest = [...metas].sort((a, b) => b.importedAt.localeCompare(a.importedAt))[0];
    career = { careerId: latest.careerId, createdAt: latest.importedAt };
    await db.setSetting('career', career);
  }
  state.career = career;
  state.history = career ? metas.filter((m) => m.careerId === career.careerId).sort(byDateDesc) : [];
  const newestRec = state.history.length ? await db.getSnapshot(state.history[0].id) : null;
  state.baseModel = newestRec ? buildModel(newestRec) : null;
  state.manual = career ? Manual.sanitizeManual(await db.getSetting(manualKey(career), null), career.careerId) : Manual.emptyManual();
  await settlePlans();
  state.model = newestRec ? augmentedModel(newestRec) : null;
  state.metrics = null;
  state.tags = career ? Tags.sanitizeTags(await db.getSetting(tagsKey(career), null)) : Tags.emptyTags();
  await loadLineups(career);
  state.lineupHistory = career ? LineupHistory.sanitizeLineupHistory(await db.getSetting(lineupHistoryKey(career), null)) : LineupHistory.emptyLineupHistory();
  await recordLineupHistory();
  state.radar = career ? Radar.sanitizeRadarPrefs(await db.getSetting(radarKey(career), null)) : Radar.emptyRadarPrefs();
  state.changes = career ? Changes.sanitizeChangePrefs(await db.getSetting(changesKey(career), null)) : Changes.emptyChangePrefs();
  state.lists = career ? ListView.sanitizeListPrefs(await db.getSetting(listsKey(career), null)) : ListView.emptyListPrefs();
  state.compare = sanitizeCompare(career ? await db.getSetting(compareKey(career), null) : null);
  state.tactic = sanitizeTactic(career ? await db.getSetting(tacticKey(career), null) : null);
  state.pins = sanitizePins(career ? await db.getSetting(pinsKey(career), null) : null);
  state.successors = sanitizeSuccessors(career ? await db.getSetting(successorsKey(career), null) : null);
  state.coachAttrs = sanitizeCoachAttrs(career ? await db.getSetting(coachAttrsKey(career), null) : null);
  state.planner = sanitizePlanner(career ? await db.getSetting(plannerKey(career), null) : null);
  state.careerMeta = await syncCareerMeta(career, state.history);
  state.competitions = career ? await db.getCompetitions(career.careerId) : null;
  state.prefs = new Map((await db.getAllSettings()).filter((x) => x.key.startsWith('pref:')).map((x) => [x.key.slice(5), x.value]));
  await ensureMetrics(metas);
  await untagSuccessors();
  emit();
}

const tagsKey = (career) => `tags:${career.careerId}`;
const lineupsKey = (career) => `lineups:${career.careerId}`;
const radarKey = (career) => `radar:${career.careerId}`;
const changesKey = (career) => `changes:${career.careerId}`;
const listsKey = (career) => `lists:${career.careerId}`;
const compareKey = (career) => `compare:${career.careerId}`;
const tacticKey = (career) => `tactic:${career.careerId}`;
const pinsKey = (career) => `pins:${career.careerId}`;
const careerMetaKey = (career) => `careerMeta:${career.careerId}`;
const manualKey = (career) => `manual:${career.careerId}`;
const successorsKey = (career) => `successors:${career.careerId}`;
const coachAttrsKey = (career) => `coachAttrs:${career.careerId}`;
const plannerKey = (career) => `coachPlanner:${career.careerId}`;

// ---- Coaching Planner ---------------------------------------------------------
// Per career: the working simulation and saved plans (data/planner/plans.js).
// Saved without re-rendering the page: the Planner redraws itself.

export const getPlanner = () => sanitizePlanner(state.planner);
export async function savePlanner(next) {
  if (!state.career) return;
  state.planner = sanitizePlanner(next);
  await db.setSetting(plannerKey(state.career), state.planner);
}

// ---- Manual coaching attributes ---------------------------------------------
// Per career, by staff ID: coaching attributes the user typed in because the
// import has none (the human manager). Kept apart from the snapshots, so new
// imports never touch them; imported values always take precedence.

export const getCoachAttrs = (sid) => ({ ...((sid && state.coachAttrs?.[sid]) || {}) });
/** Replace one person's manual attributes ({} or null removes them). */
export async function setCoachAttrs(sid, attrs) {
  if (!state.career || !sid) return;
  const next = { ...(state.coachAttrs || {}) };
  if (attrs && Object.keys(attrs).length) next[sid] = attrs; else delete next[sid];
  state.coachAttrs = sanitizeCoachAttrs(next);
  await db.setSetting(coachAttrsKey(state.career), state.coachAttrs);
  emit();
}
const lineupHistoryKey = (career) => `lineupHistory:${career.careerId}`;

// ---- Successors --------------------------------------------------------------
// Per career: for a player (persistent key), the players being considered to
// replace him, in the order they were added. Stored by persistent key only.
// Management → Successors lists them all. (Successors used to get an automatic
// "Successor" tag; it is taken off once per career, see untagSuccessors.)

const SUCCESSOR_TAG = 'Successor';

const KEY_RE = /^[^:]+:.+$/;
export function sanitizeSuccessors(raw) {
  const players = {};
  for (const [owner, list] of Object.entries(raw?.players || {})) {
    if (!KEY_RE.test(owner) || !Array.isArray(list)) continue;
    const keys = [...new Set(list.filter((k) => typeof k === 'string' && KEY_RE.test(k) && k !== owner))];
    if (keys.length) players[owner] = keys;
  }
  const out = { players };
  if (raw?.tagged) out.tagged = true;
  if (raw?.untagged) out.untagged = true;
  return out;
}
export const getSuccessors = (ownerKey) => [...((ownerKey && state.successors?.players[ownerKey]) || [])];
/** Every relationship of the active career: [{ owner, successor }] (persistent keys). */
export const getAllSuccessors = () => Object.entries(state.successors?.players || {}).flatMap(([owner, list]) => list.map((successor) => ({ owner, successor })));
async function saveSuccessors(next) {
  state.successors = sanitizeSuccessors({ ...next, tagged: state.successors?.tagged, untagged: state.successors?.untagged });
  await db.setSetting(successorsKey(state.career), state.successors);
  emit();
}
export async function addSuccessor(ownerKey, key) {
  if (!state.career || !ownerKey || !key || ownerKey === key) return;
  const list = getSuccessors(ownerKey);
  if (list.includes(key)) return;
  await saveSuccessors({ players: { ...state.successors.players, [ownerKey]: [...list, key] } });
}
export async function removeSuccessor(ownerKey, key) {
  if (!state.career || !ownerKey) return;
  await saveSuccessors({ players: { ...state.successors.players, [ownerKey]: getSuccessors(ownerKey).filter((k) => k !== key) } });
}

/**
 * Once per career: take the automatic "Successor" tag off the current
 * successors (the tag disappears when nobody else carries it). A player tagged
 * "Successor" by hand who isn't anyone's successor keeps it.
 */
async function untagSuccessors() {
  if (!state.career || state.successors?.untagged) return;
  const tag = Tags.findTagByName(state.tags, SUCCESSOR_TAG);
  if (tag) {
    let tags = state.tags;
    for (const k of new Set(Object.values(state.successors?.players || {}).flat())) tags = Tags.unassignTag(tags, k, tag.id).state;
    if (tags !== state.tags) await saveTags(tags);
  }
  state.successors = { ...state.successors, untagged: true };
  await db.setSetting(successorsKey(state.career), state.successors);
}
/** Successors with one player's key moved to another (manual player linked) or removed (deleted). */
function moveSuccessors(from, to) {
  const players = {};
  for (const [owner, list] of Object.entries(state.successors?.players || {})) {
    const o = owner === from ? to : owner;
    if (!o) continue;
    const keys = list.map((k) => (k === from ? to : k)).filter((k) => k && k !== o);
    players[o] = [...new Set([...(players[o] || []), ...keys])];
  }
  return sanitizeSuccessors({ players, tagged: state.successors?.tagged, untagged: state.successors?.untagged });
}

// ---- Career metadata ----------------------------------------------------------
// "Manager since": the earliest in-game date ever recorded for this career. It
// only moves earlier (an older snapshot restored), never later, so deleting old
// snapshots doesn't change it. Stored per career, so it is in backups.

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
export function sanitizeCareerMeta(raw) {
  return { managerSince: typeof raw?.managerSince === 'string' && ISO_DATE.test(raw.managerSince) ? raw.managerSince : null };
}

async function syncCareerMeta(career, history) {
  if (!career) return sanitizeCareerMeta(null);
  const meta = sanitizeCareerMeta(await db.getSetting(careerMetaKey(career), null));
  const earliest = history.length ? history[history.length - 1].gameDate : null;
  if (earliest && (!meta.managerSince || earliest < meta.managerSince)) {
    meta.managerSince = earliest;
    await db.setSetting(careerMetaKey(career), meta);
  }
  return meta;
}

export const getCareerMeta = () => state.careerMeta || sanitizeCareerMeta(null);

/**
 * Load (or create once) the career's lineups. The three defaults have fixed
 * IDs, so this never duplicates them; they are saved the first time so they
 * are part of every backup.
 */
async function loadLineups(career) {
  if (!career) { state.lineups = { lineups: [] }; state.slotIndex = new Map(); return; }
  const raw = await db.getSetting(lineupsKey(career), null);
  state.lineups = Lineups.sanitizeLineups(raw, career.careerId);
  if (!raw || JSON.stringify(raw) !== JSON.stringify(state.lineups)) await db.setSetting(lineupsKey(career), state.lineups);
  state.slotIndex = Lineups.buildSquadSlotIndex(state.lineups);
}

/**
 * Make sure every stored snapshot has its derived metrics (e.g. data stored
 * before this version), and drop metrics whose snapshot no longer exists.
 */
async function ensureMetrics(metas) {
  // Metrics built by an older version are rebuilt (e.g. v2 adds hidden/personality).
  const stored = await db.listMetrics();
  const have = new Set(stored.map((m) => m.id));
  const current = new Set(stored.filter((m) => m.v === METRICS_VERSION).map((m) => m.id));
  const want = new Set(metas.map((m) => m.id));
  for (const m of metas) {
    if (current.has(m.id)) continue;
    const rec = await db.getSnapshot(m.id);
    if (rec) await db.putMetrics(buildMetrics(rec));
  }
  const orphans = [...have].filter((id) => !want.has(id));
  if (orphans.length) await db.deleteMetrics(orphans);
}

async function careerMetrics() {
  if (!state.career) return [];
  if (!state.metrics) {
    state.metrics = (await db.listMetrics()).filter((m) => m.careerId === state.career.careerId);
  }
  return state.metrics;
}

// ---- Players -------------------------------------------------------------------

/**
 * Resolve a player by persistent ID. Uses the newest in-game snapshot; if the
 * player is not in it, falls back to their last recorded snapshot and marks
 * the result as historical (current: false).
 * Returns { player, model, current, latestDate } or null.
 */
export async function getPlayerProfile(pid) {
  if (!state.model) return null;
  const key = keyFor(state.career.careerId, pid);
  const latest = findInSnapshot(state.model.raw, key);
  if (latest) return { player: latest, model: state.model, current: true, latestDate: state.model.gameDate };

  const metrics = await careerMetrics();
  const lastSeen = [...metrics]
    .sort((a, b) => b.gameDate.localeCompare(a.gameDate))
    .find((m) => m.players.some((p) => p.key === key));
  if (!lastSeen) return null;
  const model = buildModel(await db.getSnapshot(lastSeen.id));
  return { player: findInSnapshot(model.raw, key), model, current: false, latestDate: state.model.gameDate };
}

/** Chronological observations for one player across the active career. */
export async function getPlayerHistory(pid) {
  if (!state.career) return [];
  return playerHistory(await careerMetrics(), state.career.careerId, keyFor(state.career.careerId, pid));
}

export const getPref = (key, fallback = null) => db.getSetting(`pref:${key}`, fallback);
export const getPrefSync = (key, fallback = null) => (state.prefs.has(key) ? state.prefs.get(key) : fallback);
export function setPref(key, value) {
  state.prefs.set(key, value);
  return db.setSetting(`pref:${key}`, value);
}
/** setPref, then redraw the current page with it. */
export async function setPrefAndRender(key, value) {
  await setPref(key, value);
  emit();
}

export const init = reload;

// ---- FM snapshot import ------------------------------------------------------
//
// A snapshot is always added to the ACTIVE career, whatever career_id the
// exporter wrote: the timeline is checked with the file's game_date, and
// players are linked by FM unique_id (uid only as an unambiguous fallback).
// A different career_id never creates, switches or overwrites a career; a new
// career is its own explicit action.

/** Summary of the active career for import sheets. */
export function careerSummary() {
  if (!state.career || !state.model) return null;
  return {
    careerId: state.career.careerId,
    clubName: state.model.club?.name ?? null,
    managerName: state.model.club?.manager_name ?? null,
    count: state.history.length,
    newest: state.history[0]?.gameDate ?? null,
    oldest: state.history[state.history.length - 1]?.gameDate ?? null,
  };
}

/**
 * Read and validate a snapshot, and work out how it fits the active career's
 * timeline. Nothing is written here.
 * status: 'first' | 'new' | 'older' | 'duplicate' | 'sameDate'
 *   new      — later in-game date than the newest snapshot (append)
 *   older    — earlier than the newest snapshot (normal import blocks it;
 *              restoreOlderSnapshot adds it)
 *   sameDate — a different snapshot exists for that date (replace on confirm)
 */
export async function prepareSnapshot(file) {
  const out = await readSnapshotFile(file);
  if (!state.career) return { ...out, status: 'first' };
  out.compAction = compActionFor(out.comp, state.career.careerId, out.data);
  if (out.compAction === 'older') out.warnings.push('Competitions were not updated: the stored competitions come from a more recent save.');

  const { data } = out;
  const careerId = state.career.careerId;
  const match = matchIncomingPlayers(data, await careerMetrics());
  Object.assign(out, {
    careerId,
    destination: careerSummary(),
    match,
    sourceDiffers: data.career_id !== careerId,
    clubDiffers: !!(state.model?.club?.name && data.club?.name && state.model.club.name !== data.club.name),
  });

  const id = db.snapshotId(careerId, data.game_date);
  const existing = state.history.find((m) => m.id === id);
  if (existing) {
    const rec = await db.getSnapshot(id);
    const same = rec && JSON.stringify(rec.data) === JSON.stringify(data);
    return { ...out, status: same ? 'duplicate' : 'sameDate', existing };
  }
  const newest = state.history[0];
  return { ...out, status: newest && data.game_date < newest.gameDate ? 'older' : 'new' };
}

// ---- Competitions inside a snapshot file ------------------------------------------
// The root `competitions` object is taken out of the extract before anything
// else sees it: snapshots, metrics and backups never hold a copy. It is stored
// once per career (db 'competitions'), replaced whole by an equally recent or
// newer source, and never rolled back, merged or erased by an older, legacy or
// invalid file.

/** Read, split and validate a snapshot file. Nothing is written. */
async function readSnapshotFile(file) {
  const obj = await readJsonFile(file, 'snapshot');
  const comp = Comp.readCompetitions(obj);
  const { data, warnings } = validateSnapshot(Comp.withoutCompetitions(obj));
  const notes = [...warnings];
  if (comp.state === 'invalid') {
    const [first, ...more] = comp.errors;
    notes.push(`Competitions were not imported: ${first}${more.length ? ` (and ${more.length} more problem${more.length === 1 ? '' : 's'})` : ''} Stored competitions were kept.`);
  }
  return { data, warnings: notes, comp, fileName: file.name || '' };
}

const compRecordFor = (prepared, careerId) =>
  (prepared.comp?.state === 'valid' ? Comp.competitionRecord(careerId, prepared.comp.payload, prepared.data) : null);

/** 'replace' | 'same' | 'older' | 'none' (no competitions) | 'invalid' */
function compActionFor(comp, careerId, data) {
  if (!comp || comp.state === 'absent') return 'none';
  if (comp.state === 'invalid') return 'invalid';
  const rec = Comp.competitionRecord(careerId, comp.payload, data);
  const cur = state.competitions;
  if (Comp.sameRecord(rec, cur)) return 'same';
  return Comp.supersedes(rec, cur) ? 'replace' : 'older';
}

/** The active career's competitions: { careerId, parentGameDate, clubUid, payload } or null. */
export const getCompetitions = () => (state.competitions && state.competitions.careerId === state.career?.careerId ? state.competitions : null);

/**
 * Same snapshot already stored (status 'duplicate'), but the file carries a
 * newer competition source: store only the competitions.
 */
export async function addCompetitionsOnly(prepared) {
  checkPrepared(prepared);
  const rec = compRecordFor(prepared, state.career.careerId);
  if (!rec) return 'kept';
  const res = await db.offerCompetitions(rec);
  await reload();
  return res;
}

function recordFor(prepared) {
  return makeSnapshotRecord(prepared.data, prepared.fileName, { careerId: state.career.careerId, uidLinks: prepared.match?.uidLinks });
}

function checkPrepared(prepared) {
  if (prepared.status === 'first') return;
  if (!state.career || prepared.careerId !== state.career.careerId) {
    throw new ImportError('The active career changed while importing.', ['Nothing was saved. Import the file again.']);
  }
}

/**
 * Add a later snapshot to the active career, or replace the same-date one
 * (status 'sameDate', after confirmation). Earlier dates are refused here.
 */
export async function addSnapshot(prepared) {
  const { data } = prepared;
  if (!state.career) {
    // First snapshot: create the career and its first snapshot together.
    const record = makeSnapshotRecord(data, prepared.fileName);
    const comp = compRecordFor(prepared, record.careerId);
    await db.replaceAll([record], [{ key: 'career', value: { careerId: record.careerId, createdAt: record.importedAt } }], comp ? [comp] : []);
    await reload();
    return { shownIsImported: true, competitions: comp ? 'replaced' : undefined };
  }
  checkPrepared(prepared);
  const newest = state.history[0];
  if (newest && data.game_date < newest.gameDate) {
    throw new ImportError('This snapshot is earlier than your newest one.', [`Use Data → Restore older snapshot to add ${data.game_date} to this career.`]);
  }
  const record = recordFor(prepared);
  const competitions = await db.putSnapshot(record, compRecordFor(prepared, state.career.careerId));
  await reload();
  return { shownIsImported: state.model?.id === record.id, competitions };
}

/** Recovery: add an earlier-dated snapshot to the active career. The newest snapshot stays selected. */
export async function restoreOlderSnapshot(prepared) {
  checkPrepared(prepared);
  const newest = state.history[0];
  if (!newest || prepared.data.game_date >= newest.gameDate) {
    throw new ImportError('This snapshot is not earlier than your newest one.', ['Use Data → Add FM snapshot instead.']);
  }
  const record = recordFor(prepared);
  const competitions = await db.putSnapshot(record, compRecordFor(prepared, state.career.careerId));
  await reload();
  return { shownIsImported: state.model?.id === record.id, competitions };
}

/** Every career stored on this device, newest activity first. */
export async function listCareers() {
  const metas = await db.listSnapshotMeta();
  const by = new Map();
  for (const m of metas) {
    if (!by.has(m.careerId)) by.set(m.careerId, []);
    by.get(m.careerId).push(m);
  }
  return [...by].map(([careerId, list]) => {
    list.sort(byDateDesc);
    return {
      careerId,
      clubName: list[0].clubName ?? null,
      managerName: list[0].managerName ?? null,
      count: list.length,
      newest: list[0].gameDate,
      oldest: list[list.length - 1].gameDate,
      active: careerId === state.career?.careerId,
    };
  }).sort((a, b) => (b.active - a.active) || b.newest.localeCompare(a.newest));
}

/** Read a snapshot file for Start new career (no timeline checks). */
export async function prepareNewCareer(file) {
  return { ...(await readSnapshotFile(file)), status: 'newCareer' };
}

/**
 * Start a new career from this snapshot. Other careers on this device are
 * kept (switch back from Data → Switch career). If the exporter's career_id
 * is already used by a stored career, the new career gets its own id.
 */
export async function startNewCareer(prepared) {
  const used = new Set((await db.listSnapshotMeta()).map((m) => m.careerId));
  let careerId = prepared.data.career_id;
  for (let n = 2; used.has(careerId); n++) careerId = `${prepared.data.career_id}~${n}`;
  const record = makeSnapshotRecord(prepared.data, prepared.fileName, { careerId });
  await db.putSnapshotWithSettings(record, [{ key: 'career', value: { careerId, createdAt: record.importedAt } }], compRecordFor(prepared, careerId));
  await reload();
}

/** Make another stored career the active one. */
export async function switchCareer(careerId) {
  const metas = await db.listSnapshotMeta();
  const mine = metas.filter((m) => m.careerId === careerId);
  if (!mine.length) throw new Error('That career is no longer stored on this device.');
  const created = mine.map((m) => m.importedAt).sort()[0] ?? null;
  await db.setSetting('career', { careerId, createdAt: created });
  await reload();
}

// ---- Snapshots: pins, viewing, deletion, storage -------------------------------
// Pins are stored per career by in-game date, so replacing the data for a
// pinned date keeps the pin.

const ISO = /^\d{4}-\d{2}-\d{2}$/;
function sanitizePins(raw) {
  return { dates: [...new Set((Array.isArray(raw?.dates) ? raw.dates : []).filter((d) => typeof d === 'string' && ISO.test(d)))].sort() };
}
export const getPins = () => new Set((state.pins || sanitizePins(null)).dates);

export async function setPinned(gameDate, pinned) {
  if (!state.career) return;
  const dates = getPins();
  if (pinned) dates.add(gameDate); else dates.delete(gameDate);
  state.pins = sanitizePins({ dates: [...dates] });
  await db.setSetting(pinsKey(state.career), state.pins);
  emit();
}

/** The model of one stored snapshot of the active career (read-only browsing), or null. */
export async function getSnapshotModel(gameDate) {
  if (!state.career) return null;
  if (state.baseModel?.gameDate === gameDate) return state.baseModel; // snapshots are browsed as imported
  const rec = await db.getSnapshot(db.snapshotId(state.career.careerId, gameDate));
  return rec ? buildModel(rec) : null;
}

/**
 * Delete snapshots of the active career by in-game date. The latest snapshot
 * and pinned snapshots are refused. Tags, lineups and other settings are not
 * touched; graphs and comparisons simply lose those observations.
 */
export async function deleteSnapshots(dates) {
  if (!state.career) return;
  const latest = state.history[0]?.gameDate;
  const pins = getPins();
  const want = [...new Set(dates)];
  if (want.includes(latest)) throw new Error('The latest snapshot cannot be deleted.');
  const pinned = want.filter((d) => pins.has(d));
  if (pinned.length) throw new Error('Unpin a milestone before deleting it.');
  const ids = want.map((d) => db.snapshotId(state.career.careerId, d)).filter((id) => state.history.some((m) => m.id === id));
  if (!ids.length) return;
  await db.deleteSnapshots(ids);
  await reload();
}

/**
 * Storage for the active career. Snapshot sizes are the stored extracts' JSON
 * size (measured once per snapshot and kept in its index entry); the browser's
 * own figure for the whole app is an estimate. Resolves
 * { snapshots: [{ gameDate, bytes }], careerBytes, device: { usage, quota } | null }.
 */
export async function getCareerStorage() {
  if (!state.career) return null;
  const out = [];
  for (const m of state.history) {
    let bytes = Number.isFinite(m.bytes) ? m.bytes : null;
    if (bytes === null) {
      const rec = await db.getSnapshot(m.id);
      bytes = rec ? jsonBytes(rec.data) : null;
      if (bytes !== null) { m.bytes = bytes; await db.putSnapshotMeta({ ...m, bytes }); }
    }
    out.push({ gameDate: m.gameDate, bytes });
  }
  let device = null;
  try {
    const e = await navigator.storage?.estimate?.();
    if (e && Number.isFinite(e.usage)) device = { usage: e.usage, quota: Number.isFinite(e.quota) ? e.quota : null };
  } catch { /* not available */ }
  const known = out.filter((x) => x.bytes !== null);
  return { snapshots: out, careerBytes: known.length === out.length ? known.reduce((n, x) => n + x.bytes, 0) : null, device };
}

// ---- App backup ----------------------------------------------------------------

const slug = (s) => String(s || 'career')
  .normalize('NFD').replace(/[̀-ͯ]/g, '')
  .replace(/[^A-Za-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'career';

/** Build the complete backup for the active career. Returns { blob, filename, summary }. */
export async function buildBackup() {
  if (!state.career) throw new Error('There is no data to back up yet.');
  const careerId = state.career.careerId;
  const snapshots = (await db.getAllSnapshots()).filter((r) => r.careerId === careerId).sort(byDateDesc).reverse()
    .map((r) => ({ ...r, data: Comp.withoutCompetitions(r.data) }));
  const comp = await db.getCompetitions(careerId);
  const settings = await db.getAllSettings();
  const now = new Date();
  const newest = snapshots[snapshots.length - 1];

  const backup = {
    format: BACKUP_FORMAT,
    backup_version: BACKUP_VERSION,
    exported_at: now.toISOString(),
    app: { name: 'SquadLab', db_version: 2 },
    career: {
      careerId,
      createdAt: state.career.createdAt ?? null,
      clubName: newest?.data?.club?.name ?? null,
      managerName: newest?.data?.club?.manager_name ?? null,
      snapshotCount: snapshots.length,
      firstGameDate: snapshots[0]?.gameDate ?? null,
      managerSince: state.careerMeta?.managerSince ?? null,
      lastGameDate: newest?.gameDate ?? null,
    },
    snapshots,
    settings,
    // One competition payload for the career (never inside the snapshots).
    competitions: comp ? [comp] : [],
  };

  const date = now.toISOString().slice(0, 10);
  const filename = `SquadLab_${slug(backup.career.clubName)}_backup_${date}.json`;
  const blob = new Blob([JSON.stringify(backup)], { type: 'application/json' });
  return { blob, filename, summary: backup.career };
}

/** Read + fully validate a backup file. Nothing is written here. */
export async function prepareBackup(file) {
  const obj = await readJsonFile(file, 'backup');
  return validateBackup(obj);
}

/** Replace all app data with the backup, atomically. */
export async function restoreBackup(backup) {
  const settings = backup.settings.filter((s) => s.key !== 'career');
  settings.push({ key: 'career', value: { createdAt: null, ...(backup.settings.find((s) => s.key === 'career')?.value || {}), careerId: backup.career.careerId } });
  const careerId = backup.career.careerId;
  // Competitions: the backup's own record, or a copy embedded in its snapshots
  // by an earlier version, whichever is newest. Snapshots are stored without it.
  const listed = (Array.isArray(backup.competitions) ? backup.competitions : [])
    .filter((c) => c?.careerId === careerId && Comp.competitionProblems(c.payload).length === 0)
    .map((c) => Comp.competitionRecord(careerId, c.payload, { game_date: c.parentGameDate, club: { uid: c.clubUid } }));
  let seed = new Map();
  for (const c of listed) if (Comp.supersedes(c, seed.get(careerId))) seed.set(careerId, c);
  const best = Comp.newestEmbedded(backup.snapshots.filter((r) => r.careerId === careerId), seed);
  const snapshots = backup.snapshots.map((r) => (Object.prototype.hasOwnProperty.call(r.data, 'competitions') ? { ...r, data: Comp.withoutCompetitions(r.data), bytes: undefined } : r));
  await db.replaceAll(snapshots, settings, best.has(careerId) ? [best.get(careerId)] : []);
  await reload();
}

export async function resetAll() {
  await db.clearAll();
  await reload();
}

// ---- Small per-career settings ---------------------------------------------------

export async function getLastShortlist() {
  if (!state.career) return null;
  return db.getSetting(`lastShortlist:${state.career.careerId}`, null);
}

export function setLastShortlist(id) {
  if (!state.career) return Promise.resolve();
  return db.setSetting(`lastShortlist:${state.career.careerId}`, id);
}

// ---- Tags (app-created; never touched by FM snapshot imports) --------------------

export const listTags = () => Tags.listTags(state.tags);
export const tagsForPlayer = (key) => Tags.tagsForPlayer(state.tags, key);
export const tagById = (id) => state.tags.tags[id] || null;
export const playerKeyOf = (p) => (state.career ? playerKey(p, state.career.careerId) : null);

async function saveTags(next) {
  await db.setSetting(tagsKey(state.career), next);
  state.tags = next;
  emit();
}

/** Assign (creating if needed) a tag by name. Resolves { tag, created, already }. */
export async function addTagToPlayer(key, name) {
  const r = Tags.assignTag(state.tags, key, name);
  if (!r.already) await saveTags(r.state);
  return r;
}

/** Remove one tag from one player (deletes the tag if it was its last player). */
export async function removeTagFromPlayer(key, tagId) {
  const r = Tags.unassignTag(state.tags, key, tagId);
  if (r.state !== state.tags) await saveTags(r.state);
  return r;
}

/**
 * Players in a tag, once each. Uses the newest snapshot when the player is in
 * it; otherwise their last recorded snapshot (current: false, gameDate set).
 * Resolves [{ player, current, gameDate }].
 */
export async function getTagMembers(tagId) {
  return resolvePlayers(Tags.playerKeysForTag(state.tags, tagId));
}

/**
 * Resolve player keys to their newest data: the latest snapshot if present,
 * otherwise their last recorded snapshot (current: false). Keys found in no
 * snapshot are skipped. Resolves [{ key, player, current, gameDate }].
 */
export async function resolvePlayers(keys) {
  if (!state.model) return [];
  const out = [];
  const missing = [];
  for (const key of keys) {
    const p = findInSnapshot(state.model.raw, key);
    if (p) out.push({ key, player: p, current: true, gameDate: state.model.gameDate });
    else missing.push(key);
  }
  if (missing.length) {
    const metrics = [...(await careerMetrics())].sort((a, b) => b.gameDate.localeCompare(a.gameDate));
    const cache = new Map();
    for (const key of missing) {
      const m = metrics.find((x) => x.players.some((p) => p.key === key));
      if (!m) continue; // not in any stored snapshot: keep the tag, nothing to show
      if (!cache.has(m.id)) cache.set(m.id, await db.getSnapshot(m.id));
      const p = findInSnapshot(cache.get(m.id).data, key);
      if (p) out.push({ key, player: p, current: false, gameDate: m.gameDate });
    }
  }
  return out;
}

export async function getLastTag() {
  return state.career ? db.getSetting(`lastTag:${state.career.careerId}`, null) : null;
}
export function setLastTag(id) {
  return state.career ? db.setSetting(`lastTag:${state.career.careerId}`, id) : Promise.resolve();
}

// ---- Lineups (app-created; never touched by FM snapshot imports) -----------------

export const listLineups = () => state.lineups.lineups;
export const getLineup = (id) => state.lineups.lineups.find((l) => l.id === id) || null;
/** Squad slot entries for a player (from the three default lineups only). */
export const squadSlotsFor = (key) => (key && state.slotIndex.get(key)) || [];

async function saveLineups(next) {
  await db.setSetting(lineupsKey(state.career), next);
  state.lineups = next;
  state.slotIndex = Lineups.buildSquadSlotIndex(next);
  await recordLineupHistory();
  emit();
}

/** Keeps the newest snapshot's lineup record in step with the lineups (earlier dates are never rewritten). */
async function recordLineupHistory() {
  if (!state.career || !state.lineupHistory) return;
  const next = LineupHistory.withNewestEntry(state.lineupHistory, state.history[0]?.gameDate, state.lineups);
  if (next === state.lineupHistory) return;
  state.lineupHistory = next;
  await db.setSetting(lineupHistoryKey(state.career), next);
}

/** Lineup membership recorded per snapshot date: { 'YYYY-MM-DD': { lineupId: { slot: playerKey|null } } }. */
export const getLineupHistory = () => (state.lineupHistory || LineupHistory.emptyLineupHistory()).dates;

export const assignLineupSlot = (id, slot, key) => saveLineups(Lineups.assignSlot(state.lineups, id, slot, key));
export const clearLineupSlot = (id, slot) => saveLineups(Lineups.clearSlot(state.lineups, id, slot));
/** The career's saved role pair per formation slot (shared by First, Backup and Future XI). */
export const getSlotRoles = () => state.lineups.slotRoles || Lineups.emptySlotRoles();
export const setSlotRoles = (slot, roles) => saveLineups(Lineups.setSlotRoles(state.lineups, slot, roles));
export async function createLineup(name) {
  const r = Lineups.createLineup(state.lineups, name);
  await saveLineups(r.state);
  return r.lineup;
}
export async function duplicateLineup(id, name) {
  const r = Lineups.duplicateLineup(state.lineups, id, name);
  await saveLineups(r.state);
  return r.lineup;
}
export const renameLineup = (id, name) => saveLineups(Lineups.renameLineup(state.lineups, id, name));
export const deleteLineup = (id) => saveLineups(Lineups.deleteLineup(state.lineups, id));

// ---- Radar preferences (per player, per career) -----------------------------------
// Saved without re-rendering the page, so the radar keeps its current view.

export const getRadarPrefs = (key) => Radar.playerRadarPrefs(state.radar, key);

/**
 * Save the profile's role explorer state for a player: patch may set
 * rolePos (selected position), roleTab (phase shown), and/or
 * role: { position, phase, id } (id null clears that position + phase).
 * Saved without re-rendering, like the radar selection.
 */
export async function saveRoleExplorer(key, patch) {
  if (!state.career || !key) return;
  const current = Radar.playerRadarPrefs(state.radar, key);
  const roleByPos = Object.fromEntries(Object.entries(current.roleByPos || {}).map(([k, v]) => [k, { ...v }]));
  if (patch.role) {
    const { position, phase, id } = patch.role;
    roleByPos[position] = { ...(roleByPos[position] || {}), [phase]: id || undefined };
  }
  const player = { ...current, roleByPos };
  if ('rolePos' in patch) player.rolePos = patch.rolePos;
  if ('roleTab' in patch) player.roleTab = patch.roleTab;
  const next = Radar.sanitizeRadarPrefs({ players: { ...state.radar.players, [key]: player } });
  state.radar = next;
  await db.setSetting(radarKey(state.career), next);
}

export async function saveRadarSelection(key, selected) {
  if (!state.career || !key) return;
  const current = Radar.playerRadarPrefs(state.radar, key);
  const next = Radar.sanitizeRadarPrefs({ players: { ...state.radar.players, [key]: { ...current, selected } } });
  state.radar = next;
  await db.setSetting(radarKey(state.career), next);
}

// ---- Attribute changes (per player, per career) ------------------------------------

export const getChangePrefs = (key) => Changes.changePrefsFor(state.changes, key);

/** Update a player's toggle/baseline and re-render (the page shows new values). */
export async function setChangePrefs(key, patch) {
  if (!state.career || !key) return;
  const current = Changes.changePrefsFor(state.changes, key);
  const next = Changes.sanitizeChangePrefs({ players: { ...state.changes.players, [key]: { ...current, ...patch } } });
  state.changes = next;
  await db.setSetting(changesKey(state.career), next);
  emit();
}

/** Dates (ascending) of this player's observations before `beforeDate`. */
export async function earlierObservations(pid, beforeDate) {
  return (await getPlayerHistory(pid)).filter((x) => x.present && x.gameDate < beforeDate).map((x) => x.gameDate);
}

/** The player's full record in the snapshot of a given in-game date (or null). */
export async function getPlayerAt(pid, gameDate) {
  if (!state.career) return null;
  const rec = await db.getSnapshot(db.snapshotId(state.career.careerId, gameDate));
  return rec ? findInSnapshot(rec.data, keyFor(state.career.careerId, pid)) : null;
}

// ---- Squad / Shortlists table settings and saved views (per career) ----------------
// Saved without emitting: the list screens update themselves, so typing or
// toggling never rebuilds the page (and keeps focus and scroll).

export const getListPrefs = () => state.lists;
export const getListSection = (section) => state.lists.sections[section] || { viewId: ListView.DEFAULT_VIEW_ID, config: ListView.defaultConfig(section) };

async function saveLists(next) {
  state.lists = ListView.sanitizeListPrefs(next);
  if (state.career) await db.setSetting(listsKey(state.career), state.lists);
  return state.lists;
}

export function setListSection(section, patch) {
  const cur = getListSection(section);
  return saveLists({ ...state.lists, sections: { ...state.lists.sections, [section]: { ...cur, ...patch } } });
}

export async function createListView(name, config) {
  const err = ListView.viewNameError(state.lists, name);
  if (err) throw new Error(err);
  const now = new Date().toISOString();
  const view = { id: ListView.newViewId(), name: ListView.normalizeViewName(name), config, createdAt: now, updatedAt: now };
  await saveLists({ ...state.lists, views: [...state.lists.views, view] });
  return view;
}

export function updateListView(id, config) {
  return saveLists({ ...state.lists, views: state.lists.views.map((v) => (v.id === id ? { ...v, config, updatedAt: new Date().toISOString() } : v)) });
}

export function renameListView(id, name) {
  const err = ListView.viewNameError(state.lists, name, id);
  if (err) throw new Error(err);
  return saveLists({ ...state.lists, views: state.lists.views.map((v) => (v.id === id ? { ...v, name: ListView.normalizeViewName(name) } : v)) });
}

/** Delete a saved view; sections using it fall back to Default (keeping their settings). */
export function deleteListView(id) {
  const sections = Object.fromEntries(Object.entries(state.lists.sections).map(([k, st]) =>
    [k, st.viewId === id ? { ...st, viewId: ListView.DEFAULT_VIEW_ID } : st]));
  return saveLists({ views: state.lists.views.filter((v) => v.id !== id), sections });
}

/** Metrics of every snapshot in the active career (for list development columns). */
export const getCareerMetrics = () => careerMetrics();

// ---- Staff (read-only, from the snapshots) ---------------------------------------------------

/** Staff of the newest snapshot: { available, rows, duplicates, meta, gameDate }. */
export function getStaff() {
  const m = state.baseModel;
  if (!m || !state.career) return { available: false, rows: [], duplicates: 0, meta: null, gameDate: null };
  if (state.staffCache?.model !== m) state.staffCache = { model: m, value: Staff.staffOf(m.raw, state.career.careerId) };
  return state.staffCache.value;
}

/** Staff of any stored snapshot of the active career (null when the snapshot doesn't exist). */
export async function getStaffAt(gameDate) {
  const m = await getSnapshotModel(gameDate);
  return m ? Staff.staffOf(m.raw, state.career.careerId) : null;
}

/** One staff member's history across snapshots that have staff data. */
export async function getStaffHistory(sid) {
  if (!state.career) return [];
  return Staff.staffHistory(await careerMetrics(), state.career.careerId, sid);
}

// ---- Comparison (two selected players, per career) --------------------------------

const pidOrNull = (v) => (typeof v === 'string' && v ? v : null);
const COMPARE_MODES = ['all', 'selected', 'role'];
function sanitizeCompare(raw) {
  const selected = [...new Set((Array.isArray(raw?.selected) ? raw.selected : []).filter((k) => Radar.SELECTABLE[k]))].slice(0, Radar.MAX_SELECTED);
  return {
    left: pidOrNull(raw?.left),
    right: pidOrNull(raw?.right),
    mode: COMPARE_MODES.includes(raw?.mode) ? raw.mode : 'all',
    selected,
    // Position / role: the selected position and the last role per position + phase
    // (earlier one-role-per-phase choices are carried over).
    rolePos: typeof raw?.rolePos === 'string' && raw.rolePos ? raw.rolePos : null,
    roleByPos: Radar.sanitizeRoleMemory(raw?.roleByPos, raw?.roles),
  };
}

export const getCompare = () => state.compare;

/** Set one side ('left' | 'right') to a persistent player id (or null); the other side is kept. */
export async function setCompareSide(side, pid) {
  if (!state.career || (side !== 'left' && side !== 'right')) return;
  state.compare = sanitizeCompare({ ...state.compare, [side]: pid });
  await db.setSetting(compareKey(state.career), state.compare);
  emit();
}

/**
 * Save the Compare by mode and/or selected attributes. No re-render: the
 * Comparison view updates its radar and table itself, so the open picker and
 * its search stay as they are.
 */
export async function setCompareView(patch) {
  if (!state.career) return;
  state.compare = sanitizeCompare({ ...state.compare, ...patch });
  await db.setSetting(compareKey(state.career), state.compare);
}

// ---- Tactic (per career) -----------------------------------------------------------------
// The selected position and one optional role per phase, by catalogue role id
// (ids are unique per position and phase). Checked against the catalogue when
// the Tactic screen opens. Saved without emitting: the screen updates itself.

const strOrNull = (v) => (typeof v === 'string' && v ? v : null);
function sanitizeTactic(raw) {
  return { position: strOrNull(raw?.position), in_possession: strOrNull(raw?.in_possession), out_of_possession: strOrNull(raw?.out_of_possession) };
}
export const getTactic = () => state.tactic || sanitizeTactic(null);
export async function setTactic(next) {
  state.tactic = sanitizeTactic(next);
  if (state.career) await db.setSetting(tacticKey(state.career), state.tactic);
}

// ---- Manual players ----------------------------------------------------------------------
// Placeholders for players not (yet) in a snapshot, and the links that turn
// them into the FM player once a snapshot has him (see data/manual.js). The
// placeholders and manual values are added to the in-memory model only; stored
// snapshots, metrics and history never contain them.

/** The newest snapshot plus manual players, manual values in FM gaps and app shortlist memberships. */
function augmentedModel(rec) {
  const m = state.manual;
  const cid = rec.careerId;
  const data = rec.data;
  const keyOf = (p) => playerKey(p, cid);
  const players = data.players.map((p) => {
    const fill = m.fills[keyOf(p)];
    if (!fill) return p;
    const out = Manual.fillFromManual(p, fill.fields, data.game_date);
    if (out !== p) copySnapshotFormat(p, out);
    return out;
  });
  const manual = Object.values(m.players).map((e) => Manual.manualRecord(e, data.game_date));
  const all = [...players, ...manual];
  const uidByKey = new Map();
  for (const p of all) { const k = keyOf(p); if (k && !uidByKey.has(k)) uidByKey.set(k, p.uid); }
  const shortlists = data.shortlists.map((l) => {
    const extra = (m.shortlists[l.id] || []).map((k) => uidByKey.get(k)).filter((u) => u !== undefined && !l.player_uids.includes(u));
    return extra.length ? { ...l, player_uids: [...l.player_uids, ...extra] } : l;
  });
  return buildModel({ ...rec, data: { ...data, players: all, shortlists } });
}

/**
 * Planned arrivals end when the newest snapshot shows the player at the club:
 * from then on the imported squad is used. (Lineups and tags are kept.)
 */
async function settlePlans() {
  if (!state.career || !state.baseModel) return;
  const raw = state.baseModel.raw;
  const plans = { ...state.manual.plans };
  let changed = false;
  for (const key of Object.keys(plans)) {
    const p = findInSnapshot(raw, key);
    if (p && isClubOwned(p, raw)) { delete plans[key]; changed = true; }
  }
  if (!changed) return;
  state.manual = { ...state.manual, plans };
  await db.setSetting(manualKey(state.career), state.manual);
}

export const getManualState = () => state.manual;
export const getManualEntry = (mid) => state.manual.players[mid] || null;
export const isManualPlayer = (p) => Manual.isManualRecord(p);

/** Intended squad / expected arrival for a player key, or null. */
export const planFor = (key) => (key && state.manual.plans[key]) || null;

/** A planned arrival (intended squad set, not yet at the club in the newest snapshot), or null. */
export function plannedArrivalFor(key) {
  const plan = planFor(key);
  if (!plan?.squad || !state.model) return null;
  const p = findInSnapshot(state.model.raw, key);
  if (p && !Manual.isManualRecord(p) && isClubOwned(p, state.model.raw)) return null;
  return plan;
}

/** Players planned for a squad ('first' | 'reserve' | 'youth' | 'all'), from the newest model. */
export function plannedArrivals(squad = 'all') {
  if (!state.model || !state.career) return [];
  const out = [];
  for (const [key, plan] of Object.entries(state.manual.plans)) {
    if (!plan.squad || (squad !== 'all' && plan.squad !== squad)) continue;
    if (!plannedArrivalFor(key)) continue;
    const p = findInSnapshot(state.model.raw, key);
    if (p) out.push(p);
  }
  return out;
}

/** App shortlist ids a player belongs to (memberships added in SquadLab). */
export const appShortlistsFor = (key) => Object.entries(state.manual.shortlists).filter(([, keys]) => keys.includes(key)).map(([id]) => id);

const manualSetting = (value) => ({ key: manualKey(state.career), value });

/**
 * Create or update a placeholder. `input`: { id?, fields, plan: { squad, arrival },
 * shortlists: [shortlist id], tags: [tag name] } — memberships are set to exactly these.
 * Resolves the placeholder id.
 */
export async function saveManualPlayer(input) {
  if (!state.career) throw new Error('Import a snapshot first.');
  const fields = Manual.sanitizeFields(input.fields);
  if (!fields.name) throw new Error('Enter a name.');
  const id = input.id && state.manual.players[input.id] ? input.id : Manual.newManualId();
  const key = keyFor(state.career.careerId, id);
  const now = new Date().toISOString();
  const prev = state.manual.players[id];
  const m = { ...state.manual, players: { ...state.manual.players }, plans: { ...state.manual.plans }, shortlists: { ...state.manual.shortlists } };
  m.players[id] = { id, name: fields.name, fields, createdAt: prev?.createdAt || now, updatedAt: now };
  const squad = Manual.SQUAD_KEYS.includes(input.plan?.squad) ? input.plan.squad : null;
  const arrival = /^\d{4}-\d{2}-\d{2}$/.test(input.plan?.arrival || '') ? input.plan.arrival : null;
  if (squad || arrival) m.plans[key] = { squad, arrival }; else delete m.plans[key];
  const want = new Set(input.shortlists || []);
  for (const sid of new Set([...Object.keys(m.shortlists), ...want])) {
    const keys = (m.shortlists[sid] || []).filter((k) => k !== key);
    if (want.has(sid)) keys.push(key);
    if (keys.length) m.shortlists[sid] = keys; else delete m.shortlists[sid];
  }
  // Tags: exactly the given names (existing tags keep their spelling; new names create tags).
  let tags = state.tags;
  const wantTags = (input.tags || []).map(Tags.normalizeTagName).filter(Boolean);
  for (const t of Tags.tagsForPlayer(tags, key)) {
    if (!wantTags.some((n) => n.toLowerCase() === t.name.toLowerCase())) tags = Tags.unassignTag(tags, key, t.id).state;
  }
  for (const n of wantTags) tags = Tags.assignTag(tags, key, n).state;
  const sanitized = Manual.sanitizeManual(m, state.career.careerId);
  await db.setSettings([{ key: tagsKey(state.career), value: tags }, manualSetting(sanitized)]);
  await reload();
  return id;
}

/** What deleting a placeholder clears: { slots: [{ lineup, slot }], tags: [{ name, last }], shortlists: [name], plan }. */
export function manualReferences(mid) {
  if (!state.career) return null;
  const key = keyFor(state.career.careerId, mid);
  const slots = [];
  for (const l of state.lineups.lineups) for (const [slot, k] of Object.entries(l.slots)) if (k === key) slots.push({ lineup: l.name, slot });
  const tags = Tags.tagsForPlayer(state.tags, key).map((t) => ({ name: t.name, last: Tags.playerKeysForTag(state.tags, t.id).length === 1 }));
  const names = new Map((state.baseModel?.shortlists || []).map((l) => [l.id, l.name]));
  const shortlists = appShortlistsFor(key).map((id) => names.get(id) || id);
  return { slots, tags, shortlists, plan: planFor(key) };
}

function movePrefs(from, to) {
  const out = [];
  const move = (prefs, settingKey) => {
    if (!prefs.players?.[from]) return null;
    const players = { ...prefs.players };
    if (to && !players[to]) players[to] = players[from];
    delete players[from];
    const next = { ...prefs, players };
    out.push({ key: settingKey, value: next });
    return next;
  };
  const radar = move(state.radar, radarKey(state.career));
  const changes = move(state.changes, changesKey(state.career));
  const fromPid = from.slice(from.lastIndexOf(':') + 1);
  const toPid = to ? to.slice(to.lastIndexOf(':') + 1) : null;
  let compare = null;
  if (state.compare.left === fromPid || state.compare.right === fromPid) {
    compare = { ...state.compare, left: state.compare.left === fromPid ? toPid : state.compare.left, right: state.compare.right === fromPid ? toPid : state.compare.right };
    if (compare.left && compare.left === compare.right) compare.right = null;
    out.push({ key: compareKey(state.career), value: compare });
  }
  if (Object.keys(state.successors?.players || {}).length) out.push({ key: successorsKey(state.career), value: moveSuccessors(from, to) });
  return { settings: out, radar, changes, compare };
}

/** Delete a placeholder and only its references (tags, lineup slots, memberships, plan, choices). */
export async function deleteManualPlayer(mid) {
  if (!state.career || !state.manual.players[mid]) return;
  const key = keyFor(state.career.careerId, mid);
  let tags = state.tags;
  for (const t of Tags.tagsForPlayer(tags, key)) tags = Tags.unassignTag(tags, key, t.id).state;
  const lineups = Manual.clearFromLineups(state.lineups, key);
  const prefs = movePrefs(key, null);
  await db.setSettings([
    { key: tagsKey(state.career), value: tags },
    { key: lineupsKey(state.career), value: lineups },
    ...prefs.settings,
    manualSetting(Manual.removeFromManual(state.manual, mid, key)),
  ]);
  await reload();
}

/**
 * Link a placeholder to an FM player (after the user confirmed): the FM player
 * becomes the profile and takes over the placeholder's tags, lineup slots,
 * plan and app shortlist memberships (merged, no duplicates); the manual
 * values fill the FM record's gaps. The placeholder is retired in the same
 * transaction that moves its references, so nothing is lost if it fails.
 */
export async function linkManualPlayer(mid, fmPid) {
  if (!state.career || !state.manual.players[mid]) throw new Error('That manual player no longer exists.');
  if (Manual.isManualPid(fmPid)) throw new Error('Choose an imported player.');
  const cid = state.career.careerId;
  const mKey = keyFor(cid, mid), fKey = keyFor(cid, fmPid);
  const tags = Manual.moveTags(state.tags, mKey, fKey);
  const lineups = Manual.moveLineups(state.lineups, mKey, fKey);
  const prefs = movePrefs(mKey, fKey);
  await db.setSettings([
    { key: tagsKey(state.career), value: Tags.sanitizeTags(tags) },
    { key: lineupsKey(state.career), value: lineups },
    ...prefs.settings,
    manualSetting(Manual.linkInManual(state.manual, mid, mKey, fKey)),
  ]);
  await reload();
}

/** "Different player": never suggest this pairing again. */
export async function rejectMatch(mid, fmPid) {
  if (!state.career || !state.manual.players[mid]) return;
  const m = { ...state.manual, rejected: { ...state.manual.rejected }, deferred: { ...state.manual.deferred } };
  m.rejected[mid] = [...new Set([...(m.rejected[mid] || []), fmPid])];
  if (m.deferred[mid]) { m.deferred[mid] = m.deferred[mid].filter((d) => d.pid !== fmPid); if (!m.deferred[mid].length) delete m.deferred[mid]; }
  state.manual = m;
  await db.setSetting(manualKey(state.career), m);
  emit();
}

/** "Decide later": keep these candidates for review even if later snapshots drop them. */
export async function deferMatches(mid, pids, gameDate) {
  if (!state.career || !state.manual.players[mid]) return;
  const m = { ...state.manual, deferred: { ...state.manual.deferred } };
  const list = [...(m.deferred[mid] || [])];
  for (const pid of pids) if (!list.some((d) => d.pid === pid)) list.push({ pid, gameDate: gameDate || null });
  m.deferred[mid] = list;
  state.manual = m;
  await db.setSetting(manualKey(state.career), m);
  emit();
}

/**
 * Possible matches for placeholders: imported players with the same
 * normalised name in the newest snapshot (or `data`, e.g. the snapshot just
 * imported), plus deferred ones. Resolves
 * [{ entry, candidates: [{ pid, player, current, gameDate, deferred }] }] — only placeholders with candidates.
 * `onlyNew`: leave out candidates the user already chose to decide later.
 */
export async function matchSuggestions({ mid = null, onlyNew = false, data = null } = {}) {
  if (!state.career || !state.baseModel) return [];
  const cid = state.career.careerId;
  const m = state.manual;
  const linkedPids = new Set(Object.keys(m.fills).map((k) => k.slice(k.lastIndexOf(':') + 1)));
  const players = data?.players || state.baseModel.raw.players;
  const fromDate = data?.game_date || state.baseModel.gameDate;
  const isLatest = fromDate === state.baseModel.gameDate;
  const out = [];
  for (const entry of Object.values(m.players)) {
    if (mid && entry.id !== mid) continue;
    const deferred = m.deferred[entry.id] || [];
    const deferredPids = new Set(deferred.map((d) => d.pid));
    const live = Manual.candidatesFor(entry, players, { rejected: m.rejected[entry.id] || [], linkedPids, pidOf: persistentId });
    const cands = [];
    const seen = new Set();
    for (const p of live) {
      const pid = persistentId(p);
      if (seen.has(pid)) continue;
      seen.add(pid);
      if (onlyNew && deferredPids.has(pid)) continue;
      cands.push({ pid, player: isLatest ? augmentedPlayer(p) : p, current: isLatest, gameDate: fromDate, deferred: deferredPids.has(pid) });
    }
    if (!onlyNew) {
      const missing = deferred.filter((d) => !seen.has(d.pid) && !(m.rejected[entry.id] || []).includes(d.pid) && !linkedPids.has(d.pid));
      for (const r of await resolvePlayers(missing.map((d) => keyFor(cid, d.pid)))) {
        cands.push({ pid: persistentId(r.player), player: r.player, current: r.current, gameDate: r.gameDate, deferred: true });
      }
    }
    if (cands.length) out.push({ entry, candidates: cands });
  }
  return out;
}

/** The newest model's version of an imported record (manual values filled in), else the record. */
function augmentedPlayer(p) {
  const key = playerKey(p, state.career.careerId);
  return (key && state.model && findInSnapshot(state.model.raw, key)) || p;
}
