// Staff profile (#/staff/<id>), styled like the player profile: header card
// (age and nationality flag), changes since a chosen snapshot, attributes
// (Coaching, Mental and Management, Recruitment, Medical), personality,
// contract, tactical and other preferences, scouting knowledge. Read-only.

import { h, icon, orDash } from '../dom.js';
import { knowledgeMap } from '../components/knowledgeMap.js';
import { getStaff, getStaffHistory, getCareer, getBaseModel, getPrefSync, setPref } from '../../store.js';
import { formatGameDate } from '../../data/snapshot.js';
import { formatMoneyDisplay } from '../../data/money.js';
import { attrBand } from '../../data/attributes.js';
import { describeChange } from '../../data/changes.js';
import { loadNations, resolveNation, resolveNationByDb } from '../../data/nations.js';
import {
  DEPT_BY_ID, TEAM_BY_ID, STAFF_ATTR_GROUPS, STAFF_PERSONALITY, TACTICAL_PREFS, OTHER_PREFS, CONTRACT_STATUS, contractStatus,
  personalityDirection, knowledgeOf, assignmentsOf, SCOUT_JOBS, categoryInfo, STAFF_ATTR_BY_KEY,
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

    // Coaching assignments: the training categories he covers, per team, with the attributes that matter for each.
    const as = assignmentsOf(r, st.meta);
    const coachEl = r.dept !== 'coaching' && !as.length ? null : h('section', { class: 'psection', dataset: { section: 'coaching' } }, h('h3', {}, 'Coaching assignments'),
      as.length ? as.map((x) => h('div', { class: 'st-assign', dataset: { team: x.team } }, h('p', { class: 'st-assign-team' }, TEAM_BY_ID[x.team]?.label || 'Other team'),
        h('div', { class: 'tchips' }, x.categories.map((c) => h('span', { class: 'chip st-cat', dataset: { cat: c } }, categoryInfo(c).label,
          h('span', { class: 'st-cat-attrs' }, categoryInfo(c).attrs.map((k) => ` ${STAFF_ATTR_BY_KEY[k].label.slice(0, 3)} ${orDash(r.attrs[k])}`).join(' ·')))))))
        : h('p', { class: 'muted small' }, r.coaching ? 'None.' : 'Not recorded in this snapshot.'));

    body.replaceChildren(...[head, attrs, pers, contract, prefsEl, otherEl, knEl, coachEl].filter(Boolean));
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
