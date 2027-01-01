// Competitions: the latest league tables and the Champions League for each
// season in the career's competition payload (one per career, independent of
// the selected player snapshot). Nothing is computed beyond what the payload
// holds: positions, points, winners and penalties are shown as supplied.

import { h, icon } from '../dom.js';
import * as store from '../../store.js';
import * as C from '../../data/competitions.js';
import { clubLogoUrl, CLUB_LOGO_UIDS } from '../../data/clubLogos.js';
import { openTextExportSheet } from '../components/listExportSheet.js';
import { knockoutBracket } from './clBracket.js';
import { ChipRow } from '../nav.js';
import { competitionGroups } from '../components/flags.js';

const PREF = 'competitions'; // { byCareer: { [careerId]: { comp, clTab } } }
const session = new Map();   // careerId → { season, round: { [season]: index } } (this visit only)

// ---- Crests ---------------------------------------------------------------------------

const hue = (uid) => (Number(uid) * 47) % 360;

/** Fixed-size crest slot: local crest by club UID, else the payload's local logo, else initials. */
export function crest(payload, uid, size = 'md') {
  const info = C.clubInfo(payload, uid);
  const slot = h('span', { class: `cm-crest cm-crest-${size}`, 'aria-hidden': 'true' });
  const fallback = () => {
    slot.classList.add('cm-initials');
    slot.style.setProperty('--h', hue(uid));
    slot.replaceChildren(h('span', {}, C.initials(info.name)));
  };
  const src = clubLogoUrl(uid) || info.logo;
  if (src) {
    const img = h('img', { src, alt: '', width: 28, height: 28, decoding: 'async', loading: 'lazy' });
    img.addEventListener('error', fallback, { once: true });
    slot.append(img);
  } else fallback();
  return slot;
}

const clubName = (payload, uid) => C.clubInfo(payload, uid).name;
/** A club's players (Competitions → club). */
export const clubHref = (uid) => `#/competitions/club/${uid}`;
const signed = (n) => (n > 0 ? `+${n}` : n < 0 ? `−${-n}` : '0');
const score = (n) => (n === null || n === undefined ? '–' : String(n));

// ---- Tables ---------------------------------------------------------------------------

const COLS = [['played', 'P', 'Played'], ['won', 'W', 'Won'], ['drawn', 'D', 'Drawn'], ['lost', 'L', 'Lost'], ['goals_for', 'GF', 'Goals for'], ['goals_against', 'GA', 'Goals against'], ['goal_difference', 'GD', 'Goal difference'], ['points', 'Pts', 'Points']];

function table(payload, rows, { me, focus = null, championUid = null, bands = false, label }) {
  return h('div', { class: 'cm-scroll' },
    h('table', { class: `cm-table${bands ? ' cm-bands' : ''}`, 'aria-label': label },
      h('thead', {}, h('tr', {},
        h('th', { class: 'cm-pos', scope: 'col', title: 'Position' }, 'Pos'),
        h('th', { class: 'cm-club', scope: 'col' }, 'Club'),
        COLS.map(([, short, long]) => h('th', { class: 'num', scope: 'col', title: long, 'aria-label': long }, short)))),
      h('tbody', {}, C.tableRows(rows).map((r) => {
        const isMe = r.club_uid === me;
        const champ = championUid !== null && r.club_uid === championUid;
        return h('tr', { class: [isMe ? 'me' : '', r.club_uid === focus && !isMe ? 'focus' : '', bands ? `band-${C.phaseBand(r.position)}` : ''].filter(Boolean).join(' ') || null, dataset: { uid: r.club_uid },
          onclick: (e) => { if (!e.target.closest('a')) location.hash = clubHref(r.club_uid); } },
          h('td', { class: 'cm-pos' }, String(r.position)),
          h('th', { class: 'cm-club', scope: 'row' }, h('a', { class: 'cm-club-in', href: clubHref(r.club_uid) },
            crest(payload, r.club_uid),
            h('span', { class: 'cm-name' }, clubName(payload, r.club_uid)),
            champ ? h('span', { class: 'cm-champ', role: 'img', 'aria-label': 'Champions', title: 'Champions' }, icon('trophy')) : null)),
          COLS.map(([k]) => h('td', { class: `num${k === 'points' ? ' cm-pts' : ''}` }, k === 'goal_difference' ? signed(r[k]) : String(r[k]))));
      }))));
}

const empty = (title, text) => h('div', { class: 'empty cm-empty' }, h('p', { class: 'empty-title' }, title), text ? h('p', { class: 'empty-text' }, text) : null);

// ---- Champions League ------------------------------------------------------------------

function knockouts(payload, cl, season, me, ses) {
  const rounds = cl.rounds || [];
  if (!rounds.length) {
    if (cl.knockout_status === 'not_drawn') return empty('Knockouts not drawn yet');
    if (cl.knockout_status === 'unavailable') return empty('Knockout history unavailable');
    return empty('No knockout rounds in this save');
  }
  return knockoutBracket({ payload, cl, season, me }, ses);
}

