// Staff: the extract's `staff`, `staff_lists` and `staff_metadata` (FM27
// extractor 0.25+). Read-only: everything comes from the imported snapshot.
// Pure: no DOM, no store.
//
// Identity: a staff member is identified by FM's unique_id (stable across
// saves and snapshots), else by uid ("u<uid>"). Staff keys live in their own
// namespace ("<career>:staff:<id>") so they never collide with player keys.
//
// Team: the contractual team from team_slot (0 First Team, 1 Reserve Team,
// 2 Youth Team, anything else Other Teams), falling back to
// staff_metadata.teams[team_id] when the slot is missing. Never from the job.
// Coaching assignments (the teams someone trains) are kept separately.
//
// Values: `attributes` are already on the 1–20 display scale (attributes_raw
// is the game's internal scale, kept but never shown as a rating). Wages are
// weekly in the save's base currency: monthly = weekly × 52 ÷ 12, annual =
// weekly × 52. Missing values stay null: never zero.

import { monthlyFromWeekly } from './money.js';
import { attributeDirection, intOrNull } from './attributes.js';
import { addMonths } from './contract.js';
import { calculateAllCoachRatings, mergeCoachAttrs, COACHING_JOBS } from './coachRatings.js';

// ---- Departments and jobs --------------------------------------------------------------------

export const DEPARTMENTS = [
  { id: 'coaching', label: 'Coaching', color: '#5aa9f0' },
  { id: 'medical', label: 'Medical', color: '#4fc98b' },
  { id: 'recruitment', label: 'Recruitment', color: '#b48cf2' },
  { id: 'management', label: 'Management', color: '#f0c75a' },
  { id: 'other', label: 'Other', color: '#9aa3ad' },
];
export const DEPT_BY_ID = Object.fromEntries(DEPARTMENTS.map((d) => [d.id, d]));

/**
 * FM job labels (as the extractor names them) → title, compact table label,
 * plural and department. Labels not listed here are shown title-cased under
 * Other; nothing is guessed from a person's name or attributes.
 */
export const JOBS = {
  MANAGER: { title: 'Manager', short: 'Manager', plural: 'Managers', dept: 'coaching' },
  ASSISTANT_MANAGER: { title: 'Assistant Manager', short: 'Asst Mgr', plural: 'Assistant Managers', dept: 'coaching' },
  COACH: { title: 'Coach', short: 'Coach', plural: 'Coaches', dept: 'coaching' },
  FITNESS_COACH: { title: 'Fitness Coach', short: 'Fitness', plural: 'Fitness Coaches', dept: 'coaching' },
  GOALKEEPING_COACH: { title: 'Goalkeeping Coach', short: 'GK Coach', plural: 'Goalkeeping Coaches', dept: 'coaching' },
  SET_PIECE_COACH: { title: 'Set Piece Coach', short: 'Set Piece', plural: 'Set Piece Coaches', dept: 'coaching' },
  HEAD_OF_YOUTH_DEVELOPMENT: { title: 'Head of Youth Development', short: 'HoYD', plural: 'Heads of Youth Development', dept: 'coaching' },
  YOUTH_COACH: { title: 'Youth Coach', short: 'Youth Coach', plural: 'Youth Coaches', dept: 'coaching' },
  HEAD_PHYSIO: { title: 'Head Physio', short: 'Head Physio', plural: 'Head Physios', dept: 'medical' },
  PHYSIO: { title: 'Physio', short: 'Physio', plural: 'Physios', dept: 'medical' },
  CHIEF_DOCTOR: { title: 'Chief Doctor', short: 'Chief Dr', plural: 'Chief Doctors', dept: 'medical' },
  DOCTOR: { title: 'Doctor', short: 'Doctor', plural: 'Doctors', dept: 'medical' },
  HEAD_OF_SPORTS_SCIENCE: { title: 'Head of Sports Science', short: 'Head Sci', plural: 'Heads of Sports Science', dept: 'medical' },
  SPORTS_SCIENTIST: { title: 'Sports Scientist', short: 'Sports Sci', plural: 'Sports Scientists', dept: 'medical' },
  CHIEF_SCOUT: { title: 'Chief Scout', short: 'Chief Scout', plural: 'Chief Scouts', dept: 'recruitment' },
  SCOUT: { title: 'Scout', short: 'Scout', plural: 'Scouts', dept: 'recruitment' },
  RECRUITMENT_ANALYST: { title: 'Recruitment Analyst', short: 'Rec Analyst', plural: 'Recruitment Analysts', dept: 'recruitment' },
  HEAD_PERFORMANCE_ANALYST: { title: 'Head Performance Analyst', short: 'Head Analyst', plural: 'Head Performance Analysts', dept: 'recruitment' },
  PERFORMANCE_ANALYST: { title: 'Performance Analyst', short: 'Perf Analyst', plural: 'Performance Analysts', dept: 'recruitment' },
  CHIEF_DATA_ANALYST: { title: 'Chief Data Analyst', short: 'Data Chief', plural: 'Chief Data Analysts', dept: 'recruitment' },
  DATA_ANALYST: { title: 'Data Analyst', short: 'Data Analyst', plural: 'Data Analysts', dept: 'recruitment' },
  LOAN_MANAGER: { title: 'Loan Manager', short: 'Loan Mgr', plural: 'Loan Managers', dept: 'management' },
  CHAIRPERSON: { title: 'Chairperson', short: 'Chair', plural: 'Chairpersons', dept: 'management' },
  MANAGING_DIRECTOR: { title: 'Managing Director', short: 'MD', plural: 'Managing Directors', dept: 'management' },
  DIRECTOR: { title: 'Director', short: 'Director', plural: 'Directors', dept: 'management' },
  DIRECTOR_OF_FOOTBALL: { title: 'Director of Football', short: 'DoF', plural: 'Directors of Football', dept: 'management' },
  TECHNICAL_DIRECTOR: { title: 'Technical Director', short: 'Tech Dir', plural: 'Technical Directors', dept: 'management' },
};
/** Table order of jobs within their department (the breakdown tables follow it). */
const JOB_ORDER = Object.keys(JOBS);

