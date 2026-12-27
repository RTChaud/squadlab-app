// Staff profile (#/staff/<id>), styled like the player profile: header card,
// changes since a chosen snapshot, attributes (Coaching, Mental and
// Management, Recruitment, Medical), personality, contract, preferred jobs,
// tactical preferences, scouting knowledge, coaching assignments and
// development over the snapshots that carry staff data. Read-only.

import { h, icon, orDash, DASH } from '../dom.js';
import { getStaff, getStaffHistory, getCareer, getBaseModel, getPrefSync, setPref } from '../../store.js';
import { formatGameDate } from '../../data/snapshot.js';
import { formatMoneyDisplay } from '../../data/money.js';
import { attrBand } from '../../data/attributes.js';
import { describeChange } from '../../data/changes.js';
import { loadNations, resolveNation, resolveNationByDb } from '../../data/nations.js';
import {
  DEPT_BY_ID, TEAM_BY_ID, STAFF_ATTR_GROUPS, STAFF_PERSONALITY, TACTICAL_PREFS, OTHER_PREFS, CONTRACT_STATUS, contractStatus,
  personalityDirection, jobRatingsOf, knowledgeOf, assignmentsOf, categoryInfo, STAFF_ATTR_BY_KEY,
} from '../../data/staff.js';
import { buildStaffProfilePrompt } from '../../data/staffExport.js';
import { openTextExportSheet } from '../components/listExportSheet.js';
import { DevChart } from '../components/devChart.js';
import { deptChip } from './staffColumns.js';
import { noStaffBox } from './staff.js';
import { backTarget } from '../../router.js';

