// Staff profile (#/staff/<id>), styled like the player profile: header card
// (age and nationality flag), changes since a chosen snapshot, attributes
// (Coaching, Mental and Management, Recruitment, Medical), personality,
// contract, tactical and other preferences, scouting knowledge. Read-only.

import { h, icon, orDash } from '../dom.js';
import { knowledgeMap } from '../components/knowledgeMap.js';
import { ratingChip, ratingPrefs, setRatingPrefs, seg2, openCoachAttrsSheet } from '../components/coachRating.js';
import { COACH_CATEGORIES, ratingBreakdown } from '../../data/coachRatings.js';
import { getStaff, getStaffHistory, getCareer, getBaseModel, getPrefSync, setPref, getCoachAttrs } from '../../store.js';
import { formatGameDate } from '../../data/snapshot.js';
import { formatMoneyDisplay } from '../../data/money.js';
import { attrBand } from '../../data/attributes.js';
import { describeChange } from '../../data/changes.js';
import { loadNations, resolveNation, resolveNationByDb } from '../../data/nations.js';
import {
  DEPT_BY_ID, TEAM_BY_ID, STAFF_ATTR_GROUPS, STAFF_PERSONALITY, TACTICAL_PREFS, OTHER_PREFS, CONTRACT_STATUS, contractStatus,
  personalityDirection, knowledgeOf, assignmentsOf, SCOUT_JOBS, isCoach, rateCoach, categoryInfo, STAFF_ATTR_BY_KEY,
} from '../../data/staff.js';
import { buildStaffProfilePrompt } from '../../data/staffExport.js';
import { openTextExportSheet } from '../components/listExportSheet.js';
import { deptChip } from './staffColumns.js';
import { noStaffBox } from './staff.js';
import { backTarget } from '../../router.js';

const PREF = 'staffChanges';
const money = (v) => (v === null || v === undefined ? null : formatMoneyDisplay(v));
const na = () => h('span', { class: 'ct-na' }, 'Unavailable');

function readChangePrefs() {
  const p = getPrefSync(PREF, null) || {};
  return { show: p.show === true, baseline: typeof p.baseline === 'string' ? p.baseline : 'first' };
}

/** Resolve the comparison snapshot: 'first' | 'prev' | an ISO date — among snapshots where he is present. */
function baselineOf(history, currentDate, pref) {
  const earlier = history.filter((x) => x.present && x.gameDate < currentDate);
  if (!earlier.length) return null;
  if (pref === 'prev') return earlier[earlier.length - 1];
  if (pref === 'first') return earlier[0];
  return earlier.find((x) => x.gameDate === pref) || earlier[0];
}

const deltaEl = (c, what, cls = 'attr-delta') => h('span', { class: `${cls} d-${c.tone}`, 'aria-label': `${what}: ${c.label}`, title: c.label }, c.text);

function attrRow(label, key, v, base, direction, show) {
  return h('li', { class: 'attr', dataset: { attr: key } },
    h('span', { class: 'attr-mark', 'aria-hidden': 'true' }),
    h('span', { class: 'attr-name st-attr-name' }, label),
    show ? deltaEl(describeChange(v, base, direction), `${label} change`) : null,
    h('span', { class: `attr-val ${attrBand(v, direction) || 'none'}` }, orDash(v)));
}

