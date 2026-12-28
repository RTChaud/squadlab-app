// Competitions: the latest league tables and the Champions League for each
// season in the career's competition payload (one per career, independent of
// the selected player snapshot). Nothing is computed beyond what the payload
// holds: positions, points, winners and penalties are shown as supplied.

import { h, icon } from '../dom.js';
import * as store from '../../store.js';
import * as C from '../../data/competitions.js';
import { clubLogoUrl } from '../../data/clubLogos.js';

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
const signed = (n) => (n > 0 ? `+${n}` : n < 0 ? `−${-n}` : '0');
const score = (n) => (n === null || n === undefined ? '–' : String(n));

// ---- Tables ---------------------------------------------------------------------------

const COLS = [['played', 'P', 'Played'], ['won', 'W', 'Won'], ['drawn', 'D', 'Drawn'], ['lost', 'L', 'Lost'], ['goals_for', 'GF', 'Goals for'], ['goals_against', 'GA', 'Goals against'], ['goal_difference', 'GD', 'Goal difference'], ['points', 'Pts', 'Points']];

function table(payload, rows, { me, championUid = null, bands = false, label }) {
  return h('div', { class: 'cm-scroll' },
    h('table', { class: `cm-table${bands ? ' cm-bands' : ''}`, 'aria-label': label },
      h('thead', {}, h('tr', {},
        h('th', { class: 'cm-pos', scope: 'col', title: 'Position' }, 'Pos'),
        h('th', { class: 'cm-club', scope: 'col' }, 'Club'),
        COLS.map(([, short, long]) => h('th', { class: 'num', scope: 'col', title: long, 'aria-label': long }, short)))),
      h('tbody', {}, C.tableRows(rows).map((r) => {
        const isMe = r.club_uid === me;
        const champ = championUid !== null && r.club_uid === championUid;
        return h('tr', { class: [isMe ? 'me' : '', bands ? `band-${C.phaseBand(r.position)}` : ''].filter(Boolean).join(' ') || null, dataset: { uid: r.club_uid } },
          h('td', { class: 'cm-pos' }, String(r.position)),
          h('th', { class: 'cm-club', scope: 'row' }, h('span', { class: 'cm-club-in' },
            crest(payload, r.club_uid),
            h('span', { class: 'cm-name' }, clubName(payload, r.club_uid)),
            champ ? h('span', { class: 'cm-champ', role: 'img', 'aria-label': 'Champions', title: 'Champions' }, icon('trophy')) : null)),
          COLS.map(([k]) => h('td', { class: `num${k === 'points' ? ' cm-pts' : ''}` }, k === 'goal_difference' ? signed(r[k]) : String(r[k]))));
      }))));
}

const empty = (title, text) => h('div', { class: 'empty cm-empty' }, h('p', { class: 'empty-title' }, title), text ? h('p', { class: 'empty-text' }, text) : null);

// ---- Champions League ------------------------------------------------------------------

function tieCard(payload, tie, me) {
  const t = C.tieView(tie);
  const legHead = t.single ? ['Score'] : t.legs.map((_, i) => (t.legs.length === 2 ? ['1st', '2nd'][i] : `Leg ${i + 1}`));
  const heads = [...legHead, ...(t.agg || !t.single ? ['Agg'] : []), ...(t.pen ? ['Pens'] : [])];
  const cols = heads.length;
  const row = (side) => {
    const uid = t[side];
    const won = t.winner === uid;
    return h('div', { class: `cm-tie-row${won ? ' win' : ''}${uid === me ? ' me' : ''}`, dataset: { uid }, role: 'row' },
      h('span', { class: 'cm-tie-club', role: 'rowheader' }, crest(payload, uid),
        h('span', { class: 'cm-name' }, clubName(payload, uid)),
        won ? h('span', { class: 'cm-win', role: 'img', 'aria-label': 'Winner', title: 'Winner' }, icon('check')) : null),
      t.legs.map((l) => h('span', { class: 'cm-sc', role: 'cell' }, score(l[side]))),
      !t.single ? h('span', { class: 'cm-sc cm-agg', role: 'cell' }, t.agg ? String(t.agg[side]) : '–') : null,
      t.pen ? h('span', { class: 'cm-sc cm-pen', role: 'cell' }, score(t.pen[side])) : null);
  };
  return h('div', { class: 'cm-tie', role: 'table', style: `--cols:${cols}`, 'aria-label': `${clubName(payload, t.a)} v ${clubName(payload, t.b)}` },
    h('div', { class: 'cm-tie-head', role: 'row' }, h('span', { role: 'columnheader' }, ''), heads.map((x) => h('span', { role: 'columnheader' }, x))),
    row('a'), row('b'));
}

