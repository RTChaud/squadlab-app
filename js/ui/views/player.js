// Shared player profile — opened from any squad or shortlist.

import { h, icon, orDash, DASH } from '../dom.js';
import {
  getPlayerProfile, tagsForPlayer, playerKeyOf, squadSlotsFor,
  getChangePrefs, setChangePrefs, earlierObservations, getPlayerAt,
  getPlayerHistory, listLineups, getSlotRoles, setCompareSide,
  planFor, plannedArrivalFor, manualReferences, deleteManualPlayer, matchSuggestions,
} from '../../store.js';
import { MANUAL, isManualRecord, manualFieldsOf } from '../../data/manual.js';
import { openManualPlayerSheet } from '../components/manualPlayerSheet.js';
import { openMatchReview } from '../components/matchReview.js';
import { confirmSheet } from '../components/sheet.js';
import { toast } from '../components/feedback.js';
import { TEAM_SLOTS } from '../../data/snapshot.js';
import { ATTR_BY_KEY } from '../../data/attributes.js';
import { POS_LABEL } from '../components/filterSheet.js';
import { openTextExportSheet } from '../components/listExportSheet.js';
import { buildPlayerChatPrompt } from '../../data/chatPrompt.js';
import { pictogram } from '../components/pictograms.js';
import { buildPlayerRequest } from '../../data/playerRequest.js';
import { loadRoleCatalogue } from '../../data/roles.js';
import { openTagSheet } from '../components/tagSheet.js';
import { openAttributeInfo } from '../components/attributeInfoSheet.js';
import { RoleExplorer, selectLineupDefault } from '../components/roleExplorer.js';
import { lineupAssignments } from '../components/trainingSection.js';
import { isNaturalGoalkeeper } from '../../data/radar.js';
import { formatGameDate, resolveTeams } from '../../data/snapshot.js';
import { openContractSheet } from '../components/contractSheet.js';
import { describePositions } from '../../data/positions.js';
import { persistentId, profileNameOf } from '../../data/players.js';
import { resolveNation, loadNations } from '../../data/nations.js';
import { loadCityMapping, birthplaceOf } from '../../data/birthplace.js?v=2026-12-28a';
import {
  ATTRIBUTE_GROUPS, HIDDEN_ATTRS, PERSONALITY_ATTRS,
  attrBand, attributeDirection, describeTraits, intOrNull,
} from '../../data/attributes.js';
import { describeChange, resolveBaseline } from '../../data/changes.js';
import { DEFAULT_LINEUPS } from '../../data/lineups.js';
import { backTarget, linkWithFrom } from '../../router.js';

const str = (v) => (typeof v === 'string' && v.trim() ? v.trim() : null);

// Shared with the Squad/Shortlists tables: the common name (e.g. "Endrick") when FM has one.
export const displayName = (p) => profileNameOf(p);

/** "Right foot · L 12 · R 20", or null when either foot rating is missing. */
function footText(p) {
  const l = intOrNull(p.left_foot), r = intOrNull(p.right_foot);
  if (l === null || r === null) return null;
  const pref = l === r ? 'Both feet' : r > l ? 'Right foot' : 'Left foot';
  return `${pref} · L ${l} · R ${r}`;
}

/**
 * Nationality flags (main nationality first); tap to show the names. Nations
 * without a flag emoji show their name instead. Null when nothing is recorded.
 */
function nationalityValue(p, careerId) {
  const ids = [p.nation_id, ...(Array.isArray(p.second_nation_ids) ? p.second_nation_ids : [])].filter(Number.isInteger);
  if (!ids.length) return null;
  const known = ids.map((id) => resolveNation(id, careerId)).filter(Boolean);
  if (!known.length) return null;
  const names = known.map((n) => n.name).join(', ');
  const namesEl = h('span', { class: 'ph-natnames', hidden: true }, names);
  const btn = h('button', {
    type: 'button', class: 'flags', 'aria-label': names, 'aria-expanded': 'false',
    onclick: () => {
      namesEl.hidden = !namesEl.hidden;
      btn.setAttribute('aria-expanded', String(!namesEl.hidden));
    },
  }, known.map((n) => (n.flag
    ? h('span', { class: 'flag', 'aria-hidden': 'true' }, n.flag)
    : h('span', { class: 'flag-text' }, n.name))));
  return { btn, namesEl };
}

