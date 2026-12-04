// Filters sheet for the Squad, Shortlists, Tags and Tactic tables. Edits a draft and
// only hands back sanitised filters on Apply.
//
// Layout: an overview of eight rows (label, current selection, chevron); each
// row opens its panel in the same sheet, with "Back to filters". One draft is
// shared by the overview and every panel; the pinned Apply button shows the
// live match count for the whole draft and commits everything at once. Different categories combine with
// AND; options inside one category match any selected option (tags can
// switch to "All selected"); every attribute condition must match.
//
// Role filters (exactly one position selected): an optional role per phase;
// each role's key attributes become editable conditions (default at least 15),
// one row per attribute even when both roles list it. They
// are ANDed with everything else. The Apply button shows a live match count.
//
// Nationality and Club: tick any countries / clubs (a club's B, II and youth sides count as the club) from those represented in the view's player
// pool (the caller supplies them; Tactic results recompute them from the draft
// position and roles). Search countries only narrows the list; ticks are kept.

import { h } from '../dom.js';
import { openSheet } from './sheet.js';
import { pickAttribute } from './attributePicker.js';
import {
  POSITION_CHOICES, FOOT_CHOICES, TIER_CHOICES, SLOT_CHOICES, OPERATORS, RANGES, ATTR_CHOICE, ATTR_SCALE,
  sanitizeFilters, conditionError, rangeError, DEFAULT_MIN_FAM, ROLE_DEFAULT_MIN, ROLE_OPERATORS,
  EXPIRY_CHOICES, MONEY_RANGES, CLAUSE_FILTERS, moneyRangeError, moneyError, matchCountry,
} from '../../data/listView.js';
import { parseMoney, formatMoneyInput, formatMoneyTyping } from '../../data/money.js';
import { PHASES, loadRoleCatalogue, positionByCode, rolesFor, resolveSavedRole, NO_ROLES_TEXT } from '../../data/roles.js';

// Familiarity codes laid out like the profile pitch (front to back).
const POS_LAYOUT = [[null, 'stc', null], ['aml', 'amc', 'amr'], ['ml', 'mc', 'mr'], ['wbl', 'dm', 'wbr'], ['dl', 'dc', 'dr'], [null, 'gk', null]];
export const POS_LABEL = Object.fromEntries(POSITION_CHOICES.map((p) => [p.code, p.label]));

/** Toggle chip, as used throughout Filters. */
export const tchip = (label, pressed, onclick, extra = {}) => h('button', {
  type: 'button', class: `tchip${pressed ? ' on' : ''}${extra.cls ? ` ${extra.cls}` : ''}`, 'aria-pressed': String(pressed),
  'aria-label': extra.aria || null, onclick,
}, label);

/** The pitch-shaped position selector shared by Filters and View. */
export const positionGrid = (isOn, onToggle) => h('div', { class: 'fpitch' }, POS_LAYOUT.map((row) => h('div', { class: 'fpitch-row' }, row.map((code) => (code
  ? tchip(POS_LABEL[code], isOn(code), () => onToggle(code), { aria: `Position ${POS_LABEL[code]}` })
  : h('span', { class: 'fpitch-gap' }))))));

/**
 * A role dropdown in the shared role-pick style.
 * @param o  roles (catalogue roles), value (id|null), noneLabel, label (aria), dataset, onChange(id|null)
 */
export function rolePickControl(o) {
  const role = o.roles.find((r) => r.id === o.value) || null;
  const select = h('select', {
    class: 'role-pick-select', 'aria-label': o.label, dataset: o.dataset || {},
    onchange: (e) => o.onChange(e.target.value || null),
  },
    h('option', { value: '', selected: !role }, o.noneLabel),
    o.roles.map((r) => h('option', { value: r.id, selected: role?.id === r.id }, r.name)));
  return h('div', { class: `role-pick${role ? '' : ' role-pick-none'}` },
    h('span', { class: 'role-pick-name' }, role ? role.name : o.noneLabel),
    h('span', { class: 'role-pick-chev', 'aria-hidden': 'true' }),
    select);
}

/** Draft role filter: ids per phase and conditions with raw text values. */
function draftRole(r) {
  return {
    position: r?.position || null,
    in_possession: r?.in_possession?.id || null,
    out_of_possession: r?.out_of_possession?.id || null,
    conds: (r?.conds || []).map((c) => ({ key: c.key, op: c.op || '', value: strOf(c.value), tendency: c.tendency })),
  };
}
/** Draft contract filters with raw text for the amounts. */
function draftContract(f) {
  return {
    expiry: f?.expiry ? String(f.expiry) : '',
    salary: (f?.salary || [null, null]).map(formatMoneyInput),
    tvalue: (f?.tvalue || [null, null]).map(formatMoneyInput),
    clauseType: f?.clause?.type || '',
    clauseMax: formatMoneyInput(f?.clause?.max ?? null),
    clauseStatus: f?.clause?.status || 'any',
  };
}
const emptyRole = (position = null) => ({ position, in_possession: null, out_of_possession: null, conds: [] });

/**
 * Number field with − and + buttons (hold to repeat). An empty or invalid field
 * starts from `start`; values stay within min–max. Typing still works.
 * @param {object} o  value (string), min, max, start, label, placeholder, disabled, onInput(string)
 */
