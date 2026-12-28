// A club from Competitions: every player in the shown snapshot who is at the
// club (club_uid), plus the club's own players out on loan elsewhere
// (loan_parent_club_uid), in the same browser as Squad, Shortlists and Tags
// (search, filters, sorting, columns and views; its settings are remembered
// separately). Matched by club UID only.
// Route: #/competitions/club/<club_uid>

import { h } from '../dom.js';
import { getModel, getCompetitions } from '../../store.js';
import * as C from '../../data/competitions.js';
import { PlayerBrowser } from '../components/playerBrowser.js';
import { crest } from './competitions.js';

/** Players of a club in a snapshot model, matched by club UID. */
export function clubPlayers(model, uid) {
  return (model?.allPlayers || []).filter((p) => p.club_uid === uid || p.loan_parent_club_uid === uid);
}

export async function CompetitionClubView({ uid }) {
  const clubUid = Number(uid);
  const model = getModel();
  const payload = getCompetitions()?.payload || null;
  const fromData = (model?.allPlayers || []).find((p) => p.club_uid === clubUid)?.club_name;
  const name = payload?.clubs?.[String(clubUid)] ? C.clubInfo(payload, clubUid).name : (fromData || `Club ${clubUid}`);
  const players = clubPlayers(model, clubUid);

  const hero = h('div', { class: 'cc-hero' },
    crest(payload, clubUid, 'xl'),
    h('div', { class: 'cc-hero-text' }, h('h2', { class: 'cc-name', id: 'cc-name' }, name)));

  const browser = await PlayerBrowser({
    section: 'clubs', source: String(clubUid), sourceName: name, selectionName: name, players,
    from: `/competitions/club/${clubUid}`,
    emptyTitle: 'No players from this club',
  });

  return {
    title: 'Club',
    back: '#/competitions',
    body: h('div', { class: 'stack' }, hero, browser),
    headerActions: [...(browser.headerActions || [])],
  };
}
