// Competitions: league tables and the Champions League, supplied by the
// extractor as an optional root `competitions` object (contract version 1).
//
// The payload is stored once per career, apart from snapshots: a snapshot never
// keeps its own copy. A newer source replaces the whole previous payload; an
// older, missing or invalid one never touches what is stored.
//
// Pure module (no storage, no DOM) so db.js can use it in migrations.

export const COMPETITIONS_VERSION = 1;
export const KNOCKOUT_STATUSES = ['unavailable', 'not_drawn', 'in_progress', 'complete'];
export const CHAMPIONS_LEAGUE = 'Champions League';
export const DOMESTIC_ORDER = ['Premier League', 'Ligue 1', 'La Liga', 'Bundesliga', 'Serie A'];

const ISO = /^\d{4}-\d{2}-\d{2}$/;
const SEASON = /^\d{4}\/\d{2}$/;
const ROW_INTS = ['position', 'club_uid', 'played', 'won', 'drawn', 'lost', 'goals_for', 'goals_against', 'goal_difference', 'points'];
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isInt = Number.isInteger;
const intOrNull = (v) => v === null || isInt(v);

function rowProblems(rows, where, out) {
  if (!Array.isArray(rows)) { out.push(`${where}: expected a list of table rows.`); return; }
  rows.forEach((r, i) => {
    if (!isObj(r)) { out.push(`${where}, row ${i + 1}: not an object.`); return; }
    const bad = ROW_INTS.filter((k) => !isInt(r[k]));
    if (bad.length) out.push(`${where}, row ${i + 1}: ${bad.join(', ')} must be whole numbers.`);
  });
}

/** Problems with a competitions payload (empty = valid). Messages are short and user-facing. */
export function competitionProblems(c) {
  const out = [];
  if (!isObj(c)) return ['Competitions data is not an object.'];
  if (c.version !== COMPETITIONS_VERSION) return [`Unsupported competitions version ${c.version ?? 'missing'} (this app reads version ${COMPETITIONS_VERSION}).`];
  if (typeof c.source_game_date !== 'string' || !ISO.test(c.source_game_date)) out.push('Missing or invalid source_game_date.');
  if (typeof c.current_season !== 'string' || !SEASON.test(c.current_season)) out.push('Missing or invalid current_season.');
  if (!isObj(c.clubs)) out.push('Missing clubs.');
  else {
    for (const [uid, club] of Object.entries(c.clubs)) {
      if (!/^\d+$/.test(uid)) { out.push(`Club key "${uid}" is not a numeric UID.`); continue; }
      if (!isObj(club) || typeof club.name !== 'string' || !club.name) out.push(`Club ${uid}: missing name.`);
      else if (club.logo != null && typeof club.logo !== 'string') out.push(`Club ${uid}: invalid logo.`);
    }
  }
  if (!isObj(c.seasons)) out.push('Missing seasons.');
  else {
    for (const [season, s] of Object.entries(c.seasons)) {
      if (!SEASON.test(season)) { out.push(`Season "${season}" is not like 2028/29.`); continue; }
      if (!isObj(s)) { out.push(`${season}: not an object.`); continue; }
      if (s.leagues != null) {
        if (!isObj(s.leagues)) out.push(`${season}: leagues must be an object.`);
        else for (const [name, rows] of Object.entries(s.leagues)) rowProblems(rows, `${season} ${name}`, out);
      }
      const cl = s.champions_league;
      if (cl == null) continue;
      if (!isObj(cl)) { out.push(`${season} Champions League: not an object.`); continue; }
      if (cl.league_phase !== null && cl.league_phase !== undefined) rowProblems(cl.league_phase, `${season} league phase`, out);
      if (!KNOCKOUT_STATUSES.includes(cl.knockout_status)) out.push(`${season} Champions League: unknown knockout_status "${cl.knockout_status}".`);
      if (!Array.isArray(cl.rounds)) { out.push(`${season} Champions League: rounds must be a list.`); continue; }
      cl.rounds.forEach((r, ri) => {
        const where = `${season} ${r?.name || `round ${ri + 1}`}`;
        if (!isObj(r) || typeof r.name !== 'string' || !r.name) { out.push(`${where}: missing name.`); return; }
        if (!Array.isArray(r.ties)) { out.push(`${where}: ties must be a list.`); return; }
        r.ties.forEach((t, ti) => {
          const tw = `${where}, tie ${ti + 1}`;
          if (!isObj(t) || !Array.isArray(t.legs) || !t.legs.length) { out.push(`${tw}: missing legs.`); return; }
          for (const l of t.legs) {
            if (!isObj(l) || !isInt(l.home_uid) || !isInt(l.away_uid) || !intOrNull(l.home_goals) || !intOrNull(l.away_goals)) { out.push(`${tw}: invalid leg.`); return; }
          }
          const uids = new Set([t.legs[0].home_uid, t.legs[0].away_uid]);
          if (uids.size !== 2 || t.legs.some((l) => !uids.has(l.home_uid) || !uids.has(l.away_uid) || l.home_uid === l.away_uid)) out.push(`${tw}: legs are not between the same two clubs.`);
          if (!intOrNull(t.winner_uid ?? null) || (isInt(t.winner_uid) && !uids.has(t.winner_uid))) out.push(`${tw}: invalid winner_uid.`);
          if (t.penalties != null) {
            if (!isObj(t.penalties) || Object.entries(t.penalties).some(([k, v]) => !uids.has(Number(k)) || !intOrNull(v))) out.push(`${tw}: invalid penalties.`);
          }
        });
      });
    }
  }
  return out;
}

