// Add / edit a manual player (a placeholder for someone not yet in a snapshot).
// The same form opens from Squad, Shortlists and Tags (the + in the header),
// with that screen's squad, shortlist or tag preselected, and from a manual
// player's profile (Edit). Only the name is required; everything else is in
// collapsible sections and anything left blank stays unavailable.

import { h, icon } from '../dom.js';
import { openSheet } from './sheet.js';
import { toast } from './feedback.js';
import { positionGrid, POS_LABEL } from './filterSheet.js';
import {
  getCareer, getBaseModel, listTags, tagsForPlayer, planFor, appShortlistsFor,
  getManualEntry, saveManualPlayer,
} from '../../store.js';
import { keyFor } from '../../data/players.js';
import { sanitizeFields } from '../../data/manual.js';
import { ATTRIBUTE_GROUPS, HIDDEN_ATTRS, PERSONALITY_ATTRS } from '../../data/attributes.js';
import { PITCH_CODES } from '../../data/positions.js';
import { nationChoices, loadNations } from '../../data/nations.js';
import { ALL_LIST_ID } from '../../data/snapshot.js';

const SQUADS = [
  { key: '', label: 'None' },
  { key: 'first', label: 'First Team' },
  { key: 'reserve', label: 'Reserve Team' },
  { key: 'youth', label: 'Youth Team' },
];

const isoOrEmpty = (v) => (typeof v === 'string' ? v : '');
const numText = (v) => (Number.isFinite(v) ? String(v) : '');
const moneyText = (v) => (Number.isFinite(v) ? v.toLocaleString('en-GB', { maximumFractionDigits: 2 }) : '');

/**
 * @param o  id (placeholder id, to edit) or preset { squad, shortlist, tag } (to add)
 * Resolves the saved placeholder id, or null when cancelled.
 */
