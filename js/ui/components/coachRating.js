// Coaching rating display: the coloured rating chip, the Effective/Potential
// and Stars/Score toggles (one global pref shared by My Club and profiles),
// and the sheet for typing in the human manager's coaching attributes.

import { h } from '../dom.js';
import { getPrefSync, setPref, getCoachAttrs, setCoachAttrs } from '../../store.js';
import { openSheet } from './sheet.js';
import { ratingBand, COACH_ATTRS } from '../../data/coachRatings.js';
import { STAFF_ATTR_BY_KEY } from '../../data/staff.js';

const PREF = 'coachRatings';
export function ratingPrefs() {
  const p = getPrefSync(PREF, null) || {};
  return { view: p.view === 'potential' ? 'potential' : 'effective', unit: p.unit === 'score' ? 'score' : 'stars' };
}
export const setRatingPrefs = (patch) => setPref(PREF, { ...ratingPrefs(), ...patch });

const starText = (s) => `${Number.isInteger(s) ? s : s.toFixed(1)}★`;

/**
 * A rating chip: stars ("4.5★") or score ("86"), coloured by band, text always
 * present. o: { score, stars, unit, muted, both (stars and score), label (prefix), cls }
 */
export function ratingChip(o) {
  const na = o.score === null || o.score === undefined;
  const band = na ? 'none' : ratingBand(o.stars);
  const txt = na ? 'N/A' : o.both ? `${starText(o.stars)} ${o.score}` : o.unit === 'score' ? String(o.score) : starText(o.stars);
  return h('span', {
    class: `cr cr-${band}${o.muted ? ' cr-muted' : ''}${o.cls ? ` ${o.cls}` : ''}`,
    dataset: { score: na ? '' : String(o.score), stars: na ? '' : String(o.stars) },
    'aria-label': na ? `${o.label ? `${o.label} ` : ''}not available` : `${o.label ? `${o.label} ` : ''}${o.stars} stars, ${o.score} out of 100`,
  }, o.label ? h('span', { class: 'cr-pre' }, o.label) : null, txt);
}

/** A two-option segmented control. */
export function seg2(id, label, options, value, onPick) {
  return h('div', { class: 'seg seg-fill cr-seg', id, role: 'radiogroup', 'aria-label': label }, options.map(([v, text]) => h('button', {
    type: 'button', role: 'radio', class: `seg-btn${v === value ? ' on' : ''}`, 'aria-checked': String(v === value), dataset: { v },
    onclick: () => { if (v !== value) onPick(v); } }, text)));
}

/** Sheet to enter, edit or remove manual coaching attributes for one person. Only attributes the import lacks are editable. */
export function openCoachAttrsSheet({ sid, name, imported }) {
  const saved = getCoachAttrs(sid);
  const keys = COACH_ATTRS.filter((k) => !(Number.isInteger(imported?.[k]) && imported[k] >= 1 && imported[k] <= 20));
  const inputs = new Map();
  const err = h('p', { class: 'cr-err', role: 'alert', hidden: true });
  const rows = keys.map((k) => {
    const input = h('input', { type: 'text', inputmode: 'numeric', pattern: '[0-9]*', class: 'finput cr-in', id: `cra-${k}`, value: saved[k] ?? '', autocomplete: 'off', maxlength: 2 });
    inputs.set(k, input);
    return h('label', { class: 'cr-field', for: `cra-${k}` }, h('span', {}, STAFF_ATTR_BY_KEY[k].label), input);
  });
  const read = () => {
    const out = {}; const bad = [];
    for (const [k, el] of inputs) {
      const t = el.value.trim();
      if (!t) continue;
      const v = Number(t);
      if (!/^\d+$/.test(t) || v < 1 || v > 20) bad.push(STAFF_ATTR_BY_KEY[k].label); else out[k] = v;
    }
    return { out, bad };
  };
  const has = Object.keys(saved).length > 0;
  openSheet({
    title: `${name}: coaching attributes`,
    content: [h('div', { class: 'cr-fields' }, rows), err],
    actions: [
      { label: 'Save', onClick: async (close) => {
        const { out, bad } = read();
        if (bad.length) { err.textContent = `1 to 20 only: ${bad.join(', ')}.`; err.hidden = false; return; }
        await setCoachAttrs(sid, out); close();
      } },
      has ? { label: 'Remove', kind: 'danger', onClick: async (close) => { await setCoachAttrs(sid, null); close(); } } : null,
      { label: 'Cancel', kind: 'secondary', onClick: (close) => close() },
    ].filter(Boolean),
  });
}

const STAR = 'M12 2.6l2.9 5.9 6.5.9-4.7 4.6 1.1 6.5L12 17.4l-5.8 3.1 1.1-6.5L2.6 9.4l6.5-.9z';
let starUid = 0;
/** Five drawn stars (full, half, empty) in the rating's colour; none when there's no rating. */
export function starIcons(stars) {
  if (!Number.isFinite(stars)) return h('span', { class: 'cr-stars cr-stars-none', 'aria-label': 'No rating' }, '–');
  const id = `crs${++starUid}`;
  const svg = [0, 1, 2, 3, 4].map((i) => {
    const fill = Math.max(0, Math.min(1, stars - i));
    return `<svg viewBox="0 0 24 24" aria-hidden="true"><defs><clipPath id="${id}-${i}"><rect x="0" y="0" width="${24 * fill}" height="24"/></clipPath></defs>`
      + `<path d="${STAR}" class="cr-star-bg"/>${fill ? `<path d="${STAR}" class="cr-star-fg" clip-path="url(#${id}-${i})"/>` : ''}</svg>`;
  }).join('');
  const el = h('span', { class: `cr-stars cr-${ratingBand(stars)}`, role: 'img', 'aria-label': `${stars} stars`, dataset: { stars: String(stars) } });
  el.innerHTML = svg;
  return el;
}