/**
 * Look at a raw extract's root `competitions`.
 * → { state: 'absent' } | { state: 'invalid', errors } | { state: 'valid', payload }
 */
export function readCompetitions(raw) {
  if (!isObj(raw) || !Object.prototype.hasOwnProperty.call(raw, 'competitions') || raw.competitions == null) return { state: 'absent' };
  const errors = competitionProblems(raw.competitions);
  return errors.length ? { state: 'invalid', errors } : { state: 'valid', payload: raw.competitions };
}

/** The extract without its `competitions` (a new object; the original is untouched). */
export function withoutCompetitions(raw) {
  if (!isObj(raw) || !Object.prototype.hasOwnProperty.call(raw, 'competitions')) return raw;
  const { competitions, ...rest } = raw;
  return rest;
}

/** The stored record for one career. */
export function competitionRecord(careerId, payload, parent) {
  return {
    careerId,
    parentGameDate: parent?.game_date ?? null,
    clubUid: Number.isInteger(parent?.club?.uid) ? parent.club.uid : null,
    payload,
  };
}

/** True when `incoming` is equally recent or newer than `existing` (source date, then parent date). */
export function supersedes(incoming, existing) {
  if (!incoming) return false;
  if (!existing) return true;
  const a = incoming.payload.source_game_date, b = existing.payload?.source_game_date || '';
  if (a !== b) return a > b;
  return String(incoming.parentGameDate || '') >= String(existing.parentGameDate || '');
}

export const sameRecord = (a, b) => !!a && !!b && a.parentGameDate === b.parentGameDate && JSON.stringify(a.payload) === JSON.stringify(b.payload);

/**
 * From snapshot records that may still carry an embedded copy (stored by an
 * earlier version, or inside an older backup), keep the newest valid record
 * per career. Returns Map careerId → record. Records are not changed.
 */
export function newestEmbedded(records, seed = new Map()) {
  const best = new Map(seed);
  for (const rec of records) {
    const got = readCompetitions(rec?.data);
    if (got.state !== 'valid') continue;
    const cand = competitionRecord(rec.careerId, got.payload, rec.data);
    if (supersedes(cand, best.get(rec.careerId))) best.set(rec.careerId, cand);
  }
  return best;
}

// ---- Reading the payload (views) ------------------------------------------------------

const seasonSort = (a, b) => a.localeCompare(b);

/** Competition names in display order, derived from the data. */
export function competitionList(payload) {
  const names = new Set();
  let cl = false;
  for (const s of Object.values(payload?.seasons || {})) {
    Object.keys(s?.leagues || {}).forEach((n) => names.add(n));
    if (s?.champions_league) cl = true;
  }
  const out = DOMESTIC_ORDER.filter((n) => names.has(n));
  [...names].filter((n) => !DOMESTIC_ORDER.includes(n)).sort().forEach((n) => out.push(n));
  if (cl) out.push(CHAMPIONS_LEAGUE);
  return out;
}