/** Club, plus the internal squad from the displayed snapshot's membership lists. */
function clubAndSquad(p, model) {
  const club = str(p.club_name);
  const clubText = club
    ? (p.on_loan && str(p.loan_parent_club_name) ? `${club} (on loan from ${p.loan_parent_club_name})` : club)
    : null;
  const squad = model.squads.find((s) => s.playerUids.includes(p.uid));
  let squadText = null;
  if (squad) {
    const team = resolveTeams(model).find((t) => t.squad && t.squad.id === squad.id);
    squadText = team ? team.label : squad.name;
  }
  return { clubText, squadText };
}

// ---- Sections ----------------------------------------------------------------------

const caOf = (p) => intOrNull(p?.ability?.current);
const paOf = (p) => {
  const v = intOrNull(p?.ability?.potential);
  return v !== null && v > 0 ? v : null;
};

/**
 * Small change indicator. `what` names the value for screen readers.
 * PA is always neutral: it shows what was recorded, not training progress.
 */
function deltaEl(c, what, cls = 'attr-delta') {
  return h('span', { class: `${cls} d-${c.tone}`, 'aria-label': `${what}: ${c.label}`, title: c.label }, c.text);
}

/** Positions as unbreakable labels ("AM (C)" never splits), accomplished ones muted. */
function positionsLine(p) {
  const pos = describePositions(p);
  const parts = (text, cls) => (text ? text.split(', ').map((t) => h('span', { class: `ph-pos${cls}` }, t)) : []);
  const all = [...parts(pos.natural, ''), ...parts(pos.accomplished, ' muted')];
  if (!all.length) return null;
  return h('span', { class: 'ph-positions' }, all.flatMap((x, i) => (i ? [h('span', { class: 'ph-comma' }, ', '), x] : [x])));
}

/**
 * Squad slot chips, straight from the three default lineups (custom lineups
 * don't count): "First XI · LDM", in the lineup's colour; each opens the lineup.
 */
function slotChips(p, backHere) {
  const slots = squadSlotsFor(playerKeyOf(p)); // already in lineup priority, then slot order
  return DEFAULT_LINEUPS.flatMap((l) => slots.filter((s) => s.tier === l.tier).map((s) => h('a', {
    class: `slot-chip ph-slot t${l.tier}`,
    href: linkWithFrom(`/lineups/${encodeURIComponent(l.id)}`, backHere),
    'aria-label': `${l.name}: ${s.slot}. Open lineup`,
  }, `${l.name} · ${s.slot}`)));
}

/**
 * Where the player was born: opens Atlas on them when the place is on the map,
 * plain text when it isn't, nothing when it's unknown.
 */
function birthplaceEl(p, mapping, backHere) {
  const text = (v) => (typeof v === 'string' && v.trim() ? v.trim() : null);
  const loc = birthplaceOf(p, mapping);
  const label = [text(p.birth_city) || loc?.city, text(p.birth_country) || loc?.country].filter(Boolean).join(', ');
  if (!label) return null;
  if (!loc) return h('span', { class: 'ph-birth' }, label);
  return h('a', {
    class: 'ph-birth ph-birth-link',
    href: linkWithFrom('/atlas', backHere).replace('?from=', `?player=${encodeURIComponent(persistentId(p))}&from=`),
    'aria-label': `Born in ${label}. Show on the Atlas map`,
  }, icon('location', 'ph-birth-icon'), h('span', {}, label));
}

/**
 * The compact player card: name (full width), age · flags · positions,
 * CA / PA / squad slot, then club, squad, foot and height. Missing values are left out.
 */