const titleCase = (label) => String(label).toLowerCase().split('_').filter(Boolean).map((w) => w[0].toUpperCase() + w.slice(1)).join(' ');

/** Job info for an extract job ({ label, raw }) or label; null job → Unknown job (Other). */
export function jobInfo(job) {
  const label = typeof job === 'string' ? job : typeof job?.label === 'string' ? job.label : null;
  if (!label) return { id: 'UNKNOWN', title: 'Unknown job', short: 'Unknown', plural: 'Unknown jobs', dept: 'other', known: false, raw: job?.raw ?? null };
  const j = JOBS[label];
  return j ? { id: label, ...j, known: true, raw: job?.raw ?? null }
    : { id: label, title: titleCase(label), short: titleCase(label), plural: titleCase(label), dept: 'other', known: false, raw: job?.raw ?? null };
}
export const jobRank = (id) => { const i = JOB_ORDER.indexOf(id); return i < 0 ? JOB_ORDER.length : i; };

// ---- Teams ----------------------------------------------------------------------------------

// Slots 0–2 carry the same labels as the player squads (snapshot.js TEAM_SLOTS).
export const STAFF_TEAMS = [
  { id: 'first', label: 'First Team', short: 'First', slot: 0 },
  { id: 'reserve', label: 'Reserve Team', short: 'Reserves', slot: 1 },
  { id: 'youth', label: 'Youth Team', short: 'Youth', slot: 2 },
  { id: 'other', label: 'Other Teams', short: 'Other', slot: null },
  { id: 'none', label: 'Unassigned', short: 'Unassigned', slot: null },
];
export const TEAM_BY_ID = Object.fromEntries(STAFF_TEAMS.map((t) => [t.id, t]));