export async function StaffProfileView({ sid, query }) {
  await loadNations();
  const careerId = getCareer()?.careerId || null;
  const st = getStaff();
  const backHref = backTarget(query, '#/staff');
  const here = `/staff/${encodeURIComponent(sid)}`;
  if (!st.available) return { title: 'Staff', back: backHref, body: h('div', { class: 'stack' }, noStaffBox(st.gameDate)) };
  const r = st.rows.find((x) => x.sid === sid);
  if (!r) {
    return { title: 'Staff', back: backHref, body: h('div', { class: 'empty' }, h('p', { class: 'empty-title' }, 'Not in the latest snapshot'),
      h('p', { class: 'empty-text' }, 'This staff member isn’t listed in the latest snapshot’s staff.')) };
  }
  const s = r.s;
  const history = await getStaffHistory(sid);
  const prefs = readChangePrefs();
  const body = h('div', { class: 'stack profile st-profile' });
  const nat = resolveNation(r.nationId, careerId);
  const nationOf = (k) => (resolveNation(k.nationId, careerId) || resolveNationByDb(k.dbId));

  function draw() {
    const base = prefs.show ? baselineOf(history, st.gameDate, prefs.baseline) : null;
    const show = !!base;
    const ch = (v, b, dir = 'positive') => (show ? deltaEl(describeChange(v, b, dir), 'change', 'badge-delta') : null);

    // Header
    const dot = () => h('span', { class: 'ph-dot', 'aria-hidden': 'true' }, '·');
    const join = (items) => items.filter(Boolean).flatMap((x, i) => (i ? [dot(), x] : [x]));
    const stat = (label, v, extra, cls) => h('span', { class: `ph-stat ${cls}` }, h('span', { class: 'ph-stat-k' }, label), h('span', { class: 'ph-stat-v' }, orDash(v)), extra);
    const head = h('div', { class: 'profile-head ph-card' },
      h('h2', { class: 'profile-name' }, r.name.main),
      r.name.full ? h('p', { class: 'profile-fullname' }, r.name.full) : null,
      h('p', { class: 'st-jobline' }, h('span', { class: 'st-jobtitle', id: 'st-job' }, r.jobTitle), r.second ? h('span', { class: 'st-second' }, ` · Secondary: ${r.second.title}`) : null),
      h('div', { class: 'ph-meta' }, ...join([deptChip(r.dept), h('span', { id: 'st-team' }, TEAM_BY_ID[r.team].label)])),
      h('div', { class: 'ph-meta' }, ...join([
        r.age !== null ? h('span', {}, `Age ${r.age}`) : null,
        nat ? h('span', { class: 'st-nat', id: 'st-nat', title: nat.name, 'aria-label': nat.name, role: 'img' }, nat.flag || nat.name) : null])),
      h('div', { class: 'ph-stats' },
        stat('CA', r.ca, ch(r.ca, base?.ca), 'ph-ca'),
        stat('PA', r.pa, ch(r.pa, base?.pa, 'neutral'), 'ph-pa')),
      show && (base.jobTitle !== r.jobTitle || base.team !== r.team) ? h('p', { class: 'st-was' }, `On ${formatGameDate(base.gameDate)}: ${base.jobTitle} · ${TEAM_BY_ID[base.team]?.label || base.team}`) : null);

    // Changes control
    const earlier = history.filter((x) => x.present && x.gameDate < st.gameDate);
    const toggle = h('button', { type: 'button', class: `chg-toggle${prefs.show ? ' on' : ''}`, id: 'st-chg', 'aria-pressed': String(prefs.show), disabled: !earlier.length,
      onclick: () => { prefs.show = !prefs.show; setPref(PREF, prefs); draw(); } }, h('span', { class: 'chg-switch', 'aria-hidden': 'true' }), 'Show changes');
    const bar = prefs.show && earlier.length ? h('div', { class: 'chg-bar' },
      h('label', { class: 'muted small', for: 'st-baseline' }, 'Since'),
      h('select', { id: 'st-baseline', class: 'select select-sm chg-select', onchange: (e) => { prefs.baseline = e.target.value; setPref(PREF, prefs); draw(); } },
        h('option', { value: 'first', selected: prefs.baseline === 'first' }, `First staff snapshot · ${formatGameDate(earlier[0].gameDate)}`),
        h('option', { value: 'prev', selected: prefs.baseline === 'prev' }, `Previous staff snapshot · ${formatGameDate(earlier[earlier.length - 1].gameDate)}`),
        earlier.map((x) => h('option', { value: x.gameDate, selected: prefs.baseline === x.gameDate }, formatGameDate(x.gameDate)))),
      h('span', { class: 'muted small chg-to' }, `→ ${formatGameDate(st.gameDate)}`)) : null;

    // Attributes and personality
    const attrs = h('section', { class: `psection${show ? ' show-changes' : ''}`, dataset: { section: 'attributes' } },
      h('div', { class: 'psection-head attr-head' }, h('h3', {}, 'Attributes'), toggle), bar,
      STAFF_ATTR_GROUPS.map((g) => h('details', { class: 'group', open: true, dataset: { group: g.id } }, h('summary', {}, h('span', {}, g.label)),
        h('ul', { class: 'attr-list' }, g.attrs.map((x) => attrRow(x.label, x.key, r.attrs[x.key], base?.attrs?.[x.key] ?? null, 'positive', show))))));
    const pers = h('section', { class: `psection${show ? ' show-changes' : ''}`, dataset: { section: 'personality' } }, h('h3', {}, 'Personality'),
      h('ul', { class: 'attr-list' }, STAFF_PERSONALITY.map((x) => attrRow(x.label, x.key, r.pers[x.key], base?.pers?.[x.key] ?? null, personalityDirection(x.key), show))));

    // Contract
    const dl = (pairs) => h('dl', { class: 'st-dl' }, pairs.flatMap(([k, v, id]) => [h('dt', {}, k), h('dd', { id: id || null }, v)]));
    const statusLabel = CONTRACT_STATUS.find((x) => x.id === contractStatus(r)).label;
    const contract = h('section', { class: 'psection', dataset: { section: 'contract' } }, h('h3', {}, 'Contract'), dl([
      ['Status', statusLabel, 'st-status'],
      ['Start', r.start ? formatGameDate(r.start) : na()],
      ['Expiry', r.end ? h('span', {}, formatGameDate(r.end), show && base.end !== r.end ? h('span', { class: 'st-was-inline' }, ` (was ${base.end ? formatGameDate(base.end) : 'unknown'})`) : null) : na(), 'st-end'],
      ['Monthly salary', r.monthly === null ? na() : h('span', {}, money(r.monthly), show && base.monthly !== null && base.monthly !== r.monthly ? h('span', { class: 'st-was-inline' }, ` (was ${money(base.monthly)})`) : null), 'st-monthly'],
      ['Annual salary', r.annual === null ? na() : money(r.annual), 'st-annual'],
    ]));

    // Tactical preferences (neutral scale)
    const pref = s.preferences && typeof s.preferences === 'object' ? s.preferences : {};
    const prefRows = (list) => list.filter((p) => Number.isInteger(pref[p.key])).map((p) => h('li', { class: 'st-bar-row neutral', dataset: { pref: p.key } },
      h('span', { class: 'st-bar-k' }, p.label),
      h('span', { class: 'st-bar-track', 'aria-hidden': 'true' }, h('span', { class: 'st-bar-dot', style: `left:${((pref[p.key] - 1) / 19) * 100}%` })),
      h('span', { class: 'st-bar-v' }, String(pref[p.key]))));
    const tacRows = prefRows(TACTICAL_PREFS), otherRows = prefRows(OTHER_PREFS);
    const prefsEl = h('section', { class: 'psection', dataset: { section: 'preferences' } }, h('h3', {}, 'Tactical preferences'),
      tacRows.length ? h('ul', { class: 'st-bars' }, tacRows) : h('p', { class: 'muted small' }, 'None recorded.'));
    const otherEl = otherRows.length ? h('section', { class: 'psection', dataset: { section: 'other-preferences' } }, h('h3', {}, 'Other preferences'),
      h('ul', { class: 'st-bars' }, otherRows)) : null;

    // Scouting knowledge: his own, on the same map as My Club → Staff.
    const knEntries = knowledgeOf(r).map((k) => ({ n: nationOf(k), value: k.value })).filter((k) => k.n).map((k) => ({ name: k.n.name, flag: k.n.flag, value: k.value }));
    const knEl = !SCOUT_JOBS.has(r.job?.id) ? null : h('section', { class: 'psection', dataset: { section: 'knowledge' } }, h('h3', {}, 'Scouting knowledge'),
      ...knowledgeMap({ entries: knEntries, open: getPrefSync('staffKnOpen', false) === true, id: 'st-kn', onToggle: (o) => setPref('staffKnOpen', o),
        empty: r.knowledge ? 'No knowledge recorded.' : 'Not recorded in this snapshot.' }));

    // Coaching assignments: his active First Team categories (see activeAssignments); none → no section.
    const as = assignmentsOf(r, st.meta);
    const coachEl = !as.length ? null : h('section', { class: 'psection', dataset: { section: 'coaching' } }, h('h3', {}, 'Coaching assignments'),
      h('div', { class: 'tchips st-assign' }, as.flatMap((x) => x.categories).map((c) => h('span', { class: 'chip st-cat', dataset: { cat: c } }, categoryInfo(c).label,
        h('span', { class: 'st-cat-attrs' }, categoryInfo(c).attrs.map((k) => ` ${STAFF_ATTR_BY_KEY[k].label.slice(0, 3)} ${orDash(r.attrs[k])}`).join(' ·'))))));

    const ratingsEl = isCoach(r) ? coachRatingsSection(r, st.meta, draw) : null;

    body.replaceChildren(...[head, attrs, pers, contract, prefsEl, otherEl, knEl, ratingsEl, coachEl].filter(Boolean));
  }
  draw();

  const exportBtn = h('button', { type: 'button', class: 'icon-btn header-action lx-btn', id: 'staff-profile-export', 'aria-label': 'Copy for ChatGPT', title: 'Copy for ChatGPT', 'aria-haspopup': 'dialog',
    onclick: () => openTextExportSheet({
      count: `${r.name.main} · ${r.jobTitle}`, countData: '1',
      build: (q) => buildStaffProfilePrompt({ club: getBaseModel()?.club?.name, gameDate: st.gameDate, r, meta: st.meta, nationName: nat?.name || null,
        nationOf: (k) => nationOf(k)?.name || `Unknown country (ID ${k.nationId ?? k.dbId ?? '?'})`, teamLabel: (t) => TEAM_BY_ID[t]?.label || 'Other team', history }, q),
      fileName: `SquadLab-Staff-${r.name.main.replace(/[^\w-]+/g, '_')}.txt`,
    }) }, icon('share', 'lx-icon'));
  return { title: r.name.main, back: backHref, body, headerActions: [exportBtn] };
}