function header(p, model, chg, { current, backHere, planned, mapping }) {
  const name = displayName(p);
  const ca = caOf(p);
  const pa = paOf(p);
  const age = intOrNull(p.age);
  const caChg = chg.active ? describeChange(ca, caOf(chg.base), 'positive') : null;
  const paChg = chg.active ? describeChange(pa, paOf(chg.base), 'neutral') : null;
  const nat = nationalityValue(p, model.careerId);
  const posEl = positionsLine(p);
  const birth = birthplaceEl(p, mapping, backHere);

  const { clubText, squadText: imported } = clubAndSquad(p, model);
  const squadText = imported || (planned ? `${TEAM_SLOTS.find((t) => t.key === planned.squad)?.label || 'Planned'} (planned)` : null);
  const foot = footText(p);
  const height = Number.isInteger(p.height_cm) ? `${p.height_cm} cm` : null;
  const dot = () => h('span', { class: 'ph-dot', 'aria-hidden': 'true' }, '·');
  const join = (items) => items.filter(Boolean).flatMap((x, i) => (i ? [dot(), x] : [x]));
  const clubLine = join([clubText ? h('span', {}, current ? clubText : `Last club: ${clubText}`) : null, squadText ? h('span', {}, squadText) : null]);
  const bodyLine = join([foot ? h('span', {}, foot) : null, height ? h('span', {}, height) : null]);

  const stat = (label, v, chgEl, cls) => h('span', { class: `ph-stat ${cls}` },
    h('span', { class: 'ph-stat-k' }, label), h('span', { class: 'ph-stat-v' }, orDash(v)), chgEl);

  const statsEl = [
    ca !== null ? stat('CA', ca, caChg ? deltaEl(caChg, 'CA change', 'badge-delta') : null, 'ph-ca') : null,
    pa !== null ? stat('PA', pa, paChg ? deltaEl({ ...paChg, label: paChg.diff === null ? paChg.label : `recorded PA ${paChg.label}` }, 'Recorded PA change', 'badge-delta') : null, 'ph-pa') : null,
    ...slotChips(p, backHere),
  ].filter(Boolean);

  return h('div', { class: 'profile-head ph-card' },
    h('h2', { class: 'profile-name' }, name.main),
    name.full ? h('p', { class: 'profile-fullname' }, name.full) : null,
    age !== null || nat || birth ? h('div', { class: 'ph-meta' }, ...join([age !== null ? h('span', {}, `Age ${age}`) : null, nat ? nat.btn : null, birth])) : null,
    nat ? nat.namesEl : null,
    posEl ? h('div', { class: 'ph-meta ph-posline' }, posEl) : null,
    statsEl.length ? h('div', { class: 'ph-stats' }, statsEl) : null,
    clubLine.length || bodyLine.length ? h('div', { class: 'ph-info' },
      clubLine.length ? h('p', { class: 'ph-line' }, clubLine) : null,
      bodyLine.length ? h('p', { class: 'ph-line' }, bodyLine) : null) : null,
  );
}

/**
 * One attribute row: neutral name, coloured value badge. The small marker
 * before the name shows the key attributes of the roles chosen in the role
 * explorer (solid: In Possession, faint: Out of Possession, split: both).
 */
function attrRow(def, v, chg, baseV, isKey = false) {
  const direction = attributeDirection(def.key);
  const band = attrBand(v, direction);
  const btn = h('button', {
    type: 'button', class: 'attr-name', 'aria-haspopup': 'dialog',
    onclick: () => openAttributeInfo(def, btn),
  }, def.label);
  return h('li', { class: `attr${isKey ? ' key-attr' : ''}`, dataset: { attr: def.key } },
    h('span', { class: 'attr-mark', 'aria-hidden': 'true' }),
    btn,
    chg.active ? deltaEl(describeChange(v, baseV, direction), `${def.label} change`) : null,
    h('span', { class: `attr-val ${band || 'none'}` }, orDash(v)));
}

function attributeGroup(group, p, chg, open, highlightKeys = new Set()) {
  const rows = group.attrs.map((a) => attrRow(a, intOrNull(p.attributes?.[a.key]), chg,
    intOrNull(chg.base?.attributes?.[a.key]), highlightKeys.has(a.key)));
  return h('details', { class: 'group', open },
    h('summary', {}, h('span', {}, group.label)),
    h('ul', { class: 'attr-list' }, rows));
}

