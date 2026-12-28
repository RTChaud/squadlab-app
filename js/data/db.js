// IndexedDB storage. Everything stays in this browser — nothing is uploaded.
//
// Stores
//   snapshots     : one record per career + in-game date. The full original
//                   extract is kept untouched in `data`.
//   snapshotIndex : the same records without `data`, so listing history stays
//                   fast even after many seasons of monthly snapshots.
//   settings      : small key/value records ('career', last shortlist, …).
//   metrics       : compact per-snapshot values (CA, PA, attributes per player)
//                   derived from snapshots for development graphs. Rebuildable,
//                   so it is not included in backups.
//
// Version history
//   1  first release (snapshot id = career|date|exported_at)
//   2  snapshot id = career|date, snapshotIndex store, 'career' setting.
//      Existing v1 data is migrated in place — nothing is cleared.
//   3  metrics store (filled from existing snapshots on first load).
//   4  competitions store: one competition payload per career (keyed by
//      careerId), kept apart from snapshots. Any copy embedded in stored
//      snapshots is moved there (newest valid copy per career) and removed
//      from the snapshots.

import { buildMetrics, linkRecordPlayers } from './players.js';
import { noteSnapshotFormat } from './contract.js';
import { withoutCompetitions, newestEmbedded, supersedes } from './competitions.js';

const DB_NAME = 'squadlab';
const DB_VERSION = 4;
export const ALL_STORES = ['snapshots', 'snapshotIndex', 'settings', 'metrics', 'competitions'];

let dbPromise = null;

export const snapshotId = (careerId, gameDate) => `${careerId}|${gameDate}`;
export const metaOf = ({ data, ...meta }) => meta;

function migrateFromV1(tx) {
  const snaps = tx.objectStore('snapshots');
  const index = tx.objectStore('snapshotIndex');
  const settings = tx.objectStore('settings');

  snaps.getAll().onsuccess = (ev) => {
    const all = ev.target.result || [];
    // Keep one snapshot per career + date (the most recently imported).
    const keep = new Map();
    for (const r of all) {
      const id = snapshotId(r.careerId, r.gameDate);
      const cur = keep.get(id);
      if (!cur || String(r.importedAt) > String(cur.importedAt)) keep.set(id, r);
    }
    snaps.clear().onsuccess = () => {
      for (const [id, r] of keep) {
        const rec = { ...r, id };
        snaps.put(rec);
        index.put(metaOf(rec));
      }
    };
    if (all.length) {
      // Active career = the one imported most recently (what v1 displayed).
      const latest = [...all].sort((a, b) => String(b.importedAt).localeCompare(String(a.importedAt)))[0];
      const created = all
        .filter((r) => r.careerId === latest.careerId)
        .map((r) => r.importedAt)
        .sort()[0];
      settings.put({ key: 'career', value: { careerId: latest.careerId, createdAt: created } });
    }
  };

  // Manual squad mapping from v1 is no longer used.
  settings.openCursor().onsuccess = (ev) => {
    const cur = ev.target.result;
    if (!cur) return;
    if (String(cur.key).startsWith('squadMap:')) cur.delete();
    cur.continue();
  };
}

const hasOwn = (o, k) => !!o && Object.prototype.hasOwnProperty.call(o, k);

/** v4: move competition payloads embedded in snapshots to their own store. */
function migrateCompetitions(tx) {
  const snaps = tx.objectStore('snapshots');
  const index = tx.objectStore('snapshotIndex');
  const comps = tx.objectStore('competitions');
  const found = [];
  snaps.openCursor().onsuccess = (ev) => {
    const cur = ev.target.result;
    if (!cur) {
      for (const rec of newestEmbedded(found).values()) comps.put(rec);
      return;
    }
    const rec = cur.value;
    if (hasOwn(rec?.data, 'competitions')) {
      found.push({ careerId: rec.careerId, data: { game_date: rec.data.game_date, club: rec.data.club, competitions: rec.data.competitions } });
      const clean = { ...rec, data: withoutCompetitions(rec.data) };
      delete clean.bytes;
      cur.update(clean);
      index.put(metaOf(clean)); // size is measured again
    }
    cur.continue();
  };
}

