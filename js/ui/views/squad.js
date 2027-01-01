// Squad screen: chips for First Team, Reserves, Youth, Loans and All (in that
// fixed order) and the selected group's players, using the same browser
// (search, filters, views) as the shortlists.
// Route: #/squad (First Team) or #/squad/<first|reserve|youth|loan|all>

import { h, icon } from '../dom.js';
import { getModel, plannedArrivals } from '../../store.js';
import { resolveTeams } from '../../data/snapshot.js';
import { PlayerBrowser } from '../components/playerBrowser.js';
import { AddPlayerButton } from '../components/manualPlayerSheet.js';
import { ChipRow, chooseSquad, sharedSquadFor } from '../nav.js';

/** Chip labels, short enough for one row. */
export const SQUAD_CHIPS = { first: 'First Team', reserve: 'Reserves', youth: 'Youth', loan: 'Loans', all: 'All' };

function issueBox(issues) {
  return h('div', { class: 'issue', role: 'alert' },
    icon('alert', 'issue-icon'),
    h('div', {},
      h('p', { class: 'issue-title' }, 'Squad data problem in this snapshot'),
      h('ul', { class: 'issue-list' }, issues.map((i) => h('li', {}, i))),
      h('p', { class: 'issue-note' }, 'Nothing has been guessed. Re-export the snapshot from the extractor, or check its squads section.'),
    ),
  );
}

export async function SquadView({ slotKey } = {}) {
  const model = getModel();
  // Planned arrivals (manual players or FM targets with an intended squad) are
  // listed in that squad, marked "Planned", until a snapshot has them at the club.
  const teams = resolveTeams(model).map((x) => {
    if (x.fatal || x.key === 'loan') return x;
    const extra = plannedArrivals(x.key).filter((p) => !x.players.includes(p));
    return extra.length ? { ...x, players: [...x.players, ...extra] } : x;
  }); // already in TEAM_SLOTS order
  // "All": everyone in the four groups above, once each.
  const seen = new Set();
  const everyone = teams.flatMap((x) => x.players).filter((p) => (seen.has(p.uid) ? false : seen.add(p.uid)));
  const allIssues = teams.filter((x) => x.issues.length).map((x) => `${x.label}: ${x.issues.join(' ')}`);
  const groups = [...teams, { key: 'all', label: 'All', players: everyone, issues: allIssues, fatal: false }];
  const keys = groups.map((x) => x.key);
  // #/squad without a squad: the one chosen in Staff or Development, else First Team.
  const key = keys.includes(slotKey) ? slotKey : (sharedSquadFor('squad', keys) || 'first');
  const t = groups.find((x) => x.key === key);

  const chips = ChipRow(groups.map((x) => ({ id: x.key, label: SQUAD_CHIPS[x.key] || x.label, aria: `${x.label} (${x.fatal ? '—' : x.players.length})` })), {
    active: key, label: 'Squad', fill: true, id: 'squad-chips',
    // replace so Back returns to Home rather than stepping through each squad
    onSelect: (k) => { chooseSquad('squad', k); location.replace(`#/squad/${k}`); },
  });

  const browser = t.fatal ? null : await PlayerBrowser({
    section: 'squad', source: t.key, sourceName: t.label, players: t.players,
    from: `/squad/${t.key}`, emptyTitle: 'No players in this squad',
  });

  return {
    title: 'Squad',
    back: '#/',
    context: chips,
    body: h('div', { class: 'stack' },
      t.issues.length ? issueBox(t.issues) : null,
      browser,
    ),
    headerActions: [AddPlayerButton({ squad: key }), ...(browser?.headerActions || [])],
  };
}