/** Accent-insensitive search text (same rule as the players' search). */
export const normalizeSearch = (text) => String(text ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

/** Team key from a team_slot / team_id pair (the slot first; the metadata maps ids to slots). */
export function teamKeyOf(teamSlot, teamId, meta) {
  let slot = Number.isInteger(teamSlot) ? teamSlot : null;
  if (slot === null && Number.isInteger(teamId) && meta?.teams && Number.isInteger(meta.teams[String(teamId)])) slot = meta.teams[String(teamId)];
  if (slot === null) return Number.isInteger(teamId) ? 'other' : 'none';
  return slot === 0 ? 'first' : slot === 1 ? 'reserve' : slot === 2 ? 'youth' : 'other';
}

/**
 * Job title in its team: a Manager or Assistant Manager of the Reserve or Youth
 * Team reads "Youth Team Manager"; everyone else keeps the plain title.
 */
export function jobTitleIn(job, team) {
  if ((job.id === 'MANAGER' || job.id === 'ASSISTANT_MANAGER') && (team === 'reserve' || team === 'youth')) return `${TEAM_BY_ID[team].label} ${job.title}`;
  if (job.id === 'MANAGER' && team === 'first') return 'First Team Manager';
  return job.title;
}

// ---- Attributes ------------------------------------------------------------------------------

const a = (key, label) => ({ key, label });
export const STAFF_ATTR_GROUPS = [
  { id: 'coaching', label: 'Coaching', attrs: [a('attacking', 'Attacking'), a('defending', 'Defending'), a('fitness', 'Fitness'), a('goalkeeping', 'Goalkeeping'), a('possession', 'Possession'), a('tactical', 'Tactical'), a('technical', 'Technical'), a('set_pieces', 'Set Pieces')] },
  { id: 'mental', label: 'Mental and Management', attrs: [a('adaptability', 'Adaptability'), a('authority', 'Authority'), a('determination', 'Determination'), a('motivating', 'Motivating'), a('people_management', 'People Management'), a('tactical_knowledge', 'Tactical Knowledge'), a('working_with_youngsters', 'Working With Youngsters'), a('negotiating', 'Negotiating')] },
  { id: 'recruitment', label: 'Recruitment', attrs: [a('judging_player_ability', 'Judging Player Ability'), a('judging_player_potential', 'Judging Player Potential'), a('judging_staff_ability', 'Judging Staff Ability'), a('analysing_data', 'Analysing Data')] },
  { id: 'medical', label: 'Medical', attrs: [a('physiotherapy', 'Physiotherapy'), a('sports_science', 'Sports Science')] },
];
export const STAFF_ATTRS = STAFF_ATTR_GROUPS.flatMap((g) => g.attrs.map((x) => ({ ...x, group: g.id })));
export const STAFF_ATTR_BY_KEY = Object.fromEntries(STAFF_ATTRS.map((x) => [x.key, x]));
export const STAFF_PERSONALITY = [
  a('adaptability', 'Adaptability'), a('ambition', 'Ambition'), a('controversy', 'Controversy'), a('loyalty', 'Loyalty'),
  a('pressure', 'Pressure'), a('professionalism', 'Professionalism'), a('sportsmanship', 'Sportsmanship'), a('temperament', 'Temperament'),
];
export const STAFF_PERS_BY_KEY = Object.fromEntries(STAFF_PERSONALITY.map((x) => [x.key, x]));
/** Personality colours follow the players' conventions (e.g. a high Controversy is not "good"). */
export const personalityDirection = (key) => attributeDirection(key);

/** Tactical preferences (preferences, not quality): shown on a neutral scale. */
export const TACTICAL_PREFS = [
  a('attacking', 'Attacking'), a('directness', 'Directness'), a('trigger_press', 'Trigger Press'), a('tempo', 'Tempo'), a('width', 'Width'),
  a('flexibility', 'Flexibility'), a('hardness_of_training', 'Hardness of Training'), a('squad_rotation', 'Squad Rotation'),
  a('patience', 'Patience'), a('mind_games', 'Mind Games'),
];
/** Other named preferences in the extract (club and business matters). */
export const OTHER_PREFS = [a('business', 'Business'), a('interference', 'Interference'), a('resources', 'Resources'), a('buying_players', 'Buying Players')];


/** FM training categories (coach_assignments) and the coaching attributes they relate to. */
export const TRAINING_CATEGORIES = [
  { id: 'GOALKEEPING', label: 'Goalkeeping', attrs: ['goalkeeping'] },
  { id: 'DEFENDING_TACTICAL', label: 'Defending – Tactical', attrs: ['defending', 'tactical'] },
  { id: 'DEFENDING_TECHNICAL', label: 'Defending – Technical', attrs: ['defending', 'technical'] },
  { id: 'POSSESSION_TACTICAL', label: 'Possession – Tactical', attrs: ['possession', 'tactical'] },
  { id: 'POSSESSION_TECHNICAL', label: 'Possession – Technical', attrs: ['possession', 'technical'] },
  { id: 'ATTACKING_TACTICAL', label: 'Attacking – Tactical', attrs: ['attacking', 'tactical'] },
  { id: 'ATTACKING_TECHNICAL', label: 'Attacking – Technical', attrs: ['attacking', 'technical'] },
  { id: 'FITNESS', label: 'Fitness', attrs: ['fitness'] },
  { id: 'SET_PIECES', label: 'Set Pieces', attrs: ['set_pieces'] },
];
export const categoryInfo = (label) => TRAINING_CATEGORIES.find((c) => c.id === label)
  || { id: String(label), label: titleCase(label || 'Unknown category'), attrs: [] };

// ---- Snapshot access -------------------------------------------------------------------------

/** True when the snapshot carries staff data at all (an empty list counts as data). */
export const hasStaffData = (raw) => Array.isArray(raw?.staff);

export function staffIdOf(s) {
  if (Number.isInteger(s?.unique_id)) return String(s.unique_id);
  if (Number.isInteger(s?.uid)) return `u${s.uid}`;
  return null;
}
export const staffKey = (careerId, id) => (careerId && id ? `${careerId}:staff:${id}` : null);

const txt = (v) => (typeof v === 'string' && v.trim() ? v.trim() : null);
const isoOrNull = (v) => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null);
const numOrNull = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);