// Coaching ratings (estimates): potential for every category he may coach, effective where he is assigned,
// his strongest highlighted; tapping a category shows how it is worked out.
let openCat = null;
function coachRatingsSection(r, meta, redraw) {
  const rp = ratingPrefs();
  const x = rateCoach(r, getCoachAttrs(r.sid));
  const label = (k) => STAFF_ATTR_BY_KEY[k].label;
  const manual = Object.values(x.source).includes('manual');
  const missing = Object.values(x.source).some((v) => v === null);
  const rows = COACH_CATEGORIES.filter((c) => x.rated.eligible.has(c.id)).map((c) => {
    const pot = x.rated.potential[c.id];
    const effs = Object.entries(x.rated.teams).filter(([, t]) => t.ratings[c.id]).map(([team, t]) => ({ team, count: t.count, ...t.ratings[c.id] }));
    const eff = effs.length ? effs.reduce((a, b) => ((b.score ?? -1) > (a.score ?? -1) ? b : a)) : null;
    const best = x.rated.best.includes(c.id);
    const open = openCat === `${r.sid}:${c.id}`;
    const detail = open ? breakdown(c.id) : null;
    return h('li', { class: `cr-row${eff ? ' on' : ''}${best ? ' best' : ''}`, dataset: { cat: c.id } },
      h('button', { type: 'button', class: 'cr-row-btn', 'aria-expanded': String(open), onclick: () => { openCat = open ? null : `${r.sid}:${c.id}`; redraw(); } },
        h('span', { class: 'cr-row-label' }, c.label, best ? h('span', { class: 'cr-best' }, 'Best') : null),
        eff ? h('span', { class: 'cr-pair' }, ratingChip({ score: eff.score, stars: eff.stars, unit: rp.unit }),
          pot.score !== null && eff.score !== null && eff.score < pot.score ? ratingChip({ score: pot.score, stars: pot.stars, unit: rp.unit, muted: true, label: 'Pot.', cls: 'cr-sub' }) : null)
          : h('span', { class: 'cr-pair' }, ratingChip({ score: pot.score, stars: pot.stars, unit: rp.unit, muted: true, label: 'Pot.' }))),
      detail);
  });
  function breakdown(catId) {
    const b0 = ratingBreakdown(catId, x.attrs, { human: r.human }, 0);
    const line = (k, v) => h('div', { class: 'cr-bd-line' }, h('span', {}, k), h('span', {}, v));
    const na = (v) => (v === null ? 'N/A' : String(v));
    const teams = Object.entries(x.rated.teams).filter(([, t]) => t.ratings[catId]);
    return h('div', { class: 'cr-bd' },
      ...b0.parts.map((p) => line(label(p.key), p.value === null ? 'N/A' : `${p.value} × ${p.weight} = ${p.points}`)),
      line('Coaching component', `${na(b0.coaching)}/60`),
      ...b0.mental.map((m) => line(label(m.key), na(m.value))),
      line('Mental component', `${na(b0.mentalScore)}/40`),
      h('div', { class: 'cr-bd-line cr-bd-total' }, h('span', {}, 'Potential score'), h('span', {}, `${na(b0.raw)}/100`)),
      line('Potential rating', b0.stars === null ? 'N/A' : `${b0.stars} stars`),
      ...teams.map(([, t]) => {
        const b = ratingBreakdown(catId, x.attrs, { human: r.human }, t.count);
        return h('div', { class: 'cr-bd-team' },
          line('Current assignments', String(b.count)),
          line('Estimated time allocation', `${Math.round(b.time * 10) / 10}%`),
          line('Assignment penalty', b.penalty === null ? 'N/A' : b.penalty ? `−${b.penalty}` : '0'),
          h('div', { class: 'cr-bd-line cr-bd-total' }, h('span', {}, 'Effective score'), h('span', {}, `${na(b.effective)}/100`)),
          line('Effective rating', b.effectiveStars === null ? 'N/A' : `${b.effectiveStars} stars`));
      }));
  }
  return h('section', { class: 'psection', dataset: { section: 'coach-ratings' } },
    h('div', { class: 'psection-head cr-head-row' }, h('h3', {}, 'Coaching ratings'), h('span', { class: 'cr-est' }, manual ? 'Estimate · manual attributes' : 'Estimate')),
    seg2('st-cr-unit', 'Show as', [['stars', 'Stars'], ['score', 'Score']], rp.unit, (v) => { setRatingPrefs({ unit: v }); redraw(); }),
    h('ul', { class: 'cr-list', id: 'st-cr' }, rows),
    r.human && (missing || manual) ? h('button', { type: 'button', class: 'chip-clear cr-edit', id: 'st-cr-edit',
      onclick: () => openCoachAttrsSheet({ sid: r.sid, name: r.name.main, imported: r.attrs }) }, manual ? 'Edit coaching attributes' : 'Enter coaching attributes') : null);
}

