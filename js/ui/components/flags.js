// Flag artwork for the Competitions chips (inline SVG, 3:2, no emoji) and the
// country of each competition the extract can contain. A competition missing
// from COMPETITION_COUNTRY still gets its own chip (a trophy and its name).

import { h, icon } from '../dom.js';

const rect = (x, y, w, hgt, fill) => `<rect x="${x}" y="${y}" width="${w}" height="${hgt}" fill="${fill}"/>`;
const vertical = (a, b, c) => rect(0, 0, 10, 20, a) + rect(10, 0, 10, 20, b) + rect(20, 0, 10, 20, c);
const horizontal = (a, b, c) => rect(0, 0, 30, 6.67, a) + rect(0, 6.67, 30, 6.66, b) + rect(0, 13.33, 30, 6.67, c);

function euStars() {
  let out = '';
  for (let i = 0; i < 12; i += 1) {
    const a = (i / 12) * Math.PI * 2;
    const cx = 15 + Math.sin(a) * 6, cy = 10 - Math.cos(a) * 6;
    const pts = [];
    for (let k = 0; k < 10; k += 1) {
      const r = k % 2 ? 0.55 : 1.25, t = (k / 10) * Math.PI * 2;
      pts.push(`${(cx + Math.sin(t) * r).toFixed(2)},${(cy - Math.cos(t) * r).toFixed(2)}`);
    }
    out += `<polygon points="${pts.join(' ')}" fill="#ffcc00"/>`;
  }
  return out;
}

export const FLAGS = {
  england: { name: 'England', art: rect(0, 0, 30, 20, '#fff') + rect(13, 0, 4, 20, '#ce1124') + rect(0, 8, 30, 4, '#ce1124') },
  france: { name: 'France', art: vertical('#002395', '#fff', '#ed2939') },
  spain: { name: 'Spain', art: rect(0, 0, 30, 20, '#aa151b') + rect(0, 5, 30, 10, '#f1bf00') },
  germany: { name: 'Germany', art: horizontal('#000', '#dd0000', '#ffce00') },
  italy: { name: 'Italy', art: vertical('#009246', '#fff', '#ce2b37') },
  portugal: { name: 'Portugal', art: rect(0, 0, 12, 20, '#006600') + rect(12, 0, 18, 20, '#ff0000') + '<circle cx="12" cy="10" r="3.6" fill="none" stroke="#ffe000" stroke-width="1.6"/>' },
  netherlands: { name: 'Netherlands', art: horizontal('#ae1c28', '#fff', '#21468b') },
  belgium: { name: 'Belgium', art: vertical('#000', '#fdda24', '#ef3340') },
  scotland: { name: 'Scotland', art: rect(0, 0, 30, 20, '#005eb8') + '<path d="M0 0L30 20M30 0L0 20" stroke="#fff" stroke-width="3.2"/>' },
  turkey: { name: 'Turkey', art: rect(0, 0, 30, 20, '#e30a17') + '<circle cx="11" cy="10" r="5" fill="#fff"/><circle cx="12.3" cy="10" r="4" fill="#e30a17"/><polygon points="17.2,10 20.9,8.8 18.6,11.9 18.6,8.1 20.9,11.2" fill="#fff"/>' },
  europe: { name: 'Europe', art: rect(0, 0, 30, 20, '#003399') + euStars() },
};

export const COMPETITION_COUNTRY = {
  'Premier League': 'england', 'Championship': 'england', 'Sky Bet Championship': 'england', 'League One': 'england', 'League Two': 'england',
  'Ligue 1': 'france', 'Ligue 2': 'france',
  'La Liga': 'spain', 'LaLiga': 'spain', 'LaLiga Hypermotion': 'spain', 'Segunda División': 'spain', 'La Liga 2': 'spain',
  'Bundesliga': 'germany', '2. Bundesliga': 'germany', '3. Liga': 'germany',
  'Serie A': 'italy', 'Serie B': 'italy',
  'Liga Portugal': 'portugal', 'Primeira Liga': 'portugal', 'Liga Portugal Betclic': 'portugal',
  'Eredivisie': 'netherlands', 'Eerste Divisie': 'netherlands',
  'Pro League': 'belgium', 'Jupiler Pro League': 'belgium',
  'Scottish Premiership': 'scotland', 'Premiership': 'scotland',
  'Süper Lig': 'turkey', 'Super Lig': 'turkey',
  'Champions League': 'europe', 'UEFA Champions League': 'europe', 'Europa League': 'europe', 'UEFA Europa League': 'europe', 'Conference League': 'europe', 'UEFA Conference League': 'europe',
};

/** A flag image (decorative; the chip carries the accessible name). */
export const flagArt = (id) => h('span', { class: 'flag', 'aria-hidden': 'true',
  html: `<svg viewBox="0 0 30 20" preserveAspectRatio="none" focusable="false">${FLAGS[id].art}</svg>` });

/**
 * Competitions grouped by country, in the given order of first appearance:
 * [{ id, name, comps:[name], content }] — a competition without a known
 * country is a group of its own, shown as a trophy and its name.
 */
export function competitionGroups(comps) {
  const groups = [];
  for (const c of comps) {
    const country = COMPETITION_COUNTRY[c] || null;
    const id = country || `comp:${c}`;
    let g = groups.find((x) => x.id === id);
    if (!g) {
      g = { id, name: country ? FLAGS[country].name : c, comps: [], content: country ? flagArt(country) : h('span', { class: 'flag-none' }, icon('trophy'), h('span', {}, c)) };
      groups.push(g);
    }
    g.comps.push(c);
  }
  return groups;
}
