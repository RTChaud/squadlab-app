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

// ---- Knockout bracket ------------------------------------------------------------------
//
// The bracket is rebuilt from club UIDs and winner_uid only: a tie in round
// r+1 is linked to the tie in round r whose supplied winner is one of its two
// clubs. JSON order never decides a pairing; a club with no such earlier tie
// (e.g. a direct Round of 16 qualifier) simply has no incoming line. Nothing
// is invented: later rounds that are not drawn appear as empty placeholders
// with no lines and no clubs.

export const KO_SEQUENCE = [
  { key: 'po', test: /play-?off/i, label: 'Play-offs', ties: 8 },
  { key: 'r16', test: /(round of|last) 16/i, label: 'Round of 16', ties: 8 },
  { key: 'qf', test: /quarter/i, label: 'Quarter-finals', ties: 4 },
  { key: 'sf', test: /semi/i, label: 'Semi-finals', ties: 2 },
  { key: 'f', test: /^\s*final\s*$/i, label: 'Final', ties: 1 },
];
const seqIndex = (name) => KO_SEQUENCE.findIndex((s) => s.test.test(String(name || '')));

/** Default bracket geometry (px). Rows are the two club lines of a card. */
export const BRACKET_DIMS = { card: 268, gap: 44, winner: 176, pad: 5, row: 34, vgap: 14 }; // pad = 1px border + 4px padding

/**
 * Pure layout of the knockout stage.
 * → { columns: [{ key, label, name, kind: 'round'|'placeholder'|'winner', x, w, ties|slots }],
 *     lines: [{ x1, y1, x2, y2, uid }], width, height, champion, status }
 * Each placed tie: { tie, view, x, y, h, round, index, feeders: { a: tieRef|null, b } }.
 */
