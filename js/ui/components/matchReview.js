// Review possible matches between manual players and imported FM players.
// Opened after a snapshot import (when there are new suggestions), from
// Data → Review player matches, and from a manual player's profile.
//
// One placeholder at a time: the manual profile and the selected candidate side
// by side. Same player → explicit confirmation → link. Different player → that
// pairing is remembered and not suggested again. Decide later → kept for review.

import { h } from '../dom.js';
import { openSheet, confirmSheet } from './sheet.js';
import { toast } from './feedback.js';
import { getCareer, getModel, linkManualPlayer, rejectMatch, deferMatches, manualReferences, getBaseModel } from '../../store.js';
import { manualRecord } from '../../data/manual.js';
import { describePositions } from '../../data/positions.js';
import { displayNameOf, isClubOwned } from '../../data/players.js';
import { resolveNation } from '../../data/nations.js';
import { formatGameDate } from '../../data/snapshot.js';

const DASH = '—';
const intOr = (v) => (Number.isInteger(v) ? String(v) : DASH);

function facts(p, careerId, data) {
  const pos = describePositions(p);
  const nat = [p.nation_id, ...(Array.isArray(p.second_nation_ids) ? p.second_nation_ids : [])]
    .filter(Number.isInteger).map((id) => resolveNation(id, careerId)?.name).filter(Boolean);
  const pa = Number.isInteger(p.ability?.potential) && p.ability.potential > 0 ? p.ability.potential : null;
  const club = typeof p.club_name === 'string' && p.club_name.trim() ? p.club_name.trim() : null;
  return [
    ['Name', displayNameOf(p)],
    ['Born', p.birth_date ? `${formatGameDate(p.birth_date)}${Number.isInteger(p.age) ? ` (${p.age})` : ''}` : (Number.isInteger(p.age) ? `Age ${p.age}` : DASH)],
    ['Nationality', nat.length ? [...new Set(nat)].join(', ') : DASH],
    ['Club', club ? `${club}${data && isClubOwned(p, data) ? ' (my club)' : ''}` : DASH],
    ['Position', [pos.natural, pos.accomplished].filter(Boolean).join(' · ') || DASH],
    ['CA / PA', `${intOr(p.ability?.current)} / ${pa ?? DASH}`],
  ];
}

function sideBySide(manualP, cand, careerId) {
  const a = facts(manualP, careerId, null);
  const b = facts(cand.player, careerId, cand.current ? getBaseModel()?.raw : null);
  return h('table', { class: 'mr-table' },
    h('thead', {}, h('tr', {}, h('th', {}), h('th', { scope: 'col' }, 'Manual'), h('th', { scope: 'col' }, cand.current ? 'Imported' : `Imported · ${formatGameDate(cand.gameDate)}`))),
    h('tbody', {}, a.map(([k, v], i) => h('tr', { class: v !== b[i][1] && v !== DASH && b[i][1] !== DASH ? 'mr-diff' : '' },
      h('th', { scope: 'row' }, k), h('td', {}, v), h('td', {}, b[i][1])))));
}

/** What moves to the imported player when linked (for the confirmation). */
function transferLines(mid) {
  const r = manualReferences(mid);
  if (!r) return [];
  const out = [];
  if (r.tags.length) out.push(`Tags: ${r.tags.map((t) => t.name).join(', ')}`);
  if (r.slots.length) out.push(`Lineups: ${r.slots.map((s) => `${s.lineup} ${s.slot}`).join(', ')}`);
  if (r.shortlists.length) out.push(`Shortlists: ${r.shortlists.join(', ')}`);
  if (r.plan?.squad || r.plan?.arrival) out.push(`Planned arrival${r.plan.arrival ? `: ${formatGameDate(r.plan.arrival)}` : ''}`);
  out.push('Values you entered fill only what the snapshot doesn’t have.');
  return out;
}

/**
 * @param suggestions  from store.matchSuggestions()
 * @param o  gameDate (date of the snapshot that produced them, for Decide later)
 * Resolves when the review is finished or closed.
 */
export async function openMatchReview(suggestions, o = {}) {
  const careerId = getCareer()?.careerId;
  for (let i = 0; i < suggestions.length; i++) {
    const { entry } = suggestions[i];
    const outcome = await reviewOne(entry, [...suggestions[i].candidates], careerId, o, i, suggestions.length);
    if (outcome === 'stop') break;
  }
}

function reviewOne(entry, cands, careerId, o, index, total) {
  const gameDate = o.gameDate || getModel()?.gameDate || null;
  const manualP = manualRecord(entry, gameDate);
  return new Promise((resolve) => {
    let selected = cands[0];
    let outcome = 'later';
    let sheet;
    const body = h('div', { class: 'mr-body' });

    function draw() {
      const picker = cands.length > 1
        ? h('div', { class: 'mr-cands', role: 'radiogroup', 'aria-label': 'Possible matches' },
          h('p', { class: 'mr-sub' }, `${cands.length} imported players have this name`),
          cands.map((c) => {
            const clubName = typeof c.player.club_name === 'string' && c.player.club_name.trim() ? c.player.club_name.trim() : 'No club';
            return h('button', {
              type: 'button', class: `tchip mr-cand${c === selected ? ' on' : ''}`, role: 'radio', 'aria-checked': String(c === selected),
              onclick: () => { selected = c; draw(); },
            }, `${displayNameOf(c.player)} · ${clubName}${Number.isInteger(c.player.age) ? ` · ${c.player.age}` : ''}`);
          }))
        : null;
      body.replaceChildren(...[
        total > 1 ? h('p', { class: 'mr-count muted small' }, `${index + 1} of ${total}`) : null,
        picker,
        sideBySide(manualP, selected, careerId),
      ].filter(Boolean));
    }

    async function same() {
      const ok = await confirmSheet({
        title: `Link ${entry.name}?`,
        message: `${entry.name} becomes ${displayNameOf(selected.player)} from the snapshot. The manual player is removed; this keeps:`,
        details: transferLines(entry.id),
        confirmLabel: 'Link players',
      });
      if (!ok) return;
      try {
        await linkManualPlayer(entry.id, selected.pid);
        toast(`Linked ${entry.name}`);
        outcome = 'linked';
        sheet.close();
      } catch (e) {
        toast(`Couldn’t link: ${e?.message || e}`, 'error');
      }
    }

    async function different() {
      await rejectMatch(entry.id, selected.pid);
      cands = cands.filter((c) => c !== selected);
      if (!cands.length) { outcome = 'rejected'; sheet.close(); return; }
      selected = cands[0];
      draw();
    }

    draw();
    sheet = openSheet({
      title: 'Same player?',
      content: body,
      actions: [
        { label: 'Same player', onClick: () => { same(); } },
        { label: 'Different player', kind: 'secondary', onClick: () => { different(); } },
        { label: 'Decide later', kind: 'secondary', onClick: (close) => close() },
      ],
      onClose: async () => {
        if (outcome === 'later') await deferMatches(entry.id, cands.map((c) => c.pid), gameDate);
        resolve(outcome);
      },
    });
  });
}