export function staffNameOf(s) {
  const first = txt(s.first_name), last = txt(s.last_name), common = txt(s.common_name);
  const full = [first, last].filter(Boolean).join(' ');
  return { main: common || full || txt(s.name) || '—', full: common && full && common !== full ? full : null, common, first, last };
}

/**
 * Staff of a snapshot, once each by staff ID (the first record wins; the
 * number dropped is reported). { available, rows, duplicates, meta }.
 */
export function staffOf(raw, careerId) {
  if (!hasStaffData(raw)) return { available: false, rows: [], duplicates: 0, meta: null, gameDate: raw?.game_date || null };
  const meta = raw.staff_metadata && typeof raw.staff_metadata === 'object' ? raw.staff_metadata : null;
  const seen = new Set();
  const rows = [];
  let duplicates = 0;
  for (const s of raw.staff) {
    if (!s || typeof s !== 'object') continue;
    const id = staffIdOf(s);
    if (!id) continue;
    if (seen.has(id)) { duplicates++; continue; }
    seen.add(id);
    rows.push(buildStaffRow(s, { careerId, meta, gameDate: raw.game_date }));
  }
  return { available: true, rows, duplicates, meta, gameDate: raw.game_date };
}

/** One table row (also used by the profile and My Club). */
export function buildStaffRow(s, { careerId, meta, gameDate }) {
  const id = staffIdOf(s);
  const name = staffNameOf(s);
  const job = jobInfo(s.job);
  const second = s.secondary_job ? jobInfo(s.secondary_job) : null;
  const team = teamKeyOf(s.team_slot, s.team_id, meta);
  const ca = intOrNull(s.ability?.current), paRaw = intOrNull(s.ability?.potential);
  const pa = paRaw !== null && paRaw > 0 ? paRaw : null;
  const weekly = s.has_contract === false ? null : numOrNull(s.wage);
  const attrs = {}, pers = {};
  for (const x of STAFF_ATTRS) attrs[x.key] = intOrNull(s.attributes?.[x.key]);
  for (const x of STAFF_PERSONALITY) pers[x.key] = intOrNull(s.personality?.[x.key]);
  const end = s.has_contract === false ? null : isoOrNull(s.contract_end);
  const start = s.has_contract === false ? null : isoOrNull(s.contract_start);
  return {
    s, sid: id, pid: id, key: staffKey(careerId, id), uid: s.uid,
    name, sortName: name.common || [name.last, name.first].filter(Boolean).join(' ') || name.main,
    search: normalizeSearch([name.main, name.full, s.full_name, s.legal_name, s.name].filter(Boolean).join(' ')),
    job, jobTitle: jobTitleIn(job, team), second, dept: job.dept, team,
    teamId: Number.isInteger(s.team_id) ? s.team_id : null,
    age: intOrNull(s.age), birthDate: isoOrNull(s.birth_date), nationId: intOrNull(s.nation_id),
    ca, pa, rem: ca !== null && pa !== null ? pa - ca : null,
    hasContract: s.has_contract === true ? true : s.has_contract === false ? false : null,
    weekly, monthly: monthlyFromWeekly(weekly), annual: weekly === null ? null : weekly * 52,
    start, end, gameDate,
    attrs, pers,
    human: s.is_human_manager === true,
    coaching: Array.isArray(s.coach_assignments) ? s.coach_assignments : null,
    knowledge: Array.isArray(s.scouting_knowledge) ? s.scouting_knowledge : null,
  };
}

/** Contract status relative to the snapshot date. */
export function contractStatus(r, gameDate = r.gameDate) {
  if (r.hasContract === false) return 'none';
  if (!r.end) return 'unknown';
  if (gameDate && r.end < gameDate) return 'expired';
  if (gameDate && r.end <= addMonths(gameDate, 6)) return 'expiring';
  return 'active';
}
export const CONTRACT_STATUS = [
  { id: 'active', label: 'Active' },
  { id: 'expiring', label: 'Expiring within 6 months' },
  { id: 'expired', label: 'Expired' },
  { id: 'none', label: 'No contract recorded' },
  { id: 'unknown', label: 'Expiry unknown' },
];

// ---- Coaching assignments in scope -----------------------------------------------------------
// Which assignment records SquadLab uses: for now only the First Team's
// (coach_assignments[].team_slot 0), whatever team the person is contracted
// to. Everything coaching — profile, My Club, ratings, counts, lead coaches,
// exports — goes through activeAssignments(), so adding teams later means
// changing COACHING_TEAM_SLOTS only. The imported data is left untouched.
// An assignment is active when its categories list is not empty; a category
// is identified by its label (its raw value is the category code, e.g. 1 =
// Goalkeeping, not a status).