/** "Show changes" toggle + baseline picker (per player, remembered). */
function changesControls(chg) {
  const toggle = h('button', {
    type: 'button', class: `chg-toggle${chg.show ? ' on' : ''}`, 'aria-pressed': String(chg.show),
    disabled: !chg.key,
    onclick: () => setChangePrefs(chg.key, { show: !chg.show }),
  }, h('span', { class: 'chg-switch', 'aria-hidden': 'true' }), 'Show changes');

  let bar = null;
  // Only one observation: nothing to compare yet, so no baseline picker.
  if (chg.show && chg.dates.length) {
    const [earliest, ...later] = chg.dates;
    const pinned = chg.pref.baseline && chg.dates.includes(chg.pref.baseline) ? chg.pref.baseline : '';
    const opts = [
      h('option', { value: '', selected: pinned === '' }, `Earliest · ${formatGameDate(earliest)}`),
      ...(pinned === earliest ? [earliest] : []).concat(later).map((d) =>
        h('option', { value: d, selected: pinned === d }, formatGameDate(d))),
    ];
    bar = h('div', { class: 'chg-bar' },
      h('label', { class: 'muted small', for: 'chg-baseline' }, 'Since'),
      h('select', {
        id: 'chg-baseline', class: 'select select-sm chg-select',
        onchange: (e) => setChangePrefs(chg.key, { baseline: e.target.value || null }),
      }, opts),
      h('span', { class: 'muted small chg-to' }, `→ ${formatGameDate(chg.currentDate)}`));
  }
  return { toggle, bar };
}

/** Marks the chosen roles' key attributes in the Attributes section (per phase). */
export function keyHighlighter() {
  let section = null, legend = null, roles = {};
  const apply = () => {
    if (!section) return;
    const ip = new Set((roles.in_possession?.attrs || []).map((a) => a.key));
    const oop = new Set((roles.out_of_possession?.attrs || []).map((a) => a.key));
    for (const li of section.querySelectorAll('li.attr[data-attr]')) {
      const k = li.dataset.attr;
      li.classList.toggle('key-ip', ip.has(k));
      li.classList.toggle('key-oop', oop.has(k));
    }
    const items = [['in_possession', 'In Possession', 'ip'], ['out_of_possession', 'Out of Possession', 'oop']]
      .filter(([ph]) => roles[ph]).map(([ph, label, cls]) => h('span', { class: `key-legend-item ${cls}` },
        h('span', { class: 'key-legend-mark', 'aria-hidden': 'true' }), `${label}: ${roles[ph].name}`));
    legend.hidden = !items.length;
    legend.replaceChildren(...items);
  };
  return {
    attach(el, legendEl) { section = el; legend = legendEl; apply(); },
    set(next) { roles = next || {}; apply(); },
  };
}

export function attributesSection(p, chg, keys) {
  const isGK = isNaturalGoalkeeper(p);
  // Goalkeepers: goalkeeping first and open, outfield technical folded away.
  const order = isGK ? ['goalkeeping', 'mental', 'physical', 'technical'] : ['technical', 'mental', 'physical', 'goalkeeping'];
  const groups = order.map((k) => ATTRIBUTE_GROUPS.find((g) => g.key === k));
  const { toggle, bar } = changesControls(chg);
  const legend = h('p', { class: 'key-legend', hidden: true });
  const el = h('section', { class: `psection${chg.active ? ' show-changes' : ''}` },
    h('div', { class: 'psection-head attr-head' }, h('h3', {}, 'Attributes'), toggle),
    bar,
    legend,
    groups.map((g) => attributeGroup(g, p, chg, isGK ? g.key !== 'technical' : g.key !== 'goalkeeping')),
  );
  keys.attach(el, legend);
  return el;
}

export function traitsSection(p) {
  const { known, unknownCodes } = describeTraits(p);
  return h('section', { class: 'psection' },
    h('h3', {}, 'Player traits'),
    known.length
      ? h('ul', { class: 'traits' }, known.map((t) => h('li', {}, t)))
      : (!unknownCodes.length ? h('p', { class: 'muted small' }, 'No traits recorded.') : null),
    unknownCodes.length
      ? h('p', { class: 'muted small' }, `+${unknownCodes.length} trait${unknownCodes.length === 1 ? '' : 's'} the extractor can’t name yet (game code${unknownCodes.length === 1 ? '' : 's'} ${unknownCodes.join(', ')}).`)
      : null,
  );
}