function stepper(o) {
  const input = h('input', {
    type: 'text', inputmode: 'numeric', pattern: '[0-9]*', class: 'finput fstep-val', value: o.value,
    placeholder: o.placeholder || '', disabled: !!o.disabled, 'aria-label': o.label,
    oninput: (e) => o.onInput(e.target.value.trim()),
  });
  const step = (dir) => {
    const n = Number(input.value);
    const next = input.value.trim() === '' || !Number.isInteger(n) ? o.start : Math.min(o.max, Math.max(o.min, n + dir));
    if (String(next) === input.value) return;
    input.value = String(next);
    o.onInput(input.value);
  };
  const btn = (dir) => {
    let timer = null, count = 0;
    const stop = () => { clearTimeout(timer); timer = null; };
    const repeat = () => { step(dir); count++; timer = setTimeout(repeat, count > 8 ? 45 : 90); };
    return h('button', {
      type: 'button', class: 'fstep-btn', disabled: !!o.disabled, tabindex: '-1',
      'aria-label': `${dir < 0 ? 'Decrease' : 'Increase'} ${o.label}`,
      onpointerdown: (e) => { e.preventDefault(); step(dir); count = 0; timer = setTimeout(repeat, 420); },
      onpointerup: stop, onpointerleave: stop, onpointercancel: stop,
      onclick: (e) => { if (e.detail === 0) step(dir); }, // keyboard activation
    }, dir < 0 ? '−' : '+');
  };
  return h('div', { class: `fstep${o.disabled ? ' disabled' : ''}` }, btn(-1), input, btn(1));
}

/** Amount field with a £ prefix; typed amounts are tidied to "150,000.00" on blur. */
function moneyInput(o) {
  let prev = o.value || '';
  const input = h('input', {
    type: 'text', inputmode: 'decimal', class: 'finput fmoney-val', value: o.value,
    placeholder: o.placeholder || '', 'aria-label': o.label, autocomplete: 'off',
    // Formatted as it's typed: 1000 reads 1,000.00, one more 0 reads 10,000.00.
    onfocus: (e) => { prev = e.target.value; },
    oninput: (e) => {
      const el = e.target;
      let raw = el.value;
      let caret = el.selectionStart ?? raw.length;
      // A decimal comma from the keypad counts as the point.
      if (e.data === ',' && raw[caret - 1] === ',') raw = `${raw.slice(0, caret - 1)}.${raw.slice(caret)}`;
      const r = formatMoneyTyping(raw, caret, prev, e.inputType || '');
      el.value = r.text;
      try { el.setSelectionRange(r.caret, r.caret); } catch { /* not focused */ }
      prev = r.text;
      o.onInput(r.text);
    },
    onblur: (e) => {
      const n = parseMoney(e.target.value);
      if (n === null || Number.isNaN(n)) return;
      // Same amount, tidier text: update the draft without redrawing the buttons
      // (a redraw here would swallow a tap on Apply that caused the blur).
      e.target.value = formatMoneyInput(n);
      o.onInput(e.target.value, true);
    },
  });
  return h('div', { class: 'fmoney' }, h('span', { class: 'fmoney-cur', 'aria-hidden': 'true' }, '£'), input);
}

const ATTR_START = 10; // new attribute conditions and empty fields start here
const RANGE_START = { age: [18, 30], ca: [100, 150], pa: [100, 150] };

const toggleIn = (arr, v) => (arr.includes(v) ? arr.filter((x) => x !== v) : [...arr, v]);
const strOf = (v) => (v === null || v === undefined ? '' : String(v));
const numOrNull = (v) => (String(v).trim() === '' ? null : Number(v));

/**
 * @param {object} o  filters, tags: [{ id, name }], onApply(filters), count(filters) → number (optional),
 *   nations(filters) → [{ name, flag }] countries in the view's pool (optional)
 *   clubs(filters) → [{ name }] clubs in the view's pool (optional)
 */