function openDb() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    if (!('indexedDB' in window)) {
      reject(new Error('This browser does not support local storage (IndexedDB).'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = (e) => {
      const db = req.result;
      if (!db.objectStoreNames.contains('snapshots')) db.createObjectStore('snapshots', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('settings')) db.createObjectStore('settings', { keyPath: 'key' });
      if (!db.objectStoreNames.contains('snapshotIndex')) db.createObjectStore('snapshotIndex', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('metrics')) db.createObjectStore('metrics', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('competitions')) db.createObjectStore('competitions', { keyPath: 'careerId' });
      if (e.oldVersion === 1) migrateFromV1(req.transaction);
      else if (e.oldVersion >= 2 && e.oldVersion < 4) migrateCompetitions(req.transaction);
    };
    req.onsuccess = () => {
      const db = req.result;
      db.onversionchange = () => db.close();
      resolve(db);
    };
    req.onerror = () => reject(req.error || new Error('Could not open local database.'));
    req.onblocked = () => reject(new Error('SquadLab is open in another tab. Close it and reload.'));
  });
  // Ask the browser not to evict our data under storage pressure.
  try { navigator.storage?.persist?.(); } catch { /* optional */ }
  return dbPromise;
}

/**
 * Run `fn(stores)` inside one transaction. Resolves with fn's collected result
 * only after the transaction commits; any error aborts every change in it.
 */
function tx(storeNames, mode, fn) {
  return openDb().then(
    (db) =>
      new Promise((resolve, reject) => {
        const t = db.transaction(storeNames, mode);
        const stores = Object.fromEntries(storeNames.map((n) => [n, t.objectStore(n)]));
        const out = {};
        try {
          fn(stores, out);
        } catch (err) {
          try { t.abort(); } catch { /* already finished */ }
          reject(err);
          return;
        }
        t.oncomplete = () => resolve(out.value);
        t.onerror = () => reject(t.error);
        t.onabort = () => reject(t.error || new Error('Storage transaction aborted.'));
      })
  );
}

const collect = (out, req) => { req.onsuccess = () => { out.value = req.result; }; };

// ---- Snapshots -------------------------------------------------------------

// Every snapshot read goes through here, so its players are tagged with the
// export format (which raw clause codes can be trusted — contract.js).
const noted = (rec) => { if (rec?.data) { linkRecordPlayers(rec); noteSnapshotFormat(rec.data); } return rec; };

export const getSnapshot = (id) =>
  tx(['snapshots'], 'readonly', (s, out) => collect(out, s.snapshots.get(id))).then(noted);

export const listSnapshotMeta = () =>
  tx(['snapshotIndex'], 'readonly', (s, out) => collect(out, s.snapshotIndex.getAll())).then((r) => r || []);

export const getAllSnapshots = () =>
  tx(['snapshots'], 'readonly', (s, out) => collect(out, s.snapshots.getAll())).then((r) => (r || []).map(noted));

const assertClean = (record) => {
  if (hasOwn(record?.data, 'competitions')) throw new Error('Internal: competitions must be removed from a snapshot before it is stored.');
};

/**
 * Inside a transaction: store `comp` (a competition record) unless the stored
 * one for that career is more recent. Sets out.value to 'replaced' | 'kept'.
 */
function offerCompetition(store, comp, out) {
  if (!comp) return;
  store.get(comp.careerId).onsuccess = (ev) => {
    if (supersedes(comp, ev.target.result)) { store.put(comp); out.value = 'replaced'; } else out.value = 'kept';
  };
}

/**
 * Add or replace one snapshot (record + index + metrics) atomically, with an
 * optional competition record decided in the same transaction. Resolves
 * 'replaced' | 'kept' | undefined (no competition record given).
 */
export const putSnapshot = (record, comp = null) => {
  assertClean(record);
  const metrics = buildMetrics(record);
  return tx(['snapshots', 'snapshotIndex', 'metrics', 'competitions'], 'readwrite', (s, out) => {
    s.snapshots.put(record);
    s.snapshotIndex.put(metaOf(record));
    s.metrics.put(metrics);
    offerCompetition(s.competitions, comp, out);
  });
};