export async function openManualPlayerSheet(o = {}) {
  await loadNations();
  const career = getCareer();
  const model = getBaseModel();
  if (!career || !model) { toast('Import a snapshot first.', 'error'); return null; }
  const entry = o.id ? getManualEntry(o.id) : null;
  const key = entry ? keyFor(career.careerId, entry.id) : null;
  const f = sanitizeFields(entry?.fields || {});
  const plan = key ? planFor(key) || {} : {};
  const preset = o.preset || {};

  // ---- State ---------------------------------------------------------------------------
  const natural = new Set(f.natural.map((c) => c.toLowerCase()));
  const accomplished = new Set(f.accomplished.map((c) => c.toLowerCase()));
  const lists = new Set(entry ? appShortlistsFor(key) : (preset.shortlist && preset.shortlist !== ALL_LIST_ID ? [preset.shortlist] : []));
  const allTags = listTags();
  const tagNames = new Set(entry ? tagsForPlayer(key).map((t) => t.name)
    : (preset.tag ? allTags.filter((t) => t.id === preset.tag).map((t) => t.name) : []));
  const checks = []; // number fields to validate on save

  // ---- Small builders ------------------------------------------------------------------------
  const field = (label, control, cls = '') => h('label', { class: `mf-field ${cls}` }, h('span', { class: 'mf-label' }, label), control);
  const numInput = (label, value, min, max, extra = {}) => {
    const input = h('input', {
      type: 'text', inputmode: 'numeric', pattern: '[0-9]*', class: 'finput mf-num', value: numText(value),
      autocomplete: 'off', 'aria-label': label, dataset: extra.dataset || {},
    });
    checks.push({ input, label, min, max });
    return input;
  };
  // Date field: sized like the dropdowns; shows "Not set" while empty (iOS shows nothing).
  const dateInput = (label, value) => {
    const input = h('input', { type: 'date', class: 'finput mf-date', value: isoOrEmpty(value), 'aria-label': label });
    const ph = h('span', { class: 'mf-date-ph', 'aria-hidden': 'true' }, 'Not set');
    const sync = () => { ph.hidden = !!input.value; input.classList.toggle('empty', !input.value); };
    input.addEventListener('input', sync);
    input.addEventListener('change', sync);
    sync();
    const wrap = h('span', { class: 'mf-datewrap' }, input, ph);
    wrap.input = input;
    return wrap;
  };
  const group = (title, body, open = false) => h('details', { class: 'group mf-group', open }, h('summary', {}, h('span', {}, title)), h('div', { class: 'mf-body' }, body));

  // ---- Basics ------------------------------------------------------------------------------
  const nameInput = h('input', {
    type: 'text', class: 'picker-search mf-name', value: f.name || '', placeholder: 'Player name', 'aria-label': 'Name',
    autocomplete: 'off', autocapitalize: 'words', spellcheck: 'false', enterkeyhint: 'done', 'aria-required': 'true',
    oninput: () => { nameError.hidden = true; },
  });
  const nameError = h('p', { class: 'ferror', hidden: true }, 'Enter a name.');
  const natGrid = h('div');
  const accGrid = h('div');
  const drawGrids = () => {
    natGrid.replaceChildren(positionGrid((c) => natural.has(c), (c) => { if (natural.has(c)) natural.delete(c); else { natural.add(c); accomplished.delete(c); } drawGrids(); }));
    accGrid.replaceChildren(positionGrid((c) => accomplished.has(c), (c) => { if (accomplished.has(c)) accomplished.delete(c); else { accomplished.add(c); natural.delete(c); } drawGrids(); }));
  };
  drawGrids();
  const arrivalField = dateInput('Expected arrival', plan.arrival);
  const arrival = arrivalField.input;
  const presetSquad = entry ? plan.squad || '' : (SQUADS.some((s) => s.key === preset.squad) ? preset.squad : '');
  const squadSel = h('select', { class: 'select', 'aria-label': 'Planned squad' },
    SQUADS.map((s) => h('option', { value: s.key, selected: s.key === presetSquad }, s.label)));

  // Shortlists and tags: toggle chips; a new tag name can be added too.
  const chip = (label, on, toggle) => h('button', { type: 'button', class: `tchip${on ? ' on' : ''}`, 'aria-pressed': String(on), onclick: toggle }, label);
  const listHost = h('div', { class: 'tchips' });
  const drawLists = () => listHost.replaceChildren(...(model.visibleShortlists.length
    ? model.visibleShortlists.map((l) => chip(l.name, lists.has(l.id), () => { if (lists.has(l.id)) lists.delete(l.id); else lists.add(l.id); drawLists(); }))
    : [h('p', { class: 'muted small' }, 'No shortlists in this snapshot.')]));
  drawLists();
  const tagHost = h('div', { class: 'tchips' });
  const names = () => [...new Set([...allTags.map((t) => t.name), ...tagNames])].sort((a, b) => a.localeCompare(b, 'en-GB', { sensitivity: 'base', numeric: true }));
  const drawTags = () => tagHost.replaceChildren(...names().map((n) => chip(n, tagNames.has(n), () => { if (tagNames.has(n)) tagNames.delete(n); else tagNames.add(n); drawTags(); })));
  drawTags();
  const newTag = h('input', {
    type: 'text', class: 'finput mf-newtag', placeholder: 'New tag', 'aria-label': 'New tag', autocomplete: 'off', enterkeyhint: 'done',
    onkeydown: (e) => { if (e.key === 'Enter') { e.preventDefault(); addTag(); } },
  });
  const addTag = () => {
    const n = newTag.value.replace(/\s+/g, ' ').trim();
    if (!n) return;
    const existing = names().find((x) => x.toLowerCase() === n.toLowerCase());
    tagNames.add(existing || n);
    newTag.value = '';
    drawTags();
  };

  // ---- Optional sections ------------------------------------------------------------------------
  const ca = numInput('CA', f.ca, 1, 200), pa = numInput('PA', f.pa, 1, 200);
  const age = numInput('Age', f.age, 10, 60), height = numInput('Height (cm)', f.heightCm, 120, 230);
  const lf = numInput('Left foot', f.leftFoot, 1, 20), rf = numInput('Right foot', f.rightFoot, 1, 20);
  const dobField = dateInput('Date of birth', f.birthDate);
  const dob = dobField.input;
  const nations = nationChoices(career.careerId);
  const nationSel = h('select', { class: 'select', 'aria-label': 'Nationality' },
    h('option', { value: '', selected: f.nationId === null }, 'Unknown'),
    nations.map((n) => h('option', { value: String(n.id), selected: n.id === f.nationId }, `${n.flag ? `${n.flag} ` : ''}${n.name}`)));
  const club = h('input', { type: 'text', class: 'finput', value: f.clubName || '', placeholder: 'Club', 'aria-label': 'Club', autocomplete: 'off', autocapitalize: 'words' });

  const famInputs = Object.fromEntries(PITCH_CODES.map((c) => [c, numInput(`Familiarity ${POS_LABEL[c]}`, f.familiarity[c], 1, 20)]));
  const attrInputs = {};
  const persInputs = {};
  const attrGrid = (defs, store, from) => h('div', { class: 'mf-grid' }, defs.map((a) => {
    store[a.key] = numInput(a.label, from[a.key], 1, 20);
    return field(a.label, store[a.key]);
  }));

  const contractEndField = dateInput('Contract expiry', f.contractEnd);
  const contractEnd = contractEndField.input;
  const moneyInput = (label, v) => {
    const input = h('input', { type: 'text', inputmode: 'decimal', class: 'finput mf-money', value: moneyText(v), placeholder: '£', 'aria-label': label, autocomplete: 'off' });
    checks.push({ input, label, money: true });
    return input;
  };
  const salary = moneyInput('Monthly salary', f.monthlySalary), value = moneyInput('Transfer value', f.transferValue);

  const content = h('div', { class: 'view-form mf-form' },
    h('section', { class: 'fsec' }, h('h3', { class: 'fsec-title' }, 'Name'), nameInput, nameError),
    h('section', { class: 'fsec' }, h('h3', { class: 'fsec-title' }, 'Natural positions'), natGrid),
    h('section', { class: 'fsec' },
      h('div', { class: 'mf-grid mf-grid-2' },
        field('Expected arrival', arrivalField),
        field('Planned squad', squadSel))),
    h('section', { class: 'fsec' }, h('h3', { class: 'fsec-title' }, 'Shortlists'), listHost),
    h('section', { class: 'fsec' }, h('h3', { class: 'fsec-title' }, 'Tags'), tagHost,
      h('div', { class: 'mf-tagrow' }, newTag, h('button', { type: 'button', class: 'tool-btn', onclick: addTag }, 'Add'))),
    group('Ability & profile', h('div', { class: 'mf-grid' },
      field('CA', ca), field('PA', pa), field('Date of birth', dobField, 'mf-wide'), field('Age', age), field('Height (cm)', height),
      field('Left foot', lf), field('Right foot', rf), field('Nationality', nationSel, 'mf-wide'), field('Club', club, 'mf-wide'))),
    group('Other positions & familiarity', [
      h('p', { class: 'mf-sub' }, 'Accomplished positions'), accGrid,
      h('p', { class: 'mf-sub' }, 'Familiarity (1–20)'),
      h('div', { class: 'mf-grid mf-fam' }, PITCH_CODES.map((c) => field(POS_LABEL[c], famInputs[c]))),
    ]),
    ...ATTRIBUTE_GROUPS.map((g) => group(`${g.label} attributes`, attrGrid(g.attrs, attrInputs, f.attributes))),
    group('Hidden attributes', attrGrid(HIDDEN_ATTRS, attrInputs, f.attributes)),
    group('Personality', attrGrid(PERSONALITY_ATTRS, persInputs, f.personality)),
    group('Contract & value', h('div', { class: 'mf-grid' },
      field('Contract expiry', contractEndField, 'mf-wide'), field('Monthly salary (£)', salary, 'mf-wide'), field('Transfer value (£)', value, 'mf-wide'))),
    h('p', { class: 'ferror mf-error', hidden: true }),
  );
  const formError = content.querySelector('.mf-error');

  // ---- Save ------------------------------------------------------------------------------------
  const parseMoney = (s) => { const t = s.replace(/[£,\s]/g, ''); return t === '' ? null : Number(t); };
  function validate() {
    const bad = [];
    for (const c of checks) {
      const t = c.input.value.trim();
      c.input.classList.remove('invalid');
      if (!t) continue;
      if (c.money) {
        const n = parseMoney(t);
        if (!Number.isFinite(n) || n < 0) { bad.push(`${c.label}: enter an amount in pounds`); c.input.classList.add('invalid'); }
        continue;
      }
      const n = Number(t);
      if (!Number.isInteger(n) || n < c.min || n > c.max) { bad.push(`${c.label}: ${c.min}–${c.max}`); c.input.classList.add('invalid'); }
    }
    return bad;
  }
  const num = (input) => (input.value.trim() === '' ? null : Number(input.value.trim()));
  const map = (inputs) => Object.fromEntries(Object.entries(inputs).map(([k, i]) => [k, num(i)]).filter(([, v]) => v !== null));

  return new Promise((resolve) => {
    let result = null;
    let busy = false;
    const sheet = openSheet({
      title: entry ? 'Edit player' : 'Add player',
      content,
      actions: [
        { label: entry ? 'Save' : 'Add player', onClick: async (close) => {
          if (busy) return;
          const name = nameInput.value.replace(/\s+/g, ' ').trim();
          if (!name) { nameError.hidden = false; nameInput.focus(); return; }
          const bad = validate();
          if (bad.length) {
            formError.textContent = `Check ${bad.join('; ')}.`;
            formError.hidden = false;
            for (const d of content.querySelectorAll('details.mf-group')) if (d.querySelector('.invalid')) d.open = true;
            content.querySelector('.invalid')?.focus();
            return;
          }
          busy = true;
          try {
            result = await saveManualPlayer({
              id: entry?.id,
              fields: {
                name, birthDate: dob.value || null, age: num(age), nationId: nationSel.value ? Number(nationSel.value) : null,
                clubName: club.value, ca: num(ca), pa: num(pa), leftFoot: num(lf), rightFoot: num(rf), heightCm: num(height),
                natural: [...natural].map((c) => c.toUpperCase()), accomplished: [...accomplished].map((c) => c.toUpperCase()),
                familiarity: map(famInputs), attributes: map(attrInputs), personality: map(persInputs),
                contractEnd: contractEnd.value || null, monthlySalary: parseMoney(salary.value), transferValue: parseMoney(value.value),
              },
              plan: { squad: squadSel.value || null, arrival: arrival.value || null },
              shortlists: [...lists],
              tags: [...tagNames],
            });
            toast(entry ? `Saved ${name}` : `Added ${name}`);
            close();
          } catch (e) {
            busy = false;
            formError.textContent = String(e?.message || e);
            formError.hidden = false;
          }
        } },
        { label: 'Cancel', kind: 'secondary', onClick: (close) => close() },
      ],
      onClose: () => resolve(result),
    });
    sheet.el.classList.add('sheet-tall');
    if (!entry) setTimeout(() => nameInput.focus(), 80);
  });
}

/** Header button (left of Copy for ChatGPT) that opens Add player with this screen's selection. */
export function AddPlayerButton(preset = {}) {
  return h('button', {
    type: 'button', class: 'icon-btn header-action mp-add-btn', 'aria-label': 'Add player', title: 'Add player', 'aria-haspopup': 'dialog',
    onclick: () => openManualPlayerSheet({ preset }),
  }, icon('plus', 'lx-icon'));
}
