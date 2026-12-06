// Radar screen of the player profile: view dropdown + chart + details.
// Views: Player overview (default), Selected attributes, and Position/Role
// profile — the role radars and key attributes for the position and roles
// chosen on the player overview (the same saved choices; roleExplorer.js).
// Definitions/calculations live in data/radar.js; drawing in radarChart.js.

import { h } from '../dom.js';
import { getRadarPrefs, saveRadarSelection, getPrefSync, setPref } from '../../store.js';
import { scoreBand } from '../../data/attributes.js';
import {
  computeOverview, computeSelected, definitionText, overviewFor, MIN_SELECTED, MAX_SELECTED,
} from '../../data/radar.js';
import { RadarChart } from './radarChart.js';
import { RadarAttributePicker } from './radarAttributePicker.js';
import { openSheet } from './sheet.js';
import { RoleExplorer } from './roleExplorer.js';

const VIEWS = [
  { id: 'overview', label: 'Player overview' },
  { id: 'selected', label: 'Selected attributes' },
  { id: 'role', label: 'Position/Role profile' },
];

// The radars shown, in the order added (remembered for every player). "+ Add radar"
// offers the ones not shown; each card can be removed.
const PREF = 'radarCards';
const shownCards = () => {
  const v = getPrefSync(PREF, null);
  const ids = Array.isArray(v) ? v.filter((id, i) => VIEWS.some((x) => x.id === id) && v.indexOf(id) === i) : ['overview'];
  return ids;
};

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

function selectedView(p, playerKey) {
  let selected = [...getRadarPrefs(playerKey).selected];
  const chartArea = h('div', { class: 'radar-chart-area' });
  const picker = RadarAttributePicker({
    selected,
    onChange: (next) => { selected = next; saveRadarSelection(playerKey, selected); drawChart(); },
  });

  function drawChart() {
    if (selected.length < MIN_SELECTED) {
      chartArea.replaceChildren(h('div', { class: 'empty radar-empty' },
        h('p', { class: 'empty-title' }, `Select at least ${MIN_SELECTED} attributes`),
        h('p', { class: 'empty-text' }, `${selected.length} selected · choose up to ${MAX_SELECTED}. Axes follow the order you pick them in.`)));
      return;
    }
    const axes = computeSelected(p, selected).map((a) => ({ ...a, display: a.value === null ? null : String(a.value) }));
    chartArea.replaceChildren(...chartBlock(axes, {
      title: 'Selected attributes',
      describe: (a) => [
        h('span', { class: 'ro-title' }, `${a.label} (${a.group})`, ' ', h('b', {}, a.value === null ? 'Unavailable' : a.display)),
        a.note ? h('span', { class: 'ro-note' }, a.note) : null,
      ],
    }).filter(Boolean));
  }

  drawChart();
  return [h('div', { class: 'radar-selected' }, picker, chartArea)];
}

/**
 * The overview's position and roles: their radars and key attributes, with the
 * pickers to change roles. Without a saved position, the familiarity grid to pick one.
 */
function roleView(p, playerKey) {
  const ex = RoleExplorer(p, playerKey, { onPos: (pos) => { ex.pitch.hidden = !!pos; } });
  ex.pitch.hidden = !!ex.selected();
  return [h('div', { class: 'radar-role' }, ex.pitch, ex.panel)];
}

/** @param p player record (same snapshot as the rest of the profile) */
export function RadarSection(p, playerKey) {
  const root = h('section', { class: 'psection radar-section' });
  const save = (ids) => { setPref(PREF, ids); draw(); };

  function card(id) {
    const v = VIEWS.find((x) => x.id === id);
    const content = id === 'selected' ? selectedView(p, playerKey) : id === 'role' ? roleView(p, playerKey) : overviewView(p);
    const tools = h('div', { class: 'radar-card-tools' },
      id === 'overview' ? h('button', { type: 'button', class: 'info-btn', 'aria-label': 'About this radar', onclick: () => infoSheet(p) }, 'i') : null,
      h('button', {
        type: 'button', class: 'radar-remove', 'aria-label': `Remove ${v.label}`,
        onclick: () => save(shownCards().filter((x) => x !== id)),
      }, '×'));
    return h('div', { class: 'radar-card', dataset: { radar: id } },
      h('div', { class: 'radar-card-head' }, h('h4', {}, v.label), tools),
      h('div', { class: 'radar-body' }, ...content.filter(Boolean)));
  }

  function openAdd(missing) {
    const sheet = openSheet({
      title: 'Add radar',
      content: h('div', { class: 'an-menu' }, missing.map((v) => h('button', {
        type: 'button', class: 'an-item', dataset: { radar: v.id },
        onclick: () => { sheet.close(); save([...shownCards(), v.id]); },
      }, h('span', { class: 'an-mark', 'aria-hidden': 'true' }, '+'), v.label))),
    });
  }

  function draw() {
    const ids = shownCards();
    const missing = VIEWS.filter((v) => !ids.includes(v.id));
    const add = missing.length ? h('button', { type: 'button', class: 'tool-btn tool-btn-accent radar-add', onclick: () => openAdd(missing) }, '+ Add radar') : null;
    root.replaceChildren(
      h('div', { class: 'radar-head' }, h('h3', {}, 'Radar'), add),
      ...ids.map(card));
  }
  draw();
  return root;
}
