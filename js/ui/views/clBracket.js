// Champions League knockout bracket: every round in one continuous, scrollable
// tree (left → right), rebuilt from club UIDs and winner_uid (see
// bracketLayout in data/competitions.js). Round buttons scroll to a column and
// follow manual swipes; tapping a club follows its path; the bracket can be
// opened full screen without losing its scroll position or followed club.

import { h, icon } from '../dom.js';
import * as C from '../../data/competitions.js';
import { crest, clubHref } from './competitions.js';

const D = C.BRACKET_DIMS;
const PADX = 12;      // inner left/right padding of the scroll area
const HEAD_H = 46;    // sticky round heading height
const PADY = 12;      // space under the headings / above the bottom
const SVGNS = 'http://www.w3.org/2000/svg';

const name = (payload, uid) => C.clubInfo(payload, uid).name;
const score = (n) => (n === null || n === undefined ? '–' : String(n));

function scoreHeads(col) {
  if (col.kind === 'winner') return [];
  if (col.single) return ['Score'];
  const legs = col.ties ? Math.max(2, ...col.ties.map((p) => p.view.legs.length)) : 2;
  return [...Array.from({ length: legs }, (_, i) => (legs === 2 ? ['1st', '2nd'][i] : `L${i + 1}`)), 'Agg'];
}

function tieCard(payload, p, me, nScores, pens) {
  const v = p.view;
  const decided = v.winner !== null;
  const row = (side) => {
    const uid = v[side];
    const cls = ['cm-bk-row', decided ? (v.winner === uid ? 'win' : 'out') : '', uid === me ? 'me' : ''].filter(Boolean).join(' ');
    const cells = v.single
      ? [h('span', { class: 'cm-bk-sc cm-bk-agg' }, score(v.legs[0][side]))]
      : [...v.legs.map((l) => h('span', { class: 'cm-bk-sc' }, score(l[side]))),
        h('span', { class: 'cm-bk-sc cm-bk-agg' }, v.agg ? String(v.agg[side]) : '–')];
    while (cells.length < nScores) cells.unshift(h('span', { class: 'cm-bk-sc' }));
    return h('button', { type: 'button', class: cls, dataset: { uid }, 'aria-pressed': 'false',
      'aria-label': `${name(payload, uid)}${decided && v.winner === uid ? ', winner' : ''}` },
    crest(payload, uid, 'sm'),
    h('span', { class: 'cm-name' }, name(payload, uid)),
    cells,
    pens ? h('span', { class: 'cm-bk-pen', 'aria-label': v.pen && v.pen[side] !== null ? `penalties ${v.pen[side]}` : null }, v.pen && v.pen[side] !== null ? `(${v.pen[side]})` : '') : null);
  };
  return h('div', {
    class: `cm-bk-tie${pens ? ' pens' : ''}`, role: 'group', style: `left:${p.x}px;top:${p.y}px;width:${D.card}px;height:${p.h}px;--n:${nScores}`,
    dataset: { clubs: `${v.a} ${v.b}`, round: p.round },
    'aria-label': `${name(payload, v.a)} v ${name(payload, v.b)}${v.pen ? ', decided on penalties' : ''}`,
  }, row('a'), row('b'));
}

function winnerCard(payload, w, season) {
  const style = `left:${w.x}px;top:${w.y}px;width:${D.winner}px;height:${w.h}px`;
  if (w.uid === null) return h('div', { class: 'cm-bk-champ empty', style, 'aria-label': 'Winner to be decided' }, icon('trophy', 'cm-bk-trophy'));
  return h('div', { class: 'cm-bk-champ', id: 'cm-champion', style, dataset: { uid: w.uid } },
    icon('trophy', 'cm-bk-trophy'),
    crest(payload, w.uid, 'xl'),
    h('b', { class: 'cm-bk-champ-name' }, name(payload, w.uid)),
    h('span', { class: 'cm-bk-champ-label' }, 'Champions'),
    h('span', { class: 'cm-bk-champ-season' }, season));
}

/**
 * The knockout stage. `ses` is the view's per-career session state; the
 * followed club and scroll position are kept per season.
 */
