// Coaching ratings: an estimate of FM27's coaching stars from staff attributes.
//
// These formulas were worked out by comparing attributes with the in-game
// coaching screen; they are not confirmed by Sports Interactive. Everything
// here is derived and deterministic — imported attributes are never changed.
//
// Score (0–100) = coaching component (up to 60) + mental component (up to 40).
//   mental = floor(40 × (determination + authority + motivating) / 60)
// A coach on several categories for one team loses part of each score:
//   effective = raw − floor(floor(raw / 2) × (100 − time%) / 100)
// with time% from timeShare() (equal split for now — see there).
//
// An attribute is usable when it is a whole number from 1 to 20. A missing one
// is never taken as zero: only the categories that need it become N/A.

const A = (key, weight) => ({ key, weight });

/** The nine categories, in display order, with their coaching formulas. */
export const COACH_CATEGORIES = [
  { id: 'ATTACKING_TACTICAL', label: 'Attacking – Tactical', formula: [A('attacking', 2), A('tactical', 1)] },
  { id: 'ATTACKING_TECHNICAL', label: 'Attacking – Technical', formula: [A('attacking', 2), A('technical', 1)] },
  { id: 'DEFENDING_TACTICAL', label: 'Defending – Tactical', formula: [A('defending', 2), A('tactical', 1)] },
  { id: 'DEFENDING_TECHNICAL', label: 'Defending – Technical', formula: [A('defending', 2), A('technical', 1)] },
  { id: 'POSSESSION_TACTICAL', label: 'Possession – Tactical', formula: [A('possession', 1), A('tactical', 2)] },
  { id: 'POSSESSION_TECHNICAL', label: 'Possession – Technical', formula: [A('possession', 1), A('technical', 2)] },
  { id: 'GOALKEEPING', label: 'Goalkeeping', formula: [A('goalkeeping', 3)] },
  { id: 'FITNESS', label: 'Fitness', formula: [A('fitness', 3)] },
  { id: 'SET_PIECES', label: 'Set Pieces', formula: [A('set_pieces', 2), A('tactical_knowledge', 1)] },
];
export const COACH_CATEGORY_BY_ID = Object.fromEntries(COACH_CATEGORIES.map((c) => [c.id, c]));
export const MENTAL_ATTRS = ['determination', 'authority', 'motivating'];
/** Every attribute any calculation uses. */
export const COACH_ATTRS = ['attacking', 'defending', 'possession', 'technical', 'tactical', 'tactical_knowledge', 'fitness', 'goalkeeping', 'set_pieces', ...MENTAL_ATTRS];

/** Categories a job may be assigned to; jobs not listed may take all nine. Specialists keep to their speciality. */
export const JOB_CATEGORIES = {
  GOALKEEPING_COACH: ['GOALKEEPING'],
  FITNESS_COACH: ['FITNESS'],
  SET_PIECE_COACH: ['SET_PIECES'],
};
/** Jobs that coach at all. */
export const COACHING_JOBS = new Set(['MANAGER', 'ASSISTANT_MANAGER', 'COACH', 'FITNESS_COACH', 'GOALKEEPING_COACH', 'SET_PIECE_COACH', 'HEAD_OF_YOUTH_DEVELOPMENT', 'YOUTH_COACH']);

const valid = (v) => Number.isInteger(v) && v >= 1 && v <= 20;

/** The formula of a category for this coach: the human manager's Set Pieces uses Tactical instead of Tactical Knowledge. */
export function categoryFormula(catId, { human = false } = {}) {
  const cat = COACH_CATEGORY_BY_ID[catId];
  if (!cat) return null;
  if (human && catId === 'SET_PIECES') return [A('set_pieces', 2), A('tactical', 1)];
  return cat.formula;
}

/** Attributes a category needs (formula + mental). */
export const attrsNeeded = (catId, opts) => [...(categoryFormula(catId, opts) || []).map((x) => x.key), ...MENTAL_ATTRS];

/** Attributes of `attrs` a category needs but doesn't have. */
export const missingFor = (catId, attrs, opts) => [...new Set(attrsNeeded(catId, opts))].filter((k) => !valid(attrs?.[k]));

