import { h } from '../dom.js';
import { getModel, getLastShortlist, setLastShortlist, getPrefSync, setPrefAndRender } from '../../store.js';
import { ALL_LIST_ID } from '../../data/snapshot.js';
import { backTarget } from '../../router.js';
import { PlayerBrowser } from '../components/playerBrowser.js';
import { AddPlayerButton } from '../components/manualPlayerSheet.js';

/**
 * One dropdown: the built-in All view (every player in the latest snapshot,
 * once each), then the extract's shortlists. The selected list renders with the
 * same PlayerBrowser (search, filters, views) the squads use.
 * Route: #/shortlists or #/shortlists/<encoded id>, optionally ?from=<route>
 * (e.g. /tactic) so Back returns there.
 */
export async function ShortlistsView({ listId, query }) {
  const model = getModel();
  const from = query?.get('from') || null;
  const back = backTarget(query || new URLSearchParams(), '#/');

  // "Exclude my team" (on by default): leaves out the managed club's players, loaned-out ones included.
  const hideMine = getPrefSync('shortlistHideOwn', true) !== false;
  const clubUid = model.club?.uid ?? null;
  const isMine = (p) => p.is_club_player === true || (clubUid != null && (p.club_uid === clubUid || p.loan_parent_club_uid === clubUid));
  const keep = (players) => (hideMine ? players.filter((p) => !isMine(p)) : players);

  const all = { id: ALL_LIST_ID, name: 'All', players: keep(model.allPlayers) };
  const imported = [...model.visibleShortlists]
    .sort((a, b) => a.name.localeCompare(b.name, 'en-GB', { sensitivity: 'base', numeric: true }))
    .map((l) => ({ id: l.id, name: l.name, players: keep(model.resolve(l.playerUids)) }));
  const lists = [all, ...imported];
  const byId = (id) => lists.find((l) => l.id === id) || null;

  let current = listId ? byId(listId) : null;
  if (!current) {
    const last = await getLastShortlist();
    current = (last && byId(last)) || all;
  }
  setLastShortlist(current.id);

  const suffix = from ? `?from=${encodeURIComponent(from)}` : '';
  const select = h('select', {
    class: 'select', id: 'shortlist-select', 'aria-label': 'Shortlist',
    onchange: (e) => {
      // replace so Back returns to where Shortlists was opened from, not each list
      location.replace(`#/shortlists/${encodeURIComponent(e.target.value)}${suffix}`);
    },
  }, lists.map((l) => h('option', { value: l.id, selected: l.id === current.id }, `${l.name} (${l.players.length})`)));

  const here = `/shortlists/${encodeURIComponent(current.id)}${suffix}`;
  const browser = await PlayerBrowser({
    section: 'shortlists', source: current.id, selectionName: current.name,
    sourceName: current.id === ALL_LIST_ID ? 'all players' : `“${current.name}”`,
    players: current.players,
    // Opened from Tactic: country options come from the players at its position and roles.
    nationPool: from === '/tactic' ? 'tactic' : 'source',
    from: here,
    emptyTitle: current.id === ALL_LIST_ID ? 'No players in this snapshot' : 'This shortlist is empty',
    emptyText: current.id === ALL_LIST_ID ? '' : `“${current.name}” has no players in this extract.`,
  });

  return {
    title: 'Shortlists',
    back,
    body: h('div', { class: 'stack' },
      h('div', { class: 'field' },
        h('label', { class: 'field-label', for: 'shortlist-select' }, 'Shortlist'),
        select,
        h('label', { class: 'sl-own' },
          h('input', { type: 'checkbox', class: 'fnat-box', id: 'shortlist-hide-own', checked: hideMine, onchange: (e) => setPrefAndRender('shortlistHideOwn', e.target.checked) }),
          h('span', {}, 'Exclude my team')),
      ),
      browser,
    ),
    headerActions: [AddPlayerButton({ shortlist: current.id }), ...browser.headerActions],
  };
}