export function bracketLayout(cl, dims = BRACKET_DIMS) {
  const rounds = (cl?.rounds || []).filter((r) => Array.isArray(r?.ties));
  const { card, gap, winner: winnerW, pad, row, vgap } = dims;
  const H = pad * 2 + row * 2;
  const rowMid = { a: pad + row / 2, b: pad + row + row / 2 };
  const colX = (i) => i * (card + gap);

  // 1. Order each round from the right: feeders follow the next round's order and row order.
  const order = rounds.map((r) => r.ties.map((t, i) => ({ tie: t, view: tieView(t), index: i })));
  const feederOf = (ri, uid) => (ri < 0 ? null : order[ri].find((p) => p.view.winner !== null && p.view.winner === uid) || null);
  for (let ri = rounds.length - 2; ri >= 0; ri--) {
    const next = order[ri + 1];
    const placed = [];
    for (const t of next) for (const side of ['a', 'b']) {
      const f = feederOf(ri, t.view[side]);
      if (f && !placed.includes(f)) placed.push(f);
    }
    order[ri] = [...placed, ...order[ri].filter((p) => !placed.includes(p))];
  }

  // 2. Place left → right: a tie sits level with its feeders where it can.
  const columns = [];
  const lines = [];
  order.forEach((ties, ri) => {
    let bottom = -Infinity;
    for (const p of ties) {
      p.round = ri; p.h = H; p.x = colX(ri);
      p.feeders = { a: feederOf(ri - 1, p.view.a), b: feederOf(ri - 1, p.view.b) };
      const want = ['a', 'b'].filter((s) => p.feeders[s]).map((s) => p.feeders[s].y + H / 2 - rowMid[s]);
      const desired = want.length ? want.reduce((n, v) => n + v, 0) / want.length : null;
      const min = bottom === -Infinity ? 0 : bottom + vgap;
      p.y = desired === null ? min : Math.max(desired, min);
      bottom = p.y + H;
      for (const s of ['a', 'b']) {
        const f = p.feeders[s];
        if (f) lines.push({ x1: f.x + card, y1: f.y + H / 2, x2: p.x, y2: p.y + rowMid[s], uid: p.view[s] });
      }
    }
    columns.push({ key: `r${ri}`, label: roundLabel(rounds[ri].name), name: rounds[ri].name, kind: 'round', x: colX(ri), w: card, ties, single: ties.every((p) => p.view.single) && ties.length > 0, pens: ties.some((p) => p.view.pen) });
  });

  // 3. Placeholders for standard rounds not drawn yet (ongoing seasons only).
  const champion = championOf(cl);
  const lastSeq = rounds.length ? seqIndex(rounds[rounds.length - 1].name) : -1;
  if (champion === null && cl?.knockout_status !== 'complete' && lastSeq >= 0) {
    for (let k = lastSeq + 1; k < KO_SEQUENCE.length; k++) {
      const prev = columns[columns.length - 1];
      const prevCentres = (prev.ties || prev.slots).map((p) => p.y + H / 2);
      const n = KO_SEQUENCE[k].ties;
      const per = prevCentres.length / n;
      const slots = [];
      let bottom = -Infinity;
      for (let i = 0; i < n; i++) {
        const group = prevCentres.slice(Math.floor(i * per), Math.max(Math.floor(i * per) + 1, Math.floor((i + 1) * per)));
        const c = group.length ? group.reduce((a, v) => a + v, 0) / group.length : (bottom === -Infinity ? H / 2 : bottom + vgap + H / 2);
        const y = Math.max(c - H / 2, bottom === -Infinity ? 0 : bottom + vgap);
        slots.push({ x: colX(columns.length), y, h: H });
        bottom = y + H;
      }
      columns.push({ key: `p${k}`, label: KO_SEQUENCE[k].label, name: KO_SEQUENCE[k].label, kind: 'placeholder', x: colX(columns.length), w: card, slots, single: k === KO_SEQUENCE.length - 1 });
    }
  }

  // 4. Winner column: the champion of a decided final, or an empty slot while the final is still to come.
  const last = columns[columns.length - 1];
  const finalCol = last && (last.kind === 'placeholder' ? last.label === 'Final' : seqIndex(last.name) === KO_SEQUENCE.length - 1);
  if (last && (champion !== null || (finalCol && cl?.knockout_status !== 'complete'))) {
    const src = (last.ties || last.slots)[0];
    const wh = 178;
    const w = { x: colX(columns.length), y: Math.max(0, src.y + H / 2 - wh / 2), h: wh, uid: champion };
    columns.push({ key: 'winner', label: 'Winner', name: 'Winner', kind: 'winner', x: w.x, w: winnerW, winnerCard: w });
    if (champion !== null) lines.push({ x1: src.x + card, y1: src.y + H / 2, x2: w.x, y2: src.y + H / 2, uid: champion });
  }

  // Shift down if a winner card rose above the top.
  const top = Math.min(0, ...columns.flatMap((c) => (c.ties || c.slots || [c.winnerCard]).map((p) => p.y)));
  if (top < 0) {
    for (const c of columns) for (const p of (c.ties || c.slots || [c.winnerCard])) p.y -= top;
    for (const l of lines) { l.y1 -= top; l.y2 -= top; }
  }
  const lastCol = columns[columns.length - 1];
  const width = lastCol ? lastCol.x + lastCol.w : 0;
  const height = Math.max(0, ...columns.flatMap((c) => (c.ties || c.slots || [c.winnerCard]).map((p) => p.y + p.h)));
  return { columns, lines, width, height, champion, cardH: H, rowMid };
}

/** Clubs that appear in any knockout tie. */
export const knockoutClubs = (cl) => new Set((cl?.rounds || []).flatMap((r) => (r.ties || []).flatMap((t) => t.legs.flatMap((l) => [l.home_uid, l.away_uid]))));