/** Mental component, 0–40, or null when an attribute is missing. */
export function calculateMentalScore(attrs) {
  if (!MENTAL_ATTRS.every((k) => valid(attrs?.[k]))) return null;
  return Math.floor((40 * (attrs.determination + attrs.authority + attrs.motivating)) / 60);
}

/** Coaching component, 0–60, or null when an attribute is missing. */
export function calculateCoachingComponent(catId, attrs, opts) {
  const f = categoryFormula(catId, opts);
  if (!f || !f.every((x) => valid(attrs?.[x.key]))) return null;
  return f.reduce((s, x) => s + x.weight * attrs[x.key], 0);
}

/** Raw (potential) score, 0–100: the coach on this category only. Null when data is missing. */
export function calculateRawCoachScore(catId, attrs, opts) {
  const c = calculateCoachingComponent(catId, attrs, opts), m = calculateMentalScore(attrs);
  return c === null || m === null ? null : c + m;
}

/**
 * Share of a coach's time given to each of his categories for one team, in %.
 * Modelling assumption for now: time is split equally, 100 / number of categories.
 * Kept on its own so a better model can replace it. Null with no assignments.
 */
export function timeShare(categoryCount) {
  return Number.isInteger(categoryCount) && categoryCount > 0 ? 100 / categoryCount : null;
}
export const calculateTimePercentage = timeShare;

/**
 * Effective score for a coach with n First Team duties, in exact integer
 * arithmetic: raw − floor(floor(raw / 2) × (n − 1) / n) — the equal-time
 * model (time% = 100 / n). Null for no duties or no score.
 */
export function effectiveForCount(raw, n) {
  if (!Number.isFinite(raw) || !Number.isInteger(n) || n < 1) return null;
  return raw - Math.floor((Math.floor(raw / 2) * (n - 1)) / n);
}

/** Effective score from a raw score and a time share (%). Integers throughout, time% unrounded. */
export function calculateEffectiveCoachScore(raw, timePct) {
  if (!Number.isFinite(raw) || !Number.isFinite(timePct)) return null;
  return raw - Math.floor((Math.floor(raw / 2) * (100 - timePct)) / 100);
}

/** Stars from a score: 90+ 5, 80+ 4.5, … 10+ 1, 1–9 0.5, 0 0 (by bands, never rounded). */
export function convertCoachScoreToStars(score) {
  if (!Number.isFinite(score)) return null;
  if (score <= 0) return 0;
  if (score < 10) return 0.5;
  return Math.min(5, Math.floor(score / 10) / 2 + 0.5);
}

/** Colour band of a star rating: 'r5' purple, 'r45' bright green, 'r4' green, 'r35' yellow, 'r3' orange, 'rlow' red. */
export function ratingBand(stars) {
  if (!Number.isFinite(stars)) return 'none';
  if (stars >= 5) return 'r5';
  if (stars >= 4.5) return 'r45';
  if (stars >= 4) return 'r4';
  if (stars >= 3.5) return 'r35';
  if (stars >= 3) return 'r3';
  return 'rlow';
}

/** Categories this job may coach (a Set). An actual assignment in the save is always kept. */
export function eligibleCategories(jobId) {
  return new Set(JOB_CATEGORIES[jobId] || COACH_CATEGORIES.map((c) => c.id));
}

/**
 * Everything about one coach.
 * coach: { attrs, human, jobId, assignments: [{ team, categories: [catId] }] } (one entry per team)
 * → { potential: { [cat]: { score, stars, missing } }, teams: { [team]: { count, time, ratings: { [cat]: { raw, score, stars, penalty } } } },
 *     eligible: Set, assigned: Set, best: [catId] }
 */
