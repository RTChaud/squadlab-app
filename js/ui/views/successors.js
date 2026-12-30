// Successors: for one player, the players being considered to replace him
// (from the club or to buy), shown as Atlas-style cards without the birthplace.
// + adds from Squad and Shortlists, × removes. Stored per career by persistent
// key (store: getSuccessors / addSuccessor / removeSuccessor).
// Route: #/player/<pid>/successors

import { h, icon } from '../dom.js';
import { getCareer, getPlayerProfile, playerKeyOf, getSuccessors, addSuccessor, removeSuccessor } from '../../store.js';
import { buildRow } from '../../data/listView.js';
import { persistentId } from '../../data/players.js';
import { formatGameDate } from '../../data/snapshot.js';
import { loadNations } from '../../data/nations.js';
import { browserRowContext } from '../components/playerBrowser.js';
import { openPlayerPicker } from '../components/playerPicker.js';
import { backTarget, linkWithFrom } from '../../router.js';

function stat(label, v, cls) {
  return h('span', { class: `ph-stat ${cls}` }, h('span', { class: 'ph-stat-k' }, label), h('span', { class: 'ph-stat-v' }, v ?? '—'));
}

/** Atlas card minus the birthplace: name, age and nation, club and positions, CA, PA. */
function card(res, here, { owner = false, onRemove = null } = {}) {
  const p = res.player;
  const row = buildRow(p, browserRowContext(res.model));
  const nat = row.primaryNation;
  const line = (...xs) => xs.filter(Boolean).join(' · ');
  const pid = persistentId(p);
  const name = row.name.main;
  return h('li', { class: 'su-item', dataset: { pid } },
    h('div', { class: `atlas-card atlas-pcard su-card${owner ? ' is-focus su-owner' : ''}`, role: 'group', 'aria-label': name },
      h('a', { class: 'atlas-card-link', href: owner ? null : linkWithFrom(`/player/${encodeURIComponent(pid)}`, here) },
        h('div', { class: 'atlas-card-main' },
          h('p', { class: 'atlas-card-name' }, name),
          h('p', { class: 'atlas-card-sub' }, line(row.age !== null ? `Age ${row.age}` : null, nat ? `${nat.flag ? `${nat.flag} ` : ''}${nat.name}` : null)),
          h('p', { class: 'atlas-card-sub' }, line(row.club || 'No club', row.positions?.natural || null)),
          res.current ? null : h('p', { class: 'atlas-card-sub su-old' }, `Last recorded ${formatGameDate(res.model.gameDate)}`)),
        h('div', { class: 'atlas-card-stats' }, stat('CA', row.ca, 'ph-ca'), stat('PA', row.pa, 'ph-pa'))),
      onRemove ? h('button', { type: 'button', class: 'su-remove', 'aria-label': `Remove ${name}`, onclick: onRemove }, icon('close')) : null));
}

export async function SuccessorsView({ pid, query }) {
  const back = backTarget(query, `#/player/${encodeURIComponent(pid)}`);
  await loadNations();
  const res = await getPlayerProfile(pid);
  if (!res?.player) return { title: 'Successors', back, body: h('div', { class: 'empty' }, h('p', { class: 'empty-title' }, 'Player not found')) };
  const ownerKey = playerKeyOf(res.player);
  const careerId = getCareer()?.careerId;
  const keys = getSuccessors(ownerKey);
  const here = `/player/${encodeURIComponent(pid)}/successors`;
  const found = (await Promise.all(keys.map(async (k) => ({ k, res: await getPlayerProfile(k.slice(careerId.length + 1)) })))).filter((x) => x.res?.player);

  const add = () => openPlayerPicker({
    title: 'Add a successor',
    excludePids: new Set([pid, ...keys.map((k) => k.slice(careerId.length + 1))]),
    onPick: (chosen) => addSuccessor(ownerKey, `${careerId}:${chosen}`),
  });
  const addBtn = h('button', { type: 'button', class: 'icon-btn header-action', id: 'su-add', 'aria-label': 'Add a successor', onclick: add }, icon('plus'));

  const body = h('div', { class: 'stack su-page' },
    h('ul', { class: 'atlas-pcards su-list su-owner-list', role: 'list' }, card(res, here, { owner: true })),
    h('h3', { class: 'su-head' }, h('span', {}, 'Successors'), h('span', { class: 'su-n', id: 'su-n' }, String(found.length))),
    found.length
      ? h('ul', { class: 'atlas-pcards su-list', id: 'su-list', role: 'list' }, found.map(({ k, res: r }) => card(r, here, { onRemove: () => removeSuccessor(ownerKey, k) })))
      : h('button', { type: 'button', class: 'su-empty', id: 'su-empty-add', onclick: add }, icon('plus'), h('span', {}, 'Add a successor')));

  return {
    title: 'Successors',
    subtitle: buildRow(res.player, browserRowContext(res.model)).name.main,
    back,
    headerActions: [addBtn],
    body,
  };
}