/** SVG path for a connector with rounded elbows. */
export function connectorPath({ x1, y1, x2, y2 }, r = 8) {
  const mx = Math.round((x1 + x2) / 2);
  const dy = y2 - y1;
  if (Math.abs(dy) < 1) return `M${x1} ${y1}H${x2}`;
  const rr = Math.min(r, Math.abs(dy) / 2, (x2 - x1) / 4);
  const s = Math.sign(dy);
  return `M${x1} ${y1}H${mx - rr}Q${mx} ${y1} ${mx} ${y1 + s * rr}V${y2 - s * rr}Q${mx} ${y2} ${mx + rr} ${y2}H${x2}`;
}

/** The newest season whose domestic tables include the club: { comp, season } or null. */
export function latestLeagueOf(payload, clubUid) {
  if (!Number.isInteger(clubUid)) return null;
  for (const season of Object.keys(payload?.seasons || {}).sort().reverse()) {
    for (const [comp, rows] of Object.entries(payload.seasons[season]?.leagues || {})) {
      if (Array.isArray(rows) && rows.some((r) => r.club_uid === clubUid)) return { comp, season };
    }
  }
  return null;
}

// ---- Clubs without a crest --------------------------------------------------------------

/**
 * Every club in the payload's tables and ties (all seasons) for which
 * `hasCrest(uid)` is false: [{ uid, name, sourceName, competitions: [names] }],
 * sorted by name. A club with a usable payload logo counts as having one.
 */
export function clubsWithoutCrest(payload, hasCrest) {
  const where = new Map();
  const add = (uid, comp) => {
    if (!Number.isInteger(uid)) return;
    if (!where.has(uid)) where.set(uid, new Set());
    where.get(uid).add(comp);
  };
  for (const s of Object.values(payload?.seasons || {})) {
    for (const [comp, rows] of Object.entries(s?.leagues || {})) for (const r of rows || []) add(r.club_uid, comp);
    const cl = s?.champions_league;
    for (const r of (Array.isArray(cl?.league_phase) ? cl.league_phase : [])) add(r.club_uid, CHAMPIONS_LEAGUE);
    for (const r of cl?.rounds || []) for (const t of r.ties || []) for (const l of t.legs || []) { add(l.home_uid, CHAMPIONS_LEAGUE); add(l.away_uid, CHAMPIONS_LEAGUE); }
  }
  const order = (c) => { const i = [...DOMESTIC_ORDER, CHAMPIONS_LEAGUE].indexOf(c); return i < 0 ? 99 : i; };
  return [...where.entries()]
    .filter(([uid]) => !hasCrest(uid) && !safeLogo(payload?.clubs?.[String(uid)]?.logo))
    .map(([uid, comps]) => {
      const c = payload?.clubs?.[String(uid)];
      return { uid, name: c?.name || `Club ${uid}`, sourceName: c?.source_name || null, competitions: [...comps].sort((a, b) => order(a) - order(b) || a.localeCompare(b)) };
    })
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** ChatGPT request for the missing crests, in the format of the earlier logo ZIPs. */
export function missingCrestsPrompt(clubs, question = '') {
  const lines = clubs.map((c) => `- ${c.uid} · ${c.name}${c.sourceName && c.sourceName !== c.name ? ` (FM name: ${c.sourceName})` : ''} · ${c.competitions.join(', ')}`);
  return [
    `I need club crests for my Football Manager companion app SquadLab. These ${clubs.length} club${clubs.length === 1 ? ' has' : 's have'} no logo yet.`,
    `Please find each club's current official crest and give me one ZIP file containing:
- assets/clubs/<club_uid>.png for each club: the crest only, transparent background, 96 × 96 px PNG, centred and not cropped. Use the club UID below as the file name.
- extra-logos.json: an object keyed by club UID with "name", "source" (the page the image came from) and "licence" for each crest.
- README.txt saying which clubs you couldn't find a reliable crest for.
Match clubs by UID and name only; if you're not sure which club a name refers to, leave it out rather than guess.`,
    `CLUBS (club_uid · name · competitions)\n${lines.join('\n')}`,
    `MY FOLLOW-UP QUESTION\n${String(question || '').trim()}`,
  ].join('\n\n');
}