/**
 * The familiarity map, always shown; tapping a position shows the In Possession and
 * Out of Possession role pickers below it (radars and key attributes: Radar screen).
 */
function familiaritySection(p) {
  const ex = RoleExplorer(p, playerKeyOf(p), { controlsOnly: true });
  return h('section', { class: 'psection fam-section' },
    h('div', { class: 'psection-head' }, h('h3', {}, 'Positions')),
    ex.pitch,
    ex.panel);
}

export function hiddenSection(p, chg) {
  const list = (defs, block) => h('ul', { class: `attr-list neutral${chg.active ? ' show-changes' : ''}` },
    defs.map((a) => attrRow(a, intOrNull(p[block]?.[a.key]), chg, intOrNull(chg.base?.[block]?.[a.key]))));
  return h('details', { class: 'group hidden-group', open: true },
    h('summary', {}, h('span', {}, 'Hidden attributes & personality')),
    h('p', { class: 'sub-head' }, 'Hidden attributes'),
    list(HIDDEN_ATTRS, 'attributes'),
    h('p', { class: 'sub-head' }, 'Personality values'),
    list(PERSONALITY_ATTRS, 'personality'),
  );
}

/**
 * Two rows of four tiles: Development · Contract · Tags · Successors, then
 * Attributes · Compare · Training · Radar. Each screen's Back returns here.
 * Analysis is the sparkle button in the header.
 */
function actionRow(p, { here, backHere, model, current, cat, history }) {
  const key = playerKeyOf(p);
  const count = key ? tagsForPlayer(key).length : 0;
  const pid = persistentId(p);
  const tile = (tag, id, label, attrs, extra = null) => h(tag, { class: `pa-tile pa-${id}`, ...attrs },
    pictogram(id, 'pa-icon'), h('span', { class: 'pa-label' }, label), extra);
  const link = (id, label, path) => tile('a', id, label, { href: linkWithFrom(`${here}/${path}`, backHere) });
  return h('div', { class: 'pa-wrap' }, h('div', { class: 'pa-row' },
    link('development', 'Development', 'development'),
    tile('button', 'contract', 'Contract', {
      type: 'button', 'aria-haspopup': 'dialog',
      onclick: () => openContractSheet(p, model.gameDate, { name: displayName(p).main, current }),
    }),
    tile('button', 'tags', 'Tags', {
      type: 'button', disabled: !key, 'aria-label': count ? `Tags, ${count}` : 'Tags',
      onclick: () => openTagSheet({ playerKey: key, playerName: displayName(p).main }),
    }, count ? h('span', { class: 'count-badge' }, String(count)) : null),
    key ? link('successors', 'Successors', 'successors') : tile('button', 'successors', 'Successors', { type: 'button', disabled: true }),
    link('attributes', 'Attributes', 'attributes'),
    tile('button', 'compare', 'Compare', {
      type: 'button',
      // Always this player on the left and an empty right slot.
      onclick: async () => {
        await setCompareSide('right', null);
        await setCompareSide('left', pid);
        location.hash = linkWithFrom('/compare', backHere);
      },
    }),
    link('training', 'Training', 'training'),
    link('radar', 'Radar', 'radar'),
  ));
}

/**
 * The player's report request. The type follows club membership (Development
 * Report for the club's players, Recruitment Report otherwise); it is built at
 * tap time from the shown snapshot, so lineup or role changes are always included.
 */
function analysisRequest(p, model, current, cat, history) {
  if (!cat || cat.error || !cat.positions?.length) return null;
  const req = buildPlayerRequest({ player: p, model, current }, {
    cat, history,
    lineups: listLineups(), slotRoles: getSlotRoles(),
    playerKeyOf,
    teamLabelOf: (squad, m) => resolveTeams(m).find((t) => t.squad && t.squad.id === squad.id)?.label || null,
  });
  return {
    payload: req.payload, name: req.name,
    basisText: `${req.name} · ${req.type === 'development' ? 'Development Report' : 'Recruitment Report'}`,
  };
}