const PREF = 'staffChanges';
const CA_SERIES = { key: 'ca', label: 'CA', color: '#f7861e', shape: 'circle' };
const PA_SERIES = { key: 'pa', label: 'PA', color: '#9085e9', shape: 'square' };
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
        r.birthDate ? h('span', {}, `Born ${formatGameDate(r.birthDate)}`) : null,
        nat ? h('span', { class: 'st-nat' }, nat.flag ? h('span', { class: 'flag', 'aria-hidden': 'true' }, nat.flag) : null, ` ${nat.name}`) : null])),
      h('div', { class: 'ph-stats' },
        stat('CA', r.ca, ch(r.ca, base?.ca), 'ph-ca'),
        stat('PA', r.pa, ch(r.pa, base?.pa, 'neutral'), 'ph-pa'),
        stat('Rem.', r.rem, null, 'ph-rem')),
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
    const noHistory = !earlier.length ? h('p', { class: 'muted small' }, history.filter((x) => x.present).length <= 1 ? 'Changes appear once a second snapshot with staff data is stored.' : '') : null;

    // Attributes and personality
    const attrs = h('section', { class: `psection${show ? ' show-changes' : ''}`, dataset: { section: 'attributes' } },
      h('div', { class: 'psection-head attr-head' }, h('h3', {}, 'Attributes'), toggle), bar, noHistory,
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

    // Preferred jobs
    const jr = jobRatingsOf(r);
    const jobs = h('section', { class: 'psection', dataset: { section: 'jobs' } },
      h('h3', {}, 'Preferred jobs'),
      h('p', { class: 'muted small' }, 'The game’s job-preference ratings (experimental). They are neither ability nor effectiveness scores.'),
      jr.length ? h('ul', { class: 'st-bars' }, jr.map((x) => h('li', { class: `st-bar-row${x.job.id === r.job.id ? ' current' : ''}`, dataset: { job: x.key } },
        h('span', { class: 'st-bar-k' }, x.job.title, x.job.id === r.job.id ? h('span', { class: 'st-tag' }, 'Current job') : null),
        h('span', { class: 'st-bar-track', 'aria-hidden': 'true' }, h('span', { class: 'st-bar-fill pref', style: `width:${(x.value / 20) * 100}%` })),
        h('span', { class: 'st-bar-v' }, String(x.value))))) : h('p', { class: 'muted small' }, 'None recorded.'));

    // Tactical preferences (neutral scale)
    const pref = s.preferences && typeof s.preferences === 'object' ? s.preferences : {};
    const prefRows = (list) => list.filter((p) => Number.isInteger(pref[p.key])).map((p) => h('li', { class: 'st-bar-row neutral', dataset: { pref: p.key } },
      h('span', { class: 'st-bar-k' }, p.label),
      h('span', { class: 'st-bar-track', 'aria-hidden': 'true' }, h('span', { class: 'st-bar-dot', style: `left:${((pref[p.key] - 1) / 19) * 100}%` })),
      h('span', { class: 'st-bar-v' }, String(pref[p.key]))));
    const tacRows = prefRows(TACTICAL_PREFS), otherRows = prefRows(OTHER_PREFS);
    const prefsEl = h('section', { class: 'psection', dataset: { section: 'preferences' } }, h('h3', {}, 'Tactical preferences'),
      h('p', { class: 'muted small' }, 'Preferences, not quality: a higher value is not better.'),
      tacRows.length ? h('ul', { class: 'st-bars' }, tacRows) : h('p', { class: 'muted small' }, 'None recorded.'),
      otherRows.length ? h('details', { class: 'group' }, h('summary', {}, h('span', {}, 'Other preferences')), h('ul', { class: 'st-bars' }, otherRows)) : null);

    // Scouting knowledge
    const kn = knowledgeOf(r);
    const knRows = kn.map((k) => {
      const n = nationOf(k);
      return h('li', { class: 'st-bar-row', dataset: { nation: String(k.nationId ?? '') } },
        h('span', { class: 'st-bar-k' }, n ? [n.flag ? h('span', { class: 'flag', 'aria-hidden': 'true' }, n.flag) : null, h('span', { class: 'clip' }, n.name)] : `Unknown country (ID ${k.nationId ?? k.dbId ?? '?'})`),
        h('span', { class: 'st-bar-track', 'aria-hidden': 'true' }, h('span', { class: 'st-bar-fill', style: `width:${Math.max(0, Math.min(100, k.value))}%` })),
        h('span', { class: 'st-bar-v' }, String(k.value)));
    });
    const MAX_KN = 8;
    const knList = h('ul', { class: 'st-bars' }, knRows.slice(0, MAX_KN));
    const knEl = h('section', { class: 'psection', dataset: { section: 'knowledge' } }, h('h3', {}, 'Scouting knowledge'),
      h('p', { class: 'muted small' }, 'Knowledge per country as recorded, 0–100 (experimental).'),
      knRows.length ? knList : h('p', { class: 'muted small' }, r.knowledge ? 'No knowledge recorded.' : 'Not recorded in this snapshot.'),
      knRows.length > MAX_KN ? h('button', { type: 'button', class: 'chip-clear', id: 'st-kn-all', onclick: (e) => { knList.replaceChildren(...knRows); e.target.remove(); } }, `Show all ${knRows.length}`) : null);

    // Coaching assignments
    const as = assignmentsOf(r, st.meta);
    const coachEl = h('section', { class: 'psection', dataset: { section: 'coaching' } }, h('h3', {}, 'Coaching assignments'),
      as.length ? as.map((x) => h('div', { class: 'st-assign', dataset: { team: x.team } }, h('p', { class: 'st-assign-team' }, TEAM_BY_ID[x.team]?.label || 'Other team'),
        h('div', { class: 'tchips' }, x.categories.map((c) => h('span', { class: 'chip st-cat' }, categoryInfo(c).label,
          h('span', { class: 'st-cat-attrs' }, categoryInfo(c).attrs.map((k) => ` ${STAFF_ATTR_BY_KEY[k].label.slice(0, 3)} ${orDash(r.attrs[k])}`).join(' ·')))))))
        : h('p', { class: 'muted small' }, r.coaching ? 'No training categories assigned.' : 'Not recorded in this snapshot.'));

    // Development
    const present = history.filter((x) => x.present);
    const devHost = h('div', { class: 'chart-area st-chart' });
    const devEl = h('section', { class: 'psection', dataset: { section: 'development' } }, h('h3', {}, 'Development'),
      present.length < 2 ? h('p', { class: 'muted small' }, 'History appears once a second snapshot with staff data is stored.') : devHost,
      present.length >= 2 ? h('div', { class: 'st-hist-wrap' }, h('table', { class: 'st-hist' },
        h('thead', {}, h('tr', {}, ['Date', 'Job', 'Team', 'CA', 'PA', 'Salary/m', 'Expiry'].map((t) => h('th', {}, t)))),
        h('tbody', {}, [...present].reverse().map((x) => h('tr', {}, h('td', {}, formatGameDate(x.gameDate)), h('td', {}, x.jobTitle), h('td', {}, TEAM_BY_ID[x.team]?.short || x.team),
          h('td', {}, orDash(x.ca)), h('td', {}, orDash(x.pa)), h('td', {}, money(x.monthly) || DASH), h('td', {}, x.end ? formatGameDate(x.end) : DASH)))))) : null);
    if (present.length >= 2) {
      requestAnimationFrame(() => {
        const points = history.slice(history.indexOf(present[0])).map((x) => ({ gameDate: x.gameDate, present: x.present, values: { ca: x.ca ?? null, pa: x.pa ?? null } }));
        const vals = present.flatMap((x) => [x.ca, x.pa]).filter(Number.isFinite);
        const lo = Math.max(0, Math.floor((Math.min(...vals) - 10) / 10) * 10), hi = Math.min(200, Math.ceil((Math.max(...vals) + 10) / 10) * 10);
        const ticks = []; for (let t = lo; t <= hi; t += hi - lo > 60 ? 20 : 10) ticks.push(t);
        const width = devHost.clientWidth || Math.min(document.documentElement.clientWidth - 32, 728);
        devHost.replaceChildren(DevChart({ points, panels: [{ key: 'ability', title: 'CA and PA', min: lo, max: hi, ticks, height: 180, series: [CA_SERIES, PA_SERIES] }], width }));
      });
    }

    body.replaceChildren(head, attrs, pers, contract, jobs, prefsEl, knEl, coachEl, devEl);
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