export const COACHING_TEAM_SLOTS = new Set([0]);
export const inCoachingScope = (x) => COACHING_TEAM_SLOTS.has(x?.team_slot);
/** Scope key of an assignment record (one per team slot). */
export const assignmentScopeKey = (slot) => `slot${slot}`;

/** Active assignments in scope: [{ key, slot, teamId, categories: [label] }] (categories de-duplicated, non-empty). */
export function activeAssignments(r) {
  return (r.coaching || []).filter(inCoachingScope).map((x) => ({
    key: assignmentScopeKey(x.team_slot), slot: x.team_slot, teamId: x.team_id ?? null,
    categories: [...new Set((x.categories || []).map((c) => c?.label).filter(Boolean))],
  })).filter((x) => x.categories.length);
}

/** Coaching assignments in scope with at least one category: [{ team, teamId, categories:[label] }]. */
export function assignmentsOf(r, meta) {
  return activeAssignments(r).map((x) => ({ team: teamKeyOf(x.slot, x.teamId, meta), teamId: x.teamId, categories: x.categories }));
}

/** Scouting knowledge, strongest first: [{ nationId, dbId, value }] (raw 0–100 as recorded). */
export function knowledgeOf(r) {
  return (r.knowledge || [])
    .filter((k) => k && Number.isFinite(k.raw_knowledge))
    .map((k) => ({ nationId: intOrNull(k.nation_id), dbId: intOrNull(k.nation_database_id), value: k.raw_knowledge }))
    .sort((x, y) => y.value - x.value);
}

// ---- Filters ---------------------------------------------------------------------------------

export const STAFF_RANGES = {
  age: { label: 'Age', min: 14, max: 99 },
  ca: { label: 'CA', min: 1, max: 200 },
  pa: { label: 'PA', min: 1, max: 200 },
  rem: { label: 'Remaining potential', min: -200, max: 200 },
};
export const STAFF_EXPIRY = [3, 6, 12, 24];

export const emptyStaffFilters = () => ({
  teams: [], depts: [], jobs: [], secondJobs: [], nations: [], statuses: [],
  age: [null, null], ca: [null, null], pa: [null, null], rem: [null, null], salary: [null, null], expiry: null,
  attrs: [], // { key, kind: 'attr'|'pers', min, max }
});

const pair = (v, lo, hi) => {
  const f = (x) => (Number.isFinite(x) && x >= lo && x <= hi ? x : null);
  return Array.isArray(v) ? [f(v[0]), f(v[1])] : [null, null];
};
const strs = (v) => (Array.isArray(v) ? [...new Set(v.filter((x) => typeof x === 'string' && x))] : []);
export function sanitizeStaffFilters(raw) {
  const r = raw && typeof raw === 'object' ? raw : {};
  const out = emptyStaffFilters();
  for (const k of ['teams', 'depts', 'jobs', 'secondJobs', 'nations', 'statuses']) out[k] = strs(r[k]);
  for (const k of Object.keys(STAFF_RANGES)) out[k] = pair(r[k], STAFF_RANGES[k].min, STAFF_RANGES[k].max);
  out.salary = pair(r.salary, 0, 1e12);
  out.expiry = STAFF_EXPIRY.includes(r.expiry) ? r.expiry : null;
  out.attrs = Array.isArray(r.attrs) ? r.attrs.filter((c) => c && (c.kind === 'attr' ? STAFF_ATTR_BY_KEY[c.key] : c.kind === 'pers' ? STAFF_PERS_BY_KEY[c.key] : null))
    .map((c) => ({ key: c.key, kind: c.kind, min: Number.isInteger(c.min) && c.min >= 1 && c.min <= 20 ? c.min : null, max: Number.isInteger(c.max) && c.max >= 1 && c.max <= 20 ? c.max : null }))
    .filter((c) => c.min !== null || c.max !== null) : [];
  return out;
}

export function staffFilterCount(f) {
  return ['teams', 'depts', 'jobs', 'secondJobs', 'nations', 'statuses'].filter((k) => f[k].length).length
    + ['age', 'ca', 'pa', 'rem', 'salary'].filter((k) => f[k][0] !== null || f[k][1] !== null).length
    + (f.expiry ? 1 : 0) + f.attrs.length;
}

const inRange = (v, [lo, hi]) => (lo === null && hi === null) || (v !== null && (lo === null || v >= lo) && (hi === null || v <= hi));