export function knockoutBracket({ payload, cl, season, me }, ses) {
  const L = C.bracketLayout(cl);
  ses.ko = ses.ko || {};
  const key = `${season}|${payload.source_game_date}`; // new data starts afresh
  const st = ses.ko[key] || (ses.ko[key] = { sel: null, left: null, top: null });
  const inKo = C.knockoutClubs(cl);
  const cols = L.columns;
  const ongoing = L.champion === null && cl.knockout_status !== 'complete';

  // ---- Scroll area ------------------------------------------------------------------
  const svg = document.createElementNS(SVGNS, 'svg');
  svg.setAttribute('class', 'cm-bk-lines');
  svg.setAttribute('width', L.width); svg.setAttribute('height', L.height);
  svg.setAttribute('aria-hidden', 'true');
  const paths = L.lines.map((ln) => {
    const path = document.createElementNS(SVGNS, 'path');
    path.setAttribute('d', C.connectorPath(ln));
    path.setAttribute('class', 'cm-bk-line');
    path.dataset.uid = ln.uid;
    svg.append(path);
    return path;
  });

  const body = h('div', { class: 'cm-bk-body', style: `width:${L.width}px;height:${L.height}px` }, svg,
    cols.flatMap((c) => {
      if (c.kind === 'winner') return [winnerCard(payload, c.winnerCard, season)];
      const n = scoreHeads(c).length;
      if (c.kind === 'placeholder') return c.slots.map((s) => h('div', { class: 'cm-bk-tie placeholder', style: `left:${s.x}px;top:${s.y}px;width:${D.card}px;height:${s.h}px`, 'aria-hidden': 'true' }, h('span'), h('span')));
      return c.ties.map((p) => tieCard(payload, p, me, n, !!c.pens));
    }));
  const head = h('div', { class: 'cm-bk-head', style: `width:${L.width + PADX * 2}px` }, cols.map((c, i) => {
    const heads = scoreHeads(c);
    return h('div', { class: `cm-bk-col-head${c.kind === 'placeholder' ? ' placeholder' : ''}${c.pens ? ' pens' : ''}`, style: `left:${c.x + PADX}px;width:${c.w}px;--n:${heads.length}`, dataset: { col: i } },
      h('span', { class: 'cm-bk-col-title' }, c.label),
      heads.length ? h('span', { class: 'cm-bk-col-scores' }, heads.map((x) => h('span', {}, x)), c.pens ? h('span', {}, 'Pen') : null) : null);
  }));
  const scroller = h('div', { class: 'cm-bk-scroll', id: 'cm-bracket', tabindex: '0', 'aria-label': 'Knockout bracket' },
    h('div', { class: 'cm-bk-inner', style: `width:${L.width + PADX * 2}px` }, head,
      h('div', { class: 'cm-bk-pad', style: `padding:${PADY}px ${PADX}px` }, body)));

  // ---- Round buttons ------------------------------------------------------------------
  let active = 0;
  let moving = false;
  let target = null; // column chosen with a button, kept until the user scrolls by hand
  const chips = cols.map((c, i) => h('button', {
    type: 'button', role: 'tab', class: `cm-round${c.kind === 'placeholder' ? ' later' : ''}`, dataset: { col: i }, 'aria-selected': 'false',
    onclick: () => { target = i; setActive(i); scroller.scrollTo({ left: colLeft(i), top: colTop(i), behavior: 'smooth' }); },
  }, c.label));
  const chipBar = h('div', { class: 'cm-rounds', role: 'tablist', 'aria-label': 'Round' }, chips);
  // Keep the vertical position when the column has a card in view; otherwise
  // bring its first card (or the followed club's tie) into view.
  const colTop = (i) => {
    const c = cols[i];
    const items = c.ties || c.slots || [c.winnerCard];
    const viewTop = scroller.scrollTop, viewH = scroller.clientHeight - HEAD_H;
    const sel = st.sel !== null && c.ties ? c.ties.find((p) => p.view.a === st.sel || p.view.b === st.sel) : null;
    const seen = (p) => p.y + PADY + p.h > viewTop && p.y + PADY < viewTop + viewH;
    const focus = sel || items.find(seen) || items[0];
    const top = focus.y + PADY, bottom = top + focus.h;
    if (top >= viewTop + 4 && bottom <= viewTop + viewH - 4) return viewTop;   // already fully in view
    if (focus.h + 16 > viewH || top < viewTop) return Math.max(0, top - 8);
    return Math.max(0, bottom - viewH + 8);
  };
  const colLeft = (i) => Math.max(0, Math.min(cols[i].x, scroller.scrollWidth - scroller.clientWidth));
  function setActive(i) {
    active = i;
    chips.forEach((b, k) => { b.classList.toggle('on', k === i); b.setAttribute('aria-selected', String(k === i)); });
    const b = chips[i];
    if (b && chipBar.scrollWidth > chipBar.clientWidth) {
      const want = b.offsetLeft - (chipBar.clientWidth - b.offsetWidth) / 2;
      chipBar.scrollTo({ left: Math.max(0, want), behavior: 'smooth' });
    }
  }
  const fromScroll = () => {
    const x = scroller.scrollLeft;
    const max = scroller.scrollWidth - scroller.clientWidth;
    if (target !== null && Math.abs(x - colLeft(target)) < 2) return setActive(target);
    if (target !== null) return;
    let i = 0;
    cols.forEach((c, k) => { if (c.x <= x + scroller.clientWidth * 0.35) i = k; });
    if (max > 0 && x >= max - 2) {
      // At the far right, the furthest column whose start is on screen.
      cols.forEach((c, k) => { if (c.x >= x - 1 && c.x < x + scroller.clientWidth * 0.5) i = Math.max(i, k); });
    }
    if (i !== active) setActive(i);
  };
  let raf = 0;
  scroller.addEventListener('scroll', () => {
    if (!scroller.isConnected || moving) return; // detached or being moved to/from full screen
    st.left = scroller.scrollLeft; st.top = scroller.scrollTop;
    if (!raf) raf = requestAnimationFrame(() => { raf = 0; fromScroll(); });
  }, { passive: true });
  const manual = () => { target = null; };
  for (const ev of ['touchstart', 'wheel', 'pointerdown', 'keydown']) scroller.addEventListener(ev, manual, { passive: true });

  // ---- Follow a club ----------------------------------------------------------------
  const ties = [...body.querySelectorAll('.cm-bk-tie:not(.placeholder)')];
  const rows = [...body.querySelectorAll('.cm-bk-row')];
  const champ = body.querySelector('#cm-champion');
  const follow = h('div', { class: 'cm-bk-follow', id: 'cm-follow' });
  const myBtn = me !== null && inKo.has(me) ? h('button', { type: 'button', class: 'cm-bk-my', id: 'cm-myclub', 'aria-label': 'My Club', 'aria-pressed': 'false', onclick: () => select(st.sel === me ? null : me) }, crest(payload, me, 'sm'), h('span', { class: 'cm-bk-my-label' }, 'My Club')) : null;
  function select(uid) {
    st.sel = uid;
    panel.classList.toggle('following', uid !== null);
    for (const t of ties) t.classList.toggle('hl', uid !== null && t.dataset.clubs.split(' ').includes(String(uid)));
    for (const r of rows) { const on = uid !== null && r.dataset.uid === String(uid); r.classList.toggle('sel', on); r.setAttribute('aria-pressed', String(on)); }
    for (const p of paths) {
      const on = uid !== null && p.dataset.uid === String(uid);
      p.classList.toggle('hl', on);
      if (on) svg.append(p); // draw on top
    }
    champ?.classList.toggle('hl', uid !== null && champ.dataset.uid === String(uid));
    myBtn?.setAttribute('aria-pressed', String(uid !== null && uid === me));
    myBtn?.classList.toggle('on', uid !== null && uid === me);
    follow.replaceChildren(...(uid === null ? [] : [
      h('a', { class: 'cm-bk-follow-club', id: 'cm-follow-club', href: clubHref(uid), 'aria-label': `${name(payload, uid)} players` },
        crest(payload, uid, 'sm'),
        h('span', { class: 'cm-name' }, name(payload, uid))),
      h('button', { type: 'button', class: 'cm-bk-clear', id: 'cm-follow-clear', 'aria-label': `Stop following ${name(payload, uid)}`, onclick: () => select(null) }, icon('close')),
    ]));
    follow.hidden = uid === null;
  }
  body.addEventListener('click', (e) => {
    const r = e.target.closest('.cm-bk-row, .cm-bk-champ[data-uid]');
    if (!r) return;
    const uid = Number(r.dataset.uid);
    select(st.sel === uid ? null : uid);
  });

  // ---- Container, full screen ---------------------------------------------------------
  const expand = h('button', { type: 'button', class: 'icon-btn cm-bk-expand', id: 'cm-expand', 'aria-label': 'Full screen bracket', onclick: () => openFull() }, icon('expand'));
  const bar = h('div', { class: 'cm-bk-bar' }, follow, h('span', { class: 'cm-bk-bar-gap' }), myBtn, expand);
  const box = h('div', { class: 'cm-bk-box' }, bar, scroller);
  const panel = h('div', { class: 'cm-ko cm-bk' }, chipBar, box);
  const contentH = () => bar.offsetHeight + HEAD_H + L.height + PADY * 2 + 2;
  let full = null;

  function fit() {
    if (!panel.isConnected) { window.removeEventListener('resize', fit); window.removeEventListener('orientationchange', fit); return; }
    if (full) { scroller.style.height = ''; box.style.height = ''; return; }
    const top = box.getBoundingClientRect().top + window.scrollY;
    // Above the bottom section bar when it's shown.
    const avail = window.innerHeight - top - 20 - (document.getElementById('bnav')?.offsetHeight || 0);
    box.style.height = `${Math.round(Math.max(300, Math.min(contentH(), avail)))}px`;
  }
  window.addEventListener('resize', fit);
  window.addEventListener('orientationchange', fit);

  const keep = () => ({ left: scroller.scrollLeft, top: scroller.scrollTop });
  const restore = (pos) => { scroller.scrollLeft = pos.left; scroller.scrollTop = pos.top; };
  function openFull() {
    if (full) return;
    const pos = keep();
    moving = true;
    const close = h('button', { type: 'button', class: 'icon-btn cm-fs-close', id: 'cm-fs-close', 'aria-label': 'Close full screen', onclick: () => closeFull() }, icon('close'));
    full = h('div', { class: 'cm-fs', id: 'cm-fullscreen', role: 'dialog', 'aria-modal': 'true', 'aria-label': `Champions League ${season} knockouts` },
      h('div', { class: 'cm-fs-head' }, h('div', { class: 'cm-fs-title' }, h('b', {}, 'Champions League'), h('span', {}, season)), close));
    full.append(chipBar, box);
    panel.classList.add('is-full');
    expand.hidden = true;
    document.body.append(full);
    document.body.classList.add('cm-fs-open');
    fit(); restore(pos); setActive(active);
    requestAnimationFrame(() => { moving = false; });
    close.focus({ preventScroll: true });
    window.addEventListener('keydown', onKey);
    window.addEventListener('hashchange', closeFull);
  }
  function closeFull() {
    if (!full) return;
    const pos = keep();
    moving = true;
    panel.append(chipBar, box);
    full.remove(); full = null;
    panel.classList.remove('is-full');
    expand.hidden = false;
    document.body.classList.remove('cm-fs-open');
    window.removeEventListener('keydown', onKey);
    window.removeEventListener('hashchange', closeFull);
    if (panel.isConnected) { fit(); restore(pos); setActive(active); expand.focus({ preventScroll: true }); }
    requestAnimationFrame(() => { moving = false; });
  }
  const onKey = (e) => { if (e.key === 'Escape') closeFull(); };

  // ---- First paint ---------------------------------------------------------------------
  select(st.sel);
  const startCol = () => {
    if (!ongoing) return 0;
    let i = 0;
    cols.forEach((c, k) => { if (c.kind === 'round') i = k; });
    return i;
  };
  let tries = 0;
  const init = () => {
    // Wait until the bracket is in the page and laid out (the view may still be entering).
    if ((!panel.isConnected || scroller.clientWidth === 0) && tries++ < 300) return requestAnimationFrame(init);
    if (!panel.isConnected) return;
    fit();
    if (st.left !== null) restore({ left: st.left, top: st.top || 0 });
    else { const i = startCol(); scroller.scrollLeft = colLeft(i); if (i) target = i; }
    setActive(target ?? 0);
    fromScroll();
  };
  requestAnimationFrame(init);
  return panel;
}