/** Analysis: the player's Copy for ChatGPT sheet. */
function openChatExport(req) {
  if (!req) return;
  openTextExportSheet({ count: req.basisText, countData: '1', build: (q) => buildPlayerChatPrompt(req.payload, q),
    fileName: `SquadLab-${String(req.name || 'Player').replace(/[^\w-]+/g, '_')}.txt` });
}

// ---- Manual players -------------------------------------------------------------------

const FILL_LABEL = { ca: 'CA', pa: 'PA', age: 'Age', birthDate: 'Date of birth', nation: 'Nationality', club: 'Club', foot: 'Foot', height: 'Height', positions: 'Positions', contractEnd: 'Contract expiry', salary: 'Salary', value: 'Transfer value' };
const PERS_LABEL = Object.fromEntries(PERSONALITY_ATTRS.map((a) => [a.key, a.label]));
const HIDDEN_LABEL = Object.fromEntries(HIDDEN_ATTRS.map((a) => [a.key, a.label]));
function fillLabel(id) {
  if (FILL_LABEL[id]) return FILL_LABEL[id];
  const [kind, k] = id.split(':');
  if (kind === 'attr') return ATTR_BY_KEY[k]?.label || HIDDEN_LABEL[k] || k;
  if (kind === 'pers') return PERS_LABEL[k] || k;
  if (kind === 'fam') return `${POS_LABEL[k] || k} familiarity`;
  return null;
}

/** Manual / planned arrival badges, manual values, and a manual player's Edit / Delete / Review. */
function manualBar({ p, key, manualId, plan, planned, suggestions, back }) {
  const filled = manualFieldsOf(p);
  const name = displayName(p).main;
  const squadLabel = planned ? TEAM_SLOTS.find((t) => t.key === planned.squad)?.label : null;
  const badges = [
    manualId ? h('span', { class: 'mp-badge' }, 'Manual') : null,
    planned ? h('span', { class: 'mp-badge mp-planned' }, 'Planned arrival') : null,
    plan?.arrival || squadLabel ? h('span', { class: 'mp-plan-text' }, [squadLabel, plan?.arrival ? `expected ${formatGameDate(plan.arrival)}` : null].filter(Boolean).join(' · ')) : null,
  ].filter(Boolean);
  const fillNote = filled?.size ? h('p', { class: 'mp-fill-note' }, h('span', { class: 'mp-badge' }, 'Manual'), ' ', [...filled].map(fillLabel).filter(Boolean).join(', ')) : null;

  async function del() {
    const r = manualReferences(manualId);
    const lines = [
      ...r.slots.map((s) => `Lineup slot: ${s.lineup} · ${s.slot}`),
      ...r.tags.map((t) => `Tag: ${t.name}${t.last ? ' (deleted — no other players)' : ''}`),
      ...r.shortlists.map((n) => `Shortlist: ${n}`),
      r.plan ? 'Planned arrival' : null,
    ].filter(Boolean);
    const ok = await confirmSheet({
      title: `Delete ${name}?`,
      message: lines.length ? 'This also clears:' : 'Nothing else refers to this player.',
      details: lines, confirmLabel: 'Delete player', danger: true,
    });
    if (!ok) return;
    await deleteManualPlayer(manualId);
    toast(`Deleted ${name}`);
    location.replace(back);
  }

  const actions = manualId ? h('div', { class: 'mp-actions' },
    h('button', { type: 'button', class: 'btn btn-secondary mp-edit', onclick: () => openManualPlayerSheet({ id: manualId }) }, 'Edit'),
    h('button', { type: 'button', class: 'btn btn-secondary mp-delete', onclick: del }, 'Delete')) : null;
  const match = manualId && suggestions.length ? h('div', { class: 'mp-match', role: 'note' },
    h('p', {}, h('strong', {}, 'Possible match in a snapshot.'), ` ${suggestions[0].candidates.length === 1 ? 'An imported player has' : `${suggestions[0].candidates.length} imported players have`} this name.`),
    h('button', { type: 'button', class: 'btn btn-primary mp-review', onclick: () => openMatchReview(suggestions) }, 'Review')) : null;
  if (!badges.length && !fillNote && !actions && !match) return null;
  return h('div', { class: 'mp-bar', dataset: { manual: manualId || '' } },
    badges.length ? h('div', { class: 'mp-badges' }, badges) : null, fillNote, match, actions);
}