/** Every filter must match; options inside one filter match any of them. Unknown values never match a limit. */
export function matchesStaffFilters(r, f, { nationName = () => null } = {}) {
  if (f.teams.length && !f.teams.includes(r.team)) return false;
  if (f.depts.length && !f.depts.includes(r.dept)) return false;
  if (f.jobs.length && !f.jobs.includes(r.job.id)) return false;
  if (f.secondJobs.length && !(r.second && f.secondJobs.includes(r.second.id))) return false;
  if (f.nations.length && !f.nations.includes(nationName(r.nationId) || '')) return false;
  if (f.statuses.length && !f.statuses.includes(contractStatus(r))) return false;
  for (const k of ['age', 'ca', 'pa', 'rem']) if (!inRange(r[k], f[k])) return false;
  if (!inRange(r.monthly, f.salary)) return false;
  if (f.expiry && !(r.end && r.gameDate && r.end >= r.gameDate && r.end <= addMonths(r.gameDate, f.expiry))) return false;
  for (const c of f.attrs) {
    const v = c.kind === 'pers' ? r.pers[c.key] : r.attrs[c.key];
    if (!inRange(v, [c.min, c.max])) return false;
  }
  return true;
}

export function matchesStaffSearch(r, q) {
  const tokens = normalizeSearch(q).split(/\s+/).filter(Boolean);
  return tokens.every((t) => r.search.includes(t));
}

// ---- Sorting ---------------------------------------------------------------------------------

const collator = new Intl.Collator('en-GB', { sensitivity: 'base', numeric: true });
const nil = (v) => v === null || v === undefined || (typeof v === 'number' && !Number.isFinite(v));
/** Sort by one value; unavailable last in both directions; ties by name. */
export function sortStaff(rows, value, dir) {
  return rows.map((r) => ({ r, v: value(r) })).sort((x, y) => {
    const an = nil(x.v), bn = nil(y.v);
    if (an !== bn) return an ? 1 : -1;
    if (!an) {
      const c = typeof x.v === 'number' && typeof y.v === 'number' ? x.v - y.v : collator.compare(String(x.v), String(y.v));
      if (c) return dir === 'asc' ? c : -c;
    }
    return collator.compare(x.r.sortName, y.r.sortName);
  }).map((x) => x.r);
}

// ---- Overview (My Club) ----------------------------------------------------------------------

const mean = (vals) => { const v = vals.filter((x) => x !== null && Number.isFinite(x)); return v.length ? v.reduce((s, x) => s + x, 0) / v.length : null; };
const sum = (vals) => vals.filter((x) => x !== null && Number.isFinite(x)).reduce((s, x) => s + x, 0);

/** Summary cards for a set of staff. */
export function staffSummary(rows) {
  const byDept = Object.fromEntries(DEPARTMENTS.map((d) => [d.id, rows.filter((r) => r.dept === d.id).length]));
  const wages = rows.map((r) => r.monthly);
  const known = wages.filter((x) => x !== null).length;
  return {
    total: rows.length, byDept,
    avgAge: mean(rows.map((r) => r.age)), ageKnown: rows.filter((r) => r.age !== null).length,
    avgCa: mean(rows.map((r) => r.ca)), caKnown: rows.filter((r) => r.ca !== null).length,
    avgPa: mean(rows.map((r) => r.pa)), paKnown: rows.filter((r) => r.pa !== null).length,
    monthly: known ? sum(wages) : null, annual: known ? sum(rows.map((r) => r.annual)) : null, wageKnown: known,
  };
}

/** One row per job present: counts per team (First, Reserve, Youth, Other/Unassigned) and total. */
export function jobBreakdown(rows) {
  const jobs = new Map();
  for (const r of rows) {
    if (!jobs.has(r.job.id)) jobs.set(r.job.id, { job: r.job, rows: [], teams: { first: 0, reserve: 0, youth: 0, other: 0 } });
    const j = jobs.get(r.job.id);
    j.rows.push(r);
    j.teams[r.team === 'none' ? 'other' : r.team]++;
  }
  return [...jobs.values()].map((j) => ({ ...j, total: j.rows.length }))
    .sort((x, y) => DEPARTMENTS.findIndex((d) => d.id === x.job.dept) - DEPARTMENTS.findIndex((d) => d.id === y.job.dept) || jobRank(x.job.id) - jobRank(y.job.id) || x.job.title.localeCompare(y.job.title));
}

/** Per job: count, averages, highest / lowest CA, average and total monthly salary (known values only). */
export function jobQuality(rows) {
  return jobBreakdown(rows).map((j) => {
    const cas = j.rows.map((r) => r.ca).filter((x) => x !== null);
    const wages = j.rows.map((r) => r.monthly).filter((x) => x !== null);
    return {
      job: j.job, count: j.total, rows: j.rows,
      avgAge: mean(j.rows.map((r) => r.age)), avgCa: mean(cas), avgPa: mean(j.rows.map((r) => r.pa)),
      maxCa: cas.length ? Math.max(...cas) : null, minCa: cas.length ? Math.min(...cas) : null,
      avgSalary: mean(wages), totalSalary: wages.length ? sum(wages) : null, wageKnown: wages.length,
    };
  });
}