export function calculateAllCoachRatings(coach) {
  const opts = { human: !!coach.human };
  const potential = {};
  for (const c of COACH_CATEGORIES) {
    const score = calculateRawCoachScore(c.id, coach.attrs, opts);
    potential[c.id] = { score, stars: convertCoachScoreToStars(score), missing: missingFor(c.id, coach.attrs, opts) };
  }
  const teams = {};
  const assigned = new Set();
  for (const a of coach.assignments || []) {
    const cats = [...new Set((a.categories || []).filter((c) => COACH_CATEGORY_BY_ID[c]))];
    if (!cats.length) continue;
    const time = timeShare(cats.length);
    const ratings = {};
    for (const c of cats) {
      assigned.add(c);
      const raw = potential[c].score;
      const score = raw === null ? null : effectiveForCount(raw, cats.length);
      ratings[c] = { raw, score, stars: convertCoachScoreToStars(score), penalty: score === null ? null : raw - score };
    }
    teams[a.team] = { count: cats.length, time, ratings };
  }
  const eligible = eligibleCategories(coach.jobId);
  for (const c of assigned) eligible.add(c);
  const top = Math.max(...[...eligible].map((c) => potential[c].score ?? -1));
  const best = top >= 0 ? [...eligible].filter((c) => potential[c].score === top) : [];
  return { potential, teams, eligible, assigned, best };
}

/**
 * Lead coach per category for one team: the assigned coach with the highest
 * effective score (never an average or a sum).
 * coaches: [{ id, rated: calculateAllCoachRatings(...), ...anything }]
 * → [{ cat, lead, score, stars, count, incomplete, assigned: [{ coach, score, stars, raw }] best first }]
 * `count` includes `extra[cat]` (assignments the save couldn't match to a person).
 */
export function calculateLeadCoachRatings(coaches, team, extra = {}) {
  return COACH_CATEGORIES.map((c) => {
    const assigned = coaches
      .map((coach) => ({ coach, r: coach.rated.teams[team]?.ratings[c.id] }))
      .filter((x) => x.r)
      .map((x) => ({ coach: x.coach, score: x.r.score, stars: x.r.stars, raw: x.r.raw }))
      .sort((x, y) => (y.score ?? -1) - (x.score ?? -1));
    const scored = assigned.filter((x) => x.score !== null);
    const lead = scored[0] || null;
    return {
      cat: c.id, lead: lead?.coach || null, score: lead?.score ?? null, stars: lead?.stars ?? null,
      count: assigned.length + (extra[c.id] || 0), incomplete: scored.length < assigned.length, assigned,
    };
  });
}

/** Step-by-step figures for one category (for the profile breakdown). categoryCount: his categories for the team, or 0. */
export function ratingBreakdown(catId, attrs, opts, categoryCount = 0) {
  const f = categoryFormula(catId, opts) || [];
  const coaching = calculateCoachingComponent(catId, attrs, opts), mental = calculateMentalScore(attrs);
  const raw = coaching === null || mental === null ? null : coaching + mental;
  const time = timeShare(categoryCount);
  const effective = raw === null || time === null ? null : effectiveForCount(raw, categoryCount);
  return {
    parts: f.map((x) => ({ key: x.key, value: valid(attrs?.[x.key]) ? attrs[x.key] : null, weight: x.weight, points: valid(attrs?.[x.key]) ? attrs[x.key] * x.weight : null })),
    coaching, mental: MENTAL_ATTRS.map((k) => ({ key: k, value: valid(attrs?.[k]) ? attrs[k] : null })), mentalScore: mental,
    raw, stars: convertCoachScoreToStars(raw), count: categoryCount, time, effective,
    penalty: effective === null ? null : raw - effective, effectiveStars: convertCoachScoreToStars(effective),
  };
}

/**
 * Attributes for the calculations: imported values, with the user's manual
 * values filling gaps only. → { attrs, source: { [key]: 'import' | 'manual' | null } }
 */
export function mergeCoachAttrs(imported, manual) {
  const attrs = {}, source = {};
  for (const k of COACH_ATTRS) {
    if (valid(imported?.[k])) { attrs[k] = imported[k]; source[k] = 'import'; } else if (valid(manual?.[k])) { attrs[k] = manual[k]; source[k] = 'manual'; } else { attrs[k] = null; source[k] = null; }
  }
  return { attrs, source };
}

/** Clean manual attributes: { [staffId]: { [attr]: 1–20 } }. */
export function sanitizeCoachAttrs(raw) {
  const out = {};
  for (const [id, v] of Object.entries(raw && typeof raw === 'object' ? raw : {})) {
    if (!v || typeof v !== 'object') continue;
    const a = {};
    for (const k of COACH_ATTRS) if (valid(v[k])) a[k] = v[k];
    if (Object.keys(a).length) out[id] = a;
  }
  return out;
}
