// Tags screen: a chip row of all tags (alphabetical) and the
// selected tag's players, in the same browser as Squad and Shortlists (search,
// filters, sorting, columns and saved views; its settings are remembered
// separately). Tagged players missing from the latest snapshot show their last
// recorded data, marked "Last recorded <date>".
// Route: #/tags or #/tags/<tagId>

import { h } from '../dom.js';
import { listTags, tagById, getTagMembers, getLastTag, setLastTag } from '../../store.js';
import { PlayerBrowser } from '../components/playerBrowser.js';
import { AddPlayerButton } from '../components/manualPlayerSheet.js';
import { ChipRow } from '../nav.js';

export async function TagsView({ tagId }) {
  const tags = listTags();

  if (!tags.length) {
    return {
      title: 'Tags',
      back: '#/',
      body: h('div', { class: 'empty' },
        h('p', { class: 'empty-title' }, 'No tags yet'),
        h('p', { class: 'empty-text' }, 'Open a player’s profile and tap Tags to add one.')),
      headerActions: [AddPlayerButton({})],
    };
  }

  let current = tagId ? tagById(tagId) : null;
  if (!current) {
    const last = await getLastTag();
    current = (last && tagById(last)) || tags[0];
  }
  setLastTag(current.id);

  const chips = ChipRow(tags.map((t) => ({ id: t.id, label: t.name, title: t.name, aria: `${t.name} (${t.count})` })), {
    active: current.id, label: 'Tag', id: 'tag-chips',
    // replace so Back returns to Home rather than stepping through each tag
    onSelect: (id) => location.replace(`#/tags/${encodeURIComponent(id)}`),
  });

  const members = await getTagMembers(current.id);
  const older = new Map(members.filter((m) => !m.current).map((m) => [m.player, m.gameDate]));

  const browser = await PlayerBrowser({
    section: 'tags', source: current.id, sourceName: `“${current.name}”`, selectionName: current.name,
    players: members.map((m) => m.player), older,
    from: `/tags/${encodeURIComponent(current.id)}`,
    emptyTitle: 'No players to show',
    emptyText: 'None of this tag’s players are in a stored snapshot.',
  });

  return {
    title: 'Tags',
    back: '#/',
    context: chips,
    body: h('div', { class: 'stack' },
      browser,
    ),
    headerActions: [AddPlayerButton({ tag: current.id }), ...browser.headerActions],
  };
}