/** Seasons (oldest first) that hold the competition. */
export function seasonsFor(payload, comp) {
  return Object.entries(payload?.seasons || {})
    .filter(([, s]) => (comp === CHAMPIONS_LEAGUE ? !!s?.champions_league : Array.isArray(s?.leagues?.[comp])))
    .map(([k]) => k).sort(seasonSort);
}

/** The domestic league that contains the club in the given (or current) season. */
export function domesticLeagueOf(payload, clubUid, season = payload?.current_season) {
  const order = [season, ...Object.keys(payload?.seasons || {}).sort().reverse()];
  for (const s of order) {
    const leagues = payload?.seasons?.[s]?.leagues || {};
    for (const [name, rows] of Object.entries(leagues)) if (rows.some((r) => r.club_uid === clubUid)) return name;
  }
  return null;
}

export function clubInfo(payload, uid) {
  const c = payload?.clubs?.[String(uid)];
  return { uid, name: c?.name || `Club ${uid}`, logo: safeLogo(c?.logo) };
}

/** Only local, relative asset paths are used for logos (no remote requests, no data: URLs). */
export function safeLogo(logo) {
  if (typeof logo !== 'string' || !logo) return null;
  if (/^[a-z][a-z0-9+.-]*:/i.test(logo) || logo.startsWith('//') || logo.startsWith('/') || logo.includes('..')) return null;
  return logo;
}

/** Up to three letters for a crest fallback. */
export function initials(name) {
  const words = String(name || '').split(/[\s-]+/).filter((w) => w && /\p{Lu}|\d/u.test(w[0]));
  if (!words.length) return String(name || '?').slice(0, 2).toUpperCase();
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return words.slice(0, 3).map((w) => w[0]).join('').toUpperCase();
}

/** Rows in stored order of position (positions and points are never recomputed). */
export const tableRows = (rows) => [...(rows || [])].sort((a, b) => a.position - b.position);

/** A domestic table is final when its season is past, or every club has played everyone twice. */
export function tableIsFinal(payload, season, rows) {
  if (season < payload.current_season) return true;
  const n = rows?.length || 0;
  return n > 1 && rows.every((r) => r.played === 2 * (n - 1));
}

/** League-phase band by position: top 8, 9–24, 25–36. */
export function phaseBand(pos) {
  if (pos <= 8) return 'top';
  if (pos <= 24) return 'playoff';
  return 'out';
}

/**
 * One tie seen from two clubs: A is the first leg's home side.
 * Scores are lined up by club UID so reversed venues read correctly. An
 * aggregate is given only when every leg has both scores; nothing is inferred.
 */
export function tieView(tie) {
  const a = tie.legs[0].home_uid, b = tie.legs[0].away_uid;
  const legs = tie.legs.map((l) => {
    const known = l.home_goals !== null && l.away_goals !== null;
    const ga = l.home_uid === a ? l.home_goals : l.away_goals;
    const gb = l.home_uid === b ? l.home_goals : l.away_goals;
    return { homeUid: l.home_uid, a: known ? ga : null, b: known ? gb : null, known };
  });
  const allKnown = legs.every((l) => l.known);
  const agg = legs.length > 1 && allKnown ? { a: legs.reduce((n, l) => n + l.a, 0), b: legs.reduce((n, l) => n + l.b, 0) } : null;
  const pen = tie.penalties && (tie.penalties[String(a)] !== undefined || tie.penalties[String(b)] !== undefined)
    ? { a: tie.penalties[String(a)] ?? null, b: tie.penalties[String(b)] ?? null } : null;
  const winner = Number.isInteger(tie.winner_uid) ? tie.winner_uid : null;
  return { a, b, legs, agg, pen, winner, single: legs.length === 1 };
}

const isFinalRound = (r) => /^final$/i.test(String(r?.name || '').trim());

/** The champion UID, only for a decided final. */
export function championOf(cl) {
  const fin = (cl?.rounds || []).find(isFinalRound);
  if (!fin || fin.ties.length !== 1) return null;
  const w = fin.ties[0].winner_uid;
  return Number.isInteger(w) ? w : null;
}

/** Short label for a round chip. */
export function roundLabel(name) {
  const n = String(name || '').trim();
  if (/play-?offs?/i.test(n)) return 'Play-offs';
  return n;
}