/** Add one snapshot and set some settings in one transaction (e.g. a new career). */
export const putSnapshotWithSettings = (record, settings, comp = null) => {
  assertClean(record);
  const metrics = buildMetrics(record);
  return tx(['snapshots', 'snapshotIndex', 'metrics', 'settings', 'competitions'], 'readwrite', (s, out) => {
    s.snapshots.put(record);
    s.snapshotIndex.put(metaOf(record));
    s.metrics.put(metrics);
    for (const st of settings) s.settings.put(st);
    offerCompetition(s.competitions, comp, out);
  });
};

// ---- Competitions (one record per career) ------------------------------------------

export const getCompetitions = (careerId) =>
  tx(['competitions'], 'readonly', (s, out) => collect(out, s.competitions.get(careerId))).then((r) => r || null);

export const listCompetitions = () =>
  tx(['competitions'], 'readonly', (s, out) => collect(out, s.competitions.getAll())).then((r) => r || []);

/** Offer a competition record on its own (e.g. a same-day reimport). */
export const offerCompetitions = (comp) =>
  tx(['competitions'], 'readwrite', (s, out) => offerCompetition(s.competitions, comp, out));

/** Delete snapshots (record + index + metrics) in one transaction. */
export const deleteSnapshots = (ids) =>
  tx(['snapshots', 'snapshotIndex', 'metrics'], 'readwrite', (s) => {
    for (const id of ids) { s.snapshots.delete(id); s.snapshotIndex.delete(id); s.metrics.delete(id); }
  });

/** Update only a snapshot's index entry (e.g. its measured size). */
export const putSnapshotMeta = (meta) =>
  tx(['snapshotIndex'], 'readwrite', (s) => { s.snapshotIndex.put(meta); });

// ---- Metrics (derived) -------------------------------------------------------

export const listMetrics = () =>
  tx(['metrics'], 'readonly', (s, out) => collect(out, s.metrics.getAll())).then((r) => r || []);

export const listMetricIds = () =>
  tx(['metrics'], 'readonly', (s, out) => collect(out, s.metrics.getAllKeys())).then((r) => r || []);

export const putMetrics = (metrics) =>
  tx(['metrics'], 'readwrite', (s) => { s.metrics.put(metrics); });

export const deleteMetrics = (ids) =>
  tx(['metrics'], 'readwrite', (s) => { ids.forEach((id) => s.metrics.delete(id)); });

// ---- Settings --------------------------------------------------------------

export const getSetting = (key, fallback = null) =>
  tx(['settings'], 'readonly', (s, out) => collect(out, s.settings.get(key))).then((r) => (r ? r.value : fallback));

export const setSetting = (key, value) =>
  tx(['settings'], 'readwrite', (s) => { s.settings.put({ key, value }); });

/** Put several settings in ONE transaction (all or nothing). */
export const setSettings = (list) =>
  tx(['settings'], 'readwrite', (s) => { for (const { key, value } of list) s.settings.put({ key, value }); });

export const getAllSettings = () =>
  tx(['settings'], 'readonly', (s, out) => collect(out, s.settings.getAll())).then((r) => r || []);

// ---- Whole-database operations (atomic) ------------------------------------

/**
 * Replace everything with the given snapshots and settings in ONE transaction.
 * If anything fails, the browser rolls back and the previous data remains.
 */
export const replaceAll = (snapshots, settings, competitions = []) => {
  snapshots.forEach(assertClean);
  const metrics = snapshots.map(buildMetrics);
  return tx(ALL_STORES, 'readwrite', (s) => {
    ALL_STORES.forEach((n) => s[n].clear());
    snapshots.forEach((rec, i) => {
      s.snapshots.put(rec);
      s.snapshotIndex.put(metaOf(rec));
      s.metrics.put(metrics[i]);
    });
    for (const st of settings) s.settings.put(st);
    for (const c of competitions) s.competitions.put(c);
  });
};

export const clearAll = () => replaceAll([], [], []);
