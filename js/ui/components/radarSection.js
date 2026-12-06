// Radar screen of the player profile: view dropdown + chart + details.
// Views: Player overview (default), Selected attributes, and Position/Role
// profile — the role radars and key attributes for the position and roles
// chosen on the player overview (the same saved choices; roleExplorer.js).
// Definitions/calculations live in data/radar.js; drawing in radarChart.js.

import { h } from '../dom.js';
import { getRadarPrefs, getPrefSync, setPref } from '../../store.js';
import { scoreBand } from '../../data/attributes.js';
import {
  computeOverview, computeSelected, definitionText, overviewFor, MIN_SELECTED, MAX_SELECTED,
} from '../../data/radar.js';
import { RadarChart } from './radarChart.js';
import { RadarAttributePicker } from './radarAttributePicker.js';
import { openSheet } from './sheet.js';
import { RoleExplorer, applyRolePatch } from './roleExplorer.js';
import { pictogram } from './pictograms.js';

const VIEWS = [
  { id: 'overview', label: 'Player overview' },
  { id: 'selected', label: 'Selected attributes' },
  { id: 'role', label: 'Position/Role profile' },
];

// The radars shown, in the order added (remembered for every player): Player overview
// at most once; Selected attributes and Position/Role profile as many times as wanted.
// Each card keeps its own settings:
//   { id, type: 'overview' }
//   { id, type: 'selected', attrs: [attribute keys] | undefined (→ the player's saved selection) }
//   { id, type: 'role', players: { [playerKey]: { rolePos, roleByPos } } } — until a card is
//     edited for a player it follows the position and roles chosen on the player overview.
const PREF = 'radarCards';
const newId = () => `c${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
function loadCards() {
  const v = getPrefSync(PREF, null);
  if (!Array.isArray(v)) return [{ id: 'overview', type: 'overview' }];
  const out = [];
  for (const c of v) {
    // Older format: a list of view ids.
    const card = typeof c === 'string' ? { id: c === 'overview' ? 'overview' : newId(), type: c } : c;
    if (!card || !VIEWS.some((x) => x.id === card.type)) continue;
    if (card.type === 'overview' && out.some((x) => x.type === 'overview')) continue;
    out.push(card);
  }
  return out;
}

const fmt1 = (v) => v.toFixed(1);

function infoSheet(p) {
  const o = overviewFor(p);
  openSheet({
    title: 'About this radar',
    content: [
      h('p', { class: 'sheet-text' }, 'The overview is a SquadLab calculation from the agreed attribute weights. It is not FM’s own polygon or role rating.'),
      h('p', { class: 'sheet-text' }, 'It covers a selection of attributes only (every attribute is still in the tables below) and is not an overall player rating — the shape’s area is not a score.'),
      h('p', { class: 'sheet-text' }, 'All charts use the same fixed 1–20 scale. If an input is missing, that axis shows “Unavailable” instead of a guess.'),
      h('p', { class: 'sheet-sub' }, o.title),
      h('ul', { class: 'sheet-list radar-defs' }, o.axes.map((a) => h('li', {}, h('b', {}, a.label), ` — ${definitionText(a)}`))),
    ],
    actions: [{ label: 'Close', kind: 'secondary', onClick: (close) => close() }],
  });
}

/**
 * Chart + tap readout (shown once an axis is tapped). A visually hidden list
 * gives screen readers every plotted value.
 */
export function chartBlock(axes, { title, describe }) {
  const readout = h('div', { class: 'radar-readout', 'aria-live': 'polite', hidden: true });
  const coloured = axes.map((a) => ({ ...a, band: scoreBand(a.value, a.direction || 'positive') }));
  // Bands assume "higher is better" on every axis, so they are hidden as soon
  // as any axis is a tendency, context-dependent or reversed.
  const showBands = axes.every((a) => (a.direction || 'positive') === 'positive');
  const chart = RadarChart({
    axes: coloured.map((a) => ({ label: a.label, value: a.value, display: a.display, marker: a.note ? '†' : '', band: a.band })),
    ariaLabel: title,
    showBands,
    onSelect: (i) => { readout.hidden = false; readout.replaceChildren(...describe(axes[i]).filter(Boolean)); },
  });
  const srList = h('ul', { class: 'sr-only' }, axes.map((a) =>
    h('li', {}, `${a.label}: ${a.value === null ? 'Unavailable' : a.display}${a.formula ? ` (${a.formula})` : ''}${a.note ? ` — ${a.note}` : ''}`)));
  const hasNotes = axes.some((a) => a.note);
  return [chart.el, srList, readout, hasNotes ? h('p', { class: 'muted small radar-foot' }, '† Higher isn’t necessarily better for this attribute.') : null];
}

function overviewView(p) {
  const o = computeOverview(p);
  const axes = o.axes.map((a) => ({ ...a, display: a.value === null ? null : fmt1(a.value) }));
  return chartBlock(axes, {
    title: o.title,
    describe: (a) => [
      h('span', { class: 'ro-title' }, a.label, ' ', h('b', {}, a.value === null ? 'Unavailable' : a.display)),
      h('span', { class: 'ro-formula' }, a.formula),
      a.missing.length ? h('span', { class: 'ro-note' }, `Missing: ${a.missing.join(', ')}`) : null,
    ],
  });
}

/** A Selected attributes card's chart (attributes are changed with its edit button). */
function selectedView(p, attrs) {
  const chartArea = h('div', { class: 'radar-chart-area' });
  if (attrs.length < MIN_SELECTED) {
    chartArea.replaceChildren(h('div', { class: 'empty radar-empty' },
      h('p', { class: 'empty-title' }, `Select at least ${MIN_SELECTED} attributes`),
      h('p', { class: 'empty-text' }, `${attrs.length} selected · up to ${MAX_SELECTED}`)));
  } else {
    const axes = computeSelected(p, attrs).map((a) => ({ ...a, display: a.value === null ? null : String(a.value) }));
    chartArea.replaceChildren(...chartBlock(axes, {
      title: 'Selected attributes',
      describe: (a) => [
        h('span', { class: 'ro-title' }, `${a.label} (${a.group})`, ' ', h('b', {}, a.value === null ? 'Unavailable' : a.display)),
        a.note ? h('span', { class: 'ro-note' }, a.note) : null,
      ],
    }).filter(Boolean));
  }
  return [h('div', { class: 'radar-selected' }, chartArea)];
}

/** @param p player record (same snapshot as the rest of the profile) */
export function RadarSection(p, playerKey) {
  const root = h('section', { class: 'psection radar-section' });
  let cards = loadCards();
  const save = (next, redraw = true) => { cards = next; setPref(PREF, cards); if (redraw) draw(); };
  const update = (id, patch, redraw = true) => save(cards.map((c) => (c.id === id ? { ...c, ...patch } : c)), redraw);
  const attrsOf = (card) => (Array.isArray(card.attrs) ? card.attrs : [...getRadarPrefs(playerKey).selected]);

  /** A role card's storage for this player; follows the overview until edited. */
  const roleStore = (card) => ({
    prefs: () => card.players?.[playerKey] || getRadarPrefs(playerKey),
    save: (patch) => {
      const cur = cards.find((c) => c.id === card.id) || card;
      const mine = applyRolePatch(cur.players?.[playerKey] || getRadarPrefs(playerKey), patch);
      card = { ...cur, players: { ...(cur.players || {}), [playerKey]: mine } };
      update(card.id, { players: card.players }, false);
    },
  });

  function roleBody(card) {
    const ex = RoleExplorer(p, playerKey, { store: roleStore(card) });
    // Without a position yet, the grid to pick one; otherwise radars and key attributes.
    ex.pitch.hidden = !!ex.selected();
    return [h('div', { class: 'radar-role' }, ex.pitch, ex.panel)];
  }

  function editSelected(card) {
    let next = attrsOf(card);
    const sheet = openSheet({
      title: 'Selected attributes',
      content: h('div', { class: 'radar-edit' }, RadarAttributePicker({ selected: next, startOpen: true, onChange: (v) => { next = v; } })),
      actions: [{ label: 'Done', onClick: (close) => close() }],
      onClose: () => update(card.id, { attrs: next }),
    });
    sheet.el.classList.add('sheet-tall');
  }

  function editRole(card) {
    const ex = RoleExplorer(p, playerKey, { store: roleStore(card), controlsOnly: true });
    const sheet = openSheet({
      title: 'Position/Role profile',
      content: h('div', { class: 'radar-edit radar-role-edit' }, ex.pitch, ex.panel),
      actions: [{ label: 'Done', onClick: (close) => close() }],
      onClose: () => draw(),
    });
    sheet.el.classList.add('sheet-tall');
  }

  function card(c) {
    const v = VIEWS.find((x) => x.id === c.type);
    const content = c.type === 'selected' ? selectedView(p, attrsOf(c)) : c.type === 'role' ? roleBody(c) : overviewView(p);
    const tools = h('div', { class: 'radar-card-tools' },
      c.type === 'overview' ? h('button', { type: 'button', class: 'info-btn', 'aria-label': 'About this radar', onclick: () => infoSheet(p) }, 'i') : null,
      c.type !== 'overview' ? h('button', {
        type: 'button', class: 'radar-edit-btn', 'aria-label': c.type === 'selected' ? 'Change attributes' : 'Change position and roles',
        onclick: () => (c.type === 'selected' ? editSelected(c) : editRole(c)),
      }, pictogram('edit', 'radar-edit-icon')) : null,
      h('button', {
        type: 'button', class: 'radar-remove', 'aria-label': `Remove ${v.label}`,
        onclick: () => save(cards.filter((x) => x.id !== c.id)),
      }, '×'));
    return h('div', { class: 'radar-card', dataset: { radar: c.type, card: c.id } },
      h('div', { class: 'radar-card-head' }, h('h4', {}, v.label), tools),
      h('div', { class: 'radar-body' }, ...content.filter(Boolean)));
  }

  function openAdd() {
    const options = VIEWS.filter((v) => v.id !== 'overview' || !cards.some((c) => c.type === 'overview'));
    const sheet = openSheet({
      title: 'Add radar',
      content: h('div', { class: 'an-menu' }, options.map((v) => h('button', {
        type: 'button', class: 'an-item', dataset: { radar: v.id },
        onclick: () => {
          sheet.close();
          const c = { id: v.id === 'overview' ? 'overview' : newId(), type: v.id };
          // A new Selected attributes radar starts from the last one's attributes.
          if (v.id === 'selected') c.attrs = attrsOf([...cards].reverse().find((x) => x.type === 'selected') || {});
          save([...cards, c]);
          if (v.id === 'selected' && c.attrs.length < MIN_SELECTED) editSelected(c);
          else if (v.id === 'role' && !getRadarPrefs(playerKey).rolePos) editRole(c);
        },
      }, h('span', { class: 'an-mark', 'aria-hidden': 'true' }, '+'), v.label))),
    });
  }

  function draw() {
    root.replaceChildren(
      h('div', { class: 'radar-head' }, h('h3', {}, 'Radar'),
        h('button', { type: 'button', class: 'tool-btn tool-btn-accent radar-add', onclick: openAdd }, '+ Add radar')),
      ...cards.map(card));
  }
  draw();
  return root;
}