/** Key appointments that exist in the data, in a fixed order. */
const KEY_POSTS = [
  { job: 'MANAGER', team: 'first', title: 'First Team Manager' },
  { job: 'ASSISTANT_MANAGER', team: 'first', title: 'Assistant Manager' },
  { job: 'MANAGER', team: 'reserve', title: 'Reserve Team Manager' },
  { job: 'MANAGER', team: 'youth', title: 'Youth Team Manager' },
  { job: 'DIRECTOR_OF_FOOTBALL', title: 'Director of Football' },
  { job: 'TECHNICAL_DIRECTOR', title: 'Technical Director' },
  { job: 'HEAD_OF_YOUTH_DEVELOPMENT', title: 'Head of Youth Development' },
  { job: 'CHIEF_SCOUT', title: 'Chief Scout' },
  { job: 'HEAD_PHYSIO', title: 'Head Physio' },
  { job: 'CHIEF_DOCTOR', title: 'Chief Doctor' },
  { job: 'HEAD_OF_SPORTS_SCIENCE', title: 'Head of Sports Science' },
  { job: 'HEAD_PERFORMANCE_ANALYST', title: 'Head Performance Analyst' },
  { job: 'CHIEF_DATA_ANALYST', title: 'Chief Data Analyst' },
  { job: 'LOAN_MANAGER', title: 'Loan Manager' },
  { job: 'MANAGING_DIRECTOR', title: 'Managing Director' },
  { job: 'CHAIRPERSON', title: 'Chairperson' },
];
export function keyPersonnel(rows) {
  return KEY_POSTS.flatMap((k) => rows.filter((r) => r.job.id === k.job && (!k.team || r.team === k.team)).map((r) => ({ post: k.title, r })));
}

/** Wages by department and by team, top earners; shares of the known total. */
export function staffWages(rows, top = 5) {
  const known = rows.filter((r) => r.monthly !== null);
  const total = sum(known.map((r) => r.monthly));
  const group = (keyOf, list) => list.map((g) => {
    const rs = rows.filter((r) => keyOf(r) === g.id);
    const w = rs.filter((r) => r.monthly !== null);
    const m = sum(w.map((r) => r.monthly));
    return { ...g, count: rs.length, known: w.length, monthly: w.length ? m : null, share: total > 0 && w.length ? m / total : null };
  }).filter((g) => g.count);
  return {
    monthly: known.length ? total : null, annual: known.length ? sum(known.map((r) => r.annual)) : null,
    known: known.length, count: rows.length,
    byDept: group((r) => r.dept, DEPARTMENTS),
    byTeam: group((r) => (r.team === 'none' ? 'other' : r.team), STAFF_TEAMS.filter((t) => t.id !== 'none')),
    top: [...known].sort((x, y) => y.monthly - x.monthly || x.sortName.localeCompare(y.sortName)).slice(0, top),
  };
}

/** Contracts ending within 3, 6 and 12 months of the snapshot (known dates only, not already expired). */
export function staffExpiries(rows, gameDate, windows = [3, 6, 12]) {
  const dated = rows.filter((r) => r.end && r.end >= gameDate);
  return {
    windows: windows.map((m) => {
      const limit = addMonths(gameDate, m);
      return { months: m, limit, rows: dated.filter((r) => r.end <= limit).sort((x, y) => x.end.localeCompare(y.end) || x.sortName.localeCompare(y.sortName)) };
    }),
    expired: rows.filter((r) => r.end && r.end < gameDate),
    unknown: rows.filter((r) => !r.end),
  };
}

/**
 * Coaching coverage per team in scope (First Team only for now): every
 * training category and its assigned coaches, from active assignments only.
 * Assignments the extractor couldn't tie to a person
 * (staff_metadata.unmatched_coach_assignments) are left out: they can't be
 * confirmed as genuine.
 */
export function coachingCoverage(rows, meta) {
  const coverage = Array.isArray(meta?.training_coverage) ? meta.training_coverage : [];
  const teams = new Map();
  const teamOf = (slot, id) => {
    const key = `${id ?? 'x'}|${slot ?? 'x'}`;
    if (!teams.has(key)) {
      const cov = coverage.find((c) => c.team_id === id && c.team_slot === slot);
      teams.set(key, { teamId: id ?? null, slot: slot ?? null, team: teamKeyOf(slot, id, meta), available: cov ? cov.available === true : null, cats: new Map() });
    }
    return teams.get(key);
  };
  for (const c of coverage.filter(inCoachingScope)) teamOf(c.team_slot, c.team_id);
  const catOf = (t, label) => {
    if (!t.cats.has(label)) t.cats.set(label, { cat: categoryInfo(label), coaches: [], unidentified: [] });
    return t.cats.get(label);
  };
  for (const r of rows) for (const x of activeAssignments(r)) {
    const t = teamOf(x.slot, x.teamId);
    for (const c of x.categories) catOf(t, c).coaches.push(r);
  }
  return [...teams.values()].map((t) => {
    const labels = [...TRAINING_CATEGORIES.map((c) => c.id), ...[...t.cats.keys()].filter((k) => !TRAINING_CATEGORIES.some((c) => c.id === k))];
    return {
      ...t,
      categories: labels.map((l) => {
        const c = t.cats.get(l) || { cat: categoryInfo(l), coaches: [], unidentified: [] };
        return { ...c, empty: t.available === true && !c.coaches.length && !c.unidentified.length };
      }),
    };
  }).sort((x, y) => (x.slot ?? 99) - (y.slot ?? 99));
}

