// Shared player profile — opened from any squad or shortlist.

import { h, icon, orDash, DASH } from '../dom.js';
import {
  getPlayerProfile, tagsForPlayer, playerKeyOf, squadSlotsFor,
  getChangePrefs, setChangePrefs, earlierObservations, getPlayerAt,
  getPlayerHistory, listLineups, getSlotRoles,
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
import { openAiReport, copyForChat } from '../components/aiAnalysis.js';
import { openSheet } from '../components/sheet.js';
import { pictogram } from '../components/pictograms.js';
import { buildPlayerRequest } from '../../data/playerRequest.js';
import { loadRoleCatalogue } from '../../data/roles.js';
import { openTagSheet } from '../components/tagSheet.js';
import { openAttributeInfo } from '../components/attributeInfoSheet.js';
import { RoleExplorer } from '../components/roleExplorer.js';
import { RadarSection } from '../components/radarSection.js';
import { isNaturalGoalkeeper } from '../../data/radar.js';
import { formatGameDate, resolveTeams } from '../../data/snapshot.js';
import { openContractSheet } from '../components/contractSheet.js';
import { describePositions, formatPositions, famBand } from '../../data/positions.js';
import { persistentId, profileNameOf } from '../../data/players.js';
import { resolveNation, loadNations } from '../../data/nations.js';
import {
  ATTRIBUTE_GROUPS, HIDDEN_ATTRS, PERSONALITY_ATTRS,
  attrBand, attributeDirection, describeTraits, intOrNull,
} from '../../data/attributes.js';
import { describeChange, resolveBaseline } from '../../data/changes.js';
import { DEFAULT_LINEUPS } from '../../data/lineups.js';
import { backTarget, linkWithFrom } from '../../router.js';

const str = (v) => (typeof v === 'string' && v.trim() ? v.trim() : null);

// Shared with the Squad/Shortlists tables: the common name (e.g. "Endrick") when FM has one.
const displayName = (p) => profileNameOf(p);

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
 * The compact player card: name (full width), age · flags · positions,
 * CA / PA / squad slot, then club, squad, foot and height. Missing values are left out.
 */
function header(p, model, chg, { current, backHere, planned }) {
  const name = displayName(p);
  const ca = caOf(p);
  const pa = paOf(p);
  const age = intOrNull(p.age);
  const caChg = chg.active ? describeChange(ca, caOf(chg.base), 'positive') : null;
  const paChg = chg.active ? describeChange(pa, paOf(chg.base), 'neutral') : null;
  const nat = nationalityValue(p, model.careerId);
  const posEl = positionsLine(p);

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
    age !== null || nat ? h('div', { class: 'ph-meta' }, ...join([age !== null ? h('span', {}, `Age ${age}`) : null, nat ? nat.btn : null])) : null,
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
function keyHighlighter() {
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

function attributesSection(p, chg, keys) {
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

function traitsSection(p) {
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

// Back-to-front order, for ties between equally familiar positions (DM before M (C)).
const FAM_ORDER = ['gk', 'dl', 'dc', 'dr', 'wbl', 'dm', 'wbr', 'ml', 'mc', 'mr', 'aml', 'amc', 'amr', 'stc'];
const expandedMaps = new Set(); // per page visit: the full map stays open across re-renders

/**
 * Up to three top-familiarity chips; each opens the same role drill-down as the
 * full grid, which starts folded away under "Full position map".
 */
function familiaritySection(p, keys, mapKey) {
  const chipsByPos = new Map();
  const ex = RoleExplorer(p, playerKeyOf(p), {
    onRoles: (roles) => keys.set(roles),
    onPos: (code) => sync(code),
  });
  const fam = p.positions && typeof p.positions === 'object' ? p.positions : {};
  const top = FAM_ORDER.map((code, i) => ({ code, v: intOrNull(fam[code]), i }))
    .filter((x) => x.v !== null && x.v > 0)
    .sort((a, b) => b.v - a.v || a.i - b.i).slice(0, 3);
  const chips = h('div', { class: 'pos-chips' }, top.map(({ code, v }) => {
    const band = famBand(v);
    const label = formatPositions([code]);
    const b = h('button', {
      type: 'button', class: `pos-chip ${band ? band.cls : 'fnone'}`, dataset: { pos: code }, 'aria-pressed': 'false',
      'aria-label': `${label}, familiarity ${v}: explore roles`, onclick: () => ex.select(code),
    }, h('span', { class: 'pos-chip-code' }, label), h('span', { class: 'pos-chip-val' }, String(v)));
    chipsByPos.set(code, b);
    return b;
  }));
  function sync(code) {
    for (const [c, b] of chipsByPos) { b.classList.toggle('sel', c === code); b.setAttribute('aria-pressed', String(c === code)); }
  }
  sync(ex.selected());

  const open = expandedMaps.has(mapKey);
  const mapWrap = h('div', { class: 'pos-map', id: 'pos-map', hidden: !open }, ex.pitch);
  const toggle = h('button', {
    type: 'button', class: `pos-map-toggle${open ? ' open' : ''}`, 'aria-expanded': String(open), 'aria-controls': 'pos-map',
    onclick: () => {
      const now = mapWrap.hidden;
      mapWrap.hidden = !now;
      toggle.classList.toggle('open', now);
      toggle.setAttribute('aria-expanded', String(now));
      if (now) expandedMaps.add(mapKey); else expandedMaps.delete(mapKey);
    },
  }, 'Full position map', h('span', { class: 'pos-map-chev', 'aria-hidden': 'true' }));
  return h('section', { class: 'psection fam-section' },
    h('div', { class: 'psection-head pos-head' }, h('h3', {}, 'Positions'), toggle),
    top.length ? chips : null,
    mapWrap,
    ex.panel);
}

function hiddenSection(p, chg) {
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

/** Development | Contract | Tags | Analysis: four equal icon-and-label tiles. */
function actionRow(p, devHref, model, current, cat, history) {
  const key = playerKeyOf(p);
  const count = key ? tagsForPlayer(key).length : 0;
  const tile = (tag, id, label, attrs, extra = null) => h(tag, { class: `pa-tile pa-${id}`, ...attrs },
    pictogram(id === 'tags' ? 'tags' : id, 'pa-icon'), h('span', { class: 'pa-label' }, label), extra);
  return h('div', { class: 'pa-wrap' }, h('div', { class: 'pa-row' },
    tile('a', 'development', 'Development', { href: devHref }),
    tile('button', 'contract', 'Contract', {
      type: 'button', 'aria-haspopup': 'dialog',
      onclick: () => openContractSheet(p, model.gameDate, { name: displayName(p).main, current }),
    }),
    tile('button', 'tags', 'Tags', {
      type: 'button', disabled: !key, 'aria-label': count ? `Tags, ${count}` : 'Tags',
      onclick: () => openTagSheet({ playerKey: key, playerName: displayName(p).main }),
    }, count ? h('span', { class: 'count-badge' }, String(count)) : null),
    tile('button', 'analysis', 'Analysis', {
      type: 'button', 'aria-haspopup': 'dialog',
      onclick: () => openAnalysisMenu(analysisRequest(p, model, current, cat, history)),
    }),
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
    kind: 'player', payload: req.payload, signature: req.signature,
    basisText: `${req.name} · ${req.type === 'development' ? 'Development Report' : 'Recruitment Report'}`,
  };
}

/** Analysis: AI Analysis or Copy for ChatGPT, each running its usual flow. */
function openAnalysisMenu(req) {
  const item = (label, mark, run) => h('button', {
    type: 'button', class: 'an-item', disabled: !req,
    onclick: () => { s.close(); run(req); },
  }, h('span', { class: 'an-mark', 'aria-hidden': 'true' }, mark), label);
  const s = openSheet({
    title: 'Analysis',
    content: h('div', { class: 'an-menu' },
      item('AI Analysis', '✦', openAiReport),
      item('Copy for ChatGPT', '⧉', copyForChat)),
  });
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
function markFilled(root, p) {
  const filled = manualFieldsOf(p);
  if (!filled?.size) return;
  for (const li of root.querySelectorAll('li.attr[data-attr]')) {
    const k = li.dataset.attr;
    if (filled.has(`attr:${k}`) || filled.has(`pers:${k}`)) li.querySelector('.attr-val')?.classList.add('mp-filled');
  }
  if (filled.has('ca')) root.querySelector('.ph-ca')?.classList.add('mp-filled');
  if (filled.has('pa')) root.querySelector('.ph-pa')?.classList.add('mp-filled');
}

// ---- View -----------------------------------------------------------------------------

export async function PlayerView({ pid, query }) {
  const back = backTarget(query, '#/');
  const [res, cat, history] = await Promise.all([getPlayerProfile(pid), loadRoleCatalogue(), getPlayerHistory(pid), loadNations()]);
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
  const devHref = linkWithFrom(`${here}/development`, backHere);

  // Changes: compare the displayed snapshot with an earlier observation of
  // this player (default: their earliest, which follows later older imports).
  const key = playerKeyOf(p);
  const pref = key ? getChangePrefs(key) : { show: false, baseline: null };
  const chg = { key, pref, show: pref.show, dates: [], base: null, active: false, currentDate: model.gameDate };
  if (chg.show) {
    chg.dates = await earlierObservations(pid, model.gameDate);
    const baseDate = resolveBaseline(chg.dates, pref.baseline);
    chg.base = baseDate ? await getPlayerAt(pid, baseDate) : null;
    chg.active = !!chg.base;
  }
  const planned = plannedArrivalFor(key);
  const headEl = header(p, model, chg, { current, backHere, planned });
  const keys = keyHighlighter();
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
    actionRow(p, devHref, model, current, cat, history),
    familiaritySection(p, keys, pid),
    RadarSection(p, playerKeyOf(p)),
    attributesSection(p, chg, keys),
    traitsSection(p),
    hiddenSection(p, chg),
  );
  markFilled(body, p);

  return {
    title: displayName(p).main,
    subtitle: manualId ? 'Manual player' : current ? formatGameDate(model.gameDate) : `Last recorded ${formatGameDate(model.gameDate)}`,
    // Compact header: the name appears there only once the card's name has scrolled away.
    revealTitle: headEl.querySelector('.profile-name'),
    back,
    body,
  };
}
