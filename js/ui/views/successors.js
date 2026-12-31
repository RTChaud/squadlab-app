// Successors: for one player, the players being considered to replace him
// (from the club or to buy), shown as Atlas-style cards without the birthplace.
// + adds from Squad and Shortlists, × removes. Stored per career by persistent
// key (store: getSuccessors / addSuccessor / removeSuccessor).
// Route: #/player/<pid>/successors

import { h, icon } from '../dom.js';
import { getCareer, getModel, getPlayerProfile, playerKeyOf, getSuccessors, addSuccessor, removeSuccessor } from '../../store.js';
import { buildRow } from '../../data/listView.js';
import { persistentId, isClubOwned } from '../../data/players.js';
import { askingPrice } from '../../data/contract.js';
import { buildSuccessorsRequest } from '../../data/comparisonRequest.js';
import { buildSuccessorsPrompt } from '../../data/chatPrompt.js';
import { resolveTeams } from '../../data/snapshot.js';
import { openTextExportSheet } from '../components/listExportSheet.js';
import { formatGameDate } from '../../data/snapshot.js';
import { loadNations } from '../../data/nations.js';
import { browserRowContext } from '../components/playerBrowser.js';
import { openPlayerPicker } from '../components/playerPicker.js';
import { backTarget, linkWithFrom } from '../../router.js';

/** £21.7M, £850K, £900 — short enough for a card pill. */
function shortMoney(n) {
  if (typeof n !== 'number' || !Number.isFinite(n)) return null;
  const fmt = (v, u) => `£${(Math.round(v * 10) / 10).toLocaleString('en-GB', { maximumFractionDigits: v >= 100 ? 0 : 1 })}${u}`;
  if (n >= 1e6) return fmt(n / 1e6, 'M');
  if (n >= 1e3) return fmt(n / 1e3, 'K');
  return `£${Math.round(n)}`;
}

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
  // A player to buy shows his transfer value (the asking price SquadLab uses); club players don't.
  const own = isClubOwned(p, res.model.raw);
  const value = own ? null : shortMoney(askingPrice(p).amount);
  return h('li', { class: 'su-item', dataset: { pid } },
    h('div', { class: `atlas-card atlas-pcard su-card${owner ? ' is-focus su-owner' : ''}`, role: 'group', 'aria-label': name },
      h('a', { class: 'atlas-card-link', href: owner ? null : linkWithFrom(`/player/${encodeURIComponent(pid)}`, here) },
        h('div', { class: 'atlas-card-main' },
          h('p', { class: 'atlas-card-name' }, name),
          h('p', { class: 'atlas-card-sub' }, line(row.age !== null ? `Age ${row.age}` : null, nat ? `${nat.flag ? `${nat.flag} ` : ''}${nat.name}` : null)),
          h('p', { class: 'atlas-card-sub' }, line(row.club || 'No club', row.positions?.natural || null)),
          res.current ? null : h('p', { class: 'atlas-card-sub su-old' }, `Last recorded ${formatGameDate(res.model.gameDate)}`)),
        h('div', { class: 'atlas-card-stats su-stats' }, stat('CA', row.ca, 'ph-ca'), stat('PA', row.pa, 'ph-pa'),
          own ? null : stat('Value', value, 'su-value'))),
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
  const ownerName = buildRow(res.player, browserRowContext(res.model)).name.main;
  const fileSafe = (n) => String(n || '').replace(/[^\w-]+/g, '_');
  const exportBtn = h('button', {
    type: 'button', class: 'icon-btn header-action lx-btn', id: 'su-export', 'aria-label': 'Copy for ChatGPT', title: 'Copy for ChatGPT', 'aria-haspopup': 'dialog',
    onclick: () => {
      const model = getModel();
      const payload = buildSuccessorsRequest(res, found.map((f) => f.res), {
        model, teamLabelOf: (squad, m) => resolveTeams(m).find((t) => t.squad && t.squad.id === squad.id)?.label || null,
      });
      openTextExportSheet({
        count: `${ownerName} · ${found.length} successor${found.length === 1 ? '' : 's'}`, countData: String(found.length),
        build: (q) => buildSuccessorsPrompt(payload, q),
        fileName: `SquadLab-Successors-${fileSafe(ownerName)}.txt`,
      });
    },
  }, icon('share', 'lx-icon'));

  const body = h('div', { class: 'stack su-page' },
    h('ul', { class: 'atlas-pcards su-list su-owner-list', role: 'list' }, card(res, here, { owner: true })),
    h('h3', { class: 'su-head' }, 'Successors'),
    found.length
      ? h('ul', { class: 'atlas-pcards su-list', id: 'su-list', role: 'list' }, found.map(({ k, res: r }) => card(r, here, { onRemove: () => removeSuccessor(ownerKey, k) })))
      : h('button', { type: 'button', class: 'su-empty', id: 'su-empty-add', onclick: add }, icon('plus'), h('span', {}, 'Add a successor')));

  return {
    title: 'Successors',
    subtitle: ownerName,
    back,
    headerActions: [exportBtn, addBtn],
    body,
  };
}
