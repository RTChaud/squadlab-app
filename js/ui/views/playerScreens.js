// Dedicated player screens opened from the player overview's tiles:
//   #/player/:pid/attributes — Show changes, attribute groups, traits, hidden & personality
//   #/player/:pid/training   — Individual training
//   #/player/:pid/radar      — Player overview, Selected attributes, Position/Role profile
// Same snapshot as the overview; Back returns to it (its ?from= is carried along).

import { h, icon } from '../dom.js';
import { getPlayerProfile, playerKeyOf } from '../../store.js';
import { formatGameDate } from '../../data/snapshot.js';
import { loadRoleCatalogue } from '../../data/roles.js';
import { persistentId } from '../../data/players.js';
import { isManualRecord } from '../../data/manual.js';
import { backTarget } from '../../router.js';
import { RadarSection } from '../components/radarSection.js';
import { TrainingSection } from '../components/trainingSection.js';
import { savedRoles } from '../components/roleExplorer.js';
import {
  displayName, attributesSection, traitsSection, hiddenSection, keyHighlighter, markFilled, changeContext,
} from './player.js';

const SCREENS = {
  attributes: 'Attributes',
  training: 'Training',
  radar: 'Radar',
};

export async function PlayerScreenView({ pid, screen, query }) {
  const label = SCREENS[screen] || 'Player';
  const fallback = `#/player/${encodeURIComponent(pid)}`;
  const back = backTarget(query, fallback);
  const res = await getPlayerProfile(pid);
  if (!res || !res.player) {
    return { title: label, back, body: h('div', { class: 'empty' }, h('p', { class: 'empty-title' }, 'Player not found')) };
  }
  const { player: p, model, current, latestDate } = res;
  const key = playerKeyOf(p);
  const date = isManualRecord(p) ? 'Manual player' : current ? formatGameDate(model.gameDate) : `Last recorded ${formatGameDate(model.gameDate)}`;

  let content;
  if (screen === 'attributes') {
    const [chg, cat] = await Promise.all([changeContext(pid, p, model), loadRoleCatalogue()]);
    // The overview's chosen roles still mark their key attributes here.
    const keys = keyHighlighter();
    const roles = savedRoles(cat, key);
    content = [attributesSection(p, chg, keys), traitsSection(p), hiddenSection(p, chg)];
    keys.set({ in_possession: roles.in_possession, out_of_possession: roles.out_of_possession });
  } else if (screen === 'training') {
    content = [TrainingSection(p, key)];
  } else {
    content = [RadarSection(p, key)];
  }

  const body = h('div', { class: `stack profile pscreen pscreen-${screen}`, dataset: { pid: persistentId(p) } },
    current ? null : h('div', { class: 'history-banner', role: 'note' },
      icon('restore', 'history-icon'),
      h('p', {}, h('strong', {}, `Not in the latest snapshot (${formatGameDate(latestDate)}).`),
        ` Showing their last recorded data, from ${formatGameDate(model.gameDate)}.`)),
    ...content);
  if (screen === 'attributes') markFilled(body, p);

  return { title: displayName(p).main, subtitle: `${label} · ${date}`, back, body };
}