/** Outline values that came from manual entry (linked FM players). */
export function markFilled(root, p) {
  const filled = manualFieldsOf(p);
  if (!filled?.size) return;
  for (const li of root.querySelectorAll('li.attr[data-attr]')) {
    const k = li.dataset.attr;
    if (filled.has(`attr:${k}`) || filled.has(`pers:${k}`)) li.querySelector('.attr-val')?.classList.add('mp-filled');
  }
  if (filled.has('ca')) root.querySelector('.ph-ca')?.classList.add('mp-filled');
  if (filled.has('pa')) root.querySelector('.ph-pa')?.classList.add('mp-filled');
}

/**
 * Changes: compare the displayed snapshot with an earlier observation of this
 * player (default: their earliest, which follows later older imports).
 */
export async function changeContext(pid, p, model) {
  const key = playerKeyOf(p);
  const pref = key ? getChangePrefs(key) : { show: false, baseline: null };
  const chg = { key, pref, show: pref.show, dates: [], base: null, active: false, currentDate: model.gameDate };
  if (chg.show) {
    chg.dates = await earlierObservations(pid, model.gameDate);
    const baseDate = resolveBaseline(chg.dates, pref.baseline);
    chg.base = baseDate ? await getPlayerAt(pid, baseDate) : null;
    chg.active = !!chg.base;
  }
  return chg;
}

// ---- View -----------------------------------------------------------------------------

export async function PlayerView({ pid, query }) {
  const back = backTarget(query, '#/');
  const [res, cat, history, mapping] = await Promise.all([getPlayerProfile(pid), loadRoleCatalogue(), getPlayerHistory(pid), loadCityMapping(), loadNations()]);
  if (!res || !res.player) {
    return {
      title: 'Player', back,
      body: h('div', { class: 'empty' },
        h('p', { class: 'empty-title' }, 'Player not found'),
        h('p', { class: 'empty-text' }, 'This player is not in any stored snapshot of this career.')),
    };
  }
  const { player: p, model, current, latestDate } = res;
  const here = `/player/${encodeURIComponent(persistentId(p))}`;
  const backHere = `${here}?${query.toString()}`;

  const key = playerKeyOf(p);
  const chg = { active: false }; // changes are shown on the Attributes screen
  const planned = plannedArrivalFor(key);
  const headEl = header(p, model, chg, { current, backHere, planned, mapping });
  // In a lineup: open on that slot's position and roles (until changed by hand).
  await selectLineupDefault(key, lineupAssignments(key)[0]);
  const manualId = isManualRecord(p) ? p[MANUAL] : null;
  const plan = planFor(key);
  const suggestions = manualId ? await matchSuggestions({ mid: manualId }) : [];
  const mBar = manualBar({ p, key, manualId, plan, planned, suggestions, back });

  const body = h('div', { class: 'stack profile' },
    current ? null : h('div', { class: 'history-banner', role: 'note' },
      icon('restore', 'history-icon'),
      h('p', {}, h('strong', {}, `Not in the latest snapshot (${formatGameDate(latestDate)}).`),
        ` Showing their last recorded data, from ${formatGameDate(model.gameDate)}.`)),
    headEl,
    mBar,
    actionRow(p, { here, backHere, model, current, cat, history }),
    familiaritySection(p),
  );
  markFilled(body, p);

  return {
    title: displayName(p).main,
    subtitle: manualId ? 'Manual player' : current ? formatGameDate(model.gameDate) : `Last recorded ${formatGameDate(model.gameDate)}`,
    // Compact header: the name appears there only once the card's name has scrolled away.
    revealTitle: headEl.querySelector('.profile-name'),
    back,
    headerActions: [h('button', {
      type: 'button', class: 'icon-btn header-action ph-analysis-btn', id: 'analysis-btn', 'aria-label': 'Analysis', 'aria-haspopup': 'dialog',
      onclick: () => openChatExport(analysisRequest(p, model, current, cat, history)),
    }, pictogram('analysis', 'ph-analysis-icon'))],
    body,
  };
}