export function openFilterSheet(o) {
  const f0 = sanitizeFilters(o.filters);
  // Draft keeps raw text for number inputs so mistakes can be explained, not silently fixed.
  const d = {
    positions: [...f0.positions], minFam: f0.minFam,
    ranges: Object.fromEntries(Object.keys(RANGES).map((k) => [k, [strOf(f0[k][0]), strOf(f0[k][1])]])),
    feet: [...f0.feet], tags: [...f0.tags], tagMode: f0.tagMode, tagsNot: [...f0.tagsNot],
    tiers: [...f0.tiers], slots: [...f0.slots], unassigned: f0.unassigned,
    attrs: f0.attrs.map((c) => ({ ...c, value: String(c.value) })),
    role: draftRole(f0.roles),
    ct: draftContract(f0),
    nations: [...f0.nations],
    clubs: [...(f0.clubs || [])],
  };
  const queries = { nations: '', clubs: '' }; // search text in the Nationality / Club lists: narrows the list only
  let cat = null; // role catalogue (loaded below)

  const body = h('div', { class: 'filter-form' });
  let sheet;

  const section = (title, ...children) => h('fieldset', { class: 'fsec' }, title ? h('legend', { class: 'fsec-title' }, title) : null, ...children);
  let view = 'overview';   // 'overview' or a panel id
  let overviewScroll = 0;

  function errors() {
    const out = {};
    for (const k of Object.keys(RANGES)) { const e = rangeError(k, ...d.ranges[k]); if (e) out[k] = e; }
    d.attrs.forEach((c, i) => { const e = conditionError(c); if (e) out[`attr${i}`] = e; });
    for (const k of Object.keys(MONEY_RANGES)) { const e = moneyRangeError(MONEY_RANGES[k].label, ...d.ct[k]); if (e) out[k] = e; }
    if (d.ct.clauseType) { const e = moneyError('Maximum amount', d.ct.clauseMax); if (e) out.clauseMax = e; }
    if (roleActive()) {
      for (const c of d.role.conds) {
        if (c.tendency && !c.op) continue; // unset tendency: shown, not applied
        const e = conditionError({ key: c.key, op: c.op, value: c.value });
        if (e) out[`role:${c.key}`] = e;
      }
    }
    return out;
  }

  // ---- Role filter --------------------------------------------------------------------
  const onePosition = () => (d.positions.length === 1 ? d.positions[0] : null);
  const roleOf = (phase) => (cat && d.role[phase] ? resolveSavedRole(cat, d.role.position, phase, d.role[phase]).role : null);
  /** Role filtering applies only with exactly one position and at least one role chosen. */
  const roleActive = () => !!cat && !cat.error && onePosition() === d.role.position && PHASES.some((ph) => roleOf(ph.id));

  /** Key attributes required by the chosen roles: key → { tendency, phases }. */
  function requiredAttrs() {
    const req = new Map();
    for (const ph of PHASES) {
      for (const a of roleOf(ph.id)?.attrs || []) {
        if (!a.mapped || !ATTR_CHOICE[a.key]) continue;
        const e = req.get(a.key) || { tendency: false, phases: [] };
        e.phases.push(ph.id);
        req.set(a.key, e);
      }
    }
    return req;
  }

  /**
   * Keep the role draft in step with the positions: a different single position
   * starts empty; unknown role ids are dropped; conditions follow the chosen roles
   * (shared ones keep their edited threshold; new ones get the defaults).
   */
  function syncRoles() {
    const pos = onePosition();
    if (!cat || cat.error || !pos) return;
    if (d.role.position !== pos) d.role = emptyRole(pos);
    for (const ph of PHASES) if (d.role[ph.id] && !roleOf(ph.id)) d.role[ph.id] = null;
    const old = new Map(d.role.conds.map((c) => [c.key, c]));
    d.role.conds = [...requiredAttrs()].map(([key, e]) => old.get(key)
      || (e.tendency ? { key, op: '', value: '', tendency: true } : { key, op: 'gte', value: String(ROLE_DEFAULT_MIN), tendency: false }));
  }

  function roleFilterOut() {
    if (!cat) return o.filters?.roles || null; // catalogue not loaded yet: keep what was there
    if (!roleActive()) return null;
    const pick = (ph) => { const r = roleOf(ph); return r ? { id: r.id, name: r.name } : null; };
    return {
      position: d.role.position, in_possession: pick('in_possession'), out_of_possession: pick('out_of_possession'),
      conds: d.role.conds.map((c) => ({ key: c.key, op: c.op || null, value: c.op && c.value !== '' ? Number(c.value) : null, tendency: c.tendency })),
    };
  }

  function roleSection() {
    const pos = onePosition();
    const hint = (t) => h('div', { class: 'frole' }, h('p', { class: 'fsub' }, 'Roles'), h('p', { class: 'fhint frole-hint' }, t));
    if (!pos) return null; // role selectors appear with exactly one position
    if (!cat) return hint('Loading roles…');
    if (cat.error) return hint(cat.error);
    if (!positionByCode(cat, pos)) return hint(`The role catalogue has no roles for ${POS_LABEL[pos]}.`);
    const picks = h('div', { class: 'frole-picks' }, PHASES.map((ph) => {
      const role = roleOf(ph.id);
      if (!rolesFor(cat, pos, ph.id).length) {
        return h('div', { class: 'frole-col', 'data-phase': ph.id }, h('p', { class: 'frole-phase' }, ph.label), h('p', { class: 'role-none muted small' }, NO_ROLES_TEXT));
      }
      return h('div', { class: 'frole-col', 'data-phase': ph.id },
        h('p', { class: 'frole-phase' }, ph.label),
        rolePickControl({
          roles: rolesFor(cat, pos, ph.id), value: role?.id || null, noneLabel: 'Any role', label: `${ph.label} role`,
          dataset: { roleFilter: ph.id }, onChange: (id) => { d.role[ph.id] = id; render(); },
        }));
    }));
    const req = requiredAttrs();
    const rows = d.role.conds.map((c) => {
      const phases = req.get(c.key)?.phases || [];
      const where = phases.length === 2 ? 'Both phases' : PHASES.find((ph) => ph.id === phases[0])?.label || '';
      const label = ATTR_CHOICE[c.key].label;
      const value = stepper({
        value: c.value, min: ATTR_SCALE.min, max: ATTR_SCALE.max, start: c.tendency ? ATTR_START : ROLE_DEFAULT_MIN,
        disabled: !c.op, label: `${label} value (${ATTR_SCALE.min}–${ATTR_SCALE.max})`, placeholder: c.op ? '' : '—',
        onInput: (v) => { c.value = v; updateErrors(); },
      });
      const op = h('select', {
        class: 'select select-sm fcond-op', 'aria-label': `${label} operator`,
        onchange: (e) => {
          c.op = e.target.value;
          if (!c.op) c.value = '';
          else if (c.value === '') c.value = String(ATTR_START);
          render();
        },
      },
        c.tendency ? h('option', { value: '', selected: !c.op }, 'Not set') : null,
        ROLE_OPERATORS.map((x) => h('option', { value: x.id, selected: x.id === c.op }, x.label)));
      return h('div', { class: 'fcond frole-cond', 'data-key': c.key },
        h('div', { class: 'fcond-main frole-main' },
          h('span', { class: 'frole-attr' }, label,
            h('span', { class: `frole-where${phases.length === 2 ? ' both' : ''}` }, c.tendency ? `${where} · tendency` : where)),
          op, value),
        h('p', { class: 'ferror', dataset: { err: `role:${c.key}` }, role: 'alert', hidden: true }));
    });
    return h('div', { class: 'frole' },
      h('p', { class: 'fsub' }, 'Roles'),
      picks,
      rows.length ? h('div', { class: 'fconds frole-conds', 'aria-label': 'Role key attributes' }, rows) : null);
  }

  function positionsSection() {
    const grid = positionGrid((code) => d.positions.includes(code), (code) => { d.positions = toggleIn(d.positions, code); render(); });
    const fam = h('select', {
      class: 'select select-sm', id: 'f-minfam', 'aria-label': 'Minimum familiarity',
      onchange: (e) => { d.minFam = Number(e.target.value); updateErrors(); },
    }, Array.from({ length: 20 }, (_, i) => i + 1).map((n) => h('option', { value: n, selected: n === d.minFam }, String(n))));
    return section(null,
      grid,
      d.positions.length ? h('div', { class: 'frow' }, h('label', { class: 'muted small', for: 'f-minfam' }, 'Minimum familiarity (1–20)'), fam) : null,
      roleSection());
  }

  function rangeSection(k) {
    const r = RANGES[k];
    const input = (i, label) => stepper({
      value: d.ranges[k][i], min: r.min, max: r.max, start: RANGE_START[k]?.[i] ?? r.min,
      placeholder: i === 0 ? 'Min' : 'Max', label: `${r.label} ${label}`,
      onInput: (v) => { d.ranges[k][i] = v; updateErrors(); },
    });
    return h('div', { class: 'frange' },
      h('span', { class: 'frange-label' }, r.label),
      input(0, 'minimum'), h('span', { class: 'muted' }, '–'), input(1, 'maximum'),
      h('p', { class: 'ferror', dataset: { err: k }, role: 'alert', hidden: true }));
  }

  function tagsSection() {
    if (!o.tags.length) return section(null, h('p', { class: 'fhint' }, 'No tags yet. Add tags from a player’s profile.'));
    // A tag is either required (Tagged) or excluded (Not tagged), never both.
    const pick = (key, other, id) => { d[key] = toggleIn(d[key], id); d[other] = d[other].filter((x) => x !== id); render(); };
    return section(null,
      h('p', { class: 'fsub' }, 'Tagged'),
      h('div', { class: 'tchips' }, o.tags.map((t) => tchip(t.name, d.tags.includes(t.id), () => pick('tags', 'tagsNot', t.id)))),
      h('div', { class: 'seg', role: 'radiogroup', 'aria-label': 'Tag matching' },
        ['any', 'all'].map((m) => h('button', {
          type: 'button', role: 'radio', 'aria-checked': String(d.tagMode === m), class: `seg-btn${d.tagMode === m ? ' on' : ''}`,
          onclick: () => { d.tagMode = m; render(); },
        }, m === 'any' ? 'Any selected' : 'All selected'))),
      h('p', { class: 'fsub ftags-not' }, 'Not tagged'),
      h('div', { class: 'tchips' }, o.tags.map((t) => tchip(t.name, d.tagsNot.includes(t.id), () => pick('tagsNot', 'tags', t.id), { cls: 'tchip-not', aria: `Not tagged ${t.name}` }))));
  }

  function lineupSection() {
    return section(null,
      h('p', { class: 'fsub' }, 'Default lineups'),
      h('div', { class: 'tchips' },
        TIER_CHOICES.map((t) => tchip(t.label, d.tiers.includes(t.tier), () => { d.tiers = toggleIn(d.tiers, t.tier).sort(); render(); }, { cls: `tier t${t.tier}` })),
        tchip('Not assigned', d.unassigned, () => { d.unassigned = !d.unassigned; render(); }, { cls: 'tier t0' })),
      h('p', { class: 'fsub' }, 'Slots'),
      h('div', { class: 'tchips' }, SLOT_CHOICES.map((s) => tchip(s, d.slots.includes(s), () => { d.slots = toggleIn(d.slots, s); render(); }, { aria: `Slot ${s}` }))),
      h('p', { class: 'fhint' }, 'With a lineup and a slot chosen, both must match the same assignment.'));
  }

  function attrsSection() {
    const rows = d.attrs.map((c, i) => h('div', { class: 'fcond' },
      h('div', { class: 'fcond-main' },
        h('button', {
          type: 'button', class: 'fcond-attr', 'aria-label': `Attribute: ${ATTR_CHOICE[c.key]?.label || 'choose'}`,
          onclick: async () => {
            const key = await pickAttribute({ title: 'Choose attribute' });
            if (key) { c.key = key; render(); }
          },
        }, ATTR_CHOICE[c.key]?.label || 'Choose…'),
        h('select', { class: 'select select-sm fcond-op', 'aria-label': 'Operator', onchange: (e) => { c.op = e.target.value; updateErrors(); } },
          OPERATORS.map((op) => h('option', { value: op.id, selected: op.id === c.op }, op.label))),
        stepper({
          value: c.value, min: ATTR_SCALE.min, max: ATTR_SCALE.max, start: ATTR_START,
          label: `${ATTR_CHOICE[c.key]?.label || 'Attribute'} value (${ATTR_SCALE.min}–${ATTR_SCALE.max})`,
          onInput: (v) => { c.value = v; updateErrors(); },
        }),
        h('button', { type: 'button', class: 'chip-x', 'aria-label': `Remove condition ${i + 1}`, onclick: () => { d.attrs.splice(i, 1); render(); } }, '×')),
      h('p', { class: 'ferror', dataset: { err: `attr${i}` }, role: 'alert', hidden: true })));
    return section(null,
      rows.length ? h('div', { class: 'fconds' }, rows) : null,
      h('button', {
        type: 'button', class: 'tool-btn fadd',
        onclick: async () => {
          const key = await pickAttribute({ title: 'Add condition' });
          if (key) { d.attrs.push({ key, op: 'gte', value: String(ATTR_START) }); render(); }
        },
      }, '+ Add condition'));
  }

  function contractSection() {
    const c = d.ct;
    const field = (label, id, control) => h('div', { class: 'frow fct-row' }, h('label', { class: 'fct-label', for: id }, label), control);
    const expiry = h('select', {
      class: 'select select-sm', id: 'f-expiry', 'aria-label': 'Contract expiry',
      onchange: (e) => { c.expiry = e.target.value; updateErrors(); },
    }, h('option', { value: '', selected: !c.expiry }, 'Any'),
      EXPIRY_CHOICES.map((m) => h('option', { value: String(m), selected: c.expiry === String(m) }, `Within ${m} months`)));
    const range = (k) => h('div', { class: 'fmrange' },
      h('span', { class: 'fct-label' }, MONEY_RANGES[k].label),
      h('div', { class: 'fmrange-inputs' },
        moneyInput({ value: c[k][0], placeholder: 'Min', label: `${MONEY_RANGES[k].label} minimum`, onInput: (v, tidy) => { c[k][0] = v; if (!tidy) updateErrors(); } }),
        h('span', { class: 'muted' }, '–'),
        moneyInput({ value: c[k][1], placeholder: 'Max', label: `${MONEY_RANGES[k].label} maximum`, onInput: (v, tidy) => { c[k][1] = v; if (!tidy) updateErrors(); } })),
      h('p', { class: 'ferror', dataset: { err: k }, role: 'alert', hidden: true }));
    const type = h('select', {
      class: 'select select-sm', id: 'f-clause', 'aria-label': 'Release clause type',
      onchange: (e) => { c.clauseType = e.target.value; if (c.clauseType !== 'relegation') c.clauseStatus = 'any'; render(); },
    }, h('option', { value: '', selected: !c.clauseType }, 'Not required'),
      CLAUSE_FILTERS.map((t) => h('option', { value: t.id, selected: c.clauseType === t.id }, t.label)));
    const clauseExtra = c.clauseType ? h('div', { class: 'fclause' },
      h('div', { class: 'fmrange' },
        h('span', { class: 'fct-label' }, 'Maximum amount'),
        h('div', { class: 'fmrange-inputs single' },
          moneyInput({ value: c.clauseMax, placeholder: 'Any amount', label: 'Release clause maximum amount', onInput: (v, tidy) => { c.clauseMax = v; if (!tidy) updateErrors(); } })),
        h('p', { class: 'ferror', dataset: { err: 'clauseMax' }, role: 'alert', hidden: true })),
      c.clauseType === 'relegation' ? field('Relegation clause status', 'f-clause-status', h('select', {
        class: 'select select-sm', id: 'f-clause-status', 'aria-label': 'Relegation clause status',
        onchange: (e) => { c.clauseStatus = e.target.value; updateErrors(); },
      }, [['any', 'Any status'], ['active', 'Confirmed active only']].map(([v, label]) => h('option', { value: v, selected: c.clauseStatus === v }, label)))) : null) : null;
    return h('fieldset', { class: 'fsec fsec-contract' },
      field('Contract expiry', 'f-expiry', expiry),
      range('salary'),
      range('tvalue'),
      field('Release clause', 'f-clause', type),
      clauseExtra);
  }

  // ---- Nationality and club: tick-lists of what the view's players have -----------------------
  let natOptions = [];
  let clubOptions = [];
  /** Recompute the countries / clubs on offer (Tactic results: from the draft position/roles) and drop ticks they lose. */
  function syncNations() {
    natOptions = o.nations ? o.nations(draftFilters()) : [];
    const have = new Set(natOptions.map((n) => n.name));
    d.nations = d.nations.filter((n) => have.has(n));
    clubOptions = o.clubs ? o.clubs(draftFilters()) : [];
    const haveClub = new Set(clubOptions.map((c) => c.name));
    d.clubs = d.clubs.filter((n) => haveClub.has(n));
  }

  /**
   * A searchable list of tick boxes (A–Z); none ticked = everyone. Returns
   * { head, body }: the count, Clear and search go in the panel's sticky header.
   * Searching narrows the list but ticked items stay visible and stay ticked.
   */
  function checklistPanel(c) {
    const ticked = () => d[c.key];
    if (!c.options.length) return { head: null, body: section(null, h('p', { class: 'fhint' }, c.noneText)) };
    const countEl = h('span', { class: 'fnat-count' });
    const clearBtn = h('button', { type: 'button', class: 'chip-clear fnat-clear', onclick: () => { d[c.key] = []; list.querySelectorAll('input').forEach((i) => { i.checked = false; }); filterList(); updateCount(); } }, 'Clear');
    const setCount = () => {
      countEl.textContent = ticked().length ? `${ticked().length} selected` : c.anyText;
      countEl.classList.toggle('on', ticked().length > 0);
      clearBtn.hidden = !ticked().length;
    };
    const updateCount = () => { setCount(); updateErrors(); }; // updateErrors refreshes the Apply count
    const list = h('div', { class: 'fnat-list', role: 'group', 'aria-label': c.listLabel });
    const empty = h('p', { class: 'fhint fnat-none', hidden: true }, c.noMatchText);
    const rows = c.options.map((n) => {
      const box = h('input', {
        type: 'checkbox', class: 'fnat-box', checked: ticked().includes(n.name), value: n.name,
        onchange: (e) => { d[c.key] = e.target.checked ? [...new Set([...ticked(), n.name])] : ticked().filter((x) => x !== n.name); updateCount(); },
      });
      const row = h('label', { class: 'fnat-row', dataset: { [c.dataKey]: n.name } },
        box,
        c.flags ? h('span', { class: 'fnat-flag', 'aria-hidden': 'true' }, n.flag || '') : null,
        h('span', { class: 'fnat-name' }, n.name));
      return { n, row };
    });
    list.append(...rows.map((x) => x.row));
    function filterList() {
      let shown = 0;
      for (const { n, row } of rows) {
        const ok = matchCountry(n.name, queries[c.key]) || ticked().includes(n.name);
        row.hidden = !ok;
        if (ok) shown++;
      }
      empty.hidden = shown > 0;
    }
    const search = h('input', {
      type: 'search', class: 'finput fnat-search', placeholder: c.searchText, 'aria-label': c.searchText, value: queries[c.key],
      autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', enterkeyhint: 'search',
      oninput: (e) => { queries[c.key] = e.target.value; filterList(); },
      onkeydown: (e) => { if (e.key === 'Enter') { e.preventDefault(); e.target.blur(); } },
    });
    search.value = queries[c.key];
    filterList();
    setCount();
    const body = h('fieldset', { class: `fsec ${c.cls}` }, list, empty);
    const head = h('div', { class: `fpanel-tools ${c.cls}` }, h('div', { class: 'fnat-head' }, countEl, clearBtn), search);
    return { head, body };
  }

  const nationalityPanel = () => checklistPanel({
    key: 'nations', options: natOptions, flags: true, dataKey: 'country', cls: 'fsec-nat',
    anyText: 'Any nationality', searchText: 'Search countries', listLabel: 'Countries',
    noneText: 'No nationalities recorded for these players.', noMatchText: 'No countries match.',
  });
  const clubPanel = () => checklistPanel({
    key: 'clubs', options: clubOptions, flags: false, dataKey: 'club', cls: 'fsec-club',
    anyText: 'Any club', searchText: 'Search clubs', listLabel: 'Clubs',
    noneText: 'No clubs recorded for these players.', noMatchText: 'No clubs match.',
  });

  // ---- Overview: a 2×4 grid of filter groups, with the active values listed underneath ------------------------
  const money = (n) => {
    const t = (v) => String(Math.round(v * 100) / 100);
    return n >= 1e6 ? `£${t(n / 1e6)}m` : n >= 1e3 ? `£${t(n / 1e3)}k` : `£${t(n)}`;
  };
  const range = (label, [lo, hi], fmt = String) => (lo !== null && hi !== null
    ? (lo === hi ? `${label} ${fmt(lo)}` : `${label} ${fmt(lo)}–${fmt(hi)}`)
    : lo !== null ? `${label} ≥ ${fmt(lo)}` : hi !== null ? `${label} ≤ ${fmt(hi)}` : null);
  /** "France, Brazil +3" */
  const shortList = (names, n = 2) => (names.length > n ? `${names.slice(0, n).join(', ')} +${names.length - n}` : names.join(', '));
  const OP_SYM = Object.fromEntries(OPERATORS.map((x) => [x.id, x.symbol]));

  // Overview pictograms: one outline set (24-unit grid, same stroke, round ends), drawn
  // with currentColor so the row's state colours them. Decorative: the label names the row.
  const svg = (inner) => `<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${inner}</svg>`;
  const FILTER_ICONS = {
    position: svg('<rect x="2.5" y="5" width="19" height="14" rx="1.6"/><path d="M12 5v14M2.5 9.2h2.6v5.6H2.5M21.5 9.2h-2.6v5.6h2.6"/><circle cx="12" cy="12" r="2.6"/>'),
    ability: svg('<rect x="2.5" y="5" width="19" height="14" rx="2"/><circle cx="8.6" cy="10.3" r="2"/><path d="M5.6 16.4c.5-1.8 1.6-2.7 3-2.7s2.5.9 3 2.7M14.2 10.6h4.8M14.2 13.6h3.6"/>'),
    nations: svg('<circle cx="12" cy="12" r="9"/><ellipse cx="12" cy="12" rx="4" ry="9"/><path d="M3 12h18M4.6 7.4h14.8M4.6 16.6h14.8M12 3v18"/>'),
    clubs: svg('<path d="M12 3l7 2.6v5.6c0 4.5-2.9 8.1-7 9.8-4.1-1.7-7-5.3-7-9.8V5.6z"/>'),
    tags: svg('<path d="M13.4 3.5h6.1a1 1 0 011 1v6.1a1 1 0 01-.3.7l-8.8 8.8a1 1 0 01-1.4 0l-6.1-6.1a1 1 0 010-1.4l8.8-8.8a1 1 0 01.7-.3z"/><circle cx="16.6" cy="7.4" r="1.4"/>'),
    lineups: svg('<circle cx="9" cy="5.8" r="1.9"/><circle cx="15" cy="5.8" r="1.9"/><circle cx="5.6" cy="12" r="1.9"/><circle cx="12" cy="12" r="1.9"/><circle cx="18.4" cy="12" r="1.9"/><circle cx="9" cy="18.2" r="1.9"/><circle cx="15" cy="18.2" r="1.9"/>'),
    contract: svg('<path d="M12.5 21H6a1 1 0 01-1-1V4a1 1 0 011-1h7.5L18 7.5v3"/><path d="M13.5 3v4.5H18M8 10.5h6M8 13.5h4"/><path d="M19.4 12.6l1.6 1.6-6.1 6.1-2.3.7.7-2.3z"/>'),
    attrs: svg('<path d="M12 3l8.6 6.2-3.3 10.1H6.7L3.4 9.2z"/><path d="M12 12l0-9M12 12l8.6-2.8M12 12l5.3 7.3M12 12l-5.3 7.3M12 12L3.4 9.2"/><path d="M12 7.4l4.5 3.1-2 5.4-5.3-.8-1.3-4.8z"/>'),
  };
  const filterIcon = (id) => {
    const el = h('span', { class: 'fov-icon', 'aria-hidden': 'true' });
    el.innerHTML = FILTER_ICONS[id] || '';
    return el;
  };

  const PANELS = [
    { id: 'position', label: 'Position & roles', errs: (k) => k.startsWith('role:'),
      summary: (f) => {
        if (!f.positions.length) return null;
        const parts = [shortList(f.positions.map((c) => POS_LABEL[c]), 3)];
        if (f.minFam !== DEFAULT_MIN_FAM) parts.push(`Fam ≥ ${f.minFam}`);
        if (f.roles) parts.push([f.roles.in_possession?.name, f.roles.out_of_possession?.name].filter(Boolean).join(' / '));
        return parts.join(' · ');
      },
      body: () => positionsSection() },
    { id: 'ability', label: 'Player profile', errs: (k) => k in RANGES,
      summary: (f) => [...Object.keys(RANGES).map((k) => range(RANGES[k].label, f[k])), f.feet.length ? f.feet.join(', ') : null].filter(Boolean).join(' · ') || null,
      body: () => [section(null, ...Object.keys(RANGES).map(rangeSection)),
        section('Preferred foot', h('div', { class: 'tchips' }, FOOT_CHOICES.map((x) => tchip(x, d.feet.includes(x), () => { d.feet = toggleIn(d.feet, x); render(); }))))] },
    o.nations ? { id: 'nations', label: 'Nationality', summary: (f) => (f.nations.length ? shortList(f.nations) : null), checklist: () => nationalityPanel() } : null,
    o.clubs ? { id: 'clubs', label: 'Club', summary: (f) => (f.clubs.length ? shortList(f.clubs) : null), checklist: () => clubPanel() } : null,
    { id: 'tags', label: 'Tags',
      summary: (f) => {
        const name = (id) => o.tags.find((t) => t.id === id)?.name || 'Deleted tag';
        const parts = [];
        if (f.tags.length) parts.push(`${shortList(f.tags.map(name))}${f.tags.length > 1 ? ` · ${f.tagMode === 'all' ? 'All' : 'Any'}` : ''}`);
        if (f.tagsNot.length) parts.push(`Not ${shortList(f.tagsNot.map(name))}`);
        return parts.join(' · ') || null;
      },
      body: () => tagsSection() },
    { id: 'lineups', label: 'Lineups',
      summary: (f) => [
        f.tiers.length ? f.tiers.map((t) => TIER_CHOICES.find((c) => c.tier === t).label).join(', ') : null,
        f.unassigned ? 'Not assigned' : null,
        f.slots.length ? shortList(f.slots, 3) : null,
      ].filter(Boolean).join(' · ') || null,
      body: () => lineupSection() },
    { id: 'contract', label: 'Contract & transfer', errs: (k) => k in MONEY_RANGES || k === 'clauseMax',
      summary: (f) => {
        const parts = [
          f.expiry ? `Expires ≤ ${f.expiry}m` : null,
          range('Salary', f.salary, money), range('Value', f.tvalue, money),
        ];
        if (f.clause) {
          const t = CLAUSE_FILTERS.find((x) => x.id === f.clause.type);
          const what = t.id === 'any' ? 'Clause' : `${t.label} clause${f.clause.status === 'active' ? ' (active)' : ''}`;
          parts.push(f.clause.max === null ? what : `${what} ≤ ${money(f.clause.max)}`);
        }
        return parts.filter(Boolean).join(' · ') || null;
      },
      body: () => contractSection() },
    { id: 'attrs', label: 'Attributes', errs: (k) => /^attr\d/.test(k),
      summary: (f) => (f.attrs.length ? shortList(f.attrs.map((c) => `${ATTR_CHOICE[c.key].label} ${OP_SYM[c.op]} ${c.value}`)) : null),
      body: () => attrsSection() },
  ].filter(Boolean);
  const panelById = (id) => PANELS.find((x) => x.id === id);

  function open(id) {
    overviewScroll = sheet?.el.scrollTop ?? 0;
    view = id;
    render();
    if (sheet) sheet.el.scrollTop = 0;
    sheet?.el.querySelector('.fback')?.focus({ preventScroll: true });
  }
  function back() {
    view = 'overview';
    render();
    if (sheet) sheet.el.scrollTop = overviewScroll;
    sheet?.el.querySelector(`.fov-tile[data-panel="${CSS.escape(String(lastPanel))}"]`)?.focus({ preventScroll: true });
  }
  let lastPanel = null;

  // Long selections stay compact: each group is already shortened ("France, Brazil +3"),
  // and past MAX_PARTS the rest folds into "+N more".
  const MAX_PARTS = 6;
  function overview() {
    const f = draftFilters();
    const errs = errors();
    const parts = [];
    const tiles = PANELS.map((pnl) => {
      const bad = pnl.errs && Object.keys(errs).some(pnl.errs);
      const text = bad ? null : pnl.summary(f);
      if (bad) parts.push(h('span', { class: 'fov-part bad' }, `Check ${pnl.label.toLowerCase()}`));
      else if (text) parts.push(...text.split(' · ').map((x) => h('span', { class: 'fov-part' }, x)));
      return h('button', {
        type: 'button', class: `fov-tile${bad ? ' bad' : text ? ' on' : ''}`, role: 'listitem', dataset: { panel: pnl.id },
        'aria-label': `${pnl.label}: ${bad ? 'check values' : text || 'any'}`,
        onclick: () => { lastPanel = pnl.id; open(pnl.id); },
      },
        // Grey when unset, orange when it restricts, red on an invalid value.
        Object.assign(filterIcon(pnl.id), { className: `fov-icon${bad ? ' bad' : text ? ' on' : ''}` }),
        h('span', { class: 'fov-label' }, pnl.label));
    });
    const grid = h('div', { class: 'fov', role: 'list' }, tiles);
    if (!parts.length) return grid;
    const shown = parts.length > MAX_PARTS ? [...parts.slice(0, MAX_PARTS - 1), h('span', { class: 'fov-part more' }, `+${parts.length - MAX_PARTS + 1} more`)] : parts;
    const sep = () => h('span', { class: 'fov-sep', 'aria-hidden': 'true' }, ' · ');
    return [grid, h('div', { class: 'fov-active' },
      h('div', { class: 'fov-active-title' }, 'Active filters'),
      h('div', { class: 'fov-active-list' }, shown.flatMap((x, i) => (i ? [sep(), x] : [x]))))];
  }

  function header(pnl, tools) {
    if (!pnl) {
      return h('div', { class: 'fhead' },
        h('div', { class: 'fhead-row' },
          h('h2', { class: 'fhead-title' }, 'Filters'),
          h('button', { type: 'button', class: 'chip-clear fclear-all', onclick: clearAll }, 'Clear all')));
    }
    return h('div', { class: 'fhead' },
      h('button', { type: 'button', class: 'fback', onclick: back }, h('span', { class: 'fback-chev', 'aria-hidden': 'true' }), 'Back to filters'),
      h('h2', { class: 'fhead-title' }, pnl.label),
      tools || null);
  }

  function clearAll() {
    Object.assign(d, { positions: [], minFam: DEFAULT_MIN_FAM, feet: [], tags: [], tagMode: 'any', tagsNot: [], tiers: [], slots: [], unassigned: false, attrs: [], role: emptyRole(), ct: draftContract(null), nations: [], clubs: [],
      ranges: Object.fromEntries(Object.keys(RANGES).map((k) => [k, ['', '']])) });
    render();
  }

  function updateErrors() {
    const errs = errors();
    body.querySelectorAll('.ferror').forEach((el) => {
      const msg = errs[el.dataset.err] || '';
      el.textContent = msg;
      el.hidden = !msg;
    });
    sheet?.setActions(actions(Object.keys(errs).length > 0));
  }

  function render() {
    const scroll = sheet?.el.scrollTop ?? 0;
    syncRoles();
    syncNations();
    const pnl = view === 'overview' ? null : panelById(view);
    if (!pnl) {
      body.replaceChildren(header(null), ...[].concat(overview()));
    } else if (pnl.checklist) {
      const { head, body: list } = pnl.checklist();
      body.replaceChildren(header(pnl, head), list);
    } else {
      const content = pnl.body();
      body.replaceChildren(header(pnl), ...[].concat(content).filter(Boolean));
    }
    body.dataset.view = view;
    updateErrors();
    if (sheet) sheet.el.scrollTop = scroll;
  }

  function draftFilters() {
    const out = {
      positions: d.positions, minFam: d.minFam,
      feet: d.feet, tags: d.tags, tagMode: d.tagMode, tagsNot: d.tagsNot,
      tiers: d.tiers, slots: d.slots, unassigned: d.unassigned,
      attrs: d.attrs.map((c) => ({ key: c.key, op: c.op, value: Number(c.value) })),
    };
    for (const k of Object.keys(RANGES)) out[k] = d.ranges[k].map(numOrNull);
    out.roles = roleFilterOut();
    const money = (v) => { const n = parseMoney(v); return Number.isNaN(n) ? null : n; };
    out.expiry = d.ct.expiry ? Number(d.ct.expiry) : null;
    for (const k of Object.keys(MONEY_RANGES)) out[k] = d.ct[k].map(money);
    out.clause = d.ct.clauseType ? { type: d.ct.clauseType, max: money(d.ct.clauseMax), status: d.ct.clauseStatus } : null;
    out.nations = d.nations;
    out.clubs = d.clubs;
    return sanitizeFilters(out);
  }

  function apply(close) {
    if (Object.keys(errors()).length) return updateErrors();
    o.onApply(draftFilters());
    close();
  }

  function applyLabel() {
    if (!o.count) return 'Apply filters';
    const n = o.count(draftFilters());
    // The count sits on a second line under “Apply filters” (CSS); the dot is for screen readers / copy.
    return ['Apply filters', h('span', { class: 'apply-count' }, h('span', { class: 'apply-dot' }, '\u00a0·\u00a0'), `${n} match${n === 1 ? '' : 'es'}`)];
  }

  function actions(hasErrors) {
    return [{ label: hasErrors ? 'Fix the highlighted values' : applyLabel(), disabled: hasErrors, onClick: apply }];
  }

  sheet = openSheet({ title: null, content: body, actions: actions(false), label: 'Filters' });
  sheet.el.classList.add('sheet-tall', 'sheet-filters');
  render();
  loadRoleCatalogue().then((c) => { cat = c; if (sheet.el.isConnected) render(); });
}