function leaguePhase(payload, cl, me) {
  if (!Array.isArray(cl.league_phase)) return empty('League phase unavailable');
  return h('div', {},
    table(payload, cl.league_phase, { me, bands: true, label: 'Champions League league phase' }),
    h('ul', { class: 'cm-legend', 'aria-label': 'Key' },
      h('li', { class: 'band-top' }, h('i', {}), '1–8 Round of 16'),
      h('li', { class: 'band-playoff' }, h('i', {}), '9–24 Play-offs'),
      h('li', { class: 'band-out' }, h('i', {}), '25–36 Out')));
}

function championsLeague(payload, cl, season, me, prefs, save, ses) {
  const hasKo = (cl.rounds || []).length > 0;
  const hasLp = Array.isArray(cl.league_phase);
  const auto = hasKo ? 'ko' : hasLp ? 'lp' : 'ko';
  let tab = ses.clTab?.[season] || auto;
  const out = h('div', { class: 'cm-cl' });
  const draw = () => {
    out.replaceChildren(
      h('div', { class: 'seg seg-fill cm-tabs', role: 'tablist', 'aria-label': 'Champions League' }, [['lp', 'League phase'], ['ko', 'Knockouts']].map(([id, label]) => h('button', {
        type: 'button', role: 'tab', id: `cm-tab-${id}`, class: `seg-btn${tab === id ? ' on' : ''}`, 'aria-selected': String(tab === id),
        onclick: () => { tab = id; ses.clTab = { ...(ses.clTab || {}), [season]: id }; draw(); },
      }, label))),
      tab === 'lp' ? leaguePhase(payload, cl, me) : knockouts(payload, cl, season, me, ses));
  };
  draw();
  return out;
}

// ---- Page ---------------------------------------------------------------------------------

/**
 * query (optional, e.g. from a player's relegation clause): comp, season and
 * club — opens that table for this visit with the club marked and in view.
 */