/**
 * Scouting knowledge by country, from individual records: for each country
 * with a positive value, the highest individual value, who holds it and how
 * many staff know it. Values are never added together.
 */
export function knowledgeByCountry(rows) {
  const by = new Map();
  for (const r of rows) for (const k of knowledgeOf(r)) {
    if (!(k.value > 0)) continue;
    const id = k.nationId ?? `db${k.dbId}`;
    if (!by.has(id)) by.set(id, { nationId: k.nationId, dbId: k.dbId, best: k.value, holders: [r], count: 0 });
    const c = by.get(id);
    c.count++;
    if (k.value > c.best) { c.best = k.value; c.holders = [r]; } else if (k.value === c.best && !c.holders.includes(r)) c.holders.push(r);
  }
  return [...by.values()];
}

/** Jobs whose country knowledge counts as scouting (coaches' knowledge doesn't). */
export const SCOUT_JOBS = new Set(['SCOUT', 'CHIEF_SCOUT']);

/**
 * Scouting knowledge per country: the knowledge of every Scout and Chief Scout
 * added up, capped at 100. → [{ nationId, dbId, value (0–100], sum, scouts }]
 */
export function scoutingKnowledge(rows) {
  const by = new Map();
  for (const r of rows) {
    if (!SCOUT_JOBS.has(r.job?.id)) continue;
    for (const k of knowledgeOf(r)) {
      if (!(k.value > 0)) continue;
      const id = k.nationId ?? `db${k.dbId}`;
      if (!by.has(id)) by.set(id, { nationId: k.nationId, dbId: k.dbId, sum: 0, scouts: 0 });
      const c = by.get(id);
      c.sum += k.value;
      c.scouts += 1;
    }
  }
  return [...by.values()].map((c) => ({ ...c, value: Math.min(100, c.sum) }));
}

// ---- History (stored with each snapshot's metrics) -------------------------------------------

/**
 * Compact staff records for one snapshot, for history and development: null
 * when the snapshot has no staff data (it is then skipped, never a zero).
 */
export function buildStaffMetrics(record) {
  const st = staffOf(record.data, record.careerId);
  if (!st.available) return null;
  return st.rows.map((r) => ({
    sid: r.sid, key: r.key, name: r.name.main,
    job: r.job.id, jobTitle: r.jobTitle, second: r.second?.id ?? null, team: r.team, dept: r.dept,
    age: r.age, ca: r.ca, pa: r.pa, weekly: r.weekly, monthly: r.monthly, end: r.end,
    attrs: r.attrs, pers: r.pers,
  }));
}

/**
 * One staff member's history: every snapshot WITH staff data, in date order,
 * with present=false where he wasn't listed. Snapshots without staff data are
 * left out entirely (unknown, not "left the club").
 */
export function staffHistory(metricsList, careerId, sid) {
  return metricsList
    .filter((m) => m.careerId === careerId && Array.isArray(m.staff))
    .sort((x, y) => x.gameDate.localeCompare(y.gameDate))
    .map((m) => {
      const r = m.staff.find((x) => x.sid === sid);
      return r ? { gameDate: m.gameDate, present: true, ...r } : { gameDate: m.gameDate, present: false };
    });
}

// ---- Coaching ratings (see coachRatings.js) --------------------------------------------------

/** Staff who coach: a coaching job, or an active assignment in scope. */
export const isCoach = (r) => COACHING_JOBS.has(r.job?.id) || activeAssignments(r).length > 0;

/** A staff row rated: { r, attrs, source, rated } — manual values fill gaps in the imported attributes. */
export function rateCoach(r, manual) {
  const { attrs, source } = mergeCoachAttrs(r.attrs, manual);
  const assignments = activeAssignments(r).map((x) => ({ team: x.key, categories: x.categories }));
  return { r, attrs, source, rated: calculateAllCoachRatings({ attrs, human: r.human, jobId: r.job?.id, assignments }) };
}