function knockouts(payload, cl, season, me, ses) {
  const rounds = cl.rounds || [];
  if (!rounds.length) {
    if (cl.knockout_status === 'not_drawn') return empty('Knockouts not drawn yet');
    if (cl.knockout_status === 'unavailable') return empty('Knockout history unavailable');
    return empty('No knockout rounds in this save');
  }
  ses.round = ses.round || {};
  let idx = ses.round[season];
  if (!Number.isInteger(idx) || idx < 0 || idx >= rounds.length) idx = rounds.length - 1;
  const wrap = h('div', { class: 'cm-ko' });
  const champ = C.championOf(cl);
  const draw = () => {
    const r = rounds[idx];
    wrap.replaceChildren(...[
      champ !== null ? h('div', { class: 'cm-champion', id: 'cm-champion' }, icon('trophy', 'cm-champion-icon'), crest(payload, champ, 'lg'),
        h('span', {}, h('span', { class: 'cm-champion-label' }, 'Champions'), h('b', {}, clubName(payload, champ)))) : null,
      h('div', { class: 'cm-rounds', role: 'tablist', 'aria-label': 'Round' }, rounds.map((x, i) => h('button', {
        type: 'button', role: 'tab', class: `cm-round${i === idx ? ' on' : ''}`, 'aria-selected': String(i === idx),
        onclick: () => { idx = i; ses.round[season] = i; draw(); },
      }, C.roundLabel(x.name)))),
      h('h3', { class: 'cm-round-title' }, r.name),
      r.ties.length ? h('div', { class: 'cm-ties' }, r.ties.map((t) => tieCard(payload, t, me))) : empty('No ties in this round'),
    ].filter(Boolean));
    requestAnimationFrame(() => {
      const on = wrap.querySelector('.cm-round.on'), bar = on?.parentElement;
      if (on && bar) bar.scrollLeft = on.offsetLeft - (bar.clientWidth - on.offsetWidth) / 2;
    });
  };
  draw();
  return wrap;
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

export function CompetitionsView() {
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
  const pickSeason = (want) => {
    const list = C.seasonsFor(payload, comp);
    if (list.includes(want)) return want;
    if (list.includes(payload.current_season)) return payload.current_season;
    return list[list.length - 1];
  };
  let season = pickSeason(ses.season || payload.current_season);

  const body = h('div', { class: 'cm-page' });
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

    const select = h('select', { class: 'select select-sm cm-select', id: 'cm-comp', 'aria-label': 'Competition',
      onchange: (e) => { comp = e.target.value; prefs.comp = comp; save(); season = pickSeason(season); ses.season = season; draw(); } },
    comps.map((n) => h('option', { value: n, selected: n === comp }, n)));

    body.replaceChildren(...[
      h('div', { class: 'cm-bar' },
        h('span', { class: 'cm-comp-logo', 'aria-hidden': 'true' }, icon('trophy')),
        select,
        h('div', { class: 'cm-season', role: 'group', 'aria-label': 'Season' },
          h('button', { type: 'button', class: 'icon-btn cm-arrow', id: 'cm-prev', 'aria-label': 'Older season', disabled: i <= 0, onclick: () => go(-1) }, icon('back')),
          h('span', { class: 'cm-season-label', id: 'cm-season', 'aria-live': 'polite' }, season),
          h('button', { type: 'button', class: 'icon-btn cm-arrow', id: 'cm-next', 'aria-label': 'Newer season', disabled: i >= list.length - 1, onclick: () => go(1) }, icon('chevron')))),
      (final || (current && earlier)) ? h('div', { class: 'cm-flags' },
        final ? h('span', { class: 'cm-flag cm-final', id: 'cm-final' }, 'Final') : null,
        current && earlier ? h('span', { class: 'cm-flag cm-earlier', id: 'cm-earlier' }, 'Earlier save') : null) : null,
      isCL
        ? (s.champions_league ? championsLeague(payload, s.champions_league, season, me, prefs, save, ses) : empty('No Champions League data for this season'))
        : (Array.isArray(rows) && rows.length ? table(payload, rows, { me, championUid: final ? C.tableRows(rows)[0].club_uid : null, label: `${comp} ${season}` }) : empty('No table for this season')),
    ].filter(Boolean));
  };
  draw();
  return { ...base, body };
}