export function CompetitionsView({ query } = {}) {
  const career = store.getCareer();
  const rec = store.getCompetitions();
  const model = store.getModel();
  const base = { title: 'Competitions', back: '#/', subtitle: model?.club?.name || ' ' };
  const payload = rec?.payload;
  const comps = payload ? C.competitionList(payload) : [];
  if (!payload || !comps.length) {
    return { ...base, body: h('div', { class: 'cm-page' }, empty('No competitions yet', 'Competitions appear when a snapshot that includes them is imported.')) };
  }
  const me = Number.isInteger(rec.clubUid) ? rec.clubUid : model?.club?.uid ?? null;
  const all = store.getPrefSync(PREF, null) || {};
  const byCareer = all.byCareer && typeof all.byCareer === 'object' ? all.byCareer : {};
  const prefs = { ...(byCareer[career.careerId] || {}) };
  const save = () => store.setPref(PREF, { byCareer: { ...byCareer, [career.careerId]: { comp: prefs.comp } } });
  if (!session.has(career.careerId)) session.set(career.careerId, {});
  const ses = session.get(career.careerId);

  let comp = comps.includes(prefs.comp) ? prefs.comp : (C.domesticLeagueOf(payload, me) || comps[0]);
  const asked = query?.get?.('comp');
  const focus = /^\d+$/.test(query?.get?.('club') || '') ? Number(query.get('club')) : null;
  if (asked && comps.includes(asked)) {
    comp = asked;
    if (query.get('season')) ses.season = query.get('season');
    if (comp !== C.CHAMPIONS_LEAGUE) delete ses.clTab;
    history.replaceState(null, '', '#/competitions'); // a refresh or a later visit opens as usual
  }
  const pickSeason = (want) => {
    const list = C.seasonsFor(payload, comp);
    if (list.includes(want)) return want;
    if (list.includes(payload.current_season)) return payload.current_season;
    return list[list.length - 1];
  };
  let season = pickSeason(ses.season || payload.current_season);

  const body = h('div', { class: 'cm-page' });
  const context = h('div', { class: 'chips-host' });
  const pickComp = (c) => { comp = c; prefs.comp = comp; save(); season = pickSeason(season); ses.season = season; draw(); };
  // Flags (one per country, Europe for the Champions League), then that country's
  // competitions when it has more than one.
  const drawChips = () => {
    const groups = competitionGroups(comps);
    const g = groups.find((x) => x.comps.includes(comp));
    if (!ses.byGroup) ses.byGroup = {};
    ses.byGroup[g.id] = comp;
    const rows = [ChipRow(groups.map((x) => ({
      id: x.id, content: x.content, aria: x.comps.length === 1 ? `${x.name}: ${x.comps[0]}` : `${x.name}: ${x.comps.join(', ')}`, title: x.name,
    })), {
      active: g.id, label: 'Country', variant: 'flag', id: 'cm-flags',
      onSelect: (id) => { const x = groups.find((y) => y.id === id); pickComp(x.comps.includes(ses.byGroup[id]) ? ses.byGroup[id] : x.comps[0]); },
    })];
    if (g.comps.length > 1) {
      rows.push(ChipRow(g.comps.map((c) => ({ id: c, label: c })), { active: comp, label: 'Competition', variant: 'lite', id: 'cm-comps', onSelect: pickComp }));
    }
    context.replaceChildren(...rows);
  };
  const earlier = payload.source_game_date < (rec.parentGameDate || '');

  const draw = () => {
    const list = C.seasonsFor(payload, comp);
    const i = list.indexOf(season);
    const isCL = comp === C.CHAMPIONS_LEAGUE;
    const s = payload.seasons[season] || {};
    const rows = isCL ? null : s.leagues?.[comp];
    const final = !isCL && C.tableIsFinal(payload, season, rows);
    const current = season === payload.current_season;
    const go = (d) => { season = list[i + d]; ses.season = season; draw(); };

    drawChips();
    body.replaceChildren(...[
      h('div', { class: 'cm-bar' },
        h('p', { class: 'cm-comp-name', id: 'cm-comp' }, comp),
        h('div', { class: 'cm-season', role: 'group', 'aria-label': 'Season' },
          h('button', { type: 'button', class: 'icon-btn cm-arrow', id: 'cm-prev', 'aria-label': 'Older season', disabled: i <= 0, onclick: () => go(-1) }, icon('back')),
          h('span', { class: 'cm-season-label', id: 'cm-season', 'aria-live': 'polite' }, season),
          h('button', { type: 'button', class: 'icon-btn cm-arrow', id: 'cm-next', 'aria-label': 'Newer season', disabled: i >= list.length - 1, onclick: () => go(1) }, icon('chevron')))),
      (final || (current && earlier)) ? h('div', { class: 'cm-flags' },
        final ? h('span', { class: 'cm-flag cm-final', id: 'cm-final' }, 'Final') : null,
        current && earlier ? h('span', { class: 'cm-flag cm-earlier', id: 'cm-earlier' }, 'Earlier save') : null) : null,
      isCL
        ? (s.champions_league ? championsLeague(payload, s.champions_league, season, me, prefs, save, ses) : empty('No Champions League data for this season'))
        : (Array.isArray(rows) && rows.length ? table(payload, rows, { me, focus, championUid: final ? C.tableRows(rows)[0].club_uid : null, label: `${comp} ${season}` }) : empty('No table for this season')),
    ].filter(Boolean));
  };
  draw();
  if (focus !== null && asked) {
    // Bring the club's row into view once the page is shown.
    let tries = 0;
    const show = () => {
      const row = body.querySelector(`.cm-table tr[data-uid="${focus}"]`);
      if ((!row || !row.isConnected || !row.offsetHeight) && tries++ < 120) return requestAnimationFrame(show);
      row?.scrollIntoView({ block: 'center' });
      // Show the points column too (Pos and Club stay fixed on narrow screens).
      const box = row?.closest('.cm-scroll');
      if (box) box.scrollLeft = box.scrollWidth;
    };
    requestAnimationFrame(show);
  }
  return { ...base, headerActions: [missingCrestsButton(payload)], body, context };
}

/** Header button: clubs in any league or Champions League season without a crest, ready to ask ChatGPT for. */
function missingCrestsButton(payload) {
  const clubs = C.clubsWithoutCrest(payload, (uid) => CLUB_LOGO_UIDS.has(uid));
  const n = clubs.length;
  const open = () => openTextExportSheet({
    count: `${n} club${n === 1 ? '' : 's'} without a logo`, countData: String(n),
    extra: () => h('ul', { class: 'cm-nologo', id: 'cm-nologo-list', role: 'list' }, clubs.map((c) => h('li', { class: 'cm-nologo-row', dataset: { uid: c.uid } },
      crest(payload, c.uid, 'sm'),
      h('span', { class: 'cm-nologo-main' }, h('span', { class: 'cm-name' }, c.name), h('span', { class: 'cm-nologo-sub' }, `${c.uid} · ${c.competitions.join(', ')}`))))),
    build: (q) => C.missingCrestsPrompt(clubs, q),
    fileName: 'SquadLab-missing-club-logos.txt',
  });
  return h('button', {
    type: 'button', class: 'icon-btn header-action cm-nologo-btn', id: 'cm-nologo-btn', 'aria-haspopup': 'dialog',
    'aria-label': `Clubs without a logo: ${n}`, disabled: !n, onclick: open,
  }, icon('shieldOff', 'cm-nologo-icon'), h('span', { class: 'atlas-missing-n', 'aria-hidden': 'true' }, n ? (n > 99 ? '99+' : String(n)) : ''));
}
