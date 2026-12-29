// Contract sheet on the player profile: Contract (expiry + time remaining,
// monthly salary) and Transfer (asking price, release clauses), all from the
// profile's snapshot. Amounts are rounded up for display (money.js).

import { h, DASH, icon } from '../dom.js';
import { openSheet } from './sheet.js';
import { contractDetails, UNAVAILABLE } from '../../data/contract.js';
import { formatGameDate } from '../../data/snapshot.js';
import { getCompetitions } from '../../store.js';
import { latestLeagueOf } from '../../data/competitions.js';

/**
 * Where a relegation clause can be weighed up: the latest league table of the
 * club he is contracted to (his parent club when he is out on loan), or null.
 */
export function relegationTableHref(p) {
  const club = Number.isInteger(p?.loan_parent_club_uid) ? p.loan_parent_club_uid : p?.club_uid;
  const at = latestLeagueOf(getCompetitions()?.payload, club);
  if (!at) return null;
  const q = new URLSearchParams({ comp: at.comp, season: at.season, club: String(club) });
  return `#/competitions?${q}`;
}

function row(label, value, o = {}) {
  return h('div', { class: `ct-row${o.cls ? ` ${o.cls}` : ''}`, 'data-row': o.id },
    h('dt', { class: 'ct-label' }, label, o.note ? h('span', { class: 'ct-note' }, o.note) : null),
    h('dd', { class: 'ct-value' }, value));
}

const valueText = (text) => {
  if (text === null) return h('span', { class: 'ct-main ct-none' }, DASH);
  return h('span', { class: `ct-main${text === UNAVAILABLE ? ' ct-unavail' : ''}` }, text);
};

const STATUS = { active: 'Active', inactive: 'Inactive', unknown: 'Status unknown' };

/**
 * @param p player record, @param gameDate snapshot date, @param o { name, current }
 */
export function openContractSheet(p, gameDate, o = {}) {
  const d = contractDetails(p, gameDate);
  const r = d.transfer.relegation;
  const relegationValue = r.state === 'none'
    ? valueText(null)
    : [h('span', { class: `ct-main${r.state === 'unavailable' ? ' ct-unavail' : ''}${r.status === 'inactive' ? ' ct-inactive' : ''}` }, r.text),
      h('span', { class: `ct-status ${r.status}` }, STATUS[r.status])];

  const sheet = openSheet({
    title: o.name || 'Contract',
    titleClass: 'sheet-title-sm',
    content: [
      h('p', { class: 'muted small ct-asof' }, o.current === false ? `Last recorded ${formatGameDate(gameDate)}` : `As of ${formatGameDate(gameDate)}`),
      h('p', { class: 'sheet-sub' }, 'Contract'),
      h('dl', { class: 'ct-list' },
        row('Contract expiry', [
          valueText(d.contract.end ? formatGameDate(d.contract.end) : UNAVAILABLE),
          d.contract.remaining ? h('span', { class: 'ct-sub' }, d.contract.remaining) : null,
        ], { id: 'expiry' }),
        row('Monthly salary', valueText(d.contract.monthlyText), { id: 'salary' })),
      h('p', { class: 'sheet-sub' }, 'Transfer'),
      h('dl', { class: 'ct-list' },
        d.transfer.asking.source === 'indicative'
          ? row('Indicative asking price', valueText(d.transfer.asking.text), { id: 'asking', cls: 'ct-indicative', note: 'Based on the exported transfer value.' })
          : row('Asking price', valueText(d.transfer.asking.text), { id: 'asking' }),
        row('Release clause', valueText(d.transfer.release.text), { id: 'release' }),
        row('Foreign-club release clause', valueText(d.transfer.foreign.text), { id: 'foreign', note: 'Foreign clubs only' }),
        row('Champions League clubs release clause', valueText(d.transfer.champions.text), { id: 'champions' }),
        relegationRow(p, relegationValue, r.state !== 'none')),
    ],
    actions: [{ label: 'Close', kind: 'secondary', onClick: (close) => close() }],
  });
  sheetClose = sheet.close;
}

let sheetClose = null;

/** The relegation row opens the club's latest league table when there is a clause and a table. */
function relegationRow(p, value, hasClause) {
  const href = hasClause ? relegationTableHref(p) : null;
  if (!href) return row('Relegation release clause', value, { id: 'relegation' });
  const el = row('Relegation release clause', value, { id: 'relegation', cls: 'ct-link' });
  el.append(h('span', { class: 'ct-chev', 'aria-hidden': 'true' }, icon('chevron')));
  el.setAttribute('role', 'link');
  el.setAttribute('tabindex', '0');
  el.setAttribute('aria-label', 'Relegation release clause: open the league table');
  const go = () => { sheetClose?.(); location.hash = href; };
  el.addEventListener('click', go);
  el.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(); } });
  return el;
}
